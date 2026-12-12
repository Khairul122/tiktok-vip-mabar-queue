use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::Deserialize;
use sha2::Sha256;

use crate::domain::events::{LiveEventKind, LiveSource, NormalizedLiveEvent};
use crate::error::{AppError, AppResult};

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Deserialize)]
pub struct SaweriaWebhookPayload {
    pub version: String,
    pub id: String,
    pub amount_raw: i64,
    #[serde(default)]
    pub cut_amount: Option<i64>,
    pub donator_name: String,
    pub donator_email: String,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
}

/// Verify `Saweria-Callback-Signature` in constant time:
/// `HMAC-SHA256(stream_key, version + id + amount_raw.to_string() + donator_name + donator_email)`
pub fn verify_saweria_signature(
    stream_key: &str,
    payload: &SaweriaWebhookPayload,
    signature_hex: &str,
) -> AppResult<()> {
    let decoded_sig = hex::decode(signature_hex.trim())
        .map_err(|_| AppError::Unauthorized("Invalid Saweria signature hex".into()))?;

    let message = format!(
        "{}{}{}{}{}",
        payload.version,
        payload.id,
        payload.amount_raw,
        payload.donator_name,
        payload.donator_email
    );

    let mut mac = HmacSha256::new_from_slice(stream_key.as_bytes())
        .map_err(|_| AppError::Internal("Invalid HMAC key".into()))?;
    mac.update(message.as_bytes());
    mac.verify_slice(&decoded_sig)
        .map_err(|_| AppError::Unauthorized("Saweria signature mismatch".into()))
}

pub fn normalize_saweria_event(
    streamer_id: &str,
    payload: SaweriaWebhookPayload,
    raw_json: String,
) -> NormalizedLiveEvent {
    NormalizedLiveEvent {
        streamer_id: streamer_id.to_string(),
        source: LiveSource::Saweria,
        kind: LiveEventKind::Donation,
        external_tx_id: payload.id.clone(),
        tiktok_user_id: None,
        tiktok_unique_id: None,
        display_name: payload.donator_name,
        item_id: None,
        item_name: Some("saweria_donation".to_string()),
        coin_value: 0,
        amount_idr: payload.amount_raw,
        repeat_count: 1,
        message: payload.message,
        raw_payload_json: raw_json,
        occurred_at: payload
            .created_at
            .unwrap_or_else(|| Utc::now().to_rfc3339()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_saweria_hmac_valid_and_invalid() {
        let key = "saweria-secret-key-123";
        let payload = SaweriaWebhookPayload {
            version: "2022.01".to_string(),
            id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890".to_string(),
            amount_raw: 25000,
            cut_amount: Some(23750),
            donator_name: "Budi".to_string(),
            donator_email: "budi@example.com".to_string(),
            message: Some("12345678(9012) BudiML".to_string()),
            created_at: None,
        };

        let msg = format!(
            "{}{}{}{}{}",
            payload.version, payload.id, payload.amount_raw, payload.donator_name, payload.donator_email
        );
        let mut mac = HmacSha256::new_from_slice(key.as_bytes()).unwrap();
        mac.update(msg.as_bytes());
        let valid_sig = hex::encode(mac.finalize().into_bytes());

        assert!(verify_saweria_signature(key, &payload, &valid_sig).is_ok());
        assert!(verify_saweria_signature(key, &payload, "deadbeef").is_err());
        assert!(verify_saweria_signature("wrong-key", &payload, &valid_sig).is_err());
    }
}
