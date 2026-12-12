# Plan Perombakan (Rewrite) Arsitektur Multi-Streamer: Sistem Antrian Mabar VIP TikTok Live

**Tanggal:** 12 Desember 2026  
**Disusun oleh:** Software Architect  
**Status:** Draft Rencana Rewrite (Belum Ada Kode yang Diubah)  
**Target Lokasi Proyek:** `D:\portofolio\tiktok-vip-mabar-queue`

---

## 1. Ringkasan Eksekutif & Tujuan

Proyek **Sistem Antrian Mabar VIP TikTok Live** versi 1.0 (`PRD.md`, `TECH.md`, `backend/`, `ingestor-node/`, `frontend/`) sudah menyertakan kolom `streamer_id` di beberapa tabel database, namun **implementasi operasionalnya secara efektif masih *single-streamer* (*single-tenant*)**. Sistem hanya bisa melayani satu streamer pada satu waktu karena:
1. Sidecar `ingestor-node` hanya membaca satu variabel environment (`STREAMER_ID` & `TIKTOK_UNIQUE_ID`) dan membuka tepat satu koneksi `TikTokLiveConnection`.
2. Backend Rust tidak menyediakan registrasi mandiri, manajemen profil/integrasi per streamer, manajemen moderator, maupun daftar sesi aktif.
3. Terdapat beberapa celah isolasi lintas tenant (*cross-tenant leaks* & *IDOR*) pada autentikasi moderator, fallback secret webhook global `.env`, constraint idempotensi global, `batch_start_handler`, dan broadcast WebSocket publik.

**Tujuan Rewrite:** Merombak sistem menjadi platform **Multi-Streamer / Multi-Tenant penuh** yang aman, terisolasi per `streamer_id`, mendukung onboarding mandiri banyak streamer secara bersamaan, memiliki URL permanen per streamer untuk bio TikTok & OBS, serta mampu mengelola banyak koneksi room TikTok Live secara paralel dari satu *control plane*.

### 1.1 Ruang Lingkup (Scope) & Non-Goals

| Termasuk dalam Rewrite (In-Scope) | Di Luar Lingkup Fase Ini (Non-Goals) |
|-----------------------------------|--------------------------------------|
| Registrasi mandiri streamer & login terpisah untuk Streamer/Moderator | Billing/langganan SaaS otomatis (Midtrans/Xendit/Stripe) |
| Isolasi penuh data & otorisasi berbasis `streamer_id` | Multi-region cluster dengan Redis Pub/Sub (disiapkan arsitekturnya, tetapi implementasi masih 1 node Rust + 1 node `ingestor-node`) |
| Enkripsi secret integrasi per streamer (Saweria, TikFinity, SociaBuzz) | OAuth resmi TikTok (karena TikTok tidak menyediakan API chat/gift publik) |
| Arsitektur `ingestor-node` Multi-Room + Control Plane API & Auto-Reconcile | Auto-scaling Kubernetes pods |
| URL permanen publik `/q/:streamerSlug` & OBS `/overlay/:overlayToken` | Fitur bidding/lelang slot atau Discord bot |
| Manajemen Moderator & Pengaturan Integrasi di Frontend | Migrasi paksa database lama v1 jika tidak diperlukan (rewrite memakai skema baru yang bersih) |

### 1.2 Asumsi & Status Verifikasi

| No | Asumsi | Status | Catatan |
|----|--------|--------|---------|
| A1 | Backend utama tetap **Rust (Axum 0.8 + Tokio + SQLx 0.8)** dengan **SQLite WAL** sebagai default lokal/VPS tunggal, namun DDL & query didesain portable menuju **PostgreSQL**. | **Terverifikasi** | Dikonfirmasi dari `backend/Cargo.toml` dan `TECH.md`. |
| A2 | Sidecar `ingestor-node` (`tiktok-live-connector ^2.0.0`) tetap menjadi konektor TikTok Live utama. | **Terverifikasi** | Dikonfirmasi dari `ingestor-node/package.json` dan `ingestor-node/src/index.ts`. |
| A3 | Untuk menangani banyak room TikTok Live bersamaan dari satu IP VPS, penggunaan `EULERSTREAM_API_KEY` (atau proxy pool) sangat disarankan guna menghindari `429` / `DEVICE_BLOCKED`. | **Terverifikasi (dari TECH.md)** | Free tier EulerStream memiliki batas rate limit bersama. |
| A4 | Database saat ini (`backend/data/mabar_queue.db`) baru berisi data demo/uji, sehingga rewrite diizinkan membuat migrasi baru bersih (`reset/re-init DB` atau migrasi terpisah). | **Perlu Konfirmasi User** | Jika sudah ada data produksi streamer yang harus dipertahankan, perlu script migrasi data tambahan. |

---

## 2. Hasil Audit Kondisi Saat Ini (Bottleneck Single-Streamer & Celah Lintas Tenant)

Berdasarkan inspeksi langsung terhadap `PRD.md`, `TECH.md`, `backend/`, `ingestor-node/`, dan `frontend/`, berikut seluruh titik yang mengunci sistem ke *single-streamer* atau berbahaya bila dipakai multi-tenant:

### 2.1 Bottleneck Arsitektur & Operasional
1. **`ingestor-node/src/index.ts` (baris 13–24, 40–104) terkunci pada 1 room per proses:**
   - Memaksa `STREAMER_ID` dan `TIKTOK_UNIQUE_ID` dari `process.env`; langsung `process.exit(1)` bila kosong.
   - Hanya membuat satu instance `new TikTokLiveConnection(TIKTOK_UNIQUE_ID, ...)`. Tidak ada worker manager, tidak ada API start/stop room dinamis, dan tidak ada mekanisme otomatis menyambung ulang room untuk streamer yang baru mulai LIVE.
2. **Tidak ada Registrasi Streamer, Pengaturan Profil, & Manajemen Moderator (`backend/src/api/auth.rs`, `backend/src/lib.rs`, `backend/src/seed.rs`):**
   - Hanya tersedia `POST /api/v1/auth/login` dan `GET /api/v1/auth/me`. Akun streamer & moderator hanya berasal dari `seed_demo_data()` (`demo_streamer`, `demo_mod`).
   - Tidak ada endpoint `POST /api/v1/auth/register`, ubah `@tiktok_unique_id`, rotasi token, maupun CRUD moderator oleh streamer.
3. **Tidak ada Pengaturan Integrasi Webhook di API maupun UI (`backend/src/config.rs`, `frontend/src/pages/DashboardPage.tsx`):**
   - Tidak ada endpoint untuk menyimpan `saweria_stream_key`, `tikfinity_secret`, dan `sociabuzz_token` per streamer.
   - Tabel `streamers` menyimpan ketiga secret tersebut dalam bentuk **plaintext**, bukan terenkripsi *at-rest*.
4. **Tidak ada `GET /api/v1/sessions` (`backend/src/lib.rs`, `frontend/src/pages/DashboardPage.tsx` baris 136–138, 619–660):**
   - Dashboard mengandalkan `localStorage` (`mabar_active_session_<streamer_id>`) atau meminta pengguna menempel UUID sesi secara manual. Moderator yang login di perangkat baru tidak bisa melihat daftar sesi aktif milik streamernya.
5. **Tidak ada URL Publik Permanen per Streamer (`backend/src/services/queue_service.rs` baris 949–953, `frontend/src/pages/PublicQueuePage.tsx`):**
   - Setiap carry-over membuat `public_slug` acak baru (misal `demo-6f1a2b`), sehingga streamer tidak punya link permanen (seperti `/q/:streamer_slug`) untuk dipasang di bio TikTok.
6. **`backend/src/adapters/native_tiktok.rs` (baris 10–26) masih stub kosong:**
   - Hanya melakukan `tracing::info!` dan menunggu `shutdown_rx`; belum memproses event apa pun dan belum dirancang multi-room.

### 2.2 Bug & Celah Keamanan Lintas Tenant (Critical Findings)
1. **Tabrakan Login Moderator Lintas Tenant (`backend/src/repository/session_repo.rs` baris 31–42, `backend/src/api/auth.rs` baris 174–194):**
   - Skema SQL `moderators` mendefinisikan `UNIQUE(streamer_id, username)`, yang berarti Streamer A dan Streamer B boleh sama-sama punya moderator bernama `mod1`.
   - Namun `SessionRepo::find_moderator_by_username(pool, &req.username)` menjalankan `SELECT * FROM moderators WHERE username = ? AND is_active = 1 LIMIT 1` **tanpa filter `streamer_id`**! Akibatnya hanya moderator pertama di DB yang pernah ditemukan, atau bisa salah masuk ke tenant lain.
   - Selain itu, `login_handler` mengecek tabel `streamers` lalu `moderators` secara berurutan — jika moderator di tenant B memiliki username yang sama dengan streamer A, ia bisa bentrok atau tertolak.
2. **Fallback Secret Webhook Global `.env` (`backend/src/api/webhook_routes.rs` baris 93–97, 133–137, 173–177):**
   - Handler Saweria/TikFinity/SociaBuzz memakai `.or(state.config.saweria_stream_key.as_deref())` (dan serupa untuk TikFinity/SociaBuzz).
   - Jika Streamer B belum mengatur key-nya, endpoint `/api/v1/webhooks/saweria/{streamer_B_id}` **diam-diam memakai key global milik server/Streamer A**, memungkinkan *cross-tenant webhook spoofing*!
3. **Constraint Idempotensi Global di `entitlements` (`backend/migrations/0001_init.sql` baris 96, `queue_repo.rs` baris 223–235):**
   - `UNIQUE(source_type, external_tx_id)` tidak di-scope per `streamer_id`. Jika dua tenant memakai bridge yang menghasilkan `external_tx_id` identik (atau test payload berulang), tenant kedua akan dianggap `Duplicate`.
4. **Kebocoran Data Sensitif via WebSocket Publik (`backend/src/api/ws_hub.rs` baris 124–141, `backend/src/services/ingest_service.rs` baris 291–315):**
   - `ws_public_queue_handler` (`/ws/queue/:slug`) ikut subscribe ke channel `session_id` yang sama dengan Dashboard & OBS Overlay!
   - Akibatnya, broadcast `queue.entry_added` (berisi `QueueEntryView` penuh termasuk `game_id_snapshot`, `notes`, `claim_code`) dan `alert.vip_joined` (berisi `claim_code` 6 karakter!) ikut terkirim ke seluruh browser penonton publik. Penonton bisa mencuri `claim_code` VIP orang lain dari *DevTools WebSocket frame*!
5. **Celah IDOR pada `batch_start_handler` (`backend/src/api/queue_routes.rs` baris 369–388):**
   - `batch_start_handler` hanya memvalidasi kepemilikan `session_id` di path, lalu me-loop `req.entry_ids` dan memanggil `QueueService::start_entry(..., &eid, ...)` tanpa mengecek apakah setiap `eid` benar-benar berada di `session_id` (dan `streamer_id`) milik pemanggil!
6. **Tidak Ada Pemisahan Hak Akses `STREAMER` vs `MODERATOR` (`backend/src/api/queue_routes.rs`):**
   - `AuthUser` membolehkan `MODERATOR` membuat/mengubah `vip_packages` (`POST/PATCH /api/v1/packages`) dan menutup sesi (`POST /api/v1/sessions/:id/end`) sama persis seperti `STREAMER`.
7. **Skalabilitas Memori & Background Task (`ws_hub.rs`, `afk_watcher.rs`, `moderation_service.rs`):**
   - `WsHub.channels` tidak pernah menghapus entry sesi yang sudah `ENDED`.
   - `ModerationService.chat_cooldowns` dan `ip_buckets` tumbuh tanpa batas karena tidak ada TTL cleanup.
   - `afk_watcher.rs` me-query seluruh baris `CALLED` global dan mengirim event setiap 1 detik ke setiap sesi yang punya pemain `CALLED`.

---

## 3. Arsitektur Rewrite Multi-Streamer

### 3.1 Diagram Arsitektur Sistem Baru

```mermaid
flowchart LR
    subgraph External["Sumber Event Eksternal (Per Tenant)"]
        TT1["TikTok Live Room A (@streamerA)"]
        TT2["TikTok Live Room B (@streamerB)"]
        SW["Saweria / SociaBuzz / TikFinity\n(/api/v1/webhooks/:provider/:webhook_key)"]
    end

    subgraph Ingest["ingestor-node (Multi-Room Worker Manager)"]
        CP["Control Plane HTTP Server\n(/control/v1/rooms/start|stop|status)"]
        RM["RoomManager\nMap<streamer_id, RoomWorker + GiftStreakTracker>"]
        REC["Startup & Periodic Reconciler"]
    end

    subgraph RustCore["Rust Backend Core (Axum + Tokio)"]
        AUTH["Auth & RBAC Layer\n(StreamerOnly / TenantMember)"]
        WH["Tenant-Scoped Webhook Router\n(Decrypt Secret + Constant-Time Verify)"]
        PF["Rate Limiter (TTL Evict) + Sanitizer"]
        QS["Queue & Entitlement Engine\n(Strict streamer_id Scope + ACID Tx)"]
        HUB["WsHub 3-Channel Isolation\n(dashboard:session | overlay:streamer | public:streamer)"]
        DB[("SQLite WAL / PostgreSQL Ready")]
    end

    subgraph Clients["Klien Multi-Tenant"]
        UI_S["Dashboard Streamer & Settings\n(/dashboard, /dashboard/settings)"]
        UI_M["Dashboard Moderator\n(/login tab Mod via :streamer_slug)"]
        OBS["OBS Overlay Permanen\n(/overlay/:overlay_token)"]
        PUB["Halaman Antrian Publik Permanen\n(/q/:streamer_slug)"]
    end

    TT1 --> RM
    TT2 --> RM
    RM -->|"POST /internal/v1/events/tiktok (HMAC)"| WH
    REC -->|"GET /internal/v1/ingestor/desired-rooms"| RustCore
    RustCore -->|"Start/Stop Room (HMAC)"| CP
    CP --> RM

    SW --> WH
    WH --> PF --> QS <--> DB
    QS --> HUB

    HUB <-->|"WS /ws/dashboard/:session_id (Full Data)"| UI_S
    HUB <-->|"WS /ws/dashboard/:session_id (Full Data)"| UI_M
    HUB -->|"WS /ws/overlay/:overlay_token (Overlay Safe)"| OBS
    HUB -->|"WS /ws/public/:streamer_slug (Sanitized Public)"| PUB
    UI_S -->|"REST + Bearer/Cookie"| AUTH --> QS
    UI_M -->|"REST + Bearer/Cookie"| AUTH
```

---

### 3.2 Model Tenant, Autentikasi & RBAC

1. **Tenant Root = `streamers`:**
   - Setiap streamer adalah satu **tenant** mandiri dengan:
     - `id`: UUID v4 (primary key internal; **tidak diekspos** ke URL webhook publik).
     - `username`: unik global (untuk login streamer, lowercase trimmed, `^[a-z0-9_]{3,32}$`).
     - `slug`: unik global (untuk URL publik `/q/:slug`, lowercase URL-safe `^[a-z0-9-]{3,32}$`, memblokir daftar reserved words: `admin`, `api`, `auth`, `login`, `register`, `dashboard`, `settings`, `overlay`, `q`, `ws`, `health`, `internal`, `webhooks`, `public`, `static`, `assets`).
     - `tiktok_unique_id`: handle `@tiktok` milik streamer (bisa diubah di Settings; perubahan memicu restart room worker di `ingestor-node`).
     - `overlay_token`: random 32-char cryptographically secure hex/base64url (unik, bisa dirotasi).
     - `webhook_key`: random 32-char URL-safe token (unik, bisa dirotasi tanpa mengubah UUID `streamer_id`).
2. **Alur Registrasi & Onboarding Mandiri (`POST /api/v1/auth/register`):**
   - Streamer mengisi `username`, `display_name`, `slug` (opsional: auto-generate dari `username` jika kosong + cek ketersediaan via `GET /api/v1/auth/check-slug?slug=...`), `tiktok_unique_id`, dan `password` (min 8 karakter, hash `Argon2id`).
   - Dalam satu transaksi SQLx:
     - Insert row `streamers` + `streamer_integrations` (kosong, siap diisi).
     - Opsional otomatis membuat 3 template `vip_packages` default (status nonaktif atau aktif dengan catatan, misal Rose 1 match, Saweria Rp10.000 1 match) agar dashboard tidak kosong saat pertama kali login.
   - Mengembalikan token sesi (`STREAMER`) agar langsung masuk ke wizard onboarding / dashboard.
3. **Alur Login Multi-Tenant Anti-Ambigu (`POST /api/v1/auth/login`):**
   - Payload `LoginRequest` mendukung diskriminan `account_type`:
     - **`account_type: "streamer"`**: `{ username, password }` -> cari di `streamers` berdasarkan `LOWER(username)`.
     - **`account_type: "moderator"`**: `{ streamer_slug, username, password }` -> wajib menyertakan `streamer_slug` (atau `streamer_username`), resolve `streamer_id` lebih dulu, lalu cari di `moderators WHERE streamer_id = ? AND LOWER(username) = LOWER(?) AND is_active = 1`.
   - Menghilangkan total tabrakan nama `mod1` antar-streamer dan bentrok namespace antara username streamer vs moderator.
4. **RBAC Ketat di Backend (Axum Extractors):**
   - `AuthUser(AuthClaims)`: memverifikasi HMAC token (atau JWT) + mengecek `exp` + `token_version` di cache/DB agar saat password diubah atau moderator dinonaktifkan, token lama langsung invalid.
   - `StreamerUser`: extractor khusus yang menolak `role != "STREAMER"` dengan `403 Forbidden`. Dipakai untuk:
     - Pengaturan profil & rotasi `overlay_token` / `webhook_key`
     - Pengaturan kredensial integrasi (`saweria_stream_key`, `tikfinity_secret`, `sociabuzz_token`)
     - CRUD `moderators` & reset password moderator
     - CRUD `vip_packages` & `profanity_words`
     - Menghapus/mengarsipkan riwayat sesi
   - `TenantMember` (`STREAMER` atau `MODERATOR`): boleh mengoperasikan sesi & antrian (`create_session`, `update_session` aturan antrian, `call_next`, `start`, `hold`, `requeue`, `skip`, `finish`, `manual_add`, `ban_player`, `end_session`, `ingestor start/stop`).
5. **Pencegahan IDOR Lintas Tenant:**
   - Seluruh query mutasi di repository **wajib** menyertakan `streamer_id` (atau join `stream_sessions s ON ... WHERE ... AND s.streamer_id = ?`), bukan hanya validasi di handler.
   - `batch_start_handler` harus membungkus seluruh `entry_ids` dalam **satu SQLx transaction** dengan validasi `WHERE id = ? AND session_id = ? AND streamer_id = ?` (memastikan seluruh ID milik sesi/tenant yang bersangkutan sebelum mengubah satu pun).

---

### 3.3 Skema Database Baru (Rewrite — SQLite Ready for PostgreSQL)

Karena arsitektur dirombak bersih (*rewrite*), disarankan menggunakan skema migrasi baru yang konsisten (`0001_multi_tenant.sql`). Berikut desain tabel & perubahannya terhadap v1:

```sql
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

CREATE TABLE match_participants (
    match_id TEXT NOT NULL REFERENCES match_history(id) ON DELETE CASCADE,
    queue_entry_id TEXT NOT NULL REFERENCES queue_entries(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    consumed_match INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (match_id, queue_entry_id)
);

-- 10. Log Ingestion & Audit (Dengan Index Retensi Per Streamer)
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

CREATE TABLE profanity_words (
    id TEXT PRIMARY KEY,
    streamer_id TEXT REFERENCES streamers(id) ON DELETE CASCADE, -- NULL = global default
    pattern TEXT NOT NULL,
    is_regex INTEGER NOT NULL DEFAULT 0,
    action TEXT NOT NULL CHECK (action IN ('BLOCK', 'MASK')) DEFAULT 'MASK',
    created_at TEXT NOT NULL
);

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
```

**Catatan Keamanan & Portabilitas PostgreSQL:**
- **Enkripsi Secret di DB:** Gunakan crate `aes-gcm = "0.10"` (dengan `MASTER_ENCRYPTION_KEY` 32-byte hex/base64 di `.env`). Saat `PUT /api/v1/streamer/integrations` dipanggil, secret dienkripsi dengan nonce 96-bit acak sebelum masuk ke `streamer_integrations`. Di response API Settings, backend **tidak pernah mengembalikan plaintext secret**, hanya status `configured: true/false` dan `masked_preview` (mis. `••••••••9f2a`).
- **Siap PostgreSQL:** Semua query menghindari fitur proprietary SQLite. Saat berpindah ke PostgreSQL, cukup ubah tipe kolom `TEXT` ID -> `UUID`, timestamp -> `TIMESTAMPTZ`, boolean `INTEGER` -> `BOOLEAN`, dan parameter `?` -> `$1, $2`. Partial unique index `idx_one_active_session_per_streamer` kompatibel penuh di SQLite (>= 3.8.0) maupun PostgreSQL.

---

### 3.4 Arsitektur Ingestor Multi-Room (`ingestor-node` & Control Plane Rust)

Sidecar `ingestor-node` dirombak dari skrip single-connection menjadi **Multi-Room Worker Service** yang berkomunikasi dua arah dengan Rust Backend:

1. **Komponen `RoomManager` di `ingestor-node`:**
   - Memelihara `Map<string, RoomWorker>` (key = `streamer_id`).
   - Setiap `RoomWorker` bersifat **terisolasi penuh**:
     - Memiliki instance `TikTokLiveConnection` sendiri.
     - Memiliki instance `GiftStreakTracker` sendiri (sehingga `lastCounted` antar-streamer tidak pernah tercampur atau saling menggusur batas 5000 key).
     - Memiliki state machine sendiri: `IDLE -> CONNECTING -> CONNECTED -> DEGRADED (backoff) -> STREAM_ENDED | STOPPED`.
     - Menangani exception secara lokal per room; crash/timeout pada satu room **tidak boleh** memengaruhi loop/koneksi room streamer lain.
2. **Control Plane API (Komunikasi Rust <-> `ingestor-node`):**
   - Dilindungi `INGEST_HMAC_SECRET` + `X-Ingest-Timestamp` (drift <= 60s), berjalan di jaringan internal (`127.0.0.1:8090` / private VPC).
   - **Rust -> `ingestor-node`:**
     - `POST /control/v1/rooms/start` `{ streamer_id, tiktok_unique_id }` -> Mulai atau restart worker jika `tiktok_unique_id` berubah.
     - `POST /control/v1/rooms/stop` `{ streamer_id }` -> Putuskan koneksi TikTok room tersebut dan hentikan backoff retry.
     - `GET /control/v1/rooms/status` -> Mengembalikan status seluruh worker aktif.
   - **`ingestor-node` -> Rust:**
     - `GET /internal/v1/ingestor/desired-rooms` -> Mengembalikan daftar `[{ streamer_id, tiktok_unique_id }]` untuk seluruh streamer yang `tiktok_ingestor_enabled = 1` dan punya sesi `LIVE`. Dipanggil saat `ingestor-node` startup dan secara periodik tiap 30 detik sebagai *self-healing reconciler*.
     - `POST /internal/v1/events/tiktok` (dan opsional `/batch` untuk hingga 50 event sekaligus) -> Mengirim event `chat`, `gift`, `status` (termasuk status `STREAM_ENDED` dan `CONNECTED`) dengan `streamer_id`.
3. **Mitigasi Limit Koneksi, IP Block & Thundering Herd TikTok WebCast:**
   - **Connection Rate Queue (Token Bucket di `RoomManager`):** Saat startup reconcile menemukan banyak streamer sedang `LIVE`, `ingestor-node` **tidak** memanggil `conn.connect()` serentak. Koneksi dibuka bertahap (*staggered queue*) maksimal 1–2 koneksi baru per 1.5 detik + jitter acak 200–800ms.
   - **Penanganan `streamEnd` Cerdas:** Jika event `streamEnd` atau error `"User is not live"` diterima, worker mengubah status menjadi `STREAM_ENDED`, melapor ke Rust (`streamer_integrations.ingestor_status = 'STREAM_ENDED'`), lalu **berhenti melakukan loop reconnect agresif** agar tidak membuang kuota EulerStream. Streamer menyalakan ulang via tombol **"Hubungkan TikTok Live"** di dashboard.
   - **Batas Kapasitas & EulerStream:** Konfigurasi `MAX_CONCURRENT_ROOMS` (misal default `50` per instance sidecar) dan wajib mendukung `EULERSTREAM_API_KEY` + opsi `TIKTOK_PROXY_URLS` (rotasi HTTP/SOCKS proxy per room di `TikTokLiveConnection` `webClientOptions` jika trafik tinggi di satu VPS).
   - **Catatan `native_tiktok.rs`:** Fitur `--features native-tiktok` di Rust tetap dipertahankan hanya untuk mode eksperimental/single-binary dev atau dihapus dari jalur produksi agar fokus stabilitas penuh berada di `ingestor-node`.

---

### 3.5 Kontrak REST API, Webhook & WebSocket

#### A. Autentikasi, Profil & Tenant Management
| Method & Path | Role | Deskripsi |
|---------------|------|-----------|
| `POST /api/v1/auth/register` | Publik | Registrasi streamer baru (`username`, `slug`, `display_name`, `tiktok_unique_id`, `password`) |
| `GET /api/v1/auth/check-slug` | Publik | Cek ketersediaan `slug` sebelum submit registrasi/ubah profil |
| `POST /api/v1/auth/login` | Publik | Login dengan `{ account_type: "streamer" \| "moderator", streamer_slug?, username, password }` |
| `POST /api/v1/auth/logout` | TenantMember | Clear cookie / opsional bump token |
| `GET /api/v1/auth/me` | TenantMember | Info user, role, `streamer_id`, `streamer_slug`, `overlay_token` (khusus Streamer) |
| `GET / PATCH /api/v1/streamer/profile` | **StreamerOnly** | Lihat/ubah `display_name`, `slug`, `tiktok_unique_id` (otomatis restart worker bila `@tiktok` berubah) |
| `POST /api/v1/streamer/tokens/rotate-overlay` | **StreamerOnly** | Buat ulang `overlay_token` jika bocor |
| `POST /api/v1/streamer/tokens/rotate-webhook` | **StreamerOnly** | Buat ulang `webhook_key` jika URL webhook bocor |
| `GET / PUT /api/v1/streamer/integrations` | **StreamerOnly** | Lihat status masked & simpan terenkripsi key Saweria/TikFinity/SociaBuzz + toggle `tiktok_ingestor_enabled` |
| `POST /api/v1/streamer/ingestor/start` | TenantMember | Trigger `ingestor-node` connect ke `@tiktok_unique_id` milik tenant |
| `POST /api/v1/streamer/ingestor/stop` | TenantMember | Trigger `ingestor-node` disconnect room milik tenant |
| `GET /api/v1/streamer/ingestion-logs` | TenantMember | Daftar 50 event mentah terakhir (`raw_ingestion_events`) milik tenant untuk debugging |
| `GET / POST / PATCH / DELETE /api/v1/streamer/moderators(/{id})` | **StreamerOnly** | Kelola akun moderator milik tenant |

#### B. Sesi, Paket VIP, Antrian & Profanity (Semua Ter-scope ke `claims.streamer_id`)
- `GET /api/v1/sessions` (**Baru, Wajib**): Daftar sesi milik tenant (`LIVE`, `PAUSED`, `DRAFT`, `ENDED` terbaru) agar Dashboard otomatis memuat sesi aktif tanpa copy-paste UUID.
- `POST /api/v1/sessions`: Membuat sesi baru.
- `PATCH /api/v1/sessions/{session_id}`, `POST /api/v1/sessions/{session_id}/end`: Untuk `TenantMember`, sedangkan `GET/POST/PATCH/DELETE /api/v1/packages` dan `/api/v1/profanity-words` khusus **`StreamerOnly`**.
- `POST /api/v1/sessions/{session_id}/matches/start`: Perbaiki validasi transaksi agar setiap `entry_id` diverifikasi milik `session_id` dan `streamer_id`.
- Endpoint queue lainnya (`/queue`, `/queue/manual`, `/queue/call-next`, `/entries/{id}/start|hold|requeue|skip`, `PATCH /entries/{id}`, `/players/{id}/ban`) tetap ada dengan guard `streamer_id` ganda (di handler + di SQL `WHERE`).

#### C. Webhook Publik Per Tenant (Tanpa Fallback `.env`)
- `POST /api/v1/webhooks/saweria/{webhook_key}`
- `POST /api/v1/webhooks/tikfinity/{webhook_key}`
- `POST /api/v1/webhooks/sociabuzz/{webhook_key}`
- **Aturan Wajib:**
  1. Resolve streamer via `WHERE webhook_key = ? AND is_active = 1`.
  2. Ambil secret dari `streamer_integrations` lalu dekripsi di memori. **Dilarang keras** melakukan fallback global ke `.env`.
  3. Idempotensi memakai `(streamer_id, source_type, external_tx_id)`.

#### D. Halaman Publik & WebSocket (3-Channel Isolation)
- **Public REST:**
  - `GET /api/v1/public/streamers/{streamer_slug}/queue` -> Mengembalikan info profil streamer (`display_name`, `slug`), sesi aktif `LIVE`/`PAUSED` terbaru (atau `active_session: null` jika sedang offline), dan daftar antrian tersamarkan.
  - `POST /api/v1/public/streamers/{streamer_slug}/claim` -> Klaim `claim_code` di sesi aktif milik `streamer_slug`.
- **WebSocket Endpoints & Pemisahan Channel `WsHub` (Kritis untuk Keamanan):**
  - `GET /ws/dashboard/{session_id}?token=...` -> Subscribe ke topik `dashboard:session:{session_id}` -> Menerima `QueueSnapshot` penuh, `queue.entry_added`, `alert.vip_joined` (dengan `claim_code`), `ingestor.status`, `queue.afk_expired`.
  - `GET /ws/overlay/{overlay_token}` -> Subscribe ke topik `overlay:streamer:{streamer_id}` -> Menerima `QueueSnapshot` khusus overlay, `alert.vip_joined`, serta **otomatis menerima `queue.snapshot` sesi baru** ketika streamer membuat/carry-over sesi tanpa perlu me-refresh OBS Browser Source.
  - `GET /ws/public/{streamer_slug}` -> Subscribe ke topik `public:streamer:{streamer_id}` -> **Hanya** menerima `PublicQueueSnapshot` (data sudah di-mask, **tanpa `game_id_snapshot`, tanpa `claim_code`, tanpa `notes`**). Tidak pernah menerima frame mentah `queue.entry_added` milik dashboard.

---

### 3.6 Perubahan Frontend (`frontend/`)

Struktur UI dirombak untuk mendukung siklus hidup multi-streamer secara lengkap:

1. **Rute & Halaman Baru (`App.tsx`):**
   - `/login`: Halaman autentikasi dengan **2 Tab**:
     - *Tab Streamer*: Username + Password + link ke `/register`.
     - *Tab Moderator*: Slug/Username Streamer (mis. `budi-gaming`) + Username Moderator + Password.
   - `/register`: Form pendaftaran akun Streamer baru dengan live check ketersediaan `slug` (`https://domain/q/<slug>`), input `@tiktok_unique_id`, `display_name`, dan password.
   - `/dashboard`:
     - Saat load, memanggil `GET /api/v1/sessions` otomatis memilih sesi `LIVE`/`PAUSED` (menghilangkan kebutuhan menempel UUID manual).
     - Menampilkan **Session Switcher** (dropdown sesi aktif/DRAFT/riwayat), indikator **Status Ingestor TikTok Live** beserta tombol **Connect / Disconnect** langsung dari header, tombol salin cepat **Link Antrian Penonton (`/q/:slug`)** dan **URL OBS Overlay (`/overlay/:overlay_token`)**.
     - Menu khusus role `STREAMER`: akses ke `/dashboard/settings` dan modal Paket VIP / Profanity Words. Role `MODERATOR` tidak melihat tab kredensial rahasia.
   - `/dashboard/settings` *(Streamer Only)*:
     - **Tab Profil & Link:** Edit `display_name`, `slug`, `@tiktok_unique_id`, plus tombol *Rotate* `overlay_token` & `webhook_key`.
     - **Tab Integrasi Webhook & TikTok:** Input `Saweria Stream Key`, `TikFinity Secret`, `SociaBuzz Token` (tampil status tersimpan/masked), lengkap dengan **URL Webhook Siap Salin** per provider (`/api/v1/webhooks/saweria/<webhook_key>`, dll) serta panel **Log Ingestion Terbaru** untuk verifikasi webhook test.
     - **Tab Moderator:** Daftar moderator, tombol tambah moderator baru, toggle aktif/nonaktif, dan reset password moderator.
   - `/q/:streamerSlug` (`PublicQueuePage.tsx`):
     - Menggunakan `streamer_slug` permanen sehingga URL di bio TikTok tidak pernah berubah walau ganti game/sesi.
     - Menampilkan state ramah jika streamer sedang offline (*"Belum ada sesi mabar aktif saat ini"*), sekaligus mendukung auto-update via WS `/ws/public/:streamerSlug` begitu streamer memulai sesi.
   - `/overlay/:overlayToken` (`OverlayPage.tsx`):
     - Terhubung ke `/ws/overlay/:overlayToken`; tetap sinkron walau streamer mengakhiri sesi dengan *Carry-Over* atau membuat sesi baru di tengah live.

---

## 4. Edge Cases, Risiko Teknis & Strategi Mitigasi

| Risiko / Edge Case | Dampak | Mitigasi Teknis |
|--------------------|--------|-----------------|
| **Konflik `slug` / Reserved Route** | Streamer mendaftarkan slug `login`, `api`, atau `dashboard` sehingga bentrok dengan route React/API | Validasi whitelist regex `^[a-z0-9-]{3,32}$` + tolak daftar *reserved slugs* di backend & form registrasi, plus constraint `UNIQUE` di DB. |
| **Kebocoran `claim_code` / `game_id` ke penonton publik via WS** | Penonton mengintip WS frame untuk mencuri slot VIP orang lain | Pisahkan mutlak broadcast channel `WsHub` menjadi `dashboard:session`, `overlay:streamer`, dan `public:streamer` dengan serializer DTO berbeda. |
| **Reconnect badai saat server / `ingestor-node` restart** | Puluhan koneksi TikTok dibuka bersamaan dalam 1 detik memicu `429` / IP block dari TikTok | Reconciler di `RoomManager` memakai antrian berjadwal (*staggered queue*) 1–2 koneksi per 1.5 detik + jitter acak. |
| **Satu IP VPS terblokir WebCast untuk banyak room** | Semua koneksi TikTok Live gagal handshake | Wajibkan konfigurasi `EULERSTREAM_API_KEY` di lingkungan multi-streamer; siapkan opsi `TIKTOK_PROXY_URLS` (rotasi proxy per room); hentikan retry agresif saat `streamEnd`. |
| **Kebocoran secret webhook jika DB SQLite tersalin** | Attacker dapat memalsukan event donasi Saweria/SociaBuzz | Enkripsi semua secret dengan **AES-256-GCM** menggunakan `MASTER_ENCRYPTION_KEY` dari `.env`; gunakan `webhook_key` acak terpisah yang bisa dirotasi. |
| **Moderator masih login setelah dinonaktifkan / ganti password** | Mantan moderator masih bisa mengacaukan antrian hingga token kedaluwarsa (24 jam) | Tambahkan kolom `token_version` di `streamers` & `moderators` + cache invalidasi ringan di `AppState` (cek `claims.tv == current_tv`). |
| **Beban DB & WS `afk_watcher` pada ratusan sesi aktif** | Broadcast `queue.afk_tick` setiap 1 detik membanjiri WS & CPU | Kirim `afk_deadline_at` saat `CALLED` (frontend sudah punya `AfkCountdown` lokal); ubah `afk_watcher` hanya memeriksa entri yang *expired* dan hanya mengirim event `queue.afk_expired` sekali per entri. |
| **Memory leak in-memory `WsHub`, `chat_cooldowns`, `ip_buckets`, `RatioTracker`** | Penggunaan RAM meningkat terus saat puluhan streamer berganti sesi | Tambahkan background janitor tiap 5 menit untuk membersihkan `chat_cooldowns` > 1 menit, `ip_buckets` > 2 menit, channel `WsHub` dengan `receiver_count() == 0`, dan `RatioTracker` untuk sesi yang sudah `ENDED`. |
| **Perubahan `@tiktok_unique_id` di Settings saat sedang LIVE** | Ingestor masih mendengarkan akun TikTok lama | Handler `PATCH /api/v1/streamer/profile` mendeteksi perubahan `tiktok_unique_id`; jika `tiktok_ingestor_enabled == 1`, otomatis memanggil `/control/v1/rooms/stop` lalu `/start` dengan handle baru. |

---

## 5. Roadmap Eksekusi Bertahap (Siap Oper ke Tim Implementasi)

Urutan pengerjaan dirancang agar setiap fase dapat diuji secara independen sebelum lanjut ke fase berikutnya.

### Fase 0: Pondasi Skema Multi-Tenant, Crypto & Config (`Core Coder`)
- **Task `RW-00`:** Perbarui `Cargo.toml` (tambah `aes-gcm = "0.10"`, `base64 = "0.22"`), tambah `MASTER_ENCRYPTION_KEY` & `INGESTOR_CONTROL_URL` di `config.rs` / `.env.example`, serta hapus `saweria_stream_key`, `tikfinity_secret`, `sociabuzz_token` global dari `AppConfig`.
- **Task `RW-01`:** Buat modul `crypto.rs` (encrypt/decrypt AES-256-GCM + generator random token URL-safe) dan tulis ulang `migrations/0001_multi_tenant.sql` sesuai Skema Baru (bagian 3.3).
- **Acceptance Criteria:** `cargo check` & `sqlx migrate run` pada DB bersih sukses membentuk 12 tabel dan index tanpa error; unit test enkripsi-dekripsi lulus.

### Fase 1: Auth Multi-Tenant, Registrasi Streamer, RBAC & Moderator CRUD (`Core Coder`)
- **Task `RW-02`:** Implementasi `POST /api/v1/auth/register`, `GET /api/v1/auth/check-slug`, dan rewrite `POST /api/v1/auth/login` (mendukung `account_type: streamer | moderator` dengan `streamer_slug`).
- **Task `RW-03`:** Implementasi extractor `StreamerUser` vs `TenantMember` beserta verifikasi `token_version`, serta endpoint `streamer/profile`, `tokens/rotate-overlay`, `tokens/rotate-webhook`, dan CRUD `streamer/moderators`.
- **Acceptance Criteria:** Dua streamer berbeda dapat mendaftar dan membuat moderator dengan username sama (`mod1`) tanpa bentrok login; moderator ditolak (`403`) saat mengakses endpoint `StreamerOnly`.

### Fase 2: Isolasi Data Repository, Fix Celah Keamanan & 3-Channel `WsHub` (`Core Coder`)
- **Task `RW-04`:** Perbarui seluruh query `SessionRepo`, `PackageRepo`, `QueueRepo`, `QueueService`, `IngestService` agar seluruh operasi menyertakan `streamer_id` (termasuk `UNIQUE(streamer_id, source_type, external_tx_id)`), tambah `GET /api/v1/sessions`, dan perbaiki validasi transaksi di `batch_start_handler`.
- **Task `RW-05`:** Rewrite `WsHub` menjadi 3 channel terisolasi (`dashboard:session:{id}`, `overlay:streamer:{id}`, `public:streamer:{id}`), perbaiki `afk_watcher.rs` & janitor cleanup di `ModerationService` + `RatioTracker`.
- **Acceptance Criteria:** Test integrasi memastikan `claim_code` dan `game_id` tidak pernah terkirim di `/ws/public/:slug`; `batch_start` dengan `entry_id` milik streamer lain ditolak; overlay tetap ter-update saat streamer berganti sesi.

### Fase 3: Multi-Room Ingestor & Control Plane (`Core Coder`)
- **Task `RW-06`:** Rewrite `ingestor-node` (`RoomManager`, `RoomWorker`, per-room `GiftStreakTracker`, staggered reconnect queue, handling `streamEnd`, HTTP control server `/control/v1/rooms/*`, dan startup reconciler).
- **Task `RW-07`:** Tambah endpoint internal Rust `GET /internal/v1/ingestor/desired-rooms`, endpoint tenant `POST /api/v1/streamer/ingestor/start|stop`, dan client HTTP dari Rust ke `ingestor-node` Control Plane.
- **Acceptance Criteria:** `ingestor-node` dapat menjalankan minimal 2 room simulasi bersamaan secara independen; mematikan/mengganti handle 1 streamer tidak memutus room streamer lain; restart `ingestor-node` otomatis menyambung ulang room yang berstatus `LIVE`.

### Fase 4: Integrasi Webhook Per Streamer & Settings API (`Core Coder`)
- **Task `RW-08`:** Implementasi `GET/PUT /api/v1/streamer/integrations` (enkripsi at-rest + masking) dan `GET /api/v1/streamer/ingestion-logs`.
- **Task `RW-09`:** Ubah routing webhook ke `/api/v1/webhooks/{provider}/{webhook_key}` dan hapus total fallback `.env`. Perbarui `seed.rs` agar hanya membuat demo streamer opsional jika `SEED_DEMO_ACCOUNT=true`.
- **Acceptance Criteria:** Webhook Saweria/TikFinity/SociaBuzz dengan `webhook_key` A ditolak jika memakai secret B; key tersimpan terenkripsi di SQLite dan tidak pernah muncul plaintext di response API.

### Fase 5: Frontend Rewrite Multi-Streamer (`UI & Visual Engineer`)
- **Task `RW-10`:** Bangun halaman `/register`, rewrite `/login` (tab Streamer & Moderator), dan buat layout navigasi Dashboard + auto-load `GET /api/v1/sessions` + Session Switcher + tombol kontrol Ingestor & salin URL permanen.
- **Task `RW-11`:** Bangun halaman/drawer `/dashboard/settings` (Profil & Slug, Rotasi Token, Pengaturan Integrasi + URL Webhook, Manajemen Moderator, Profanity Words) khusus role `STREAMER`.
- **Task `RW-12`:** Perbarui `PublicQueuePage.tsx` ke rute `/q/:streamerSlug` (handle kondisi offline/standby + WS `/ws/public/:streamerSlug`) dan `OverlayPage.tsx` (kelancaran transisi sesi otomatis tanpa reload).
- **Acceptance Criteria:** Seluruh alur register -> setting webhook/TikTok -> buat sesi -> kelola antrian -> pantau OBS & halaman publik berjalan mulus dari UI tanpa pernah menempel UUID manual; `npm run build` / `tsc` bersih.

### Fase 6: Verifikasi, Uji Isolasi & Audit (`QA Tester` & `Reviewer`)
- **Task `RW-13`:** Uji otomatis lintas tenant (IDOR matrix test di seluruh endpoint REST & WS), uji idempotensi `external_tx_id` yang sama pada 2 streamer berbeda, uji 5+ concurrent rooms di `ingestor-node` (simulasi disconnect/reconnect & `streamEnd`), serta audit keamanan secret & XSS.
- **Acceptance Criteria:** 100% test lulus tanpa kebocoran data lintas tenant.

---

## 6. Keputusan yang Perlu Dikonfirmasi ke User Sebelum Eksekusi

1. **Kebijakan Data Lama (`mabar_queue.db`):** Karena proyek akan di-rewrite untuk skema multi-tenant (penambahan `slug`, `webhook_key`, `streamer_integrations`, dan perubahan constraint `entitlements`), apakah database SQLite lokal saat ini boleh **di-reset ulang** dengan migrasi baru, atau ada data produksi yang harus dipertahankan? *(Rekomendasi: reset/re-init karena saat ini masih berisi akun demo).*
2. **Kebijakan Sesi Aktif per Streamer:** Apakah setiap streamer dibatasi **maksimal 1 sesi `LIVE`/`PAUSED` pada satu waktu** (sehingga URL `/q/:streamer_slug` dan `/overlay/:overlay_token` selalu tegas mengarah ke 1 sesi aktif), atau boleh membuka beberapa sesi paralel per 1 akun streamer? *(Rekomendasi: maksimal 1 sesi aktif per streamer).*
3. **Deployment & Kuota TikTok Multi-Room:** Jika platform akan dipakai oleh banyak streamer secara bersamaan di satu server, apakah sudah disiapkan **EulerStream API Key** (untuk `ingestor-node`), atau untuk tahap awal tiap streamer berjalan dengan fallback **TikFinity / Saweria** bila limit IP TikTok tercapai?
