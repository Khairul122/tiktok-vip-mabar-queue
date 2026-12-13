use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use chrono::Utc;
use hmac::{Hmac, Mac};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sha2::Sha256;
use tower::ServiceExt;

use tiktok_vip_mabar_backend::api::auth::hash_password;
use tiktok_vip_mabar_backend::api::ws_hub::WsHub;
use tiktok_vip_mabar_backend::config::AppConfig;
use tiktok_vip_mabar_backend::crypto::encrypt_secret;
use tiktok_vip_mabar_backend::domain::events::{LiveEventKind, LiveSource, NormalizedLiveEvent};
use tiktok_vip_mabar_backend::domain::models::{
    StreamSession, Streamer, StreamerIntegration, VipPackage,
};
use tiktok_vip_mabar_backend::repository::package_repo::PackageRepo;
use tiktok_vip_mabar_backend::repository::session_repo::SessionRepo;
use tiktok_vip_mabar_backend::seed::{
    seed_demo_data, DEMO_MOD_USERNAME, DEMO_PASSWORD, DEMO_STREAMER_SLUG, DEMO_STREAMER_USERNAME,
};
use tiktok_vip_mabar_backend::services::ingest_service::{IngestOutcome, IngestService};
use tiktok_vip_mabar_backend::services::moderation_service::ModerationService;
use tiktok_vip_mabar_backend::services::queue_service::{
    ManualQueueRequest, QueueService, RatioTracker,
};
use tiktok_vip_mabar_backend::{build_router, init_pool, AppState};

type HmacSha256 = Hmac<Sha256>;

async fn setup_test_app() -> (AppState, Streamer, StreamSession) {
    let pool = init_pool("sqlite::memory:").await.expect("init memory db");
    let master_key = [9u8; 32];
    let config = AppConfig {
        database_url: "sqlite::memory:".to_string(),
        bind_addr: "127.0.0.1:0".to_string(),
        https_bind_addr: "127.0.0.1:0".to_string(),
        tls_cert_path: None,
        tls_key_path: None,
        ingest_hmac_secret: "test-ingest-secret".to_string(),
        session_secret: "test-session-secret".to_string(),
        master_encryption_key: master_key,
        ingestor_control_url: "http://127.0.0.1:18090".to_string(),
        allowed_origins: vec!["http://localhost:5173".to_string()],
        seed_demo_account: false,
    };

    let now = Utc::now().to_rfc3339();
    let streamer_id = uuid::Uuid::new_v4().to_string();
    let streamer = Streamer {
        id: streamer_id.clone(),
        username: "streamer1".to_string(),
        slug: "streamer-satu".to_string(),
        display_name: "Streamer Satu".to_string(),
        tiktok_unique_id: "@streamer1".to_string(),
        password_hash: hash_password("pass1234").unwrap(),
        token_version: 1,
        overlay_token: "overlay-tok-1".to_string(),
        webhook_key: "wh-key-1".to_string(),
        is_active: 1,
        created_at: now.clone(),
        updated_at: now.clone(),
    };

    let mut tx = pool.begin().await.unwrap();
    SessionRepo::insert_streamer_tx(&mut tx, &streamer, &now)
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let integ = StreamerIntegration {
        streamer_id: streamer.id.clone(),
        tiktok_ingestor_enabled: 0,
        tiktok_euler_override: 0,
        saweria_stream_key_enc: Some(encrypt_secret(&master_key, "test-saweria-key").unwrap()),
        tikfinity_secret_enc: Some(encrypt_secret(&master_key, "test-tf-secret").unwrap()),
        sociabuzz_token_enc: Some(encrypt_secret(&master_key, "test-sb-token").unwrap()),
        ingestor_status: "STOPPED".to_string(),
        ingestor_last_error: None,
        ingestor_last_heartbeat_at: None,
        updated_at: now.clone(),
    };
    SessionRepo::upsert_integration(&pool, &integ)
        .await
        .unwrap();

    let session = StreamSession {
        id: uuid::Uuid::new_v4().to_string(),
        streamer_id: streamer.id.clone(),
        session_code: "s-test1".to_string(),
        title: "Mabar MLBB Malam".to_string(),
        game_name: "Mobile Legends".to_string(),
        party_size: 4,
        status: "LIVE".to_string(),
        regular_queue_open: 1,
        max_regular_queue: 50,
        vip_to_regular_ratio: 3,
        afk_timeout_sec: 60,
        max_hold_count: 2,
        skip_consumes_match: 1,
        match_requeue_mode: "requeue_tail".to_string(),
        carried_from_session_id: None,
        started_at: Some(now.clone()),
        ended_at: None,
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    SessionRepo::create_session(&pool, &session).await.unwrap();

    let pkg_saweria = VipPackage {
        id: uuid::Uuid::new_v4().to_string(),
        streamer_id: streamer.id.clone(),
        source_type: "saweria".to_string(),
        trigger_key: "saweria_donation".to_string(),
        min_amount: 10000,
        label: "VIP Saweria 2 Match".to_string(),
        tier_weight: 150,
        matches_granted: 2,
        is_active: 1,
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    PackageRepo::create(&pool, &pkg_saweria).await.unwrap();

    let pkg_rose = VipPackage {
        id: uuid::Uuid::new_v4().to_string(),
        streamer_id: streamer.id.clone(),
        source_type: "tiktok_gift".to_string(),
        trigger_key: "Rose".to_string(),
        min_amount: 1,
        label: "VIP Rose 1 Match".to_string(),
        tier_weight: 100,
        matches_granted: 1,
        is_active: 1,
        created_at: now.clone(),
        updated_at: now,
    };
    PackageRepo::create(&pool, &pkg_rose).await.unwrap();

    let state = AppState {
        pool,
        config,
        ws_hub: WsHub::new(),
        moderation: ModerationService::default(),
        ratio_tracker: RatioTracker::new(),
        http_client: reqwest::Client::new(),
    };

    (state, streamer, session)
}

async fn json_body(res: axum::response::Response) -> Value {
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

#[tokio::test]
async fn test_queue_ratio_multi_match_hold_skip_and_carry_over() {
    let (state, _streamer, session) = setup_test_app().await;

    for i in 1..=4 {
        QueueService::add_manual_entry(
            &state.pool,
            &state.ws_hub,
            &session.id,
            "STREAMER",
            "s1",
            ManualQueueRequest {
                display_name: format!("VIP{}", i),
                tiktok_unique_id: Some(format!("@vip{}", i)),
                game_id: Some(format!("10000{}", i)),
                game_nickname: Some(format!("NickVIP{}", i)),
                game_server: None,
                tier: "VIP".to_string(),
                matches_total: Some(if i == 1 { 3 } else { 1 }),
                priority_score: Some(100),
                notes: None,
            },
        )
        .await
        .unwrap();
    }

    for i in 1..=2 {
        QueueService::add_manual_entry(
            &state.pool,
            &state.ws_hub,
            &session.id,
            "STREAMER",
            "s1",
            ManualQueueRequest {
                display_name: format!("Reg{}", i),
                tiktok_unique_id: Some(format!("@reg{}", i)),
                game_id: Some(format!("20000{}", i)),
                game_nickname: Some(format!("NickReg{}", i)),
                game_server: None,
                tier: "REGULAR".to_string(),
                matches_total: None,
                priority_score: None,
                notes: None,
            },
        )
        .await
        .unwrap();
    }

    let called = QueueService::call_next(
        &state.pool,
        &state.ws_hub,
        &state.ratio_tracker,
        &session.id,
        "STREAMER",
        "s1",
        4,
    )
    .await
    .unwrap();
    let names: Vec<&str> = called.iter().map(|e| e.display_name.as_str()).collect();
    assert_eq!(names, vec!["VIP1", "VIP2", "VIP3", "Reg1"]);

    QueueService::hold_entry(&state.pool, &state.ws_hub, &called[1].id, "STREAMER", "s1")
        .await
        .unwrap();
    QueueService::requeue_entry(&state.pool, &state.ws_hub, &called[1].id, "STREAMER", "s1")
        .await
        .unwrap();
    QueueService::hold_entry(&state.pool, &state.ws_hub, &called[1].id, "STREAMER", "s1")
        .await
        .unwrap();
    let third_hold =
        QueueService::hold_entry(&state.pool, &state.ws_hub, &called[1].id, "STREAMER", "s1").await;
    assert!(third_hold.is_err());

    let skipped =
        QueueService::skip_entry(&state.pool, &state.ws_hub, &called[2].id, "STREAMER", "s1")
            .await
            .unwrap();
    assert_eq!(skipped.status, "SKIPPED");
    assert_eq!(skipped.matches_remaining, Some(0));

    QueueService::start_entry(&state.pool, &state.ws_hub, &called[0].id, "STREAMER", "s1")
        .await
        .unwrap();
    QueueService::start_entry(&state.pool, &state.ws_hub, &called[3].id, "STREAMER", "s1")
        .await
        .unwrap();

    let requeued =
        QueueService::finish_match(&state.pool, &state.ws_hub, &session.id, "STREAMER", "s1")
            .await
            .unwrap();
    assert_eq!(requeued.len(), 1);
    assert_eq!(requeued[0].display_name, "VIP1");
    assert_eq!(requeued[0].matches_remaining, Some(2));

    let carry = QueueService::end_session_with_carry_over(
        &state.pool,
        &state.ws_hub,
        &session.id,
        "STREAMER",
        "s1",
        Some("Sesi Lanjutan".to_string()),
    )
    .await
    .unwrap();
    assert_eq!(carry.ended_session.status, "ENDED");
    let new_sess = carry.new_session.expect("new carry-over session");
    assert_eq!(new_sess.status, "LIVE");
    assert_eq!(carry.carried_entries, 4);

    let new_snap = QueueService::get_snapshot(&state.pool, &new_sess.id)
        .await
        .unwrap();
    assert_eq!(new_snap.queued.len() + new_snap.on_hold.len(), 4);
}

#[tokio::test]
async fn test_saweria_hmac_and_idempotency_http() {
    let (state, streamer, session) = setup_test_app().await;
    let app = build_router(state.clone());

    let payload = json!({
        "version": "2022.01",
        "id": "tx-saweria-001",
        "amount_raw": 20000,
        "donator_name": "BudiDonatur",
        "donator_email": "budi@example.com",
        "message": "Mabar bang 12345678(9012) BudiML"
    });
    let body_bytes = serde_json::to_vec(&payload).unwrap();

    let bad_req = Request::builder()
        .method("POST")
        .uri(format!("/api/v1/webhooks/saweria/{}", streamer.webhook_key))
        .header("Content-Type", "application/json")
        .header("Saweria-Callback-Signature", "0000deadbeef")
        .body(Body::from(body_bytes.clone()))
        .unwrap();
    let bad_res = app.clone().oneshot(bad_req).await.unwrap();
    assert_eq!(bad_res.status(), StatusCode::UNAUTHORIZED);

    let sign_msg = format!(
        "{}{}{}{}{}",
        "2022.01", "tx-saweria-001", 20000, "BudiDonatur", "budi@example.com"
    );
    let mut mac = HmacSha256::new_from_slice(b"test-saweria-key").unwrap();
    mac.update(sign_msg.as_bytes());
    let sig_hex = hex::encode(mac.finalize().into_bytes());

    let good_req = Request::builder()
        .method("POST")
        .uri(format!("/api/v1/webhooks/saweria/{}", streamer.webhook_key))
        .header("Content-Type", "application/json")
        .header("Saweria-Callback-Signature", sig_hex.clone())
        .body(Body::from(body_bytes.clone()))
        .unwrap();
    let good_res = app.clone().oneshot(good_req).await.unwrap();
    assert_eq!(good_res.status(), StatusCode::OK);
    let body_json = json_body(good_res).await;
    assert_eq!(body_json["outcome"], "vip_queued");
    assert_eq!(body_json["entry"]["game_id_snapshot"], "12345678(9012)");
    assert_eq!(body_json["entry"]["matches_total"], 2);

    let retry_req = Request::builder()
        .method("POST")
        .uri(format!("/api/v1/webhooks/saweria/{}", streamer.webhook_key))
        .header("Content-Type", "application/json")
        .header("Saweria-Callback-Signature", sig_hex)
        .body(Body::from(body_bytes))
        .unwrap();
    let retry_res = app.oneshot(retry_req).await.unwrap();
    assert_eq!(retry_res.status(), StatusCode::OK);
    let retry_json = json_body(retry_res).await;
    assert_eq!(retry_json["outcome"], "duplicate");

    let snap = QueueService::get_snapshot(&state.pool, &session.id)
        .await
        .unwrap();
    assert_eq!(snap.queued.len(), 1);
}

#[tokio::test]
async fn test_chat_mabar_id_claim_and_profanity_filter() {
    let (state, streamer, _session) = setup_test_app().await;

    let gift_ev = NormalizedLiveEvent {
        streamer_id: streamer.id.clone(),
        source: LiveSource::TiktokSidecar,
        kind: LiveEventKind::Gift,
        external_tx_id: "tt-gift-1".to_string(),
        tiktok_user_id: Some("uid-99".to_string()),
        tiktok_unique_id: Some("@Sultan99".to_string()),
        display_name: "Sultan 99".to_string(),
        item_id: Some("5655".to_string()),
        item_name: Some("Rose".to_string()),
        coin_value: 1,
        amount_idr: 0,
        repeat_count: 1,
        message: None,
        raw_payload_json: "{}".to_string(),
        occurred_at: Utc::now().to_rfc3339(),
    };
    let res = IngestService::process_event(&state.pool, &state.ws_hub, &state.moderation, gift_ev)
        .await
        .unwrap();
    let claim_code = match res {
        IngestOutcome::VipQueued { entry, claim_code } => {
            assert_eq!(entry.status, "WAITING_CLAIM");
            claim_code
        }
        other => panic!("unexpected outcome: {:?}", other),
    };

    let claimed = IngestService::claim_by_code(
        &state.pool,
        &state.ws_hub,
        &state.moderation,
        &streamer.slug,
        &claim_code,
        "99887766(1122)",
        Some("<b>Sultan</b> anjing"),
        Some("1122"),
    )
    .await
    .unwrap();
    assert_eq!(claimed.status, "QUEUED");
    assert_eq!(claimed.game_nickname_snapshot.as_deref(), Some("bSultan/b ***"));

    let chat_ev = NormalizedLiveEvent {
        streamer_id: streamer.id.clone(),
        source: LiveSource::TiktokSidecar,
        kind: LiveEventKind::Chat,
        external_tx_id: "tt-chat-1".to_string(),
        tiktok_user_id: Some("uid-100".to_string()),
        tiktok_unique_id: Some("@reg_user".to_string()),
        display_name: "RegUser".to_string(),
        item_id: None,
        item_name: None,
        coin_value: 0,
        amount_idr: 0,
        repeat_count: 1,
        message: Some("!mabar 55443322(1010) ProReg".to_string()),
        raw_payload_json: "{}".to_string(),
        occurred_at: Utc::now().to_rfc3339(),
    };
    let chat_res =
        IngestService::process_event(&state.pool, &state.ws_hub, &state.moderation, chat_ev)
            .await
            .unwrap();
    assert!(matches!(chat_res, IngestOutcome::RegularQueued { .. }));
}

#[tokio::test]
async fn test_demo_seed_idempotent_and_auth_login() {
    let (state, _streamer, _session) = setup_test_app().await;

    seed_demo_data(&state.pool).await.unwrap();
    seed_demo_data(&state.pool).await.unwrap();

    let streamer_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM streamers WHERE username = ?")
            .bind(DEMO_STREAMER_USERNAME)
            .fetch_one(&state.pool)
            .await
            .unwrap();
    assert_eq!(streamer_count, 1);

    let app = build_router(state);

    let login_streamer_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "account_type": "streamer",
                        "username": DEMO_STREAMER_USERNAME,
                        "password": DEMO_PASSWORD
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(login_streamer_res.status(), StatusCode::OK);
    let streamer_json = json_body(login_streamer_res).await;
    assert_eq!(streamer_json["role"], "STREAMER");
    assert_eq!(streamer_json["streamer_slug"], DEMO_STREAMER_SLUG);
    let streamer_token = streamer_json["token"].as_str().unwrap().to_string();

    let pkgs_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/packages")
                .header("Authorization", format!("Bearer {}", streamer_token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(pkgs_res.status(), StatusCode::OK);

    // Login moderator wajib menyertakan streamer_slug
    let login_mod_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "account_type": "moderator",
                        "streamer_slug": DEMO_STREAMER_SLUG,
                        "username": DEMO_MOD_USERNAME,
                        "password": DEMO_PASSWORD
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(login_mod_res.status(), StatusCode::OK);
    let mod_json = json_body(login_mod_res).await;
    assert_eq!(mod_json["role"], "MODERATOR");
    let mod_token = mod_json["token"].as_str().unwrap().to_string();

    // Moderator ditolak 403 saat mengakses endpoint StreamerOnly (/api/v1/packages)
    let mod_pkgs_res = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/packages")
                .header("Authorization", format!("Bearer {}", mod_token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mod_pkgs_res.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn test_multi_tenant_registration_moderator_same_username_and_rbac() {
    let (state, _s, _sess) = setup_test_app().await;
    let app = build_router(state.clone());

    // 1. Reserved slug harus ditolak
    let bad_slug_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/register")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "username": "admin_test",
                        "display_name": "Bad Slug",
                        "slug": "login",
                        "tiktok_unique_id": "@badslug",
                        "password": "password123"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_slug_res.status(), StatusCode::BAD_REQUEST);

    // 2. Streamer A & Streamer B mendaftar mandiri
    let reg_a = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/register")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "username": "streamer_a",
                        "display_name": "Streamer A",
                        "slug": "alpha-gaming",
                        "tiktok_unique_id": "alphagaming",
                        "password": "password123"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(reg_a.status(), StatusCode::OK);
    let a_json = json_body(reg_a).await;
    let token_a = a_json["token"].as_str().unwrap().to_string();
    let id_a = a_json["streamer_id"].as_str().unwrap().to_string();

    let reg_b = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/register")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "username": "streamer_b",
                        "display_name": "Streamer B",
                        "slug": "beta-gaming",
                        "tiktok_unique_id": "@betagaming",
                        "password": "password123"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(reg_b.status(), StatusCode::OK);
    let b_json = json_body(reg_b).await;
    let token_b = b_json["token"].as_str().unwrap().to_string();
    let id_b = b_json["streamer_id"].as_str().unwrap().to_string();

    // 3. Keduanya membuat moderator dengan username yang SAMA ("mod1")
    let mod_a_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/streamer/moderators")
                .header("Content-Type", "application/json")
                .header("Authorization", format!("Bearer {}", token_a))
                .body(Body::from(
                    json!({
                        "username": "mod1",
                        "display_name": "Mod Alpha",
                        "password": "modpass_alpha"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mod_a_res.status(), StatusCode::OK);
    let mod_a_id = json_body(mod_a_res).await["id"].as_str().unwrap().to_string();

    let mod_b_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/streamer/moderators")
                .header("Content-Type", "application/json")
                .header("Authorization", format!("Bearer {}", token_b))
                .body(Body::from(
                    json!({
                        "username": "mod1",
                        "display_name": "Mod Beta",
                        "password": "modpass_beta"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mod_b_res.status(), StatusCode::OK);

    // 4. Login mod1 untuk tenant A vs tenant B terisolasi penuh
    let login_mod_a = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "account_type": "moderator",
                        "streamer_slug": "alpha-gaming",
                        "username": "mod1",
                        "password": "modpass_alpha"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(login_mod_a.status(), StatusCode::OK);
    let lma_json = json_body(login_mod_a).await;
    assert_eq!(lma_json["streamer_id"], id_a);
    let mod_a_token = lma_json["token"].as_str().unwrap().to_string();

    let login_mod_b = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "account_type": "moderator",
                        "streamer_slug": "beta-gaming",
                        "username": "mod1",
                        "password": "modpass_beta"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(login_mod_b.status(), StatusCode::OK);
    assert_eq!(json_body(login_mod_b).await["streamer_id"], id_b);

    // 5. Nonaktifkan mod1 milik A -> token lama mod1 langsung invalid (401)
    let disable_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("PATCH")
                .uri(format!("/api/v1/streamer/moderators/{}", mod_a_id))
                .header("Content-Type", "application/json")
                .header("Authorization", format!("Bearer {}", token_a))
                .body(Body::from(json!({ "is_active": false }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(disable_res.status(), StatusCode::OK);

    let revoked_res = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/auth/me")
                .header("Authorization", format!("Bearer {}", mod_a_token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(revoked_res.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_cross_tenant_isolation_webhooks_batch_start_and_public_privacy() {
    let (state, streamer_a, session_a) = setup_test_app().await;
    let app = build_router(state.clone());

    // Buat Streamer B via register tanpa mengisi Saweria key
    let reg_b = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/register")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "username": "tenant_b",
                        "display_name": "Tenant B",
                        "slug": "tenant-b",
                        "tiktok_unique_id": "@tenantb",
                        "password": "password123"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(reg_b.status(), StatusCode::OK);
    let b_json = json_body(reg_b).await;
    let token_b = b_json["token"].as_str().unwrap().to_string();
    let streamer_b_id = b_json["streamer_id"].as_str().unwrap().to_string();

    let prof_b = app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/streamer/profile")
                .header("Authorization", format!("Bearer {}", token_b))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let wh_key_b = json_body(prof_b).await["webhook_key"]
        .as_str()
        .unwrap()
        .to_string();

    // 1. Webhook ke B tanpa konfigurasi secret harus 401 (TIDAK fallback ke key A / .env)
    let payload = json!({
        "version": "2022.01",
        "id": "tx-shared-id-999",
        "amount_raw": 20000,
        "donator_name": "Attacker",
        "donator_email": "att@example.com",
        "message": "123456"
    });
    let sign_msg = "2022.01tx-shared-id-99920000Attackeratt@example.com";
    let mut mac = HmacSha256::new_from_slice(b"test-saweria-key").unwrap();
    mac.update(sign_msg.as_bytes());
    let sig_a = hex::encode(mac.finalize().into_bytes());

    let spoof_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/webhooks/saweria/{}", wh_key_b))
                .header("Content-Type", "application/json")
                .header("Saweria-Callback-Signature", sig_a)
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(spoof_res.status(), StatusCode::UNAUTHORIZED);

    // 2. Buat sesi & entry di B, lalu coba batch_start dari sesi A dengan entry milik B -> 403 Forbidden
    let sess_b_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/sessions")
                .header("Content-Type", "application/json")
                .header("Authorization", format!("Bearer {}", token_b))
                .body(Body::from(
                    json!({ "title": "Sesi B", "game_name": "MLBB" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(sess_b_res.status(), StatusCode::OK);
    let sess_b_id = json_body(sess_b_res).await["id"].as_str().unwrap().to_string();

    // Maksimal 1 sesi aktif per streamer -> buat sesi kedua untuk B harus 409 Conflict
    let sess_b2_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/sessions")
                .header("Content-Type", "application/json")
                .header("Authorization", format!("Bearer {}", token_b))
                .body(Body::from(
                    json!({ "title": "Sesi B2", "game_name": "MLBB" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(sess_b2_res.status(), StatusCode::CONFLICT);

    let entry_b = QueueService::add_manual_entry(
        &state.pool,
        &state.ws_hub,
        &sess_b_id,
        "STREAMER",
        &streamer_b_id,
        ManualQueueRequest {
            display_name: "PlayerB".to_string(),
            tiktok_unique_id: None,
            game_id: Some("999999".to_string()),
            game_nickname: Some("SecretB".to_string()),
            game_server: None,
            tier: "VIP".to_string(),
            matches_total: Some(1),
            priority_score: Some(100),
            notes: Some("rahasia-b".to_string()),
        },
    )
    .await
    .unwrap();

    // Login sebagai streamer A
    let login_a = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/auth/login")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    json!({
                        "account_type": "streamer",
                        "username": streamer_a.username,
                        "password": "pass1234"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let token_a = json_body(login_a).await["token"]
        .as_str()
        .unwrap()
        .to_string();

    let idor_batch = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/sessions/{}/matches/start", session_a.id))
                .header("Content-Type", "application/json")
                .header("Authorization", format!("Bearer {}", token_a))
                .body(Body::from(json!({ "entry_ids": [entry_b.id] }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(idor_batch.status(), StatusCode::FORBIDDEN);

    // 3. Cek GET /api/v1/streamer/integrations tidak membocorkan plaintext secret
    let integ_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/streamer/integrations")
                .header("Authorization", format!("Bearer {}", token_a))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(integ_res.status(), StatusCode::OK);
    let integ_text = String::from_utf8(
        integ_res
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    assert!(!integ_text.contains("test-saweria-key"));
    assert!(integ_text.contains("••••••••"));

    // 4. Cek public queue & WS public channel tidak mengandung game_id_snapshot atau claim_code
    let mut public_rx = state
        .ws_hub
        .subscribe_topic(&WsHub::public_topic(&streamer_b_id))
        .await;
    QueueService::broadcast_snapshot(&state.pool, &state.ws_hub, &sess_b_id)
        .await
        .unwrap();
    let ws_frame = public_rx.recv().await.unwrap();
    assert!(!ws_frame.contains("999999"));
    assert!(!ws_frame.contains("claim_code"));
    assert!(!ws_frame.contains("rahasia-b"));

    let pub_res = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/v1/public/streamers/tenant-b/queue")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(pub_res.status(), StatusCode::OK);
    let pub_json = json_body(pub_res).await;
    assert_eq!(pub_json["streamer_slug"], "tenant-b");
    assert_eq!(pub_json["queued"][0]["display_name"], "PlayerB");
    assert!(pub_json["queued"][0].get("game_id_snapshot").is_none());
    assert!(pub_json["queued"][0].get("claim_code").is_none());
}
