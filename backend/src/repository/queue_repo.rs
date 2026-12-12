use sqlx::{SqliteConnection, SqlitePool};

use crate::domain::models::{Entitlement, Player, QueueEntry, QueueEntryView};
use crate::error::AppResult;

pub struct QueueRepo;

impl QueueRepo {
    pub async fn list_entry_views_by_session(
        pool: &SqlitePool,
        session_id: &str,
    ) -> AppResult<Vec<QueueEntryView>> {
        let rows = sqlx::query_as::<_, QueueEntryView>(
            "SELECT
                q.*,
                p.tiktok_unique_id,
                p.display_name,
                e.matches_total,
                e.matches_remaining,
                e.claim_code
             FROM queue_entries q
             JOIN players p ON p.id = q.player_id
             LEFT JOIN entitlements e ON e.id = q.entitlement_id
             WHERE q.session_id = ?
               AND q.status IN ('WAITING_CLAIM', 'QUEUED', 'CALLED', 'IN_MATCH', 'ON_HOLD')
             ORDER BY
                CASE q.tier WHEN 'VIP' THEN 0 ELSE 1 END ASC,
                q.priority_score DESC,
                q.sort_order ASC",
        )
        .bind(session_id)
        .fetch_all(pool)
        .await?;
        Ok(rows)
    }

    pub async fn find_entry_by_id(
        conn: &mut SqliteConnection,
        entry_id: &str,
    ) -> AppResult<Option<QueueEntry>> {
        let row = sqlx::query_as::<_, QueueEntry>("SELECT * FROM queue_entries WHERE id = ?")
            .bind(entry_id)
            .fetch_optional(conn)
            .await?;
        Ok(row)
    }

    pub async fn find_entry_by_id_scoped(
        conn: &mut SqliteConnection,
        entry_id: &str,
        session_id: &str,
        streamer_id: &str,
    ) -> AppResult<Option<QueueEntry>> {
        let row = sqlx::query_as::<_, QueueEntry>(
            "SELECT * FROM queue_entries WHERE id = ? AND session_id = ? AND streamer_id = ?",
        )
        .bind(entry_id)
        .bind(session_id)
        .bind(streamer_id)
        .fetch_optional(conn)
        .await?;
        Ok(row)
    }

    pub async fn find_entry_view_by_id(
        pool: &SqlitePool,
        entry_id: &str,
    ) -> AppResult<Option<QueueEntryView>> {
        let row = sqlx::query_as::<_, QueueEntryView>(
            "SELECT
                q.*,
                p.tiktok_unique_id,
                p.display_name,
                e.matches_total,
                e.matches_remaining,
                e.claim_code
             FROM queue_entries q
             JOIN players p ON p.id = q.player_id
             LEFT JOIN entitlements e ON e.id = q.entitlement_id
             WHERE q.id = ?",
        )
        .bind(entry_id)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn find_player_by_id(
        conn: &mut SqliteConnection,
        player_id: &str,
    ) -> AppResult<Option<Player>> {
        let row = sqlx::query_as::<_, Player>("SELECT * FROM players WHERE id = ?")
            .bind(player_id)
            .fetch_optional(conn)
            .await?;
        Ok(row)
    }

    pub async fn find_or_create_player(
        conn: &mut SqliteConnection,
        streamer_id: &str,
        tiktok_user_id: Option<&str>,
        tiktok_unique_id: Option<&str>,
        display_name: &str,
        now: &str,
    ) -> AppResult<Player> {
        if let Some(uid) = tiktok_user_id {
            if let Some(existing) = sqlx::query_as::<_, Player>(
                "SELECT * FROM players WHERE streamer_id = ? AND tiktok_user_id = ?",
            )
            .bind(streamer_id)
            .bind(uid)
            .fetch_optional(&mut *conn)
            .await?
            {
                sqlx::query(
                    "UPDATE players SET
                        tiktok_unique_id = COALESCE(?, tiktok_unique_id),
                        display_name = ?,
                        last_seen_at = ?
                     WHERE id = ?",
                )
                .bind(tiktok_unique_id)
                .bind(display_name)
                .bind(now)
                .bind(&existing.id)
                .execute(&mut *conn)
                .await?;

                return Ok(Self::find_player_by_id(conn, &existing.id)
                    .await?
                    .unwrap_or(existing));
            }
        } else if let Some(handle) = tiktok_unique_id {
            if let Some(existing) = sqlx::query_as::<_, Player>(
                "SELECT * FROM players WHERE streamer_id = ? AND LOWER(tiktok_unique_id) = LOWER(?) LIMIT 1",
            )
            .bind(streamer_id)
            .bind(handle)
            .fetch_optional(&mut *conn)
            .await?
            {
                sqlx::query(
                    "UPDATE players SET display_name = ?, last_seen_at = ? WHERE id = ?",
                )
                .bind(display_name)
                .bind(now)
                .bind(&existing.id)
                .execute(&mut *conn)
                .await?;

                return Ok(Self::find_player_by_id(conn, &existing.id)
                    .await?
                    .unwrap_or(existing));
            }
        }

        let player = Player {
            id: uuid::Uuid::new_v4().to_string(),
            streamer_id: streamer_id.to_string(),
            tiktok_user_id: tiktok_user_id.map(str::to_string),
            tiktok_unique_id: tiktok_unique_id.map(str::to_string),
            display_name: display_name.to_string(),
            default_game_id: None,
            default_game_nickname: None,
            default_game_server: None,
            is_banned: 0,
            ban_reason: None,
            last_seen_at: now.to_string(),
            created_at: now.to_string(),
        };

        sqlx::query(
            "INSERT INTO players (
                id, streamer_id, tiktok_user_id, tiktok_unique_id, display_name,
                default_game_id, default_game_nickname, default_game_server,
                is_banned, ban_reason, last_seen_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&player.id)
        .bind(&player.streamer_id)
        .bind(&player.tiktok_user_id)
        .bind(&player.tiktok_unique_id)
        .bind(&player.display_name)
        .bind(&player.default_game_id)
        .bind(&player.default_game_nickname)
        .bind(&player.default_game_server)
        .bind(player.is_banned)
        .bind(&player.ban_reason)
        .bind(&player.last_seen_at)
        .bind(&player.created_at)
        .execute(&mut *conn)
        .await?;

        Ok(player)
    }

    pub async fn update_player_default_game(
        conn: &mut SqliteConnection,
        player_id: &str,
        game_id: &str,
        game_nickname: Option<&str>,
        game_server: Option<&str>,
    ) -> AppResult<()> {
        sqlx::query(
            "UPDATE players SET
                default_game_id = ?,
                default_game_nickname = COALESCE(?, default_game_nickname),
                default_game_server = COALESCE(?, default_game_server)
             WHERE id = ?",
        )
        .bind(game_id)
        .bind(game_nickname)
        .bind(game_server)
        .bind(player_id)
        .execute(conn)
        .await?;
        Ok(())
    }

    pub async fn set_player_ban(
        pool: &SqlitePool,
        streamer_id: &str,
        player_id: &str,
        banned: bool,
        reason: Option<&str>,
    ) -> AppResult<u64> {
        let res = sqlx::query(
            "UPDATE players SET is_banned = ?, ban_reason = ? WHERE id = ? AND streamer_id = ?",
        )
        .bind(if banned { 1i64 } else { 0i64 })
        .bind(reason)
        .bind(player_id)
        .bind(streamer_id)
        .execute(pool)
        .await?;
        Ok(res.rows_affected())
    }

    pub async fn find_entitlement_by_external_tx(
        conn: &mut SqliteConnection,
        streamer_id: &str,
        source_type: &str,
        external_tx_id: &str,
    ) -> AppResult<Option<Entitlement>> {
        let row = sqlx::query_as::<_, Entitlement>(
            "SELECT * FROM entitlements
             WHERE streamer_id = ? AND source_type = ? AND external_tx_id = ?",
        )
        .bind(streamer_id)
        .bind(source_type)
        .bind(external_tx_id)
        .fetch_optional(conn)
        .await?;
        Ok(row)
    }

    pub async fn find_entitlement_by_id(
        conn: &mut SqliteConnection,
        entitlement_id: &str,
    ) -> AppResult<Option<Entitlement>> {
        let row = sqlx::query_as::<_, Entitlement>("SELECT * FROM entitlements WHERE id = ?")
            .bind(entitlement_id)
            .fetch_optional(conn)
            .await?;
        Ok(row)
    }

    pub async fn find_entitlement_by_claim_code(
        conn: &mut SqliteConnection,
        session_id: &str,
        claim_code: &str,
    ) -> AppResult<Option<Entitlement>> {
        let row = sqlx::query_as::<_, Entitlement>(
            "SELECT * FROM entitlements WHERE session_id = ? AND UPPER(claim_code) = UPPER(?)",
        )
        .bind(session_id)
        .bind(claim_code)
        .fetch_optional(conn)
        .await?;
        Ok(row)
    }

    pub async fn insert_entitlement(
        conn: &mut SqliteConnection,
        ent: &Entitlement,
    ) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO entitlements (
                id, streamer_id, session_id, player_id, package_id, source_type, external_tx_id,
                raw_item_name, coin_value, amount_idr, matches_total, matches_remaining,
                claim_code, claimed_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&ent.id)
        .bind(&ent.streamer_id)
        .bind(&ent.session_id)
        .bind(&ent.player_id)
        .bind(&ent.package_id)
        .bind(&ent.source_type)
        .bind(&ent.external_tx_id)
        .bind(&ent.raw_item_name)
        .bind(ent.coin_value)
        .bind(ent.amount_idr)
        .bind(ent.matches_total)
        .bind(ent.matches_remaining)
        .bind(&ent.claim_code)
        .bind(&ent.claimed_at)
        .bind(&ent.created_at)
        .execute(conn)
        .await?;
        Ok(())
    }

    pub async fn next_sort_order(
        conn: &mut SqliteConnection,
        session_id: &str,
    ) -> AppResult<i64> {
        let max_order: Option<i64> = sqlx::query_scalar(
            "SELECT MAX(sort_order) FROM queue_entries WHERE session_id = ?",
        )
        .bind(session_id)
        .fetch_one(conn)
        .await?;
        Ok(max_order.unwrap_or(0) + 1)
    }

    pub async fn min_vip_sort_order(
        conn: &mut SqliteConnection,
        session_id: &str,
    ) -> AppResult<Option<i64>> {
        let min_order: Option<i64> = sqlx::query_scalar(
            "SELECT MIN(sort_order) FROM queue_entries
             WHERE session_id = ? AND tier = 'VIP' AND status = 'QUEUED'",
        )
        .bind(session_id)
        .fetch_one(conn)
        .await?;
        Ok(min_order)
    }

    pub async fn count_active_regular(
        conn: &mut SqliteConnection,
        session_id: &str,
    ) -> AppResult<i64> {
        let cnt: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM queue_entries
             WHERE session_id = ? AND tier = 'REGULAR'
               AND status IN ('QUEUED', 'CALLED', 'ON_HOLD')",
        )
        .bind(session_id)
        .fetch_one(conn)
        .await?;
        Ok(cnt)
    }

    pub async fn has_active_regular_for_player(
        conn: &mut SqliteConnection,
        session_id: &str,
        player_id: &str,
    ) -> AppResult<bool> {
        let cnt: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM queue_entries
             WHERE session_id = ? AND player_id = ? AND tier = 'REGULAR'
               AND status IN ('QUEUED', 'CALLED', 'IN_MATCH', 'ON_HOLD')",
        )
        .bind(session_id)
        .bind(player_id)
        .fetch_one(conn)
        .await?;
        Ok(cnt > 0)
    }

    pub async fn insert_queue_entry(
        conn: &mut SqliteConnection,
        entry: &QueueEntry,
    ) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO queue_entries (
                id, streamer_id, session_id, player_id, entitlement_id, tier, priority_score, sort_order,
                game_id_snapshot, game_nickname_snapshot, game_server_snapshot, status,
                hold_count, called_at, afk_deadline_at, matched_at, completed_at, notes,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&entry.id)
        .bind(&entry.streamer_id)
        .bind(&entry.session_id)
        .bind(&entry.player_id)
        .bind(&entry.entitlement_id)
        .bind(&entry.tier)
        .bind(entry.priority_score)
        .bind(entry.sort_order)
        .bind(&entry.game_id_snapshot)
        .bind(&entry.game_nickname_snapshot)
        .bind(&entry.game_server_snapshot)
        .bind(&entry.status)
        .bind(entry.hold_count)
        .bind(&entry.called_at)
        .bind(&entry.afk_deadline_at)
        .bind(&entry.matched_at)
        .bind(&entry.completed_at)
        .bind(&entry.notes)
        .bind(&entry.created_at)
        .bind(&entry.updated_at)
        .execute(conn)
        .await?;
        Ok(())
    }

    pub async fn insert_audit_log(
        conn: &mut SqliteConnection,
        streamer_id: &str,
        session_id: Option<&str>,
        actor_type: &str,
        actor_id: &str,
        action: &str,
        target_id: Option<&str>,
        detail_json: Option<&str>,
        now: &str,
    ) -> AppResult<()> {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO audit_logs (
                id, streamer_id, session_id, actor_type, actor_id, action, target_id, detail_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id)
        .bind(streamer_id)
        .bind(session_id)
        .bind(actor_type)
        .bind(actor_id)
        .bind(action)
        .bind(target_id)
        .bind(detail_json)
        .bind(now)
        .execute(conn)
        .await?;
        Ok(())
    }

    pub async fn insert_raw_ingestion_event(
        pool: &SqlitePool,
        streamer_id: &str,
        source: &str,
        external_event_id: Option<&str>,
        payload_json: &str,
        processed_status: &str,
        error_message: Option<&str>,
        received_at: &str,
    ) -> AppResult<String> {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO raw_ingestion_events (
                id, streamer_id, source, external_event_id, payload_json,
                processed_status, error_message, received_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(streamer_id)
        .bind(source)
        .bind(external_event_id)
        .bind(payload_json)
        .bind(processed_status)
        .bind(error_message)
        .bind(received_at)
        .execute(pool)
        .await?;
        Ok(id)
    }

    pub async fn update_raw_ingestion_status(
        pool: &SqlitePool,
        id: &str,
        processed_status: &str,
        error_message: Option<&str>,
    ) -> AppResult<()> {
        sqlx::query(
            "UPDATE raw_ingestion_events SET processed_status = ?, error_message = ? WHERE id = ?",
        )
        .bind(processed_status)
        .bind(error_message)
        .bind(id)
        .execute(pool)
        .await?;
        Ok(())
    }
}
