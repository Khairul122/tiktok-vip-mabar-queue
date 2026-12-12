use std::collections::HashMap;
use std::sync::Arc;

use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tokio::sync::RwLock;

use crate::api::ws_hub::WsHub;
use crate::domain::events::ServerWsMessage;
use crate::domain::models::{
    Entitlement, MatchRequeueMode, PublicActiveSession, PublicQueueItem, PublicQueueSnapshot,
    QueueEntry, QueueEntryView, QueueSnapshot, QueueTier, StreamSession, Streamer,
};
use crate::domain::rules::{
    can_hold_entry, compute_requeue_sort_order, mask_username, select_next_candidates,
    QueueCandidate,
};
use crate::error::{AppError, AppResult};
use crate::repository::queue_repo::QueueRepo;
use crate::repository::session_repo::SessionRepo;

#[derive(Clone, Default)]
pub struct RatioTracker {
    vip_streaks: Arc<RwLock<HashMap<String, u32>>>,
}

impl RatioTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn get(&self, session_id: &str) -> u32 {
        self.vip_streaks.read().await.get(session_id).copied().unwrap_or(0)
    }

    pub async fn set(&self, session_id: &str, streak: u32) {
        self.vip_streaks
            .write()
            .await
            .insert(session_id.to_string(), streak);
    }

    pub async fn cleanup_ended_sessions(&self, pool: &SqlitePool) {
        let keys: Vec<String> = self.vip_streaks.read().await.keys().cloned().collect();
        if keys.is_empty() {
            return;
        }
        let active_ids: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM stream_sessions WHERE status IN ('LIVE', 'PAUSED', 'DRAFT')",
        )
        .fetch_all(pool)
        .await
        .unwrap_or_default();

        let active_set: std::collections::HashSet<String> = active_ids.into_iter().collect();
        let mut guard = self.vip_streaks.write().await;
        guard.retain(|sid, _| active_set.contains(sid));
    }
}

#[derive(Debug, Deserialize)]
pub struct ManualQueueRequest {
    pub display_name: String,
    pub tiktok_unique_id: Option<String>,
    pub game_id: Option<String>,
    pub game_nickname: Option<String>,
    pub game_server: Option<String>,
    pub tier: String,
    pub matches_total: Option<i64>,
    pub priority_score: Option<i64>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct CarryOverResult {
    pub ended_session: StreamSession,
    pub new_session: Option<StreamSession>,
    pub carried_entries: usize,
}

pub struct QueueService;

impl QueueService {
    pub async fn get_snapshot(pool: &SqlitePool, session_id: &str) -> AppResult<QueueSnapshot> {
        let session = SessionRepo::find_session_by_id(pool, session_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Session not found".into()))?;

        let all = QueueRepo::list_entry_views_by_session(pool, session_id).await?;
        let mut in_match = Vec::new();
        let mut called = Vec::new();
        let mut queued = Vec::new();
        let mut on_hold = Vec::new();
        let mut waiting_claim = Vec::new();

        for item in all {
            match item.status.as_str() {
                "IN_MATCH" => in_match.push(item),
                "CALLED" => called.push(item),
                "QUEUED" => queued.push(item),
                "ON_HOLD" => on_hold.push(item),
                "WAITING_CLAIM" => waiting_claim.push(item),
                _ => {}
            }
        }

        Ok(QueueSnapshot {
            session,
            in_match,
            called,
            queued,
            on_hold,
            waiting_claim,
        })
    }

    pub async fn get_public_snapshot_for_streamer(
        pool: &SqlitePool,
        streamer: &Streamer,
    ) -> AppResult<PublicQueueSnapshot> {
        let active_session =
            SessionRepo::find_active_session_for_streamer(pool, &streamer.id).await?;
        match active_session {
            Some(session) => Self::get_public_snapshot(pool, streamer, &session).await,
            None => Ok(PublicQueueSnapshot {
                streamer_slug: streamer.slug.clone(),
                streamer_display_name: streamer.display_name.clone(),
                active_session: None,
                in_match: Vec::new(),
                called: Vec::new(),
                queued: Vec::new(),
                waiting_claim_count: 0,
            }),
        }
    }

    pub async fn get_public_snapshot(
        pool: &SqlitePool,
        streamer: &Streamer,
        session: &StreamSession,
    ) -> AppResult<PublicQueueSnapshot> {
        let snap = Self::get_snapshot(pool, &session.id).await?;
        let party_size = session.party_size.max(1) as usize;

        let map_item = |idx: usize, v: QueueEntryView| -> PublicQueueItem {
            let est_min = if v.status == "QUEUED" {
                ((idx / party_size) + 1) * 15
            } else {
                0
            };
            PublicQueueItem {
                position: idx + 1,
                tier: v.tier,
                display_name: v.display_name,
                tiktok_unique_id_masked: v.tiktok_unique_id.as_deref().map(mask_username),
                game_nickname: v.game_nickname_snapshot,
                status: v.status,
                matches_remaining: v.matches_remaining,
                afk_deadline_at: v.afk_deadline_at,
                estimated_wait_minutes: est_min,
            }
        };

        Ok(PublicQueueSnapshot {
            streamer_slug: streamer.slug.clone(),
            streamer_display_name: streamer.display_name.clone(),
            active_session: Some(PublicActiveSession {
                id: session.id.clone(),
                session_code: session.session_code.clone(),
                title: session.title.clone(),
                game_name: session.game_name.clone(),
                status: session.status.clone(),
                regular_queue_open: session.regular_queue_open != 0,
            }),
            in_match: snap
                .in_match
                .into_iter()
                .enumerate()
                .map(|(i, v)| map_item(i, v))
                .collect(),
            called: snap
                .called
                .into_iter()
                .enumerate()
                .map(|(i, v)| map_item(i, v))
                .collect(),
            queued: snap
                .queued
                .into_iter()
                .enumerate()
                .map(|(i, v)| map_item(i, v))
                .collect(),
            waiting_claim_count: snap.waiting_claim.len(),
        })
    }

    pub async fn add_manual_entry(
        pool: &SqlitePool,
        hub: &WsHub,
        session_id: &str,
        actor_type: &str,
        actor_id: &str,
        req: ManualQueueRequest,
    ) -> AppResult<QueueEntryView> {
        let session = SessionRepo::find_session_by_id(pool, session_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Session not found".into()))?;

        let tier = if req.tier.eq_ignore_ascii_case("VIP") {
            QueueTier::Vip
        } else {
            QueueTier::Regular
        };

        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let player = QueueRepo::find_or_create_player(
            &mut tx,
            &session.streamer_id,
            None,
            req.tiktok_unique_id.as_deref(),
            &req.display_name,
            &now,
        )
        .await?;

        let entitlement_id = if tier == QueueTier::Vip {
            let matches_total = req.matches_total.unwrap_or(1).max(1);
            let ent = Entitlement {
                id: uuid::Uuid::new_v4().to_string(),
                streamer_id: session.streamer_id.clone(),
                session_id: session.id.clone(),
                player_id: player.id.clone(),
                package_id: None,
                source_type: "manual".to_string(),
                external_tx_id: format!("manual_{}", uuid::Uuid::new_v4()),
                raw_item_name: Some("Manual VIP".to_string()),
                coin_value: 0,
                amount_idr: 0,
                matches_total,
                matches_remaining: matches_total,
                claim_code: generate_claim_code(),
                claimed_at: req.game_id.as_ref().map(|_| now.clone()),
                created_at: now.clone(),
            };
            QueueRepo::insert_entitlement(&mut tx, &ent).await?;
            Some(ent.id)
        } else {
            None
        };

        let sort_order = QueueRepo::next_sort_order(&mut tx, &session.id).await?;
        let status = if req.game_id.is_some() || player.default_game_id.is_some() {
            "QUEUED"
        } else {
            "WAITING_CLAIM"
        };

        let game_id = req.game_id.or(player.default_game_id.clone());
        let game_nick = req.game_nickname.or(player.default_game_nickname.clone());
        let game_srv = req.game_server.or(player.default_game_server.clone());

        let entry = QueueEntry {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: session.streamer_id.clone(),
            session_id: session.id.clone(),
            player_id: player.id.clone(),
            entitlement_id,
            tier: tier.as_str().to_string(),
            priority_score: req
                .priority_score
                .unwrap_or(if tier == QueueTier::Vip { 100 } else { 0 }),
            sort_order,
            game_id_snapshot: game_id,
            game_nickname_snapshot: game_nick,
            game_server_snapshot: game_srv,
            status: status.to_string(),
            hold_count: 0,
            called_at: None,
            afk_deadline_at: None,
            matched_at: None,
            completed_at: None,
            notes: req.notes,
            created_at: now.clone(),
            updated_at: now.clone(),
        };

        QueueRepo::insert_queue_entry(&mut tx, &entry).await?;
        QueueRepo::insert_audit_log(
            &mut tx,
            &session.streamer_id,
            Some(&session.id),
            actor_type,
            actor_id,
            "QUEUE_MANUAL_ADD",
            Some(&entry.id),
            None,
            &now,
        )
        .await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Inserted entry not found".into()))?;

        let added_msg = ServerWsMessage::new(
            "queue.entry_added",
            &session.id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&session.id, &added_msg).await;
        hub.broadcast_overlay(&session.streamer_id, &added_msg).await;
        Self::broadcast_snapshot(pool, hub, &session.id).await?;

        Ok(view)
    }

    pub async fn call_next(
        pool: &SqlitePool,
        hub: &WsHub,
        ratio_tracker: &RatioTracker,
        session_id: &str,
        actor_type: &str,
        actor_id: &str,
        count: usize,
    ) -> AppResult<Vec<QueueEntryView>> {
        let session = SessionRepo::find_session_by_id(pool, session_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Session not found".into()))?;

        let count = count.clamp(1, 20);
        let now_dt = Utc::now();
        let now = now_dt.to_rfc3339();
        let deadline = (now_dt + Duration::seconds(session.afk_timeout_sec)).to_rfc3339();

        let current_streak = ratio_tracker.get(session_id).await;
        let ratio = session.vip_to_regular_ratio.max(0) as u32;

        let mut tx = pool.begin().await?;
        let queued_rows = sqlx::query_as::<_, QueueEntry>(
            "SELECT * FROM queue_entries WHERE session_id = ? AND streamer_id = ? AND status = 'QUEUED'",
        )
        .bind(session_id)
        .bind(&session.streamer_id)
        .fetch_all(&mut *tx)
        .await?;

        let candidates: Vec<QueueCandidate> = queued_rows
            .iter()
            .map(|r| QueueCandidate {
                id: r.id.clone(),
                tier: QueueTier::from_db(&r.tier),
                priority_score: r.priority_score,
                sort_order: r.sort_order,
            })
            .collect();

        let (selected_ids, new_streak) =
            select_next_candidates(&candidates, current_streak, ratio, count);

        for id in &selected_ids {
            sqlx::query(
                "UPDATE queue_entries SET
                    status = 'CALLED',
                    called_at = ?,
                    afk_deadline_at = ?,
                    updated_at = ?
                 WHERE id = ? AND streamer_id = ?",
            )
            .bind(&now)
            .bind(&deadline)
            .bind(&now)
            .bind(id)
            .bind(&session.streamer_id)
            .execute(&mut *tx)
            .await?;

            QueueRepo::insert_audit_log(
                &mut tx,
                &session.streamer_id,
                Some(session_id),
                actor_type,
                actor_id,
                "QUEUE_CALL_NEXT",
                Some(id),
                None,
                &now,
            )
            .await?;
        }
        tx.commit().await?;

        ratio_tracker.set(session_id, new_streak).await;

        let mut called_views = Vec::with_capacity(selected_ids.len());
        for id in &selected_ids {
            if let Some(view) = QueueRepo::find_entry_view_by_id(pool, id).await? {
                let msg = ServerWsMessage::new(
                    "queue.entry_called",
                    session_id,
                    serde_json::to_value(&view).unwrap_or_default(),
                );
                hub.broadcast_dashboard(session_id, &msg).await;
                hub.broadcast_overlay(&session.streamer_id, &msg).await;
                called_views.push(view);
            }
        }

        Self::broadcast_snapshot(pool, hub, session_id).await?;
        Ok(called_views)
    }

    pub async fn start_entry(
        pool: &SqlitePool,
        hub: &WsHub,
        entry_id: &str,
        actor_type: &str,
        actor_id: &str,
    ) -> AppResult<QueueEntryView> {
        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let entry = QueueRepo::find_entry_by_id(&mut tx, entry_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Queue entry not found".into()))?;

        Self::start_entry_in_tx(&mut tx, &entry, actor_type, actor_id, &now).await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Entry missing".into()))?;

        let msg = ServerWsMessage::new(
            "match.started",
            &entry.session_id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&entry.session_id, &msg).await;
        hub.broadcast_overlay(&entry.streamer_id, &msg).await;
        Self::broadcast_snapshot(pool, hub, &entry.session_id).await?;
        Ok(view)
    }

    /// Memulai beberapa entry sekaligus dalam satu transaksi SQLx dengan validasi ketat
    /// bahwa seluruh `entry_ids` berada di `session_id` dan `streamer_id` milik pemanggil.
    pub async fn batch_start_entries(
        pool: &SqlitePool,
        hub: &WsHub,
        session_id: &str,
        streamer_id: &str,
        actor_type: &str,
        actor_id: &str,
        entry_ids: &[String],
    ) -> AppResult<Vec<QueueEntryView>> {
        if entry_ids.is_empty() {
            return Ok(Vec::new());
        }

        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;
        let mut entries = Vec::with_capacity(entry_ids.len());

        for eid in entry_ids {
            let entry = QueueRepo::find_entry_by_id_scoped(&mut tx, eid, session_id, streamer_id)
                .await?
                .ok_or_else(|| {
                    AppError::Forbidden(format!(
                        "Entry '{}' tidak ditemukan di sesi/tenant Anda",
                        eid
                    ))
                })?;
            entries.push(entry);
        }

        for entry in &entries {
            Self::start_entry_in_tx(&mut tx, entry, actor_type, actor_id, &now).await?;
        }
        tx.commit().await?;

        let mut started = Vec::with_capacity(entries.len());
        for entry in &entries {
            if let Some(view) = QueueRepo::find_entry_view_by_id(pool, &entry.id).await? {
                let msg = ServerWsMessage::new(
                    "match.started",
                    session_id,
                    serde_json::to_value(&view).unwrap_or_default(),
                );
                hub.broadcast_dashboard(session_id, &msg).await;
                hub.broadcast_overlay(streamer_id, &msg).await;
                started.push(view);
            }
        }
        Self::broadcast_snapshot(pool, hub, session_id).await?;
        Ok(started)
    }

    async fn start_entry_in_tx(
        tx: &mut sqlx::SqliteConnection,
        entry: &QueueEntry,
        actor_type: &str,
        actor_id: &str,
        now: &str,
    ) -> AppResult<()> {
        if entry.status != "CALLED" && entry.status != "QUEUED" {
            return Err(AppError::Conflict(format!(
                "Cannot start entry in status {}",
                entry.status
            )));
        }

        sqlx::query(
            "UPDATE queue_entries SET
                status = 'IN_MATCH',
                matched_at = ?,
                afk_deadline_at = NULL,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(now)
        .bind(now)
        .bind(&entry.id)
        .bind(&entry.streamer_id)
        .execute(&mut *tx)
        .await?;

        let active_match_id: Option<String> = sqlx::query_scalar(
            "SELECT id FROM match_history
             WHERE session_id = ? AND streamer_id = ? AND status = 'ACTIVE'
             ORDER BY match_number DESC LIMIT 1",
        )
        .bind(&entry.session_id)
        .bind(&entry.streamer_id)
        .fetch_optional(&mut *tx)
        .await?;

        let match_id = match active_match_id {
            Some(id) => id,
            None => {
                let next_num: i64 = sqlx::query_scalar(
                    "SELECT COALESCE(MAX(match_number), 0) + 1 FROM match_history WHERE session_id = ?",
                )
                .bind(&entry.session_id)
                .fetch_one(&mut *tx)
                .await?;
                let id = uuid::Uuid::new_v4().to_string();
                sqlx::query(
                    "INSERT INTO match_history (id, streamer_id, session_id, match_number, status, started_at)
                     VALUES (?, ?, ?, ?, 'ACTIVE', ?)",
                )
                .bind(&id)
                .bind(&entry.streamer_id)
                .bind(&entry.session_id)
                .bind(next_num)
                .bind(now)
                .execute(&mut *tx)
                .await?;
                id
            }
        };

        sqlx::query(
            "INSERT OR IGNORE INTO match_participants (match_id, queue_entry_id, player_id, consumed_match)
             VALUES (?, ?, ?, 1)",
        )
        .bind(&match_id)
        .bind(&entry.id)
        .bind(&entry.player_id)
        .execute(&mut *tx)
        .await?;

        QueueRepo::insert_audit_log(
            &mut *tx,
            &entry.streamer_id,
            Some(&entry.session_id),
            actor_type,
            actor_id,
            "QUEUE_START_MATCH",
            Some(&entry.id),
            None,
            now,
        )
        .await?;

        Ok(())
    }

    pub async fn hold_entry(
        pool: &SqlitePool,
        hub: &WsHub,
        entry_id: &str,
        actor_type: &str,
        actor_id: &str,
    ) -> AppResult<QueueEntryView> {
        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let entry = QueueRepo::find_entry_by_id(&mut tx, entry_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Queue entry not found".into()))?;

        let session = sqlx::query_as::<_, StreamSession>(
            "SELECT * FROM stream_sessions WHERE id = ? AND streamer_id = ?",
        )
        .bind(&entry.session_id)
        .bind(&entry.streamer_id)
        .fetch_one(&mut *tx)
        .await?;

        if !can_hold_entry(entry.hold_count, session.max_hold_count) {
            return Err(AppError::Conflict(format!(
                "Hold limit reached ({}/{}); use SKIP instead",
                entry.hold_count, session.max_hold_count
            )));
        }

        sqlx::query(
            "UPDATE queue_entries SET
                status = 'ON_HOLD',
                hold_count = hold_count + 1,
                afk_deadline_at = NULL,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(&now)
        .bind(&entry.id)
        .bind(&entry.streamer_id)
        .execute(&mut *tx)
        .await?;

        QueueRepo::insert_audit_log(
            &mut tx,
            &entry.streamer_id,
            Some(&entry.session_id),
            actor_type,
            actor_id,
            "QUEUE_HOLD",
            Some(&entry.id),
            None,
            &now,
        )
        .await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Entry missing".into()))?;

        let msg = ServerWsMessage::new(
            "queue.entry_hold",
            &entry.session_id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&entry.session_id, &msg).await;
        hub.broadcast_overlay(&entry.streamer_id, &msg).await;
        Self::broadcast_snapshot(pool, hub, &entry.session_id).await?;
        Ok(view)
    }

    pub async fn requeue_entry(
        pool: &SqlitePool,
        hub: &WsHub,
        entry_id: &str,
        actor_type: &str,
        actor_id: &str,
    ) -> AppResult<QueueEntryView> {
        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let entry = QueueRepo::find_entry_by_id(&mut tx, entry_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Queue entry not found".into()))?;

        if entry.status != "ON_HOLD" && entry.status != "SKIPPED" {
            return Err(AppError::Conflict(format!(
                "Cannot requeue entry in status {}",
                entry.status
            )));
        }

        sqlx::query(
            "UPDATE queue_entries SET
                status = 'QUEUED',
                called_at = NULL,
                afk_deadline_at = NULL,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(&now)
        .bind(&entry.id)
        .bind(&entry.streamer_id)
        .execute(&mut *tx)
        .await?;

        QueueRepo::insert_audit_log(
            &mut tx,
            &entry.streamer_id,
            Some(&entry.session_id),
            actor_type,
            actor_id,
            "QUEUE_REQUEUE",
            Some(&entry.id),
            None,
            &now,
        )
        .await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Entry missing".into()))?;

        let msg = ServerWsMessage::new(
            "queue.entry_updated",
            &entry.session_id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&entry.session_id, &msg).await;
        hub.broadcast_overlay(&entry.streamer_id, &msg).await;
        Self::broadcast_snapshot(pool, hub, &entry.session_id).await?;
        Ok(view)
    }

    pub async fn skip_entry(
        pool: &SqlitePool,
        hub: &WsHub,
        entry_id: &str,
        actor_type: &str,
        actor_id: &str,
    ) -> AppResult<QueueEntryView> {
        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let entry = QueueRepo::find_entry_by_id(&mut tx, entry_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Queue entry not found".into()))?;

        let session = sqlx::query_as::<_, StreamSession>(
            "SELECT * FROM stream_sessions WHERE id = ? AND streamer_id = ?",
        )
        .bind(&entry.session_id)
        .bind(&entry.streamer_id)
        .fetch_one(&mut *tx)
        .await?;

        sqlx::query(
            "UPDATE queue_entries SET
                status = 'SKIPPED',
                afk_deadline_at = NULL,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(&now)
        .bind(&entry.id)
        .bind(&entry.streamer_id)
        .execute(&mut *tx)
        .await?;

        if entry.tier == "VIP" && session.skip_consumes_match != 0 {
            if let Some(ent_id) = &entry.entitlement_id {
                sqlx::query(
                    "UPDATE entitlements SET
                        matches_remaining = CASE WHEN matches_remaining > 0 THEN matches_remaining - 1 ELSE 0 END
                     WHERE id = ? AND streamer_id = ?",
                )
                .bind(ent_id)
                .bind(&entry.streamer_id)
                .execute(&mut *tx)
                .await?;
            }
        }

        QueueRepo::insert_audit_log(
            &mut tx,
            &entry.streamer_id,
            Some(&entry.session_id),
            actor_type,
            actor_id,
            "QUEUE_SKIP",
            Some(&entry.id),
            None,
            &now,
        )
        .await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Entry missing".into()))?;

        let msg = ServerWsMessage::new(
            "queue.entry_skipped",
            &entry.session_id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&entry.session_id, &msg).await;
        hub.broadcast_overlay(&entry.streamer_id, &msg).await;
        Self::broadcast_snapshot(pool, hub, &entry.session_id).await?;
        Ok(view)
    }

    pub async fn finish_match(
        pool: &SqlitePool,
        hub: &WsHub,
        session_id: &str,
        actor_type: &str,
        actor_id: &str,
    ) -> AppResult<Vec<QueueEntryView>> {
        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let session = sqlx::query_as::<_, StreamSession>(
            "SELECT * FROM stream_sessions WHERE id = ?",
        )
        .bind(session_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Session not found".into()))?;

        let in_match = sqlx::query_as::<_, QueueEntry>(
            "SELECT * FROM queue_entries WHERE session_id = ? AND streamer_id = ? AND status = 'IN_MATCH'",
        )
        .bind(session_id)
        .bind(&session.streamer_id)
        .fetch_all(&mut *tx)
        .await?;

        sqlx::query(
            "UPDATE match_history SET status = 'FINISHED', ended_at = ?
             WHERE session_id = ? AND streamer_id = ? AND status = 'ACTIVE'",
        )
        .bind(&now)
        .bind(session_id)
        .bind(&session.streamer_id)
        .execute(&mut *tx)
        .await?;

        let requeue_mode = MatchRequeueMode::from_db(&session.match_requeue_mode);
        let mut requeued_ids = Vec::new();

        for entry in in_match {
            sqlx::query(
                "UPDATE queue_entries SET
                    status = 'COMPLETED',
                    completed_at = ?,
                    updated_at = ?
                 WHERE id = ? AND streamer_id = ?",
            )
            .bind(&now)
            .bind(&now)
            .bind(&entry.id)
            .bind(&session.streamer_id)
            .execute(&mut *tx)
            .await?;

            if entry.tier == "VIP" {
                if let Some(ent_id) = &entry.entitlement_id {
                    sqlx::query(
                        "UPDATE entitlements SET
                            matches_remaining = CASE WHEN matches_remaining > 0 THEN matches_remaining - 1 ELSE 0 END
                         WHERE id = ? AND streamer_id = ?",
                    )
                    .bind(ent_id)
                    .bind(&session.streamer_id)
                    .execute(&mut *tx)
                    .await?;

                    if let Some(ent) = QueueRepo::find_entitlement_by_id(&mut tx, ent_id).await? {
                        if ent.matches_remaining > 0 {
                            let min_vip = QueueRepo::min_vip_sort_order(&mut tx, session_id).await?;
                            let max_all = sqlx::query_scalar::<_, Option<i64>>(
                                "SELECT MAX(sort_order) FROM queue_entries WHERE session_id = ?",
                            )
                            .bind(session_id)
                            .fetch_one(&mut *tx)
                            .await?;

                            let next_order =
                                compute_requeue_sort_order(&requeue_mode, min_vip, max_all);

                            let next_entry = QueueEntry {
                                id: uuid::Uuid::new_v4().to_string(),
                                streamer_id: session.streamer_id.clone(),
                                session_id: session_id.to_string(),
                                player_id: entry.player_id.clone(),
                                entitlement_id: Some(ent.id.clone()),
                                tier: "VIP".to_string(),
                                priority_score: entry.priority_score,
                                sort_order: next_order,
                                game_id_snapshot: entry.game_id_snapshot.clone(),
                                game_nickname_snapshot: entry.game_nickname_snapshot.clone(),
                                game_server_snapshot: entry.game_server_snapshot.clone(),
                                status: "QUEUED".to_string(),
                                hold_count: 0,
                                called_at: None,
                                afk_deadline_at: None,
                                matched_at: None,
                                completed_at: None,
                                notes: entry.notes.clone(),
                                created_at: now.clone(),
                                updated_at: now.clone(),
                            };
                            QueueRepo::insert_queue_entry(&mut tx, &next_entry).await?;
                            requeued_ids.push(next_entry.id);
                        }
                    }
                }
            }
        }

        QueueRepo::insert_audit_log(
            &mut tx,
            &session.streamer_id,
            Some(session_id),
            actor_type,
            actor_id,
            "MATCH_FINISH",
            None,
            None,
            &now,
        )
        .await?;
        tx.commit().await?;

        let mut requeued_views = Vec::with_capacity(requeued_ids.len());
        for id in requeued_ids {
            if let Some(v) = QueueRepo::find_entry_view_by_id(pool, &id).await? {
                requeued_views.push(v);
            }
        }

        let msg = ServerWsMessage::new(
            "match.finished",
            session_id,
            serde_json::json!({ "requeued": requeued_views }),
        );
        hub.broadcast_dashboard(session_id, &msg).await;
        hub.broadcast_overlay(&session.streamer_id, &msg).await;
        Self::broadcast_snapshot(pool, hub, session_id).await?;
        Ok(requeued_views)
    }

    pub async fn update_entry(
        pool: &SqlitePool,
        hub: &WsHub,
        entry_id: &str,
        actor_type: &str,
        actor_id: &str,
        game_id: Option<String>,
        game_nickname: Option<String>,
        game_server: Option<String>,
        sort_order: Option<i64>,
    ) -> AppResult<QueueEntryView> {
        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let entry = QueueRepo::find_entry_by_id(&mut tx, entry_id)
            .await?
            .ok_or_else(|| AppError::NotFound("Queue entry not found".into()))?;

        let new_game_id = game_id.or(entry.game_id_snapshot);
        let new_game_nick = game_nickname.or(entry.game_nickname_snapshot);
        let new_game_srv = game_server.or(entry.game_server_snapshot);
        let new_sort_order = sort_order.unwrap_or(entry.sort_order);

        let new_status = if entry.status == "WAITING_CLAIM" && new_game_id.is_some() {
            "QUEUED".to_string()
        } else {
            entry.status.clone()
        };

        sqlx::query(
            "UPDATE queue_entries SET
                game_id_snapshot = ?,
                game_nickname_snapshot = ?,
                game_server_snapshot = ?,
                sort_order = ?,
                status = ?,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(&new_game_id)
        .bind(&new_game_nick)
        .bind(&new_game_srv)
        .bind(new_sort_order)
        .bind(&new_status)
        .bind(&now)
        .bind(&entry.id)
        .bind(&entry.streamer_id)
        .execute(&mut *tx)
        .await?;

        if let Some(gid) = &new_game_id {
            QueueRepo::update_player_default_game(
                &mut tx,
                &entry.player_id,
                gid,
                new_game_nick.as_deref(),
                new_game_srv.as_deref(),
            )
            .await?;
        }

        QueueRepo::insert_audit_log(
            &mut tx,
            &entry.streamer_id,
            Some(&entry.session_id),
            actor_type,
            actor_id,
            "QUEUE_UPDATE_ENTRY",
            Some(&entry.id),
            None,
            &now,
        )
        .await?;
        tx.commit().await?;

        let view = QueueRepo::find_entry_view_by_id(pool, &entry.id)
            .await?
            .ok_or_else(|| AppError::Internal("Entry missing".into()))?;

        let msg = ServerWsMessage::new(
            "queue.entry_updated",
            &entry.session_id,
            serde_json::to_value(&view).unwrap_or_default(),
        );
        hub.broadcast_dashboard(&entry.session_id, &msg).await;
        hub.broadcast_overlay(&entry.streamer_id, &msg).await;
        Self::broadcast_snapshot(pool, hub, &entry.session_id).await?;
        Ok(view)
    }

    pub async fn end_session_with_carry_over(
        pool: &SqlitePool,
        hub: &WsHub,
        session_id: &str,
        actor_type: &str,
        actor_id: &str,
        carry_over_to_new_title: Option<String>,
    ) -> AppResult<CarryOverResult> {
        let now = Utc::now().to_rfc3339();
        let mut tx = pool.begin().await?;

        let mut old_session = sqlx::query_as::<_, StreamSession>(
            "SELECT * FROM stream_sessions WHERE id = ?",
        )
        .bind(session_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound("Session not found".into()))?;

        old_session.status = "ENDED".to_string();
        old_session.ended_at = Some(now.clone());
        old_session.updated_at = now.clone();

        sqlx::query(
            "UPDATE stream_sessions SET status = 'ENDED', ended_at = ?, updated_at = ? WHERE id = ?",
        )
        .bind(&now)
        .bind(&now)
        .bind(&old_session.id)
        .execute(&mut *tx)
        .await?;

        let mut new_session_opt = None;
        let mut carried_count = 0usize;

        if let Some(new_title) = carry_over_to_new_title.filter(|t| !t.trim().is_empty()) {
            let new_id = uuid::Uuid::new_v4().to_string();
            let code = format!("s-{}", &new_id[..8]);
            let new_session = StreamSession {
                id: new_id.clone(),
                streamer_id: old_session.streamer_id.clone(),
                session_code: code,
                title: new_title,
                game_name: old_session.game_name.clone(),
                party_size: old_session.party_size,
                status: "LIVE".to_string(),
                regular_queue_open: old_session.regular_queue_open,
                max_regular_queue: old_session.max_regular_queue,
                vip_to_regular_ratio: old_session.vip_to_regular_ratio,
                afk_timeout_sec: old_session.afk_timeout_sec,
                max_hold_count: old_session.max_hold_count,
                skip_consumes_match: old_session.skip_consumes_match,
                match_requeue_mode: old_session.match_requeue_mode.clone(),
                carried_from_session_id: Some(old_session.id.clone()),
                started_at: Some(now.clone()),
                ended_at: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            };

            sqlx::query(
                "INSERT INTO stream_sessions (
                    id, streamer_id, session_code, title, game_name, party_size, status,
                    regular_queue_open, max_regular_queue, vip_to_regular_ratio, afk_timeout_sec,
                    max_hold_count, skip_consumes_match, match_requeue_mode, carried_from_session_id,
                    started_at, ended_at, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&new_session.id)
            .bind(&new_session.streamer_id)
            .bind(&new_session.session_code)
            .bind(&new_session.title)
            .bind(&new_session.game_name)
            .bind(new_session.party_size)
            .bind(&new_session.status)
            .bind(new_session.regular_queue_open)
            .bind(new_session.max_regular_queue)
            .bind(new_session.vip_to_regular_ratio)
            .bind(new_session.afk_timeout_sec)
            .bind(new_session.max_hold_count)
            .bind(new_session.skip_consumes_match)
            .bind(&new_session.match_requeue_mode)
            .bind(&new_session.carried_from_session_id)
            .bind(&new_session.started_at)
            .bind(&new_session.ended_at)
            .bind(&new_session.created_at)
            .bind(&new_session.updated_at)
            .execute(&mut *tx)
            .await?;

            let pending_entries = sqlx::query_as::<_, QueueEntry>(
                "SELECT * FROM queue_entries
                 WHERE session_id = ? AND status IN ('QUEUED', 'ON_HOLD', 'WAITING_CLAIM', 'CALLED')
                 ORDER BY CASE tier WHEN 'VIP' THEN 0 ELSE 1 END ASC, priority_score DESC, sort_order ASC",
            )
            .bind(&old_session.id)
            .fetch_all(&mut *tx)
            .await?;

            for (idx, old_entry) in pending_entries.iter().enumerate() {
                let new_entitlement_id = if let Some(old_ent_id) = &old_entry.entitlement_id {
                    if let Some(old_ent) =
                        QueueRepo::find_entitlement_by_id(&mut tx, old_ent_id).await?
                    {
                        if old_ent.matches_remaining > 0 {
                            let new_ent = Entitlement {
                                id: uuid::Uuid::new_v4().to_string(),
                                streamer_id: old_session.streamer_id.clone(),
                                session_id: new_session.id.clone(),
                                player_id: old_ent.player_id.clone(),
                                package_id: old_ent.package_id.clone(),
                                source_type: "carry_over".to_string(),
                                external_tx_id: format!("carry_{}", old_ent.id),
                                raw_item_name: old_ent.raw_item_name.clone(),
                                coin_value: old_ent.coin_value,
                                amount_idr: old_ent.amount_idr,
                                matches_total: old_ent.matches_remaining,
                                matches_remaining: old_ent.matches_remaining,
                                claim_code: old_ent.claim_code.clone(),
                                claimed_at: old_ent.claimed_at.clone(),
                                created_at: now.clone(),
                            };
                            QueueRepo::insert_entitlement(&mut tx, &new_ent).await?;
                            Some(new_ent.id)
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                };

                if old_entry.tier == "VIP" && new_entitlement_id.is_none() {
                    continue;
                }

                let carried_status = if old_entry.status == "CALLED" {
                    "QUEUED"
                } else {
                    old_entry.status.as_str()
                };

                let new_entry = QueueEntry {
                    id: uuid::Uuid::new_v4().to_string(),
                    streamer_id: old_session.streamer_id.clone(),
                    session_id: new_session.id.clone(),
                    player_id: old_entry.player_id.clone(),
                    entitlement_id: new_entitlement_id,
                    tier: old_entry.tier.clone(),
                    priority_score: old_entry.priority_score,
                    sort_order: (idx as i64) + 1,
                    game_id_snapshot: old_entry.game_id_snapshot.clone(),
                    game_nickname_snapshot: old_entry.game_nickname_snapshot.clone(),
                    game_server_snapshot: old_entry.game_server_snapshot.clone(),
                    status: carried_status.to_string(),
                    hold_count: 0,
                    called_at: None,
                    afk_deadline_at: None,
                    matched_at: None,
                    completed_at: None,
                    notes: old_entry.notes.clone(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                };
                QueueRepo::insert_queue_entry(&mut tx, &new_entry).await?;
                carried_count += 1;
            }

            new_session_opt = Some(new_session);
        }

        QueueRepo::insert_audit_log(
            &mut tx,
            &old_session.streamer_id,
            Some(&old_session.id),
            actor_type,
            actor_id,
            "SESSION_END",
            new_session_opt.as_ref().map(|s| s.id.as_str()),
            None,
            &now,
        )
        .await?;
        tx.commit().await?;

        Self::broadcast_snapshot(pool, hub, &old_session.id).await?;
        if let Some(ref ns) = new_session_opt {
            Self::broadcast_snapshot(pool, hub, &ns.id).await?;
        } else {
            Self::broadcast_public_only_for_streamer(pool, hub, &old_session.streamer_id).await?;
        }

        Ok(CarryOverResult {
            ended_session: old_session,
            new_session: new_session_opt,
            carried_entries: carried_count,
        })
    }

    pub async fn broadcast_snapshot(
        pool: &SqlitePool,
        hub: &WsHub,
        session_id: &str,
    ) -> AppResult<()> {
        let snap = Self::get_snapshot(pool, session_id).await?;
        let streamer_id = snap.session.streamer_id.clone();

        let full_msg = ServerWsMessage::new(
            "queue.snapshot",
            session_id,
            serde_json::to_value(&snap).unwrap_or_default(),
        );
        hub.broadcast_dashboard(session_id, &full_msg).await;
        hub.broadcast_overlay(&streamer_id, &full_msg).await;

        Self::broadcast_public_only_for_streamer(pool, hub, &streamer_id).await?;
        Ok(())
    }

    pub async fn broadcast_public_only_for_streamer(
        pool: &SqlitePool,
        hub: &WsHub,
        streamer_id: &str,
    ) -> AppResult<()> {
        if let Some(streamer) = SessionRepo::find_streamer_by_id(pool, streamer_id).await? {
            let public_snap = Self::get_public_snapshot_for_streamer(pool, &streamer).await?;
            let sid = public_snap
                .active_session
                .as_ref()
                .map(|s| s.id.clone())
                .unwrap_or_default();
            hub.broadcast_public(
                streamer_id,
                &ServerWsMessage::new(
                    "queue.snapshot",
                    sid,
                    serde_json::to_value(&public_snap).unwrap_or_default(),
                ),
            )
            .await;
        }
        Ok(())
    }
}

pub fn generate_claim_code() -> String {
    use rand::Rng;
    const CHARSET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut rng = rand::thread_rng();
    (0..6)
        .map(|_| {
            let idx = rng.gen_range(0..CHARSET.len());
            CHARSET[idx] as char
        })
        .collect()
}
