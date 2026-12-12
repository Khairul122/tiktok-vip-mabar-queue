use chrono::Utc;
use serde::Serialize;
use sqlx::SqlitePool;

use crate::api::ws_hub::WsHub;
use crate::domain::events::{LiveEventKind, NormalizedLiveEvent, ServerWsMessage};
use crate::domain::models::{Entitlement, QueueEntry, QueueEntryView};
use crate::domain::rules::{extract_game_id_from_message, parse_chat_command};
use crate::error::{AppError, AppResult};
use crate::repository::package_repo::PackageRepo;
use crate::repository::queue_repo::QueueRepo;
use crate::repository::session_repo::SessionRepo;
use crate::services::moderation_service::{ModerationOutcome, ModerationService};
use crate::services::queue_service::{generate_claim_code, QueueService};

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum IngestOutcome {
    VipQueued {
        entry: QueueEntryView,
        claim_code: String,
    },
    Duplicate {
        external_tx_id: String,
    },
    RegularQueued {
        entry: QueueEntryView,
    },
    IdUpdated {
        updated_count: usize,
    },
    Ignored {
        reason: String,
    },
}

pub struct IngestService;

impl IngestService {
    pub async fn process_event(
        pool: &SqlitePool,
        hub: &WsHub,
        moderation: &ModerationService,
        event: NormalizedLiveEvent,
    ) -> AppResult<IngestOutcome> {
        let now = Utc::now().to_rfc3339();
        let raw_id = QueueRepo::insert_raw_ingestion_event(
            pool,
            &event.streamer_id,
            event.source.as_str(),
            Some(&event.external_tx_id),
            &event.raw_payload_json,
            "PROCESSED",
            None,
            &now,
        )
        .await?;

        let result = match event.kind {
            LiveEventKind::Gift | LiveEventKind::Donation => {
                Self::handle_vip_event(pool, hub, moderation, &event).await
            }
            LiveEventKind::Chat => Self::handle_chat_event(pool, hub, moderation, &event).await,
            LiveEventKind::Join => Ok(IngestOutcome::Ignored {
                reason: "Join event logged".into(),
            }),
            LiveEventKind::Status => {
                let raw_status = event
                    .item_name
                    .clone()
                    .unwrap_or_else(|| "CONNECTED".into());
                let mapped_status = match raw_status.as_str() {
                    "INGESTOR_CONNECTED" | "CONNECTED" => "CONNECTED",
                    "INGESTOR_CONNECTING" | "CONNECTING" => "CONNECTING",
                    "INGESTOR_STREAM_ENDED" | "STREAM_ENDED" => "STREAM_ENDED",
                    "INGESTOR_STOPPED" | "STOPPED" => "STOPPED",
                    _ => "DEGRADED",
                };
                let disable = mapped_status == "STREAM_ENDED";
                let err_msg = if mapped_status == "DEGRADED" || mapped_status == "STREAM_ENDED" {
                    event.message.as_deref()
                } else {
                    None
                };

                let _ = SessionRepo::update_ingestor_status_from_event(
                    pool,
                    &event.streamer_id,
                    mapped_status,
                    err_msg,
                    disable,
                    &now,
                )
                .await;

                if let Some(session) =
                    SessionRepo::find_active_session_for_streamer(pool, &event.streamer_id).await?
                {
                    hub.broadcast_dashboard(
                        &session.id,
                        &ServerWsMessage::new(
                            "ingestor.status",
                            &session.id,
                            serde_json::json!({
                                "source": event.source.as_str(),
                                "status": mapped_status,
                                "message": event.message.clone(),
                            }),
                        ),
                    )
                    .await;
                }
                Ok(IngestOutcome::Ignored {
                    reason: format!("Status updated: {mapped_status}"),
                })
            }
        };

        match &result {
            Ok(IngestOutcome::Ignored { reason }) => {
                let _ = QueueRepo::update_raw_ingestion_status(
                    pool,
                    &raw_id,
                    "IGNORED",
                    Some(reason),
                )
                .await;
            }
            Err(e) => {
                let err_str = e.to_string();
                let _ = QueueRepo::update_raw_ingestion_status(
                    pool,
                    &raw_id,
                    "FAILED",
                    Some(&err_str),
                )
                .await;
            }
            _ => {}
        }

        result
    }

    async fn handle_vip_event(
        pool: &SqlitePool,
        hub: &WsHub,
        moderation: &ModerationService,
        event: &NormalizedLiveEvent,
    ) -> AppResult<IngestOutcome> {
        let session = SessionRepo::find_active_session_for_streamer(pool, &event.streamer_id)
            .await?
            .ok_or_else(|| AppError::Conflict("No active stream session for streamer".into()))?;

        let source_type = event.source.as_source_type();
        let amount = if event.amount_idr > 0 {
            event.amount_idr
        } else {
            event.coin_value
        };
        let trigger = event.item_name.as_deref().or(event.item_id.as_deref());

        let pkg = match PackageRepo::match_package(
            pool,
            &event.streamer_id,
            source_type,
            trigger,
            amount,
        )
        .await?
        {
            Some(p) => p,
            None => {
                return Ok(IngestOutcome::Ignored {
                    reason: format!(
                        "No matching VIP package for source={} trigger={:?} amount={}",
                        source_type, trigger, amount
                    ),
                });
            }
        };

        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        // Idempotency check on (streamer_id, source_type, external_tx_id)
        if QueueRepo::find_entitlement_by_external_tx(
            &mut tx,
            &event.streamer_id,
            source_type,
            &event.external_tx_id,
        )
        .await?
        .is_some()
        {
            tx.rollback().await?;
            return Ok(IngestOutcome::Duplicate {
                external_tx_id: event.external_tx_id.clone(),
            });
        }

        let clean_display = match moderation
            .filter_text(pool, &event.streamer_id, &event.display_name)
            .await?
        {
            ModerationOutcome::Clean(s) | ModerationOutcome::Masked(s) => s,
            ModerationOutcome::Blocked(_) => "Penonton".to_string(),
        };

        let player = QueueRepo::find_or_create_player(
            &mut tx,
            &event.streamer_id,
            event.tiktok_user_id.as_deref(),
            event.tiktok_unique_id.as_deref(),
            &clean_display,
            &now,
        )
        .await?;

        if player.is_banned != 0 {
            tx.rollback().await?;
            return Ok(IngestOutcome::Ignored {
                reason: "Player is banned".into(),
            });
        }

        // Try extracting Game ID from donation message, else fall back to saved player default
        let parsed_msg = event
            .message
            .as_deref()
            .and_then(extract_game_id_from_message);

        let (game_id, game_srv, raw_nick) = match parsed_msg {
            Some((gid, srv, nick)) => (Some(gid), srv, nick),
            None => (
                player.default_game_id.clone(),
                player.default_game_server.clone(),
                player.default_game_nickname.clone(),
            ),
        };

        let clean_nick = match raw_nick {
            Some(n) => match moderation.filter_text(pool, &event.streamer_id, &n).await? {
                ModerationOutcome::Clean(s) | ModerationOutcome::Masked(s) => Some(s),
                ModerationOutcome::Blocked(_) => None,
            },
            None => None,
        };

        if let Some(gid) = &game_id {
            QueueRepo::update_player_default_game(
                &mut tx,
                &player.id,
                gid,
                clean_nick.as_deref(),
                game_srv.as_deref(),
            )
            .await?;
        }

        let matches_total = pkg.matches_granted * event.repeat_count.max(1);
        let claim_code = generate_claim_code();
        let status = if game_id.is_some() {
            "QUEUED"
        } else {
            "WAITING_CLAIM"
        };

        let ent = Entitlement {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: event.streamer_id.clone(),
            session_id: session.id.clone(),
            player_id: player.id.clone(),
            package_id: Some(pkg.id.clone()),
            source_type: source_type.to_string(),
            external_tx_id: event.external_tx_id.clone(),
            raw_item_name: event.item_name.clone(),
            coin_value: event.coin_value,
            amount_idr: event.amount_idr,
            matches_total,
            matches_remaining: matches_total,
            claim_code: claim_code.clone(),
            claimed_at: game_id.as_ref().map(|_| now.clone()),
            created_at: now.clone(),
        };
        QueueRepo::insert_entitlement(&mut tx, &ent).await?;

        let sort_order = QueueRepo::next_sort_order(&mut tx, &session.id).await?;
        let clean_notes = match &event.message {
            Some(m) => match moderation.filter_text(pool, &event.streamer_id, m).await? {
                ModerationOutcome::Clean(s) | ModerationOutcome::Masked(s) => Some(s),
                ModerationOutcome::Blocked(_) => Some("[pesan disensor]".to_string()),
            },
            None => None,
        };

        let entry = QueueEntry {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: event.streamer_id.clone(),
            session_id: session.id.clone(),
            player_id: player.id.clone(),
            entitlement_id: Some(ent.id.clone()),
            tier: "VIP".to_string(),
            priority_score: pkg.tier_weight,
            sort_order,
            game_id_snapshot: game_id,
            game_nickname_snapshot: clean_nick,
            game_server_snapshot: game_srv,
            status: status.to_string(),
            hold_count: 0,
            called_at: None,
            afk_deadline_at: None,
            matched_at: None,
            completed_at: None,
            notes: clean_notes,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        QueueRepo::insert_queue_entry(&mut tx, &entry).await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Inserted VIP entry missing".into()))?;

        let added_msg = ServerWsMessage::new(
            "queue.entry_added",
            &session.id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&session.id, &added_msg).await;
        hub.broadcast_overlay(&session.streamer_id, &added_msg).await;

        let vip_alert = ServerWsMessage::new(
            "alert.vip_joined",
            &session.id,
            serde_json::json!({
                "display_name": view.display_name,
                "package_label": pkg.label,
                "matches_total": matches_total,
                "status": view.status,
                "claim_code": claim_code,
            }),
        );
        hub.broadcast_dashboard(&session.id, &vip_alert).await;
        hub.broadcast_overlay(&session.streamer_id, &vip_alert).await;

        QueueService::broadcast_snapshot(pool, hub, &session.id).await?;

        Ok(IngestOutcome::VipQueued {
            entry: view,
            claim_code,
        })
    }

    async fn handle_chat_event(
        pool: &SqlitePool,
        hub: &WsHub,
        moderation: &ModerationService,
        event: &NormalizedLiveEvent,
    ) -> AppResult<IngestOutcome> {
        let msg_text = match &event.message {
            Some(m) => m,
            None => {
                return Ok(IngestOutcome::Ignored {
                    reason: "Empty chat".into(),
                })
            }
        };

        let cmd = match parse_chat_command(msg_text) {
            Some(c) => c,
            None => {
                return Ok(IngestOutcome::Ignored {
                    reason: "Not a queue command".into(),
                })
            }
        };

        let session = SessionRepo::find_active_session_for_streamer(pool, &event.streamer_id)
            .await?
            .ok_or_else(|| AppError::Conflict("No active session".into()))?;

        let rate_key = event
            .tiktok_user_id
            .as_deref()
            .or(event.tiktok_unique_id.as_deref())
            .unwrap_or(&event.display_name);
        moderation
            .check_and_record_chat_cooldown(&session.id, rate_key)
            .await?;

        let clean_game_id = ModerationService::sanitize_html(&cmd.game_id);
        let clean_nick = match cmd.game_nickname {
            Some(n) => match moderation.filter_text(pool, &event.streamer_id, &n).await? {
                ModerationOutcome::Clean(s) | ModerationOutcome::Masked(s) => Some(s),
                ModerationOutcome::Blocked(reason) => {
                    return Err(AppError::BadRequest(reason));
                }
            },
            None => None,
        };

        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let player = QueueRepo::find_or_create_player(
            &mut tx,
            &event.streamer_id,
            event.tiktok_user_id.as_deref(),
            event.tiktok_unique_id.as_deref(),
            &ModerationService::sanitize_html(&event.display_name),
            &now,
        )
        .await?;

        if player.is_banned != 0 {
            tx.rollback().await?;
            return Ok(IngestOutcome::Ignored {
                reason: "Player is banned".into(),
            });
        }

        QueueRepo::update_player_default_game(
            &mut tx,
            &player.id,
            &clean_game_id,
            clean_nick.as_deref(),
            cmd.game_server.as_deref(),
        )
        .await?;

        if cmd.command == "id" {
            let res = sqlx::query(
                "UPDATE queue_entries SET
                    game_id_snapshot = ?,
                    game_nickname_snapshot = COALESCE(?, game_nickname_snapshot),
                    game_server_snapshot = COALESCE(?, game_server_snapshot),
                    status = CASE WHEN status = 'WAITING_CLAIM' THEN 'QUEUED' ELSE status END,
                    updated_at = ?
                 WHERE session_id = ? AND player_id = ?
                   AND status IN ('WAITING_CLAIM', 'QUEUED', 'CALLED')",
            )
            .bind(&clean_game_id)
            .bind(&clean_nick)
            .bind(&cmd.game_server)
            .bind(&now)
            .bind(&session.id)
            .bind(&player.id)
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "UPDATE entitlements SET claimed_at = COALESCE(claimed_at, ?)
                 WHERE session_id = ? AND player_id = ?",
            )
            .bind(&now)
            .bind(&session.id)
            .bind(&player.id)
            .execute(&mut *tx)
            .await?;

            tx.commit().await?;

            let updated = res.rows_affected() as usize;
            if updated > 0 {
                QueueService::broadcast_snapshot(pool, hub, &session.id).await?;
            }
            return Ok(IngestOutcome::IdUpdated {
                updated_count: updated,
            });
        }

        // `!mabar` -> Regular queue
        if session.regular_queue_open == 0 {
            tx.rollback().await?;
            return Ok(IngestOutcome::Ignored {
                reason: "Regular queue is closed".into(),
            });
        }

        if QueueRepo::has_active_regular_for_player(&mut tx, &session.id, &player.id).await? {
            tx.rollback().await?;
            return Ok(IngestOutcome::Ignored {
                reason: "Player already has an active REGULAR entry".into(),
            });
        }

        let current_reg = QueueRepo::count_active_regular(&mut tx, &session.id).await?;
        if current_reg >= session.max_regular_queue {
            tx.rollback().await?;
            return Ok(IngestOutcome::Ignored {
                reason: "Regular queue is full".into(),
            });
        }

        let sort_order = QueueRepo::next_sort_order(&mut tx, &session.id).await?;
        let entry = QueueEntry {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: event.streamer_id.clone(),
            session_id: session.id.clone(),
            player_id: player.id.clone(),
            entitlement_id: None,
            tier: "REGULAR".to_string(),
            priority_score: 0,
            sort_order,
            game_id_snapshot: Some(clean_game_id),
            game_nickname_snapshot: clean_nick,
            game_server_snapshot: cmd.game_server,
            status: "QUEUED".to_string(),
            hold_count: 0,
            called_at: None,
            afk_deadline_at: None,
            matched_at: None,
            completed_at: None,
            notes: None,
            created_at: now.clone(),
            updated_at: now,
        };
        QueueRepo::insert_queue_entry(&mut tx, &entry).await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Inserted REGULAR entry missing".into()))?;

        let added_msg = ServerWsMessage::new(
            "queue.entry_added",
            &session.id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&session.id, &added_msg).await;
        hub.broadcast_overlay(&session.streamer_id, &added_msg).await;
        QueueService::broadcast_snapshot(pool, hub, &session.id).await?;

        Ok(IngestOutcome::RegularQueued { entry: view })
    }

    pub async fn claim_by_code(
        pool: &SqlitePool,
        hub: &WsHub,
        moderation: &ModerationService,
        streamer_slug: &str,
        claim_code: &str,
        game_id: &str,
        game_nickname: Option<&str>,
        game_server: Option<&str>,
    ) -> AppResult<QueueEntryView> {
        let streamer = SessionRepo::find_streamer_by_slug(pool, streamer_slug)
            .await?
            .ok_or_else(|| AppError::NotFound("Streamer not found".into()))?;
        let session = SessionRepo::find_active_session_for_streamer(pool, &streamer.id)
            .await?
            .ok_or_else(|| AppError::NotFound("No active session for streamer".into()))?;

        let clean_game_id = ModerationService::sanitize_html(game_id);
        if clean_game_id.len() < 3 {
            return Err(AppError::BadRequest("Invalid game_id".into()));
        }

        let clean_nick = match game_nickname {
            Some(n) if !n.trim().is_empty() => {
                match moderation.filter_text(pool, &session.streamer_id, n).await? {
                    ModerationOutcome::Clean(s) | ModerationOutcome::Masked(s) => Some(s),
                    ModerationOutcome::Blocked(reason) => return Err(AppError::BadRequest(reason)),
                }
            }
            _ => None,
        };

        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let ent = QueueRepo::find_entitlement_by_claim_code(&mut tx, &session.id, claim_code)
            .await?
            .ok_or_else(|| AppError::NotFound("Invalid claim code".into()))?;

        sqlx::query(
            "UPDATE entitlements SET claimed_at = COALESCE(claimed_at, ?) WHERE id = ?",
        )
        .bind(&now)
        .bind(&ent.id)
        .execute(&mut *tx)
        .await?;

        QueueRepo::update_player_default_game(
            &mut tx,
            &ent.player_id,
            &clean_game_id,
            clean_nick.as_deref(),
            game_server,
        )
        .await?;

        let entry_id: Option<String> = sqlx::query_scalar(
            "SELECT id FROM queue_entries WHERE entitlement_id = ? AND status IN ('WAITING_CLAIM', 'QUEUED') LIMIT 1",
        )
        .bind(&ent.id)
        .fetch_optional(&mut *tx)
        .await?;

        let entry_id = entry_id
            .ok_or_else(|| AppError::Conflict("No claimable queue entry for this code".into()))?;

        sqlx::query(
            "UPDATE queue_entries SET
                game_id_snapshot = ?,
                game_nickname_snapshot = COALESCE(?, game_nickname_snapshot),
                game_server_snapshot = COALESCE(?, game_server_snapshot),
                status = CASE WHEN status = 'WAITING_CLAIM' THEN 'QUEUED' ELSE status END,
                updated_at = ?
             WHERE id = ?",
        )
        .bind(&clean_game_id)
        .bind(&clean_nick)
        .bind(game_server)
        .bind(&now)
        .bind(&entry_id)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry_id)
            .await?
            .ok_or_else(|| AppError::Internal("Entry missing".into()))?;

        let updated_msg = ServerWsMessage::new(
            "queue.entry_updated",
            &session.id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&session.id, &updated_msg).await;
        hub.broadcast_overlay(&session.streamer_id, &updated_msg).await;
        QueueService::broadcast_snapshot(pool, hub, &session.id).await?;
        Ok(view)
    }
}
