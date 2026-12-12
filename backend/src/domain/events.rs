use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LiveSource {
    TiktokSidecar,
    TiktokNative,
    Tikfinity,
    Saweria,
    SociaBuzz,
}

impl LiveSource {
    pub fn as_source_type(&self) -> &'static str {
        match self {
            Self::TiktokSidecar | Self::TiktokNative => "tiktok_gift",
            Self::Tikfinity => "tikfinity",
            Self::Saweria => "saweria",
            Self::SociaBuzz => "sociabuzz",
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::TiktokSidecar => "tiktok_sidecar",
            Self::TiktokNative => "tiktok_native",
            Self::Tikfinity => "tikfinity",
            Self::Saweria => "saweria",
            Self::SociaBuzz => "sociabuzz",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LiveEventKind {
    Gift,
    Chat,
    Donation,
    Join,
    Status,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NormalizedLiveEvent {
    pub streamer_id: String,
    pub source: LiveSource,
    pub kind: LiveEventKind,
    pub external_tx_id: String,
    pub tiktok_user_id: Option<String>,
    pub tiktok_unique_id: Option<String>,
    pub display_name: String,
    pub item_id: Option<String>,
    pub item_name: Option<String>,
    pub coin_value: i64,
    pub amount_idr: i64,
    pub repeat_count: i64,
    pub message: Option<String>,
    pub raw_payload_json: String,
    pub occurred_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerWsMessage {
    #[serde(rename = "type")]
    pub event_type: String,
    pub session_id: String,
    pub timestamp: String,
    pub payload: serde_json::Value,
}

impl ServerWsMessage {
    pub fn new(
        event_type: impl Into<String>,
        session_id: impl Into<String>,
        payload: serde_json::Value,
    ) -> Self {
        Self {
            event_type: event_type.into(),
            session_id: session_id.into(),
            timestamp: chrono::Utc::now().to_rfc3339(),
            payload,
        }
    }
}
