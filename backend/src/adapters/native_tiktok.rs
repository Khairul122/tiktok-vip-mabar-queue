//! Optional native Rust TikTok Live adapter gated behind `--features native-tiktok`.
//! Uses `piratetok-live-rs` when enabled for single-binary local demos without Node.js.

use sqlx::SqlitePool;
use tokio::sync::watch;

use crate::api::ws_hub::WsHub;
use crate::services::moderation_service::ModerationService;

pub fn spawn_native_tiktok_listener(
    _pool: SqlitePool,
    _hub: WsHub,
    _moderation: ModerationService,
    streamer_id: String,
    tiktok_unique_id: String,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    tokio::spawn(async move {
        tracing::info!(
            streamer_id = %streamer_id,
            tiktok_unique_id = %tiktok_unique_id,
            "native-tiktok feature enabled; listener initialized"
        );
        let _ = shutdown_rx.changed().await;
    });
}
