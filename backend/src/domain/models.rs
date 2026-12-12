use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SessionStatus {
    Draft,
    Live,
    Paused,
    Ended,
}

impl SessionStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Draft => "DRAFT",
            Self::Live => "LIVE",
            Self::Paused => "PAUSED",
            Self::Ended => "ENDED",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum QueueTier {
    Vip,
    Regular,
}

impl QueueTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Vip => "VIP",
            Self::Regular => "REGULAR",
        }
    }

    pub fn from_db(s: &str) -> Self {
        if s.eq_ignore_ascii_case("VIP") {
            Self::Vip
        } else {
            Self::Regular
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum QueueStatus {
    WaitingClaim,
    Queued,
    Called,
    InMatch,
    OnHold,
    Skipped,
    Completed,
    Cancelled,
}

impl QueueStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::WaitingClaim => "WAITING_CLAIM",
            Self::Queued => "QUEUED",
            Self::Called => "CALLED",
            Self::InMatch => "IN_MATCH",
            Self::OnHold => "ON_HOLD",
            Self::Skipped => "SKIPPED",
            Self::Completed => "COMPLETED",
            Self::Cancelled => "CANCELLED",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchRequeueMode {
    Consecutive,
    RequeueTail,
}

impl MatchRequeueMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Consecutive => "consecutive",
            Self::RequeueTail => "requeue_tail",
        }
    }

    pub fn from_db(s: &str) -> Self {
        if s == "consecutive" {
            Self::Consecutive
        } else {
            Self::RequeueTail
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Streamer {
    pub id: String,
    pub username: String,
    pub slug: String,
    pub display_name: String,
    pub tiktok_unique_id: String,
    #[serde(skip_serializing)]
    pub password_hash: String,
    pub token_version: i64,
    pub overlay_token: String,
    pub webhook_key: String,
    pub is_active: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct StreamerIntegration {
    pub streamer_id: String,
    pub tiktok_ingestor_enabled: i64,
    pub tiktok_euler_override: i64,
    #[serde(skip_serializing)]
    pub saweria_stream_key_enc: Option<String>,
    #[serde(skip_serializing)]
    pub tikfinity_secret_enc: Option<String>,
    #[serde(skip_serializing)]
    pub sociabuzz_token_enc: Option<String>,
    pub ingestor_status: String,
    pub ingestor_last_error: Option<String>,
    pub ingestor_last_heartbeat_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Moderator {
    pub id: String,
    pub streamer_id: String,
    pub username: String,
    pub display_name: String,
    #[serde(skip_serializing)]
    pub password_hash: String,
    pub token_version: i64,
    pub is_active: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct VipPackage {
    pub id: String,
    pub streamer_id: String,
    pub source_type: String,
    pub trigger_key: String,
    pub min_amount: i64,
    pub label: String,
    pub tier_weight: i64,
    pub matches_granted: i64,
    pub is_active: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct StreamSession {
    pub id: String,
    pub streamer_id: String,
    pub session_code: String,
    pub title: String,
    pub game_name: String,
    pub party_size: i64,
    pub status: String,
    pub regular_queue_open: i64,
    pub max_regular_queue: i64,
    pub vip_to_regular_ratio: i64,
    pub afk_timeout_sec: i64,
    pub max_hold_count: i64,
    pub skip_consumes_match: i64,
    pub match_requeue_mode: String,
    pub carried_from_session_id: Option<String>,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Player {
    pub id: String,
    pub streamer_id: String,
    pub tiktok_user_id: Option<String>,
    pub tiktok_unique_id: Option<String>,
    pub display_name: String,
    pub default_game_id: Option<String>,
    pub default_game_nickname: Option<String>,
    pub default_game_server: Option<String>,
    pub is_banned: i64,
    pub ban_reason: Option<String>,
    pub last_seen_at: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct Entitlement {
    pub id: String,
    pub streamer_id: String,
    pub session_id: String,
    pub player_id: String,
    pub package_id: Option<String>,
    pub source_type: String,
    pub external_tx_id: String,
    pub raw_item_name: Option<String>,
    pub coin_value: i64,
    pub amount_idr: i64,
    pub matches_total: i64,
    pub matches_remaining: i64,
    pub claim_code: String,
    pub claimed_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct QueueEntry {
    pub id: String,
    pub streamer_id: String,
    pub session_id: String,
    pub player_id: String,
    pub entitlement_id: Option<String>,
    pub tier: String,
    pub priority_score: i64,
    pub sort_order: i64,
    pub game_id_snapshot: Option<String>,
    pub game_nickname_snapshot: Option<String>,
    pub game_server_snapshot: Option<String>,
    pub status: String,
    pub hold_count: i64,
    pub called_at: Option<String>,
    pub afk_deadline_at: Option<String>,
    pub matched_at: Option<String>,
    pub completed_at: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct QueueEntryView {
    pub id: String,
    pub streamer_id: String,
    pub session_id: String,
    pub player_id: String,
    pub entitlement_id: Option<String>,
    pub tier: String,
    pub priority_score: i64,
    pub sort_order: i64,
    pub game_id_snapshot: Option<String>,
    pub game_nickname_snapshot: Option<String>,
    pub game_server_snapshot: Option<String>,
    pub status: String,
    pub hold_count: i64,
    pub called_at: Option<String>,
    pub afk_deadline_at: Option<String>,
    pub matched_at: Option<String>,
    pub completed_at: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub tiktok_unique_id: Option<String>,
    pub display_name: String,
    pub matches_total: Option<i64>,
    pub matches_remaining: Option<i64>,
    pub claim_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueSnapshot {
    pub session: StreamSession,
    pub in_match: Vec<QueueEntryView>,
    pub called: Vec<QueueEntryView>,
    pub queued: Vec<QueueEntryView>,
    pub on_hold: Vec<QueueEntryView>,
    pub waiting_claim: Vec<QueueEntryView>,
}

/// DTO Antrian Publik (Sanitized — tidak pernah memuat `game_id_snapshot`, `claim_code`, atau `notes`)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicQueueItem {
    pub position: usize,
    pub tier: String,
    pub display_name: String,
    pub tiktok_unique_id_masked: Option<String>,
    pub game_nickname: Option<String>,
    pub status: String,
    pub matches_remaining: Option<i64>,
    pub afk_deadline_at: Option<String>,
    pub estimated_wait_minutes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicActiveSession {
    pub id: String,
    pub session_code: String,
    pub title: String,
    pub game_name: String,
    pub status: String,
    pub regular_queue_open: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicQueueSnapshot {
    pub streamer_slug: String,
    pub streamer_display_name: String,
    pub active_session: Option<PublicActiveSession>,
    pub in_match: Vec<PublicQueueItem>,
    pub called: Vec<PublicQueueItem>,
    pub queued: Vec<PublicQueueItem>,
    pub waiting_claim_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct RawIngestionEventView {
    pub id: String,
    pub streamer_id: String,
    pub source: String,
    pub external_event_id: Option<String>,
    pub payload_json: String,
    pub processed_status: String,
    pub error_message: Option<String>,
    pub received_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct ProfanityWord {
    pub id: String,
    pub streamer_id: Option<String>,
    pub pattern: String,
    pub is_regex: i64,
    pub action: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct DesiredRoom {
    pub streamer_id: String,
    pub tiktok_unique_id: String,
}
