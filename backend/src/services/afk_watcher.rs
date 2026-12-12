use std::collections::HashSet;
use std::time::Duration;

use chrono::{DateTime, Utc};
use sqlx::{FromRow, SqlitePool};
use tokio::sync::watch;

use crate::api::ws_hub::WsHub;
use crate::domain::events::ServerWsMessage;
use crate::services::moderation_service::ModerationService;
use crate::services::queue_service::RatioTracker;

#[derive(Debug, FromRow)]
struct ExpiredEntryRow {
    pub id: String,
    pub streamer_id: String,
    pub session_id: String,
    pub afk_deadline_at: String,
}

/// Memantau entri `CALLED` yang sudah melewati `afk_deadline_at` dan mengirim
/// `queue.afk_expired` sekali per entri (frontend menghitung countdown lokal).
pub fn spawn_afk_watcher(pool: SqlitePool, hub: WsHub, mut shutdown_rx: watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(2));
        let mut notified: HashSet<(String, String)> = HashSet::new();

        loop {
            tokio::select! {
                _ = interval.tick() => {
                    if let Err(e) = check_expired_deadlines(&pool, &hub, &mut notified).await {
                        tracing::warn!(error = %e, "afk watcher tick failed");
                    }
                }
                _ = shutdown_rx.changed() => {
                    if *shutdown_rx.borrow() {
                        tracing::info!("afk watcher shutting down");
                        break;
                    }
                }
            }
        }
    });
}

async fn check_expired_deadlines(
    pool: &SqlitePool,
    hub: &WsHub,
    notified: &mut HashSet<(String, String)>,
) -> Result<(), sqlx::Error> {
    let rows = sqlx::query_as::<_, ExpiredEntryRow>(
        "SELECT id, streamer_id, session_id, afk_deadline_at
         FROM queue_entries
         WHERE status = 'CALLED' AND afk_deadline_at IS NOT NULL",
    )
    .fetch_all(pool)
    .await?;

    let now = Utc::now();
    let mut still_called = HashSet::with_capacity(rows.len());

    for row in rows {
        let key = (row.id.clone(), row.afk_deadline_at.clone());
        still_called.insert(key.clone());

        if notified.contains(&key) {
            continue;
        }

        if let Ok(deadline) = DateTime::parse_from_rfc3339(&row.afk_deadline_at) {
            if deadline.with_timezone(&Utc) <= now {
                let msg = ServerWsMessage::new(
                    "queue.afk_expired",
                    &row.session_id,
                    serde_json::json!({
                        "entry_id": row.id,
                        "remaining_sec": 0
                    }),
                );
                hub.broadcast_dashboard(&row.session_id, &msg).await;
                hub.broadcast_overlay(&row.streamer_id, &msg).await;
                notified.insert(key);
            }
        }
    }

    // Bersihkan entri yang sudah tidak CALLED
    notified.retain(|k| still_called.contains(k));
    Ok(())
}

/// Janitor periodik setiap 5 menit untuk membersihkan state in-memory agar bebas memory leak.
pub fn spawn_janitor(
    pool: SqlitePool,
    hub: WsHub,
    moderation: ModerationService,
    ratio_tracker: RatioTracker,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(300));
        loop {
            tokio::select! {
                _ = interval.tick() => {
                    let removed_ws = hub.cleanup_unused_channels().await;
                    moderation.cleanup_stale().await;
                    ratio_tracker.cleanup_ended_sessions(&pool).await;
                    if removed_ws > 0 {
                        tracing::debug!(removed_ws, "janitor cleaned unused ws channels");
                    }
                }
                _ = shutdown_rx.changed() => {
                    if *shutdown_rx.borrow() {
                        tracing::info!("janitor shutting down");
                        break;
                    }
                }
            }
        }
    });
}
