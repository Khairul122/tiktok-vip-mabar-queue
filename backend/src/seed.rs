use chrono::Utc;
use sqlx::SqlitePool;

use crate::api::auth::hash_password;
use crate::domain::models::{Moderator, StreamSession, Streamer, VipPackage};
use crate::error::AppResult;
use crate::repository::package_repo::PackageRepo;
use crate::repository::session_repo::SessionRepo;

pub const DEMO_STREAMER_USERNAME: &str = "demo_streamer";
pub const DEMO_STREAMER_SLUG: &str = "demo-mabar";
pub const DEMO_MOD_USERNAME: &str = "demo_mod";
pub const DEMO_PASSWORD: &str = "demo1234";
pub const DEMO_OVERLAY_TOKEN: &str = "demo-overlay-token";
pub const DEMO_WEBHOOK_KEY: &str = "demo-webhook-key";
pub const DEMO_SESSION_CODE: &str = "demo-s1";

/// Idempotent startup seed for local development & demo.
/// Safe to run repeatedly; never overwrites existing streamer, moderator, packages, or sessions.
pub async fn seed_demo_data(pool: &SqlitePool) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();

    let streamer = match SessionRepo::find_streamer_by_username(pool, DEMO_STREAMER_USERNAME).await?
    {
        Some(existing) => existing,
        None => {
            let s = Streamer {
                id: uuid::Uuid::new_v4().to_string(),
                username: DEMO_STREAMER_USERNAME.to_string(),
                slug: DEMO_STREAMER_SLUG.to_string(),
                display_name: "Demo Streamer".to_string(),
                tiktok_unique_id: "@demo_streamer".to_string(),
                password_hash: hash_password(DEMO_PASSWORD)?,
                token_version: 1,
                overlay_token: DEMO_OVERLAY_TOKEN.to_string(),
                webhook_key: DEMO_WEBHOOK_KEY.to_string(),
                is_active: 1,
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            let mut tx = pool.begin().await?;
            SessionRepo::insert_streamer_tx(&mut tx, &s, &now).await?;
            tx.commit().await?;

            tracing::info!(
                username = DEMO_STREAMER_USERNAME,
                slug = DEMO_STREAMER_SLUG,
                "seeded demo streamer account"
            );
            s
        }
    };

    if SessionRepo::find_moderator_by_streamer_and_username(
        pool,
        &streamer.id,
        DEMO_MOD_USERNAME,
    )
    .await?
    .is_none()
    {
        let mod_row = Moderator {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: streamer.id.clone(),
            username: DEMO_MOD_USERNAME.to_string(),
            display_name: "Demo Moderator".to_string(),
            password_hash: hash_password(DEMO_PASSWORD)?,
            token_version: 1,
            is_active: 1,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        SessionRepo::create_moderator(pool, &mod_row).await?;
        tracing::info!(username = DEMO_MOD_USERNAME, "seeded demo moderator account");
    }

    let existing_pkgs = PackageRepo::list_by_streamer(pool, &streamer.id).await?;
    if existing_pkgs.is_empty() {
        let sample_packages = [
            ("tiktok_gift", "Rose", 1, "VIP Rose (1 Match)", 100, 1),
            (
                "tiktok_gift",
                "TikTok Universe",
                44999,
                "VIP TikTok Universe (5 Match)",
                500,
                5,
            ),
            (
                "saweria",
                "saweria_donation",
                10000,
                "VIP Saweria >= Rp10.000 (1 Match)",
                150,
                1,
            ),
        ];

        for (source_type, trigger_key, min_amount, label, tier_weight, matches_granted) in
            sample_packages
        {
            let pkg = VipPackage {
                id: uuid::Uuid::new_v4().to_string(),
                streamer_id: streamer.id.clone(),
                source_type: source_type.to_string(),
                trigger_key: trigger_key.to_string(),
                min_amount,
                label: label.to_string(),
                tier_weight,
                matches_granted,
                is_active: 1,
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            PackageRepo::create(pool, &pkg).await?;
        }
        tracing::info!(streamer_id = %streamer.id, "seeded demo VIP packages");
    }

    if SessionRepo::find_active_session_for_streamer(pool, &streamer.id)
        .await?
        .is_none()
        && SessionRepo::find_session_by_code(pool, DEMO_SESSION_CODE)
            .await?
            .is_none()
    {
        let session = StreamSession {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: streamer.id.clone(),
            session_code: DEMO_SESSION_CODE.to_string(),
            title: "Mabar VIP Demo".to_string(),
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
            updated_at: now,
        };
        SessionRepo::create_session(pool, &session).await?;
        tracing::info!(code = DEMO_SESSION_CODE, "seeded demo LIVE session");
    }

    Ok(())
}
