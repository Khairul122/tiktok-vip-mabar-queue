use axum::{
    extract::{Path, State},
    Json,
};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::api::auth::{
    hash_password, normalize_tiktok_handle, validate_slug, validate_username, AuthUser,
    StreamerUser,
};
use crate::crypto::{decrypt_secret, encrypt_secret, generate_url_safe_token, mask_secret};
use crate::domain::models::{Moderator, RawIngestionEventView, StreamerIntegration};
use crate::error::{AppError, AppResult};
use crate::repository::session_repo::SessionRepo;
use crate::AppState;

type HmacSha256 = Hmac<Sha256>;

// ── Profile & Token Rotation ──────────────────────────────────────────────────

#[derive(Debug, Serialize)]
pub struct StreamerProfileResponse {
    pub id: String,
    pub username: String,
    pub slug: String,
    pub display_name: String,
    pub tiktok_unique_id: String,
    pub overlay_token: String,
    pub webhook_key: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateProfileRequest {
    pub display_name: Option<String>,
    pub slug: Option<String>,
    pub tiktok_unique_id: Option<String>,
}

pub async fn get_profile_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
) -> AppResult<Json<StreamerProfileResponse>> {
    let s = SessionRepo::find_streamer_by_id(&state.pool, &claims.streamer_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Streamer not found".into()))?;
    Ok(Json(StreamerProfileResponse {
        id: s.id,
        username: s.username,
        slug: s.slug,
        display_name: s.display_name,
        tiktok_unique_id: s.tiktok_unique_id,
        overlay_token: s.overlay_token,
        webhook_key: s.webhook_key,
    }))
}

pub async fn update_profile_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
    Json(req): Json<UpdateProfileRequest>,
) -> AppResult<Json<StreamerProfileResponse>> {
    let current = SessionRepo::find_streamer_by_id(&state.pool, &claims.streamer_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Streamer not found".into()))?;

    let display_name = match req.display_name {
        Some(v) => {
            let t = v.trim().to_string();
            if t.is_empty() {
                return Err(AppError::BadRequest("Display name tidak boleh kosong".into()));
            }
            t
        }
        None => current.display_name.clone(),
    };

    let slug = match req.slug {
        Some(v) => validate_slug(&v)?,
        None => current.slug.clone(),
    };

    let tiktok_unique_id = match req.tiktok_unique_id {
        Some(v) => normalize_tiktok_handle(&v)?,
        None => current.tiktok_unique_id.clone(),
    };

    let handle_changed = tiktok_unique_id != current.tiktok_unique_id;
    let now = Utc::now().to_rfc3339();

    SessionRepo::update_streamer_profile(
        &state.pool,
        &claims.streamer_id,
        &display_name,
        &slug,
        &tiktok_unique_id,
        &now,
    )
    .await?;

    if handle_changed {
        if let Some(integ) = SessionRepo::get_integration(&state.pool, &claims.streamer_id).await?
        {
            if integ.tiktok_ingestor_enabled != 0 {
                let _ = call_ingestor_control(
                    &state,
                    "/control/v1/rooms/start",
                    serde_json::json!({
                        "streamer_id": claims.streamer_id,
                        "tiktok_unique_id": tiktok_unique_id,
                    }),
                )
                .await;
            }
        }
    }

    get_profile_handler(StreamerUser(claims), State(state)).await
}

pub async fn rotate_overlay_token_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let new_token = generate_url_safe_token(24);
    let now = Utc::now().to_rfc3339();
    SessionRepo::rotate_overlay_token(&state.pool, &claims.streamer_id, &new_token, &now).await?;
    Ok(Json(serde_json::json!({ "overlay_token": new_token })))
}

pub async fn rotate_webhook_key_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let new_key = generate_url_safe_token(24);
    let now = Utc::now().to_rfc3339();
    SessionRepo::rotate_webhook_key(&state.pool, &claims.streamer_id, &new_key, &now).await?;
    Ok(Json(serde_json::json!({ "webhook_key": new_key })))
}

// ── Integrations (Encrypted at-rest, Masked in Response) ──────────────────────

#[derive(Debug, Serialize)]
pub struct SecretStatus {
    pub configured: bool,
    pub masked_preview: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct IntegrationsResponse {
    pub webhook_key: String,
    pub tiktok_ingestor_enabled: bool,
    pub tiktok_euler_override: bool,
    pub ingestor_status: String,
    pub ingestor_last_error: Option<String>,
    pub ingestor_last_heartbeat_at: Option<String>,
    pub saweria: SecretStatus,
    pub tikfinity: SecretStatus,
    pub sociabuzz: SecretStatus,
}

#[derive(Debug, Deserialize)]
pub struct UpdateIntegrationsRequest {
    pub tiktok_ingestor_enabled: Option<bool>,
    pub tiktok_euler_override: Option<bool>,
    pub saweria_stream_key: Option<String>,
    pub tikfinity_secret: Option<String>,
    pub sociabuzz_token: Option<String>,
}

fn build_secret_status(key: &[u8; 32], enc_opt: Option<&str>) -> SecretStatus {
    match enc_opt {
        Some(enc) if !enc.trim().is_empty() => match decrypt_secret(key, enc) {
            Ok(plain) => SecretStatus {
                configured: true,
                masked_preview: Some(mask_secret(&plain)),
            },
            Err(_) => SecretStatus {
                configured: true,
                masked_preview: Some("••••••••".to_string()),
            },
        },
        _ => SecretStatus {
            configured: false,
            masked_preview: None,
        },
    }
}

pub async fn get_integrations_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
) -> AppResult<Json<IntegrationsResponse>> {
    let streamer = SessionRepo::find_streamer_by_id(&state.pool, &claims.streamer_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Streamer not found".into()))?;
    let integ = SessionRepo::get_integration(&state.pool, &claims.streamer_id)
        .await?
        .unwrap_or(StreamerIntegration {
            streamer_id: claims.streamer_id.clone(),
            tiktok_ingestor_enabled: 0,
            tiktok_euler_override: 0,
            saweria_stream_key_enc: None,
            tikfinity_secret_enc: None,
            sociabuzz_token_enc: None,
            ingestor_status: "STOPPED".to_string(),
            ingestor_last_error: None,
            ingestor_last_heartbeat_at: None,
            updated_at: Utc::now().to_rfc3339(),
        });

    let key = &state.config.master_encryption_key;
    Ok(Json(IntegrationsResponse {
        webhook_key: streamer.webhook_key,
        tiktok_ingestor_enabled: integ.tiktok_ingestor_enabled != 0,
        tiktok_euler_override: integ.tiktok_euler_override != 0,
        ingestor_status: integ.ingestor_status,
        ingestor_last_error: integ.ingestor_last_error,
        ingestor_last_heartbeat_at: integ.ingestor_last_heartbeat_at,
        saweria: build_secret_status(key, integ.saweria_stream_key_enc.as_deref()),
        tikfinity: build_secret_status(key, integ.tikfinity_secret_enc.as_deref()),
        sociabuzz: build_secret_status(key, integ.sociabuzz_token_enc.as_deref()),
    }))
}

pub async fn update_integrations_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
    Json(req): Json<UpdateIntegrationsRequest>,
) -> AppResult<Json<IntegrationsResponse>> {
    let mut integ = SessionRepo::get_integration(&state.pool, &claims.streamer_id)
        .await?
        .unwrap_or(StreamerIntegration {
            streamer_id: claims.streamer_id.clone(),
            tiktok_ingestor_enabled: 0,
            tiktok_euler_override: 0,
            saweria_stream_key_enc: None,
            tikfinity_secret_enc: None,
            sociabuzz_token_enc: None,
            ingestor_status: "STOPPED".to_string(),
            ingestor_last_error: None,
            ingestor_last_heartbeat_at: None,
            updated_at: Utc::now().to_rfc3339(),
        });

    if let Some(v) = req.tiktok_ingestor_enabled {
        integ.tiktok_ingestor_enabled = if v { 1 } else { 0 };
    }
    if let Some(v) = req.tiktok_euler_override {
        integ.tiktok_euler_override = if v { 1 } else { 0 };
    }

    let key = &state.config.master_encryption_key;
    if let Some(v) = req.saweria_stream_key {
        let trimmed = v.trim();
        integ.saweria_stream_key_enc = if trimmed.is_empty() {
            None
        } else {
            Some(encrypt_secret(key, trimmed)?)
        };
    }
    if let Some(v) = req.tikfinity_secret {
        let trimmed = v.trim();
        integ.tikfinity_secret_enc = if trimmed.is_empty() {
            None
        } else {
            Some(encrypt_secret(key, trimmed)?)
        };
    }
    if let Some(v) = req.sociabuzz_token {
        let trimmed = v.trim();
        integ.sociabuzz_token_enc = if trimmed.is_empty() {
            None
        } else {
            Some(encrypt_secret(key, trimmed)?)
        };
    }

    integ.updated_at = Utc::now().to_rfc3339();
    SessionRepo::upsert_integration(&state.pool, &integ).await?;

    get_integrations_handler(StreamerUser(claims), State(state)).await
}

// ── Ingestor Control & Logs (TenantMember) ───────────────────────────────────

pub async fn start_ingestor_handler(
    AuthUser(claims): AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let streamer = SessionRepo::find_streamer_by_id(&state.pool, &claims.streamer_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Streamer not found".into()))?;
    let now = Utc::now().to_rfc3339();

    SessionRepo::set_ingestor_enabled(
        &state.pool,
        &claims.streamer_id,
        true,
        "CONNECTING",
        None,
        &now,
    )
    .await?;

    let control_res = call_ingestor_control(
        &state,
        "/control/v1/rooms/start",
        serde_json::json!({
            "streamer_id": streamer.id,
            "tiktok_unique_id": streamer.tiktok_unique_id,
        }),
    )
    .await;

    if let Err(err_msg) = control_res {
        let _ = SessionRepo::set_ingestor_enabled(
            &state.pool,
            &claims.streamer_id,
            true,
            "DEGRADED",
            Some(&err_msg),
            &Utc::now().to_rfc3339(),
        )
        .await;
        return Ok(Json(serde_json::json!({
            "status": "DEGRADED",
            "warning": err_msg,
        })));
    }

    Ok(Json(serde_json::json!({
        "status": "CONNECTING",
        "tiktok_unique_id": streamer.tiktok_unique_id,
    })))
}

pub async fn stop_ingestor_handler(
    AuthUser(claims): AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let now = Utc::now().to_rfc3339();
    SessionRepo::set_ingestor_enabled(&state.pool, &claims.streamer_id, false, "STOPPED", None, &now)
        .await?;

    let _ = call_ingestor_control(
        &state,
        "/control/v1/rooms/stop",
        serde_json::json!({
            "streamer_id": claims.streamer_id,
        }),
    )
    .await;

    Ok(Json(serde_json::json!({ "status": "STOPPED" })))
}

pub async fn list_ingestion_logs_handler(
    AuthUser(claims): AuthUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<RawIngestionEventView>>> {
    let logs = SessionRepo::list_ingestion_logs(&state.pool, &claims.streamer_id, 50).await?;
    Ok(Json(logs))
}

async fn call_ingestor_control(
    state: &AppState,
    path: &str,
    payload: serde_json::Value,
) -> Result<(), String> {
    let url = format!("{}{}", state.config.ingestor_control_url, path);
    let body = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    let ts = Utc::now().timestamp().to_string();

    let mut mac = HmacSha256::new_from_slice(state.config.ingest_hmac_secret.as_bytes())
        .map_err(|e| e.to_string())?;
    mac.update(ts.as_bytes());
    mac.update(b".");
    mac.update(body.as_bytes());
    let sig_hex = hex::encode(mac.finalize().into_bytes());

    let res = state
        .http_client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("X-Ingest-Timestamp", ts)
        .header("X-Ingest-Signature", sig_hex)
        .body(body)
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await
        .map_err(|e| format!("Ingestor sidecar tidak terjangkau: {e}"))?;

    if !res.status().is_success() {
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        return Err(format!("Ingestor HTTP {status}: {text}"));
    }
    Ok(())
}

// ── Moderator CRUD (StreamerOnly) ─────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct CreateModeratorRequest {
    pub username: String,
    pub display_name: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateModeratorRequest {
    pub display_name: Option<String>,
    pub password: Option<String>,
    pub is_active: Option<bool>,
}

pub async fn list_moderators_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
) -> AppResult<Json<Vec<Moderator>>> {
    let mods = SessionRepo::list_moderators_by_streamer(&state.pool, &claims.streamer_id).await?;
    Ok(Json(mods))
}

pub async fn create_moderator_handler(
    StreamerUser(claims): StreamerUser,
    State(state): State<AppState>,
    Json(req): Json<CreateModeratorRequest>,
) -> AppResult<Json<Moderator>> {
    let username = validate_username(&req.username)?;
    let display_name = req.display_name.trim().to_string();
    if display_name.is_empty() {
        return Err(AppError::BadRequest("Display name tidak boleh kosong".into()));
    }
    if req.password.len() < 8 {
        return Err(AppError::BadRequest(
            "Password moderator minimal 8 karakter".into(),
        ));
    }

    let now = Utc::now().to_rfc3339();
    let moderator = Moderator {
        id: uuid::Uuid::new_v4().to_string(),
        streamer_id: claims.streamer_id,
        username,
        display_name,
        password_hash: hash_password(&req.password)?,
        token_version: 1,
        is_active: 1,
        created_at: now.clone(),
        updated_at: now,
    };

    SessionRepo::create_moderator(&state.pool, &moderator).await?;
    Ok(Json(moderator))
}

pub async fn update_moderator_handler(
    StreamerUser(claims): StreamerUser,
    Path(mod_id): Path<String>,
    State(state): State<AppState>,
    Json(req): Json<UpdateModeratorRequest>,
) -> AppResult<Json<Moderator>> {
    let mut moderator = SessionRepo::find_moderator_by_id(&state.pool, &claims.streamer_id, &mod_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Moderator not found".into()))?;

    let mut bump_tv = false;

    if let Some(dn) = req.display_name {
        let t = dn.trim().to_string();
        if !t.is_empty() {
            moderator.display_name = t;
        }
    }
    if let Some(pw) = req.password {
        if pw.len() < 8 {
            return Err(AppError::BadRequest(
                "Password moderator minimal 8 karakter".into(),
            ));
        }
        moderator.password_hash = hash_password(&pw)?;
        bump_tv = true;
    }
    if let Some(active) = req.is_active {
        let new_val = if active { 1 } else { 0 };
        if new_val != moderator.is_active {
            moderator.is_active = new_val;
            bump_tv = true;
        }
    }
    if bump_tv {
        moderator.token_version += 1;
    }
    moderator.updated_at = Utc::now().to_rfc3339();

    SessionRepo::update_moderator(&state.pool, &moderator).await?;
    Ok(Json(moderator))
}

pub async fn delete_moderator_handler(
    StreamerUser(claims): StreamerUser,
    Path(mod_id): Path<String>,
    State(state): State<AppState>,
) -> AppResult<Json<serde_json::Value>> {
    let affected = SessionRepo::delete_moderator(&state.pool, &claims.streamer_id, &mod_id).await?;
    if affected == 0 {
        return Err(AppError::NotFound("Moderator not found".into()));
    }
    Ok(Json(serde_json::json!({ "deleted": true, "id": mod_id })))
}
