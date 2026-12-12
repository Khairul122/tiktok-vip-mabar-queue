PRAGMA foreign_keys = ON;

-- 1. Tenant Root: Akun Streamer
CREATE TABLE streamers (
    id TEXT PRIMARY KEY,                          -- UUID v4
    username TEXT NOT NULL UNIQUE,                -- Login username (lowercase)
    slug TEXT NOT NULL UNIQUE,                    -- URL publik permanen /q/:slug (lowercase)
    display_name TEXT NOT NULL,
    tiktok_unique_id TEXT NOT NULL,               -- Handle TikTok (dinormalisasi)
    password_hash TEXT NOT NULL,                  -- Argon2id
    token_version INTEGER NOT NULL DEFAULT 1,     -- Increment saat ganti password untuk revoke sesi
    overlay_token TEXT NOT NULL UNIQUE,           -- Token URL OBS Browser Source
    webhook_key TEXT NOT NULL UNIQUE,             -- Public routing key untuk /webhooks/:provider/:webhook_key
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 2. Kredensial Integrasi & Status Ingestor per Streamer (Terpisah dari profil + Terenkripsi)
CREATE TABLE streamer_integrations (
    streamer_id TEXT PRIMARY KEY REFERENCES streamers(id) ON DELETE CASCADE,
    tiktok_ingestor_enabled INTEGER NOT NULL DEFAULT 0,
    tiktok_euler_override INTEGER NOT NULL DEFAULT 0,
    saweria_stream_key_enc TEXT,                  -- AES-256-GCM base64 (nonce + ciphertext)
    tikfinity_secret_enc TEXT,                    -- AES-256-GCM base64
    sociabuzz_token_enc TEXT,                     -- AES-256-GCM base64
    ingestor_status TEXT NOT NULL DEFAULT 'STOPPED'
        CHECK (ingestor_status IN ('STOPPED', 'CONNECTING', 'CONNECTED', 'DEGRADED', 'STREAM_ENDED')),
    ingestor_last_error TEXT,
    ingestor_last_heartbeat_at TEXT,
    updated_at TEXT NOT NULL
);

-- 3. Moderator per Streamer
CREATE TABLE moderators (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    token_version INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(streamer_id, username)
);

-- 4. Paket VIP per Streamer
CREATE TABLE vip_packages (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('tiktok_gift', 'saweria', 'sociabuzz', 'tikfinity')),
    trigger_key TEXT NOT NULL,
    min_amount INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL,
    tier_weight INTEGER NOT NULL DEFAULT 100,
    matches_granted INTEGER NOT NULL CHECK (matches_granted >= 1),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 5. Sesi Live Mabar
CREATE TABLE stream_sessions (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    session_code TEXT NOT NULL UNIQUE,            -- Kode opsional /q/:streamer_slug/:session_code
    title TEXT NOT NULL,
    game_name TEXT NOT NULL,
    party_size INTEGER NOT NULL DEFAULT 4,
    status TEXT NOT NULL CHECK (status IN ('DRAFT', 'LIVE', 'PAUSED', 'ENDED')),
    regular_queue_open INTEGER NOT NULL DEFAULT 1,
    max_regular_queue INTEGER NOT NULL DEFAULT 50,
    vip_to_regular_ratio INTEGER NOT NULL DEFAULT 3,
    afk_timeout_sec INTEGER NOT NULL DEFAULT 60,
    max_hold_count INTEGER NOT NULL DEFAULT 2,
    skip_consumes_match INTEGER NOT NULL DEFAULT 1,
    match_requeue_mode TEXT NOT NULL DEFAULT 'requeue_tail'
        CHECK (match_requeue_mode IN ('consecutive', 'requeue_tail')),
    carried_from_session_id TEXT REFERENCES stream_sessions(id),
    started_at TEXT,
    ended_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Menjamin maksimal 1 sesi LIVE atau PAUSED per streamer pada satu waktu
CREATE UNIQUE INDEX idx_one_active_session_per_streamer
    ON stream_sessions(streamer_id)
    WHERE status IN ('LIVE', 'PAUSED');

-- 6. Profil Pemain per Streamer
CREATE TABLE players (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    tiktok_user_id TEXT,
    tiktok_unique_id TEXT,
    display_name TEXT NOT NULL,
    default_game_id TEXT,
    default_game_nickname TEXT,
    default_game_server TEXT,
    is_banned INTEGER NOT NULL DEFAULT 0,
    ban_reason TEXT,
    last_seen_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(streamer_id, tiktok_user_id)
);

-- 7. Hak Main VIP (Idempoten PER STREAMER)
CREATE TABLE entitlements (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES stream_sessions(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    package_id TEXT REFERENCES vip_packages(id) ON DELETE SET NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('tiktok_gift', 'saweria', 'sociabuzz', 'tikfinity', 'manual', 'carry_over')),
    external_tx_id TEXT NOT NULL,
    raw_item_name TEXT,
    coin_value INTEGER NOT NULL DEFAULT 0,
    amount_idr INTEGER NOT NULL DEFAULT 0,
    matches_total INTEGER NOT NULL CHECK (matches_total >= 1),
    matches_remaining INTEGER NOT NULL CHECK (matches_remaining >= 0),
    claim_code TEXT NOT NULL,
    claimed_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(streamer_id, source_type, external_tx_id)
);

-- 8. Antrian Aktif & Riwayat
CREATE TABLE queue_entries (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES stream_sessions(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    entitlement_id TEXT REFERENCES entitlements(id) ON DELETE SET NULL,
    tier TEXT NOT NULL CHECK (tier IN ('VIP', 'REGULAR')),
    priority_score INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL,
    game_id_snapshot TEXT,
    game_nickname_snapshot TEXT,
    game_server_snapshot TEXT,
    status TEXT NOT NULL CHECK (status IN (
        'WAITING_CLAIM', 'QUEUED', 'CALLED', 'IN_MATCH',
        'ON_HOLD', 'SKIPPED', 'COMPLETED', 'CANCELLED'
    )),
    hold_count INTEGER NOT NULL DEFAULT 0,
    called_at TEXT,
    afk_deadline_at TEXT,
    matched_at TEXT,
    completed_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 9. Riwayat Match & Peserta
CREATE TABLE match_history (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES stream_sessions(id) ON DELETE CASCADE,
    match_number INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'FINISHED', 'ABORTED')),
    started_at TEXT NOT NULL,
    ended_at TEXT
);

-- 10. Peserta Match
CREATE TABLE match_participants (
    match_id TEXT NOT NULL REFERENCES match_history(id) ON DELETE CASCADE,
    queue_entry_id TEXT NOT NULL REFERENCES queue_entries(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    consumed_match INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (match_id, queue_entry_id)
);

-- 11. Log Ingestion (Dengan Index Retensi Per Streamer)
CREATE TABLE raw_ingestion_events (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    external_event_id TEXT,
    payload_json TEXT NOT NULL,
    processed_status TEXT NOT NULL CHECK (processed_status IN ('PROCESSED', 'IGNORED', 'FAILED')),
    error_message TEXT,
    received_at TEXT NOT NULL
);

-- 12. Filter Kata Kasar
CREATE TABLE profanity_words (
    id TEXT PRIMARY KEY,
    streamer_id TEXT REFERENCES streamers(id) ON DELETE CASCADE, -- NULL = global default
    pattern TEXT NOT NULL,
    is_regex INTEGER NOT NULL DEFAULT 0,
    action TEXT NOT NULL CHECK (action IN ('BLOCK', 'MASK')) DEFAULT 'MASK',
    created_at TEXT NOT NULL
);

-- 13. Audit Log
CREATE TABLE audit_logs (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES stream_sessions(id) ON DELETE SET NULL,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('STREAMER', 'MODERATOR', 'SYSTEM')),
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT,
    detail_json TEXT,
    created_at TEXT NOT NULL
);

-- Index Performa Multi-Tenant
CREATE INDEX idx_sessions_streamer ON stream_sessions(streamer_id, status, created_at DESC);
CREATE INDEX idx_packages_streamer ON vip_packages(streamer_id, source_type, is_active);
CREATE INDEX idx_queue_active ON queue_entries(session_id, status, tier, priority_score DESC, sort_order ASC);
CREATE INDEX idx_queue_streamer_entry ON queue_entries(id, streamer_id);
CREATE INDEX idx_queue_called_global ON queue_entries(status, afk_deadline_at) WHERE status = 'CALLED';
CREATE INDEX idx_entitlements_claim ON entitlements(session_id, claim_code);
CREATE INDEX idx_raw_events_status ON raw_ingestion_events(streamer_id, processed_status, received_at DESC);
CREATE INDEX idx_audit_streamer ON audit_logs(streamer_id, created_at DESC);
