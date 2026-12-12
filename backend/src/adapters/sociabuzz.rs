use chrono::Utc;
use serde_json::Value;

use crate::adapters::tikfinity::constant_time_eq;
use crate::domain::events::{LiveEventKind, LiveSource, NormalizedLiveEvent};
use crate::error::{AppError, AppResult};

pub fn verify_sociabuzz_token(expected: &str, provided: Option<&str>) -> AppResult<()> {
    let provided = provided
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Unauthorized("Missing SociaBuzz webhook token".into()))?;

    if constant_time_eq(expected.as_bytes(), provided.as_bytes()) {
        Ok(())
    } else {
        Err(AppError::Unauthorized("Invalid SociaBuzz webhook token".into()))
    }
}

/// Flexible SociaBuzz TRIBE webhook parser supporting common field variants.
pub fn normalize_sociabuzz_event(
    streamer_id: &str,
    payload: &Value,
    raw_json: String,
) -> NormalizedLiveEvent {
    let ext_id = payload
        .get("id")
        .or_else(|| payload.get("transaction_id"))
        .and_then(|v| match v {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
        .unwrap_or_else(|| format!("sb_{}", uuid::Uuid::new_v4()));

    let supporter = payload
        .get("supporter")
        .or_else(|| payload.get("supporter_name"))
        .or_else(|| payload.get("donator_name"))
        .and_then(|v| v.as_str())
        .unwrap_or("Supporter")
        .to_string();

    let amount_idr = payload
        .get("amount")
        .or_else(|| payload.get("amount_raw"))
        .or_else(|| payload.get("price"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);

    let message = payload
        .get("message")
        .or_else(|| payload.get("comment"))
        .and_then(|v| v.as_str())
        .map(str::to_string);

    NormalizedLiveEvent {
        streamer_id: streamer_id.to_string(),
        source: LiveSource::SociaBuzz,
        kind: LiveEventKind::Donation,
        external_tx_id: ext_id,
        tiktok_user_id: None,
        tiktok_unique_id: None,
        display_name: supporter,
        item_id: None,
        item_name: Some("sociabuzz_donation".to_string()),
        coin_value: 0,
        amount_idr,
        repeat_count: 1,
        message,
        raw_payload_json: raw_json,
        occurred_at: Utc::now().to_rfc3339(),
    }
}
