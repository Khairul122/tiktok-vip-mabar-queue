use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;

use crate::adapters::saweria::{
    normalize_saweria_event, verify_saweria_signature, SaweriaWebhookPayload,
};
use crate::adapters::sociabuzz::{normalize_sociabuzz_event, verify_sociabuzz_token};
use crate::adapters::tikfinity::{
    normalize_tikfinity_event, verify_tikfinity_secret, TikFinityWebhookPayload,
};
use crate::crypto::decrypt_secret;
use crate::domain::events::NormalizedLiveEvent;
use crate::domain::models::DesiredRoom;
use crate::error::{AppError, AppResult};
use crate::repository::queue_repo::QueueRepo;
use crate::repository::session_repo::SessionRepo;
use crate::services::ingest_service::{IngestOutcome, IngestService};
use crate::AppState;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Deserialize)]
pub struct SecretQuery {
    pub secret: Option<String>,
    pub token: Option<String>,
    pub dry_run: Option<String>,
}

fn verify_internal_hmac(secret: &str, headers: &HeaderMap, message: &[u8]) -> AppResult<()> {
    let ts_str = headers
        .get("X-Ingest-Timestamp")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::Unauthorized("Missing X-Ingest-Timestamp".into()))?;
    let sig_hex = headers
        .get("X-Ingest-Signature")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::Unauthorized("Missing X-Ingest-Signature".into()))?;

    let ts: i64 = ts_str
        .trim()
        .parse()
        .map_err(|_| AppError::Unauthorized("Invalid X-Ingest-Timestamp".into()))?;
    let now_ts = Utc::now().timestamp();
    if (now_ts - ts).abs() > 60 {
        return Err(AppError::Unauthorized("Ingest timestamp expired".into()));
    }

    let decoded_sig = hex::decode(sig_hex.trim())
        .map_err(|_| AppError::Unauthorized("Invalid ingest signature hex".into()))?;

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|_| AppError::Internal("Invalid ingest HMAC key".into()))?;
    mac.update(ts_str.trim().as_bytes());
    mac.update(b".");
    mac.update(message);
    mac.verify_slice(&decoded_sig)
        .map_err(|_| AppError::Unauthorized("Ingest signature mismatch".into()))?;

    Ok(())
}

pub async fn internal_desired_rooms_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> AppResult<Json<Vec<DesiredRoom>>> {
    verify_internal_hmac(
        &state.config.ingest_hmac_secret,
        &headers,
        b"GET:/internal/v1/ingestor/desired-rooms",
    )?;
    let rooms = SessionRepo::list_desired_ingestor_rooms(&state.pool).await?;
    Ok(Json(rooms))
}

pub async fn internal_tiktok_ingest_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> AppResult<Json<IngestOutcome>> {
    verify_internal_hmac(&state.config.ingest_hmac_secret, &headers, &body)?;

    let event: NormalizedLiveEvent = serde_json::from_slice(&body)
        .map_err(|e| AppError::BadRequest(format!("Invalid NormalizedLiveEvent JSON: {}", e)))?;

    let outcome =
        IngestService::process_event(&state.pool, &state.ws_hub, &state.moderation, event).await?;

    Ok(Json(outcome))
}

pub async fn internal_tiktok_batch_ingest_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> AppResult<Json<Vec<IngestOutcome>>> {
    verify_internal_hmac(&state.config.ingest_hmac_secret, &headers, &body)?;

    let events: Vec<NormalizedLiveEvent> = serde_json::from_slice(&body)
        .map_err(|e| AppError::BadRequest(format!("Invalid NormalizedLiveEvent[] JSON: {}", e)))?;
    if events.len() > 50 {
        return Err(AppError::BadRequest(
            "Batch ingest maksimal 50 event per permintaan".into(),
        ));
    }

    let mut outcomes = Vec::with_capacity(events.len());
    for event in events {
        let res =
            IngestService::process_event(&state.pool, &state.ws_hub, &state.moderation, event)
                .await?;
        outcomes.push(res);
    }

    Ok(Json(outcomes))
}

pub async fn saweria_webhook_handler(
    Path(webhook_key): Path<String>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> AppResult<Json<IngestOutcome>> {
    let streamer = SessionRepo::find_streamer_by_webhook_key(&state.pool, &webhook_key)
        .await?
        .ok_or_else(|| AppError::NotFound("Webhook endpoint not found".into()))?;

    let integ = SessionRepo::get_integration(&state.pool, &streamer.id)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Saweria stream key not configured".into()))?;

    let enc_key = integ
        .saweria_stream_key_enc
        .as_deref()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Unauthorized("Saweria stream key not configured".into()))?;

    let stream_key = decrypt_secret(&state.config.master_encryption_key, enc_key)?;

    let sig = headers
        .get("Saweria-Callback-Signature")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::Unauthorized("Missing Saweria-Callback-Signature".into()))?;

    let raw_json = String::from_utf8_lossy(&body).to_string();
    let payload: SaweriaWebhookPayload = serde_json::from_slice(&body)
        .map_err(|e| AppError::BadRequest(format!("Invalid Saweria payload: {}", e)))?;

    verify_saweria_signature(&stream_key, &payload, sig)?;

    let event = normalize_saweria_event(&streamer.id, payload, raw_json);
    let outcome =
        IngestService::process_event(&state.pool, &state.ws_hub, &state.moderation, event).await?;

    Ok(Json(outcome))
}

pub async fn tikfinity_webhook_handler(
    Path(webhook_key): Path<String>,
    Query(query): Query<SecretQuery>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> AppResult<Json<IngestOutcome>> {
    let streamer = SessionRepo::find_streamer_by_webhook_key(&state.pool, &webhook_key)
        .await?
        .ok_or_else(|| AppError::NotFound("Webhook endpoint not found".into()))?;

    let integ = SessionRepo::get_integration(&state.pool, &streamer.id)
        .await?
        .ok_or_else(|| AppError::Unauthorized("TikFinity secret not configured".into()))?;

    let enc_secret = integ
        .tikfinity_secret_enc
        .as_deref()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Unauthorized("TikFinity secret not configured".into()))?;

    let expected_secret = decrypt_secret(&state.config.master_encryption_key, enc_secret)?;

    let provided = headers
        .get("X-TikFinity-Secret")
        .and_then(|v| v.to_str().ok())
        .or(query.secret.as_deref());

    verify_tikfinity_secret(&expected_secret, provided)?;

    let raw_json = String::from_utf8_lossy(&body).to_string();
    let payload: TikFinityWebhookPayload = serde_json::from_slice(&body)
        .map_err(|e| AppError::BadRequest(format!("Invalid TikFinity payload: {}", e)))?;

    let event = normalize_tikfinity_event(&streamer.id, payload, raw_json);
    let outcome =
        IngestService::process_event(&state.pool, &state.ws_hub, &state.moderation, event).await?;

    Ok(Json(outcome))
}

pub async fn sociabuzz_webhook_handler(
    Path(webhook_key): Path<String>,
    Query(query): Query<SecretQuery>,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> AppResult<Json<serde_json::Value>> {
    let streamer = SessionRepo::find_streamer_by_webhook_key(&state.pool, &webhook_key)
        .await?
        .ok_or_else(|| AppError::NotFound("Webhook endpoint not found".into()))?;

    let integ = SessionRepo::get_integration(&state.pool, &streamer.id)
        .await?
        .ok_or_else(|| AppError::Unauthorized("SociaBuzz token not configured".into()))?;

    let enc_token = integ
        .sociabuzz_token_enc
        .as_deref()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Unauthorized("SociaBuzz token not configured".into()))?;

    let expected_token = decrypt_secret(&state.config.master_encryption_key, enc_token)?;

    let provided = headers
        .get("X-Webhook-Token")
        .or_else(|| headers.get("Webhook-Token"))
        .and_then(|v| v.to_str().ok())
        .or(query.token.as_deref());

    verify_sociabuzz_token(&expected_token, provided)?;

    let raw_json = String::from_utf8_lossy(&body).to_string();
    let payload: serde_json::Value = serde_json::from_slice(&body)
        .map_err(|e| AppError::BadRequest(format!("Invalid SociaBuzz JSON: {}", e)))?;

    if query.dry_run.as_deref() == Some("1") || query.dry_run.as_deref() == Some("true") {
        let now = Utc::now().to_rfc3339();
        let _ = QueueRepo::insert_raw_ingestion_event(
            &state.pool,
            &streamer.id,
            "sociabuzz_dry_run",
            None,
            &raw_json,
            "IGNORED",
            Some("dry_run"),
            &now,
        )
        .await?;
        return Ok(Json(serde_json::json!({
            "outcome": "dry_run_logged",
            "payload": payload
        })));
    }

    let event = normalize_sociabuzz_event(&streamer.id, &payload, raw_json);
    let outcome =
        IngestService::process_event(&state.pool, &state.ws_hub, &state.moderation, event).await?;

    Ok(Json(serde_json::to_value(outcome).unwrap_or_default()))
}
