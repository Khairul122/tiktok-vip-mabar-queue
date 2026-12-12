use chrono::Utc;
use serde::Deserialize;

use crate::domain::events::{LiveEventKind, LiveSource, NormalizedLiveEvent};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Deserialize)]
pub struct TikFinityWebhookPayload {
    pub event_id: Option<String>,
    pub event_type: String, // "gift" | "chat"
    pub user_id: Option<String>,
    pub unique_id: Option<String>,
    pub nickname: Option<String>,
    pub gift_id: Option<String>,
    pub gift_name: Option<String>,
    pub diamond_count: Option<i64>,
    pub repeat_count: Option<i64>,
    pub comment: Option<String>,
}

pub fn verify_tikfinity_secret(expected: &str, provided: Option<&str>) -> AppResult<()> {
    let provided = provided
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Unauthorized("Missing TikFinity secret".into()))?;

    if constant_time_eq(expected.as_bytes(), provided.as_bytes()) {
        Ok(())
    } else {
        Err(AppError::Unauthorized("Invalid TikFinity secret".into()))
    }
}

pub fn normalize_tikfinity_event(
    streamer_id: &str,
    payload: TikFinityWebhookPayload,
    raw_json: String,
) -> NormalizedLiveEvent {
    let kind = if payload.event_type.eq_ignore_ascii_case("chat") {
        LiveEventKind::Chat
    } else {
        LiveEventKind::Gift
    };

    let ext_id = payload
        .event_id
        .unwrap_or_else(|| format!("tf_{}", uuid::Uuid::new_v4()));

    NormalizedLiveEvent {
        streamer_id: streamer_id.to_string(),
        source: LiveSource::Tikfinity,
        kind,
        external_tx_id: ext_id,
        tiktok_user_id: payload.user_id,
        tiktok_unique_id: payload.unique_id.clone(),
        display_name: payload
            .nickname
            .or(payload.unique_id)
            .unwrap_or_else(|| "TikTok User".to_string()),
        item_id: payload.gift_id,
        item_name: payload.gift_name,
        coin_value: payload.diamond_count.unwrap_or(0),
        amount_idr: 0,
        repeat_count: payload.repeat_count.unwrap_or(1).max(1),
        message: payload.comment,
        raw_payload_json: raw_json,
        occurred_at: Utc::now().to_rfc3339(),
    }
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}
