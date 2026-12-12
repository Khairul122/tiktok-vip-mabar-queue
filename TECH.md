# Technical Architecture & Engineering Specification (TECH.md)

**Proyek:** Sistem Antrian Mabar VIP TikTok Live  
**Versi:** 1.0  
**Tanggal:** 6 Desember 2026  
**Backend Utama:** Rust (Axum + Tokio + SQLx)  

---

## 1. Riset & Keputusan Arsitektur Integrasi TikTok Live

TikTok **tidak menyediakan public REST/WebSocket API resmi** bagi developer umum untuk membaca komentar, gift, atau event join siaran langsung secara real-time. Seluruh library pembaca stream bergantung pada protokol internal **TikTok WebCast Push / Protobuf WebSocket** yang sewaktu-waktu berubah atau dilindungi tantangan anti-bot/CAPTCHA.

### 1.1 Perbandingan Opsi Penangkapan Event TikTok Live

| Opsi | Implementasi / Paket Terverifikasi | Kelebihan | Risiko & Kekurangan | Kesesuaian |
|------|------------------------------------|-----------|---------------------|------------|
| **A. Sidecar Node.js + Rust Core (Pilihan Utama)** | `tiktok-live-connector` (`zerodytrash/TikTok-Live-Connector`) + opsi `SignConfig.apiKey` (EulerStream) | Ekosistem paling matang dan paling cepat merespons perubahan protobuf TikTok. Dukungan managed signing (EulerStream) menghindari blokir `429 Too Many Requests` & tantangan CAPTCHA pada tier produksi. Tidak perlu kompilasi ulang Rust saat protokol TikTok berubah. | Menambah 1 proses Node.js ringan di samping binary Rust. Free tier EulerStream memiliki batas rate limit bersama. | **Direkomendasikan untuk Produksi** |
| **B. Native Rust Crate (Opsi Single-Binary / Eksperimental)** | `piratetok-live-rs` (`0.5.0`, `PirateTok/live-rs`) atau `tiktoklive` (`0.0.19`, `jwdeveloper/TikTokLiveRust`) | 100% Rust tanpa runtime Node.js/Python; `piratetok-live-rs` 0.5 mendecode 64+ event (termasuk `GiftStreakTracker`), memakai `tokio-tungstenite` + `prost`, tanpa signing server eksternal. | Sangat rentan terhadap *protobuf schema drift* ketika TikTok mengubah payload internal, serta potensi error `DEVICE_BLOCKED` / CAPTCHA jika IP dibatasi. `tiktoklive` (0.0.19) lebih cepat tertinggal pembaruannya. | **Opsional di belakang feature flag `native-tiktok`** |
| **C. Sidecar Python** | `TikTokLive` (`isaackogan/TikTokLive`) | Dokumentasi baik (`ttl.docs.isaackogan.com`), dukungan EulerStream & event lengkap. | Membutuhkan runtime Python + virtualenv; secara performa/footprint sedikit lebih berat daripada Node.js untuk sekadar bridge JSON lokal. | Alternatif setara Node.js bila tim lebih familiar Python |
| **D. Bridge Pihak Ketiga (No-Code Webhook)** | **TikFinity** (*Actions & Events* -> HTTP Webhook) | Stabil untuk streamer non-teknis tanpa urusan CAPTCHA/signing di server sendiri; bisa memicu HTTP POST saat gift/chat tertentu masuk. | Mengharuskan aplikasi **TikFinity Desktop App** menyala di PC streamer selama siaran; fleksibilitas parsing chat bebas terbatas pada aturan trigger. | **Jalur Fallback Resmi** |
| **E. Webhook Donasi Lokal (VIP Anti-Potongan Koin)** | **Saweria** (HTTP Webhook Advanced) & **SociaBuzz** (TRIBE Webhook) | Resmi, stabil, tanpa risiko reverse-engineering. Mendukung verifikasi tanda tangan HMAC-SHA256 (`Saweria-Callback-Signature`). Penonton bisa menaruh ID game di field `message`. | Bukan event TikTok native; penonton harus membuka tautan Saweria/SociaBuzz di bio/overlay. Skema JSON SociaBuzz perlu diverifikasi via tombol *Test Notification*. | **Jalur Pembayaran VIP Pendamping (MVP)** |

### 1.2 Keputusan Arsitektur (Architecture Decision Record)
1. **Pola Hybrid Adapter (`LiveEventIngestor` Abstraction):**
   - Seluruh sumber event (Sidecar Node.js, Native Rust `piratetok-live-rs`, TikFinity, Saweria, SociaBuzz) dinormalisasi menjadi satu struct domain internal `NormalizedLiveEvent` sebelum masuk ke `QueueService`.
   - **Default Produksi:** Sidecar Node.js (`tiktok-live-connector`) berkomunikasi ke Rust Backend melalui HTTP lokal/internal (`POST /internal/v1/events/tiktok`) yang dilindungi HMAC-SHA256 + timestamp. Jika TikTok mengubah protokol WebCast, tim cukup memperbarui `package.json` di sidecar tanpa menyentuh binary Rust.
   - **Opsi Single-Binary:** Rust Backend menyediakan feature flag Cargo `--features native-tiktok` berbasis `piratetok-live-rs = "0.5"` untuk kebutuhan demo/lokal tanpa Node.js.
   - **Saweria & TikFinity:** Aktif sejak MVP sebagai endpoint webhook publik yang aman agar streamer tetap bisa menerima VIP walau koneksi WebCast TikTok sedang mengalami gangguan protokol.

### 1.3 Mitigasi Risiko Protokol Tidak Resmi TikTok
- **Circuit Breaker & Exponential Backoff:** Sidecar/native adapter menerapkan jeda ulang eksponensial (2s -> 4s -> 8s -> max 60s) jika gagal handshake atau terkena `429` / `DEVICE_BLOCKED`, serta mengirim status kesehatan koneksi (`INGESTOR_DEGRADED` / `INGESTOR_CONNECTED`) ke Dashboard Moderator.
- **Dead-Letter & Raw Audit Table (`raw_ingestion_events`):** Setiap payload mentah disimpan sebelum/saat diproses. Jika parsing protobuf atau pemetaan paket gagal, event tidak hilang dan moderator dapat melihatnya atau memproses secara manual.
- **Hot-Switch Fallback:** Jika konektor TikTok Live bermasalah saat siaran berlangsung, streamer dapat mengaktifkan TikFinity Webhook atau Saweria tanpa me-restart sesi antrian.

---

## 2. Arsitektur Sistem & Diagram Alur

### 2.1 Diagram Arsitektur Komponen

```mermaid
flowchart LR
    subgraph External["Sumber Event Eksternal"]
        TT["TikTok Live WebCast"]
        TF["TikFinity Desktop Webhook"]
        SW["Saweria Webhook"]
        SB["SociaBuzz TRIBE Webhook"]
    end

    subgraph Ingest["Layer Ingestion"]
        SC["Node.js Sidecar (tiktok-live-connector + EulerStream)"]
        NR["Optional Native Rust Task (piratetok-live-rs)"]
    end

    subgraph RustCore["Rust Backend Core (Axum + Tokio)"]
        WH["Webhook & Internal Ingest Router (HMAC Verify)"]
        PF["Rate Limiter + Profanity & XSS Sanitizer"]
        QS["Queue & Entitlement Engine (SQLx ACID Tx)"]
        AFK["AFK Countdown & Re-queue Scheduler"]
        HUB["WebSocket Broadcast Hub (tokio::sync::broadcast)"]
        DB[("SQLite / PostgreSQL (SQLx Pool)")]
    end

    subgraph Clients["Klien Real-Time"]
        MOD["Dashboard Streamer & Moderator"]
        OBS["OBS Browser Source Overlay"]
        PUB["Halaman Publik Cek Antrian & Klaim ID"]
    end

    TT --> SC
    TT -.-> NR
    SC -->|"POST /internal/v1/events/tiktok"| WH
    NR -->|"mpsc channel"| PF
    TF -->|"POST /api/v1/webhooks/tikfinity"| WH
    SW -->|"POST /api/v1/webhooks/saweria"| WH
    SB -->|"POST /api/v1/webhooks/sociabuzz"| WH

    WH --> PF
    PF --> QS
    QS <--> DB
    AFK <--> QS
    QS --> HUB

    HUB <-->|"WS /ws/dashboard/:id"| MOD
    HUB -->|"WS /ws/overlay/:token"| OBS
    HUB -->|"WS /ws/queue/:slug"| PUB
    MOD -->|"REST API"| QS
    PUB -->|"POST /api/v1/public/claim"| PF
```

### 2.2 Diagram Alur Gift VIP, Klaim ID & Multi-Match

```mermaid
sequenceDiagram
    autonumber
    participant V as Penonton VIP
    participant TT as TikTok / Saweria
    participant ING as Sidecar / Webhook
    participant API as Rust Queue Engine
    participant DB as SQLite / Postgres
    participant HUB as WS Broadcast Hub
    participant MOD as Dashboard & OBS

    V->>TT: Kirim Gift Paket (3 Match) / Donasi Saweria
    TT->>ING: Event Gift (streak end) / HTTP POST Webhook
    ING->>API: NormalizedLiveEvent (external_tx_id)
    API->>DB: Cek idempotensi external_tx_id + Insert Entitlement (matches_total=3)
    alt ID Game sudah ada di profil / pesan
        API->>DB: Insert QueueEntry (status=QUEUED, tier=VIP)
    else ID Game belum ada
        API->>DB: Insert QueueEntry (status=WAITING_CLAIM, claim_code)
    end
    API->>HUB: Broadcast queue.entry_added + alert.vip_joined
    HUB-->>MOD: Update antrian & tampilkan alert di OBS

    opt Penonton baru mengisi ID
        V->>TT: Chat "!id 123456(7890) Nick" atau isi form /q/:slug
        API->>DB: Update Player default_game_id & QueueEntry -> QUEUED
        API->>HUB: Broadcast queue.entry_updated
    end

    MOD->>API: POST /entries/:id/call-next
    API->>DB: Status -> CALLED, set afk_deadline_at = now + 60s
    API->>HUB: Broadcast queue.entry_called (timer aktif)
    MOD->>API: POST /entries/:id/start -> IN_MATCH
    MOD->>API: POST /entries/:id/finish
    API->>DB: Kurangi matches_remaining (3 -> 2)
    alt matches_remaining > 0
        API->>DB: Buat QueueEntry baru otomatis (consecutive / requeue_tail)
    end
    API->>HUB: Broadcast queue.snapshot
```

---

## 3. Tech Stack Tervalidasi

| Layer | Teknologi / Crate | Versi Terverifikasi | Peran |
|-------|-------------------|---------------------|-------|
| **Web & WS Framework** | `axum` (`features = ["ws"]`) | `0.8` | Routing REST API, WebSocket upgrade (`/ws/...`), state sharing. |
| **Async Runtime** | `tokio` (`features = ["full"]`) | `1.x` | Runtime I/O, background task AFK ticker, `tokio::sync::broadcast` & `mpsc`. |
| **HTTP Middleware** | `tower-http` (`cors`, `fs`, `trace`, `sensitive-headers`) | `0.5` | CORS policy, static file serving (SPA dashboard/overlay), HTTP request tracing. |
| **Database & Migrasi** | `sqlx` (`runtime-tokio`, `tls-rustls`, `sqlite`, `postgres`, `macros`) | `0.8` | Query async *compile-time checked*, transaksi ACID, embedded migrations (`sqlx::migrate!`). |
| **Serialisasi** | `serde`, `serde_json` | `1.0` | Parsing JSON webhook, REST payload, dan frame pesan WebSocket. |
| **Kriptografi & Webhook** | `hmac` (`0.12`), `sha2` (`0.10`), `hex` (`0.4`) | `0.12 / 0.10 / 0.4` | Validasi HMAC-SHA256 `Saweria-Callback-Signature` dan internal sidecar signature dalam *constant-time* (`.verify_slice()`). |
| **ID & Waktu** | `uuid` (`v4`, `serde`), `chrono` (`serde`) | `1.x / 0.4` | UUID v4 untuk primary key/token, kalkulasi UTC timestamp & `afk_deadline_at`. |
| **Logging** | `tracing`, `tracing-subscriber` | `0.1 / 0.3` | Structured logging JSON/pretty untuk observabilitas event live. |
| **Stream Utilities** | `futures-util` | `0.3` | `StreamExt` & `SinkExt` untuk split sender/receiver WebSocket Axum. |
| **Sidecar TikTok (Primary)** | Node.js 20+ & `tiktok-live-connector` | v2.x | Menangkap event WebCast TikTok (`chat`, `gift`, `member`) + dukungan `SignConfig.apiKey` (EulerStream). |
| **Native TikTok (Opsional)** | `piratetok-live-rs` | `0.5` | Alternatif single-binary Rust di belakang Cargo feature `native-tiktok`. |
| **Frontend UI & Overlay** | TypeScript + Vite + Tailwind CSS (opsional React/Svelte ringan) | - | Dashboard Moderator, OBS Browser Source transparan, Halaman Cek Antrian Publik. |

*Catatan database:* MVP memakai **SQLite (WAL mode)** agar aplikasi mudah dijalankan secara lokal di PC streamer maupun VPS tunggal. Karena seluruh query menggunakan SQLx standar dan migrasi terpisah, migrasi ke **PostgreSQL** untuk Fase 2 (multi-tenant SaaS) cukup mengganti driver pool `SqlitePool` -> `PgPool` dan menyesuaikan tipe DDL minor.

---

## 4. Skema Database Lengkap (SQLite DDL + Catatan PostgreSQL)

> **Catatan Portabilitas PostgreSQL:** Pada SQLite kita memakai `TEXT` untuk UUID/Timestamp ISO-8601 dan `INTEGER` untuk boolean (`0`/`1`). Untuk PostgreSQL, ubah `TEXT` ID menjadi `UUID`, timestamp menjadi `TIMESTAMPTZ`, dan boolean menjadi `BOOLEAN`.

```sql
PRAGMA foreign_keys = ON;

-- 1. Akun Streamer (Host)
CREATE TABLE streamers (
    id TEXT PRIMARY KEY,                         -- UUID v4
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    tiktok_unique_id TEXT NOT NULL,              -- @handle TikTok
    password_hash TEXT NOT NULL,                 -- Argon2id hash
    overlay_token TEXT NOT NULL UNIQUE,          -- Token rahasia URL OBS Browser Source
    saweria_stream_key TEXT,                     -- Disimpan terenkripsi / env override
    tikfinity_secret TEXT,
    sociabuzz_token TEXT,
    created_at TEXT NOT NULL
);

-- 2. Moderator per Streamer
CREATE TABLE moderators (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    UNIQUE(streamer_id, username)
);

-- 3. Paket VIP (Aturan Konversi Gift / Donasi -> Jumlah Match)
CREATE TABLE vip_packages (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('tiktok_gift', 'saweria', 'sociabuzz', 'tikfinity')),
    trigger_key TEXT NOT NULL,                   -- Misal: gift_id/gift_name "Rose" atau min nominal "10000"
    min_amount INTEGER NOT NULL DEFAULT 0,       -- Dalam koin TikTok atau IDR
    label TEXT NOT NULL,                         -- Misal: "VIP Paket Hemat (2 Match)"
    tier_weight INTEGER NOT NULL DEFAULT 100,    -- Semakin besar = prioritas VIP lebih tinggi
    matches_granted INTEGER NOT NULL CHECK (matches_granted >= 1),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

-- 4. Sesi Live Mabar
CREATE TABLE stream_sessions (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    public_slug TEXT NOT NULL UNIQUE,            -- Untuk URL /q/:slug
    title TEXT NOT NULL,
    game_name TEXT NOT NULL,                     -- Misal: "Mobile Legends", "Valorant"
    party_size INTEGER NOT NULL DEFAULT 4,       -- Jumlah pemain per match (di luar host)
    status TEXT NOT NULL CHECK (status IN ('DRAFT', 'LIVE', 'PAUSED', 'ENDED')),
    regular_queue_open INTEGER NOT NULL DEFAULT 1,
    max_regular_queue INTEGER NOT NULL DEFAULT 50,
    vip_to_regular_ratio INTEGER NOT NULL DEFAULT 3, -- 0 = pure VIP first; 3 = tiap 3 VIP, 1 Reguler
    afk_timeout_sec INTEGER NOT NULL DEFAULT 60,
    max_hold_count INTEGER NOT NULL DEFAULT 2,
    skip_consumes_match INTEGER NOT NULL DEFAULT 1,  -- 1 = skip hangus 1 match, 0 = ke ekor
    match_requeue_mode TEXT NOT NULL DEFAULT 'requeue_tail'
        CHECK (match_requeue_mode IN ('consecutive', 'requeue_tail')),
    carried_from_session_id TEXT REFERENCES stream_sessions(id),
    started_at TEXT,
    ended_at TEXT,
    created_at TEXT NOT NULL
);

-- 5. Profil Pemain (Identitas Permanen Penonton)
CREATE TABLE players (
    id TEXT PRIMARY KEY,
    streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    tiktok_user_id TEXT,                         -- ID numerik/sec_uid permanen TikTok
    tiktok_unique_id TEXT,                       -- @handle terakhir
    display_name TEXT NOT NULL,
    default_game_id TEXT,                        -- Tersimpan untuk auto-fill sesi berikutnya
    default_game_nickname TEXT,
    default_game_server TEXT,
    is_banned INTEGER NOT NULL DEFAULT 0,
    ban_reason TEXT,
    last_seen_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(streamer_id, tiktok_user_id)
);

-- 6. Hak Main VIP (Entitlement & Kuota Multi-Match)
CREATE TABLE entitlements (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES stream_sessions(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    package_id TEXT REFERENCES vip_packages(id),
    source_type TEXT NOT NULL CHECK (source_type IN ('tiktok_gift', 'saweria', 'sociabuzz', 'tikfinity', 'manual', 'carry_over')),
    external_tx_id TEXT NOT NULL,                -- ID unik dari gift/webhook (idempotensi)
    raw_item_name TEXT,
    coin_value INTEGER NOT NULL DEFAULT 0,
    amount_idr INTEGER NOT NULL DEFAULT 0,
    matches_total INTEGER NOT NULL CHECK (matches_total >= 1),
    matches_remaining INTEGER NOT NULL CHECK (matches_remaining >= 0),
    claim_code TEXT NOT NULL,                    -- Kode 6 karakter untuk klaim ID di web publik
    claimed_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(source_type, external_tx_id)
);

-- 7. Entri Antrian Aktif & Riwayat
CREATE TABLE queue_entries (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES stream_sessions(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    entitlement_id TEXT REFERENCES entitlements(id) ON DELETE SET NULL, -- NULL jika REGULAR
    tier TEXT NOT NULL CHECK (tier IN ('VIP', 'REGULAR')),
    priority_score INTEGER NOT NULL DEFAULT 0,   -- tier_weight + bonus manual
    sort_order INTEGER NOT NULL,                 -- Urutan eksplisit untuk FIFO & reorder mod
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

-- 8. Riwayat Match & Peserta
CREATE TABLE match_history (
    id TEXT PRIMARY KEY,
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

-- 9. Log Event Mentah & Deduplikasi Ingestion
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

-- 10. Filter Kata Kasar & Log Audit Moderator
CREATE TABLE profanity_words (
    id TEXT PRIMARY KEY,
    streamer_id TEXT REFERENCES streamers(id) ON DELETE CASCADE, -- NULL = global default
    pattern TEXT NOT NULL,
    is_regex INTEGER NOT NULL DEFAULT 0,
    action TEXT NOT NULL CHECK (action IN ('BLOCK', 'MASK')) DEFAULT 'MASK'
);

CREATE TABLE audit_logs (
    id TEXT PRIMARY KEY,
    session_id TEXT REFERENCES stream_sessions(id) ON DELETE SET NULL,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('STREAMER', 'MODERATOR', 'SYSTEM')),
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT,
    detail_json TEXT,
    created_at TEXT NOT NULL
);

-- Index Performa Query Antrian
CREATE INDEX idx_queue_active ON queue_entries(session_id, status, tier, priority_score DESC, sort_order ASC);
CREATE INDEX idx_queue_player ON queue_entries(session_id, player_id, status);
CREATE INDEX idx_entitlements_claim ON entitlements(session_id, claim_code);
CREATE INDEX idx_raw_events_status ON raw_ingestion_events(streamer_id, processed_status, received_at DESC);
```

---

## 5. Kontrak REST API & WebSocket Real-Time

### 5.1 REST API Endpoints

#### A. Autentikasi & Pengaturan Sesi (Streamer / Moderator)
- `POST /api/v1/auth/login` -> Mengembalikan token sesi (`HttpOnly Cookie` / Bearer JWT).
- `POST /api/v1/sessions` -> Membuat sesi baru (mendukung field `carry_over_from_session_id`).
- `PATCH /api/v1/sessions/:session_id` -> Ubah `status` (`LIVE`/`PAUSED`/`ENDED`), `regular_queue_open`, `afk_timeout_sec`, `vip_to_regular_ratio`, `match_requeue_mode`.
- `POST /api/v1/sessions/:session_id/end` -> Menutup sesi; opsi `{ "carry_over_to_new_title": "..." }` untuk migrasi antrian & sisa match VIP.
- `GET/POST/PATCH /api/v1/packages` -> CRUD `vip_packages`.
- `POST /api/v1/players/:player_id/ban` & `DELETE /api/v1/players/:player_id/ban`.

#### B. Operasi Antrian Real-Time (Dashboard Moderator)
- `GET /api/v1/sessions/:session_id/queue` -> Snapshot lengkap antrian (`in_match`, `called`, `queued`, `on_hold`, `waiting_claim`).
- `POST /api/v1/sessions/:session_id/queue/manual` -> Tambah pemain VIP/Reguler secara manual.
- `POST /api/v1/sessions/:session_id/queue/call-next` -> Memanggil `N` pemain berikutnya (`{ "count": 4 }`) ke status `CALLED` dan menyalakan timer AFK.
- `POST /api/v1/entries/:entry_id/start` -> Memindahkan dari `CALLED` ke `IN_MATCH` (atau `POST /api/v1/sessions/:session_id/matches/start` untuk batch).
- `POST /api/v1/entries/:entry_id/hold` -> Menandai `ON_HOLD` (cek batas `max_hold_count`).
- `POST /api/v1/entries/:entry_id/requeue` -> Mengembalikan dari `ON_HOLD` / `SKIPPED` ke `QUEUED`.
- `POST /api/v1/entries/:entry_id/skip` -> Menandai `SKIPPED` (terapkan `skip_consumes_match`).
- `POST /api/v1/sessions/:session_id/matches/finish` -> Menyelesaikan match aktif, mengurangi `matches_remaining`, dan menjalankan auto re-queue untuk VIP yang masih memiliki sisa match.
- `PATCH /api/v1/entries/:entry_id` -> Edit `game_id_snapshot`, `game_nickname_snapshot`, atau `sort_order` (reorder manual).

#### C. Ingestion Internal & Webhook Publik
- `POST /internal/v1/events/tiktok` -> Diterima dari Sidecar Node.js (`X-Ingest-Signature` HMAC-SHA256 + `X-Ingest-Timestamp`).
- `POST /api/v1/webhooks/saweria/:streamer_id` -> Memverifikasi `Saweria-Callback-Signature` (`HMAC-SHA256(streaming_key, version + id + amount_raw + donator_name + donator_email)`).
- `POST /api/v1/webhooks/tikfinity/:streamer_id` -> Memverifikasi `X-TikFinity-Secret` / query secret token.
- `POST /api/v1/webhooks/sociabuzz/:streamer_id` -> Memverifikasi `Webhook Token` dari header/konfigurasi; menyertakan mode *dry-run logging* untuk validasi JSON payload test.

#### D. Halaman Publik & Klaim Penonton (Rate-Limited)
- `GET /api/v1/public/sessions/:slug/queue` -> Mengembalikan daftar antrian publik aman (tanpa data sensitif/email) + estimasi tunggu.
- `POST /api/v1/public/sessions/:slug/claim` -> Penonton mengirim `{ "claim_code": "A7K9P2", "game_id": "123456(7890)", "game_nickname": "ProPlayer" }` untuk mengaktifkan slot `WAITING_CLAIM` -> `QUEUED`.

### 5.2 WebSocket Endpoints & Kontrak Event

| Endpoint | Konsumen | Autentikasi |
|----------|----------|-------------|
| `GET /ws/dashboard/:session_id` | Dashboard Moderator & Streamer | Cookie / Bearer Token |
| `GET /ws/overlay/:overlay_token` | OBS Browser Source | `overlay_token` unik |
| `GET /ws/queue/:slug` | Halaman Publik Penonton | Publik (read-only, rate-limited per IP) |

#### Contoh Event JSON dari Server -> Klien (`ServerWsMessage`)
```json
{
  "type": "queue.entry_called",
  "session_id": "7f9c2a10-...",
  "timestamp": "2026-12-06T14:20:05Z",
  "payload": {
    "entry_id": "b12d4e90-...",
    "tier": "VIP",
    "display_name": "BudiGaming",
    "game_id": "12345678(9012)",
    "game_nickname": "BudiML",
    "matches_remaining": 3,
    "afk_deadline_at": "2026-12-06T14:21:05Z"
  }
}
```
Jenis event utama: `queue.snapshot` (dikirim saat koneksi awal), `queue.entry_added`, `queue.entry_updated`, `queue.entry_called`, `queue.entry_hold`, `queue.entry_skipped`, `match.started`, `match.finished`, `alert.vip_joined`, `ingestor.status`.

---

## 6. Keamanan, Idempotensi & Rate Limiting

1. **Verifikasi Signature Webhook Saweria (Rust `hmac` + `sha2`):**
   - Gabungkan string secara berurutan tanpa pemisah: `version + id + amount_raw.to_string() + donator_name + donator_email`.
   - Hitung HMAC-SHA256 menggunakan `saweria_stream_key` milik streamer dan verifikasi terhadap header `Saweria-Callback-Signature` dengan `mac.verify_slice(&decoded_hex)` (constant-time).
2. **Keamanan Sidecar Internal:**
   - Endpoint `/internal/v1/events/tiktok` hanya listen di loopback (`127.0.0.1`) atau private VPC network dan wajib menyertakan `X-Ingest-Timestamp` (maks *clock drift* 60 detik) serta `X-Ingest-Signature` (HMAC-SHA256 body).
3. **Deduplikasi & Idempotensi:**
   - `UNIQUE(source_type, external_tx_id)` di tabel `entitlements` mencegah double-slot saat webhook di-retry atau sidecar mengirim event ulang.
   - Untuk gift combo TikTok, sidecar hanya meneruskan event ketika `repeatEnd === true` (atau tracking delta `repeatCount` per `groupId` sehingga `external_tx_id = "{msg_id}_{streak_step}"`).
4. **Filter Kata Kasar & Anti-XSS:**
   - Seluruh `game_nickname`, `notes`, dan `message` disanitasi dari karakter HTML (`<`, `>`, `&`, `"`, `'`) di backend, lalu dicocokkan dengan daftar kata di `profanity_words` (aksi `MASK` mengganti dengan `***` atau `BLOCK` menolak klaim otomatis dengan pesan error jelas).
   - Frontend OBS Overlay hanya merender via `textContent` (bukan `innerHTML`).
5. **Rate Limiting:**
   - **Per-User Chat Cooldown:** `HashMap / DashMap<(SessionId, TikTokUserId), Instant>` membatasi `!mabar` dan `!id` maksimal 1 kali per 10 detik.
   - **Per-IP Public Claim API:** Token bucket middleware membatasi `POST /claim` maksimal 10 percobaan/menit per IP untuk mencegah *brute-force* `claim_code`.

---

## 7. Struktur Folder Proyek

```text
tiktok-vip-mabar-queue/
├── docs/
│   ├── PRD.md
│   └── TECH.md
├── backend/                          # Cargo workspace / Rust crate utama
│   ├── Cargo.toml
│   ├── migrations/                   # File SQLX migration (0001_init.sql, dst.)
│   └── src/
│       ├── main.rs                   # Bootstrap Axum, SQLx pool, AFK ticker, graceful shutdown
│       ├── config.rs                 # Env config (DB_URL, BIND_ADDR, HMAC secrets)
│       ├── domain/
│       │   ├── mod.rs
│       │   ├── models.rs             # Struct domain (QueueEntry, Entitlement, Session, Player)
│       │   ├── events.rs             # NormalizedLiveEvent & ServerWsMessage
│       │   └── rules.rs              # Pure logic prioritas VIP/Reguler, rasio, multi-match
│       ├── repository/
│       │   ├── mod.rs
│       │   ├── queue_repo.rs         # Query & SQLx transactions
│       │   ├── session_repo.rs
│       │   └── package_repo.rs
│       ├── services/
│       │   ├── mod.rs
│       │   ├── queue_service.rs      # Orkestrasi call-next, hold, skip, finish, carry-over
│       │   ├── ingest_service.rs     # Deduplikasi gift/chat, matching paket VIP, claim code
│       │   ├── moderation_service.rs # Profanity filter, XSS sanitizer, user cooldown
│       │   └── afk_watcher.rs        # Background Tokio interval untuk broadcast countdown
│       ├── adapters/
│       │   ├── mod.rs
│       │   ├── saweria.rs            # Verifikasi HMAC Saweria & parser ID game di pesan
│       │   ├── tikfinity.rs          # Parser webhook TikFinity
│       │   ├── sociabuzz.rs          # Parser fleksibel SociaBuzz + dry-run logger
│       │   └── native_tiktok.rs      # Opsional (#[cfg(feature = "native-tiktok")]) piratetok-live-rs
│       └── api/
│           ├── mod.rs
│           ├── auth.rs               # Login & middleware RBAC Streamer/Moderator
│           ├── queue_routes.rs       # Endpoint kontrol antrian
│           ├── webhook_routes.rs     # Endpoint internal sidecar & external webhooks
│           ├── public_routes.rs      # Halaman cek antrian & klaim ID
│           └── ws_hub.rs             # tokio::sync::broadcast hub & Axum WS handlers
├── ingestor-node/                    # Sidecar ringan TikTok Live (Default Produksi)
│   ├── package.json                  # tiktok-live-connector, axios/undici
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts                  # Koneksi WebCast, GiftStreakTracker, backoff reconnect
│       ├── normalizer.ts             # Konversi event connector -> NormalizedLiveEvent
│       └── forwarder.ts              # Kirim POST + HMAC ke Rust /internal/v1/events/tiktok
└── frontend/                         # Dashboard Moderator, OBS Overlay & Halaman Publik
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── pages/
        │   ├── DashboardPage.tsx     # Panel kontrol antrian + tab Waiting Claim & Logs
        │   ├── OverlayPage.tsx       # OBS Browser Source (transparan, animasi toast VIP)
        │   └── PublicQueuePage.tsx   # Mobile-first cek antrian & form klaim ID
        └── lib/
            └── wsClient.ts           # Auto-reconnect WebSocket client
```

---

## 8. Rencana Implementasi Bertahap

| Fase | Kode Task | Pemilik | Ruang Lingkup Pekerjaan | Kriteria Penerimaan (Acceptance Criteria) |
|------|-----------|---------|-------------------------|-------------------------------------------|
| **Fase 0** | `INFRA-01` | Core Coder | Inisialisasi folder `backend/` (`Cargo.toml` dengan `axum 0.8`, `sqlx 0.8`, `tokio`, `hmac`, `sha2`), SQLite WAL setup, dan migrasi `0001_init.sql`. | `cargo check` & `sqlx migrate run` sukses; seluruh 10 tabel dan index terbentuk tanpa error. |
| **Fase 1** | `CORE-01` | Core Coder | Implementasi `domain/rules.rs`, `repository/`, dan `services/queue_service.rs` (prioritas VIP vs Reguler, rasio anti-starvation, multi-match decrement & auto re-queue, hold/skip, carry-over). | Unit test Rust lulus untuk: urutan VIP > Reguler, rasio 3:1, VIP 3-match consecutive vs requeue_tail, batas `max_hold_count`, dan carry-over sesi. |
| **Fase 2** | `ING-01` | Core Coder | Implementasi `services/ingest_service.rs`, `moderation_service.rs` (profanity + cooldown), serta adapter webhook `saweria.rs`, `tikfinity.rs`, `sociabuzz.rs`. | Test integrasi memverifikasi signature Saweria valid/invalid, idempotensi `external_tx_id` duplikat, sensor kata kasar, dan parsing `!mabar`/`!id`. |
| **Fase 2b** | `ING-02` | Core Coder | Implementasi sidecar `ingestor-node/` memakai `tiktok-live-connector` (dengan `SignConfig.apiKey` opsional, `repeatEnd` streak handling, reconnect backoff) + endpoint `/internal/v1/events/tiktok`. | Sidecar dapat meneruskan event chat/gift mock & live ke Rust backend dengan HMAC valid; putus koneksi memicu retry otomatis. |
| **Fase 3** | `API-01` | Core Coder | Implementasi REST API lengkap (`auth`, `queue_routes`, `public_routes`), `ws_hub.rs` (`broadcast` channel per sesi), dan `afk_watcher.rs`. | Endpoint mengembalikan status kode sesuai kontrak; perubahan antrian memicu pesan WebSocket dalam < 100 ms lokal. |
| **Fase 4** | `UI-01` | UI Engineer | Bangun `DashboardPage`, `OverlayPage` (OBS Browser Source transparan `1920x1080` & mode compact), dan `PublicQueuePage` (cari `@username` + form klaim `claim_code`). | Moderator bisa melakukan seluruh aksi antrian dari dashboard; OBS Overlay update real-time tanpa reload; halaman publik aman dari XSS. |
| **Fase 5** | `QA-01` | QA & Reviewer | Load test WebSocket (1.000 klien simulasi), uji simulasi *gift streak* cepat, uji retry webhook Saweria, dan audit keamanan (HMAC, rate limit, SQL injection/XSS). | 1.000 koneksi WS stabil; 0 slot ganda saat webhook di-retry 5x; `cargo test` & SAST/lint bersih. |
