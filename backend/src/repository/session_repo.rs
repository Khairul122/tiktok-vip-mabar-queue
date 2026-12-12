use sqlx::{SqliteConnection, SqlitePool};

use crate::domain::models::{
    DesiredRoom, Moderator, ProfanityWord, RawIngestionEventView, StreamSession, Streamer,
    StreamerIntegration,
};
use crate::error::{AppError, AppResult};

pub struct SessionRepo;

impl SessionRepo {
    // ── Streamers ─────────────────────────────────────────────────────────────

    pub async fn find_streamer_by_id(
        pool: &SqlitePool,
        streamer_id: &str,
    ) -> AppResult<Option<Streamer>> {
        let row = sqlx::query_as::<_, Streamer>("SELECT * FROM streamers WHERE id = ?")
            .bind(streamer_id)
            .fetch_optional(pool)
            .await?;
        Ok(row)
    }

    pub async fn find_streamer_by_username(
        pool: &SqlitePool,
        username: &str,
    ) -> AppResult<Option<Streamer>> {
        let row = sqlx::query_as::<_, Streamer>(
            "SELECT * FROM streamers WHERE LOWER(username) = LOWER(?)",
        )
        .bind(username.trim())
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn find_streamer_by_slug(
        pool: &SqlitePool,
        slug: &str,
    ) -> AppResult<Option<Streamer>> {
        let row =
            sqlx::query_as::<_, Streamer>("SELECT * FROM streamers WHERE LOWER(slug) = LOWER(?)")
                .bind(slug.trim())
                .fetch_optional(pool)
                .await?;
        Ok(row)
    }

    pub async fn find_streamer_by_slug_or_username(
        pool: &SqlitePool,
        slug_or_username: &str,
    ) -> AppResult<Option<Streamer>> {
        let trimmed = slug_or_username.trim();
        let row = sqlx::query_as::<_, Streamer>(
            "SELECT * FROM streamers
             WHERE (LOWER(slug) = LOWER(?) OR LOWER(username) = LOWER(?))
               AND is_active = 1
             LIMIT 1",
        )
        .bind(trimmed)
        .bind(trimmed)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn find_streamer_by_overlay_token(
        pool: &SqlitePool,
        overlay_token: &str,
    ) -> AppResult<Option<Streamer>> {
        let row = sqlx::query_as::<_, Streamer>(
            "SELECT * FROM streamers WHERE overlay_token = ? AND is_active = 1",
        )
        .bind(overlay_token)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn find_streamer_by_webhook_key(
        pool: &SqlitePool,
        webhook_key: &str,
    ) -> AppResult<Option<Streamer>> {
        let row = sqlx::query_as::<_, Streamer>(
            "SELECT * FROM streamers WHERE webhook_key = ? AND is_active = 1",
        )
        .bind(webhook_key)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn insert_streamer_tx(
        conn: &mut SqliteConnection,
        streamer: &Streamer,
        now: &str,
    ) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO streamers (
                id, username, slug, display_name, tiktok_unique_id, password_hash,
                token_version, overlay_token, webhook_key, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&streamer.id)
        .bind(&streamer.username)
        .bind(&streamer.slug)
        .bind(&streamer.display_name)
        .bind(&streamer.tiktok_unique_id)
        .bind(&streamer.password_hash)
        .bind(streamer.token_version)
        .bind(&streamer.overlay_token)
        .bind(&streamer.webhook_key)
        .bind(streamer.is_active)
        .bind(&streamer.created_at)
        .bind(&streamer.updated_at)
        .execute(&mut *conn)
        .await?;

        sqlx::query(
            "INSERT INTO streamer_integrations (
                streamer_id, tiktok_ingestor_enabled, tiktok_euler_override,
                ingestor_status, updated_at
            ) VALUES (?, 0, 0, 'STOPPED', ?)",
        )
        .bind(&streamer.id)
        .bind(now)
        .execute(&mut *conn)
        .await?;

        Ok(())
    }

    pub async fn update_streamer_profile(
        pool: &SqlitePool,
        streamer_id: &str,
        display_name: &str,
        slug: &str,
        tiktok_unique_id: &str,
        now: &str,
    ) -> AppResult<()> {
        let res = sqlx::query(
            "UPDATE streamers SET
                display_name = ?,
                slug = ?,
                tiktok_unique_id = ?,
                updated_at = ?
             WHERE id = ?",
        )
        .bind(display_name)
        .bind(slug)
        .bind(tiktok_unique_id)
        .bind(now)
        .bind(streamer_id)
        .execute(pool)
        .await;

        if let Err(e) = res {
            if e.to_string().contains("UNIQUE") {
                return Err(AppError::Conflict("Slug sudah digunakan streamer lain".into()));
            }
            return Err(e.into());
        }
        Ok(())
    }

    pub async fn rotate_overlay_token(
        pool: &SqlitePool,
        streamer_id: &str,
        new_token: &str,
        now: &str,
    ) -> AppResult<()> {
        sqlx::query("UPDATE streamers SET overlay_token = ?, updated_at = ? WHERE id = ?")
            .bind(new_token)
            .bind(now)
            .bind(streamer_id)
            .execute(pool)
            .await?;
        Ok(())
    }

    pub async fn rotate_webhook_key(
        pool: &SqlitePool,
        streamer_id: &str,
        new_key: &str,
        now: &str,
    ) -> AppResult<()> {
        sqlx::query("UPDATE streamers SET webhook_key = ?, updated_at = ? WHERE id = ?")
            .bind(new_key)
            .bind(now)
            .bind(streamer_id)
            .execute(pool)
            .await?;
        Ok(())
    }

    // ── Streamer Integrations ─────────────────────────────────────────────────

    pub async fn get_integration(
        pool: &SqlitePool,
        streamer_id: &str,
    ) -> AppResult<Option<StreamerIntegration>> {
        let row = sqlx::query_as::<_, StreamerIntegration>(
            "SELECT * FROM streamer_integrations WHERE streamer_id = ?",
        )
        .bind(streamer_id)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn upsert_integration(
        pool: &SqlitePool,
        integ: &StreamerIntegration,
    ) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO streamer_integrations (
                streamer_id, tiktok_ingestor_enabled, tiktok_euler_override,
                saweria_stream_key_enc, tikfinity_secret_enc, sociabuzz_token_enc,
                ingestor_status, ingestor_last_error, ingestor_last_heartbeat_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(streamer_id) DO UPDATE SET
                tiktok_ingestor_enabled = excluded.tiktok_ingestor_enabled,
                tiktok_euler_override = excluded.tiktok_euler_override,
                saweria_stream_key_enc = excluded.saweria_stream_key_enc,
                tikfinity_secret_enc = excluded.tikfinity_secret_enc,
                sociabuzz_token_enc = excluded.sociabuzz_token_enc,
                updated_at = excluded.updated_at",
        )
        .bind(&integ.streamer_id)
        .bind(integ.tiktok_ingestor_enabled)
        .bind(integ.tiktok_euler_override)
        .bind(&integ.saweria_stream_key_enc)
        .bind(&integ.tikfinity_secret_enc)
        .bind(&integ.sociabuzz_token_enc)
        .bind(&integ.ingestor_status)
        .bind(&integ.ingestor_last_error)
        .bind(&integ.ingestor_last_heartbeat_at)
        .bind(&integ.updated_at)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn set_ingestor_enabled(
        pool: &SqlitePool,
        streamer_id: &str,
        enabled: bool,
        status: &str,
        last_error: Option<&str>,
        now: &str,
    ) -> AppResult<()> {
        sqlx::query(
            "UPDATE streamer_integrations SET
                tiktok_ingestor_enabled = ?,
                ingestor_status = ?,
                ingestor_last_error = ?,
                updated_at = ?
             WHERE streamer_id = ?",
        )
        .bind(if enabled { 1i64 } else { 0i64 })
        .bind(status)
        .bind(last_error)
        .bind(now)
        .bind(streamer_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn update_ingestor_status_from_event(
        pool: &SqlitePool,
        streamer_id: &str,
        status: &str,
        last_error: Option<&str>,
        disable_on_stream_end: bool,
        now: &str,
    ) -> AppResult<()> {
        sqlx::query(
            "UPDATE streamer_integrations SET
                ingestor_status = ?,
                ingestor_last_error = ?,
                ingestor_last_heartbeat_at = ?,
                tiktok_ingestor_enabled = CASE WHEN ? THEN 0 ELSE tiktok_ingestor_enabled END,
                updated_at = ?
             WHERE streamer_id = ?",
        )
        .bind(status)
        .bind(last_error)
        .bind(now)
        .bind(if disable_on_stream_end { 1i64 } else { 0i64 })
        .bind(now)
        .bind(streamer_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn list_desired_ingestor_rooms(pool: &SqlitePool) -> AppResult<Vec<DesiredRoom>> {
        let rows = sqlx::query_as::<_, DesiredRoom>(
            "SELECT DISTINCT s.id AS streamer_id, s.tiktok_unique_id
             FROM streamers s
             JOIN streamer_integrations si ON si.streamer_id = s.id
             JOIN stream_sessions ss ON ss.streamer_id = s.id
             WHERE s.is_active = 1
               AND si.tiktok_ingestor_enabled = 1
               AND ss.status IN ('LIVE', 'PAUSED')
             ORDER BY s.created_at ASC",
        )
        .fetch_all(pool)
        .await?;
        Ok(rows)
    }

    pub async fn list_ingestion_logs(
        pool: &SqlitePool,
        streamer_id: &str,
        limit: i64,
    ) -> AppResult<Vec<RawIngestionEventView>> {
        let rows = sqlx::query_as::<_, RawIngestionEventView>(
            "SELECT id, streamer_id, source, external_event_id, payload_json,
                    processed_status, error_message, received_at
             FROM raw_ingestion_events
             WHERE streamer_id = ?
             ORDER BY received_at DESC
             LIMIT ?",
        )
        .bind(streamer_id)
        .bind(limit)
        .fetch_all(pool)
        .await?;
        Ok(rows)
    }

    // ── Moderators ────────────────────────────────────────────────────────────

    pub async fn find_moderator_by_id(
        pool: &SqlitePool,
        streamer_id: &str,
        mod_id: &str,
    ) -> AppResult<Option<Moderator>> {
        let row = sqlx::query_as::<_, Moderator>(
            "SELECT * FROM moderators WHERE id = ? AND streamer_id = ?",
        )
        .bind(mod_id)
        .bind(streamer_id)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn find_moderator_by_streamer_and_username(
        pool: &SqlitePool,
        streamer_id: &str,
        username: &str,
    ) -> AppResult<Option<Moderator>> {
        let row = sqlx::query_as::<_, Moderator>(
            "SELECT * FROM moderators
             WHERE streamer_id = ? AND LOWER(username) = LOWER(?) AND is_active = 1
             LIMIT 1",
        )
        .bind(streamer_id)
        .bind(username.trim())
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn list_moderators_by_streamer(
        pool: &SqlitePool,
        streamer_id: &str,
    ) -> AppResult<Vec<Moderator>> {
        let rows = sqlx::query_as::<_, Moderator>(
            "SELECT * FROM moderators WHERE streamer_id = ? ORDER BY created_at ASC",
        )
        .bind(streamer_id)
        .fetch_all(pool)
        .await?;
        Ok(rows)
    }

    pub async fn create_moderator(pool: &SqlitePool, m: &Moderator) -> AppResult<()> {
        let res = sqlx::query(
            "INSERT INTO moderators (
                id, streamer_id, username, display_name, password_hash,
                token_version, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&m.id)
        .bind(&m.streamer_id)
        .bind(&m.username)
        .bind(&m.display_name)
        .bind(&m.password_hash)
        .bind(m.token_version)
        .bind(m.is_active)
        .bind(&m.created_at)
        .bind(&m.updated_at)
        .execute(pool)
        .await;

        if let Err(e) = res {
            if e.to_string().contains("UNIQUE") {
                return Err(AppError::Conflict(
                    "Username moderator sudah dipakai di streamer ini".into(),
                ));
            }
            return Err(e.into());
        }
        Ok(())
    }

    pub async fn update_moderator(pool: &SqlitePool, m: &Moderator) -> AppResult<()> {
        sqlx::query(
            "UPDATE moderators SET
                display_name = ?,
                password_hash = ?,
                token_version = ?,
                is_active = ?,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(&m.display_name)
        .bind(&m.password_hash)
        .bind(m.token_version)
        .bind(m.is_active)
        .bind(&m.updated_at)
        .bind(&m.id)
        .bind(&m.streamer_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn delete_moderator(
        pool: &SqlitePool,
        streamer_id: &str,
        mod_id: &str,
    ) -> AppResult<u64> {
        let res = sqlx::query("DELETE FROM moderators WHERE id = ? AND streamer_id = ?")
            .bind(mod_id)
            .bind(streamer_id)
            .execute(pool)
            .await?;
        Ok(res.rows_affected())
    }

    // ── Stream Sessions ───────────────────────────────────────────────────────

    pub async fn list_sessions_by_streamer(
        pool: &SqlitePool,
        streamer_id: &str,
    ) -> AppResult<Vec<StreamSession>> {
        let rows = sqlx::query_as::<_, StreamSession>(
            "SELECT * FROM stream_sessions
             WHERE streamer_id = ?
             ORDER BY
                CASE status WHEN 'LIVE' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'DRAFT' THEN 2 ELSE 3 END ASC,
                created_at DESC
             LIMIT 30",
        )
        .bind(streamer_id)
        .fetch_all(pool)
        .await?;
        Ok(rows)
    }

    pub async fn find_session_by_id(
        pool: &SqlitePool,
        session_id: &str,
    ) -> AppResult<Option<StreamSession>> {
        let row = sqlx::query_as::<_, StreamSession>("SELECT * FROM stream_sessions WHERE id = ?")
            .bind(session_id)
            .fetch_optional(pool)
            .await?;
        Ok(row)
    }

    pub async fn find_session_by_code(
        pool: &SqlitePool,
        code: &str,
    ) -> AppResult<Option<StreamSession>> {
        let row = sqlx::query_as::<_, StreamSession>(
            "SELECT * FROM stream_sessions WHERE session_code = ?",
        )
        .bind(code)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn find_active_session_for_streamer(
        pool: &SqlitePool,
        streamer_id: &str,
    ) -> AppResult<Option<StreamSession>> {
        let row = sqlx::query_as::<_, StreamSession>(
            "SELECT * FROM stream_sessions
             WHERE streamer_id = ? AND status IN ('LIVE', 'PAUSED')
             ORDER BY CASE status WHEN 'LIVE' THEN 0 ELSE 1 END, created_at DESC
             LIMIT 1",
        )
        .bind(streamer_id)
        .fetch_optional(pool)
        .await?;
        Ok(row)
    }

    pub async fn create_session(pool: &SqlitePool, session: &StreamSession) -> AppResult<()> {
        let res = sqlx::query(
            "INSERT INTO stream_sessions (
                id, streamer_id, session_code, title, game_name, party_size, status,
                regular_queue_open, max_regular_queue, vip_to_regular_ratio, afk_timeout_sec,
                max_hold_count, skip_consumes_match, match_requeue_mode, carried_from_session_id,
                started_at, ended_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&session.id)
        .bind(&session.streamer_id)
        .bind(&session.session_code)
        .bind(&session.title)
        .bind(&session.game_name)
        .bind(session.party_size)
        .bind(&session.status)
        .bind(session.regular_queue_open)
        .bind(session.max_regular_queue)
        .bind(session.vip_to_regular_ratio)
        .bind(session.afk_timeout_sec)
        .bind(session.max_hold_count)
        .bind(session.skip_consumes_match)
        .bind(&session.match_requeue_mode)
        .bind(&session.carried_from_session_id)
        .bind(&session.started_at)
        .bind(&session.ended_at)
        .bind(&session.created_at)
        .bind(&session.updated_at)
        .execute(pool)
        .await;

        if let Err(e) = res {
            let msg = e.to_string();
            if msg.contains("idx_one_active_session_per_streamer") || msg.contains("UNIQUE") {
                return Err(AppError::Conflict(
                    "Streamer sudah memiliki sesi LIVE atau PAUSED aktif. Akhiri sesi lama terlebih dahulu.".into(),
                ));
            }
            return Err(e.into());
        }
        Ok(())
    }

    pub async fn update_session_settings(
        pool: &SqlitePool,
        session: &StreamSession,
    ) -> AppResult<()> {
        let res = sqlx::query(
            "UPDATE stream_sessions SET
                title = ?,
                game_name = ?,
                party_size = ?,
                status = ?,
                regular_queue_open = ?,
                max_regular_queue = ?,
                vip_to_regular_ratio = ?,
                afk_timeout_sec = ?,
                max_hold_count = ?,
                skip_consumes_match = ?,
                match_requeue_mode = ?,
                started_at = ?,
                ended_at = ?,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(&session.title)
        .bind(&session.game_name)
        .bind(session.party_size)
        .bind(&session.status)
        .bind(session.regular_queue_open)
        .bind(session.max_regular_queue)
        .bind(session.vip_to_regular_ratio)
        .bind(session.afk_timeout_sec)
        .bind(session.max_hold_count)
        .bind(session.skip_consumes_match)
        .bind(&session.match_requeue_mode)
        .bind(&session.started_at)
        .bind(&session.ended_at)
        .bind(&session.updated_at)
        .bind(&session.id)
        .bind(&session.streamer_id)
        .execute(pool)
        .await;

        if let Err(e) = res {
            if e.to_string().contains("idx_one_active_session_per_streamer") {
                return Err(AppError::Conflict(
                    "Streamer sudah memiliki sesi LIVE atau PAUSED aktif".into(),
                ));
            }
            return Err(e.into());
        }
        Ok(())
    }

    // ── Profanity Words ───────────────────────────────────────────────────────

    pub async fn list_profanity_words(
        pool: &SqlitePool,
        streamer_id: &str,
    ) -> AppResult<Vec<ProfanityWord>> {
        let rows = sqlx::query_as::<_, ProfanityWord>(
            "SELECT * FROM profanity_words WHERE streamer_id = ? ORDER BY created_at DESC",
        )
        .bind(streamer_id)
        .fetch_all(pool)
        .await?;
        Ok(rows)
    }

    pub async fn create_profanity_word(pool: &SqlitePool, w: &ProfanityWord) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO profanity_words (id, streamer_id, pattern, is_regex, action, created_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(&w.id)
        .bind(&w.streamer_id)
        .bind(&w.pattern)
        .bind(w.is_regex)
        .bind(&w.action)
        .bind(&w.created_at)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn delete_profanity_word(
        pool: &SqlitePool,
        streamer_id: &str,
        word_id: &str,
    ) -> AppResult<u64> {
        let res = sqlx::query("DELETE FROM profanity_words WHERE id = ? AND streamer_id = ?")
            .bind(word_id)
            .bind(streamer_id)
            .execute(pool)
            .await?;
        Ok(res.rows_affected())
    }
}
