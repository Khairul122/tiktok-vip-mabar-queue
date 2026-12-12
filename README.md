# Sistem Antrian Mabar VIP TikTok Live (Multi-Streamer)

Platform manajemen antrian **Mabar VIP** berbasis *multi-streamer* (*multi-tenant*) untuk live streaming TikTok. Sistem ini menghubungkan event gift dan komentar TikTok Live serta donasi eksternal (Saweria, TikFinity, SociaBuzz) ke antrian mabar secara *real-time*, lengkap dengan dashboard manajemen untuk streamer/moderator, halaman antrian publik permanen, dan overlay OBS.

---

## Fitur utama

- **Registrasi mandiri & isolasi tenant**: Setiap streamer dapat mendaftar melalui `/register` (`POST /api/v1/auth/register`) dan memiliki ruang data terisolasi penuh berbasis `streamer_id` (sesi, paket VIP, antrian, filter kata terlarang, daftar ban pemain, serta log ingestor).
- **Login terpisah & manajemen moderator (RBAC)**: Streamer dapat menambah, memperbarui, dan menonaktifkan moderator per tenant. Hak akses dibedakan antara peran `STREAMER` dan `MODERATOR`.
- **Webhook eksternal terenkripsi AES-256-GCM**: Mendukung webhook **Saweria**, **TikFinity**, dan **SociaBuzz** pada endpoint `/api/v1/webhooks/:provider/:webhook_key`. *Secret* integrasi tiap streamer disimpan terenkripsi *at-rest* menggunakan `AES-256-GCM` (`MASTER_ENCRYPTION_KEY`), serta mendukung rotasi `webhook_key` dan `overlay_token`.
- **Sidecar `ingestor-node` multi-room**: Worker Node.js berbasis `tiktok-live-connector` yang mengelola banyak koneksi room TikTok Live secara paralel (`MAX_CONCURRENT_ROOMS`, default `50`), dilengkapi *control plane* HTTP (`/control/v1/rooms/start`, `/stop`, `/status`), sinkronisasi *desired rooms* dengan backend, autentikasi HMAC-SHA256 (`INGEST_HMAC_SECRET`), serta dukungan opsional `EULERSTREAM_API_KEY` dan `TIKTOK_PROXY_URLS`.
- **Halaman publik permanen (`/q/:streamerSlug`)**: Tautan tetap untuk bio TikTok tempat penonton melihat antrian berjalan dan mengklaim slot/kode VIP melalui WebSocket publik yang telah disanitasi (`/ws/public/:streamer_slug`).
- **OBS Overlay permanen (`/overlay/:overlayToken`)**: Tampilan overlay transparan khusus OBS Studio yang menerima pembaruan *real-time* melalui `/ws/overlay/:overlay_token`.

---

## Arsitektur & struktur folder

Sistem terdiri dari tiga komponen utama yang saling terhubung melalui REST API, WebSocket 3-channel terisolasi (`dashboard`, `overlay`, `public`), dan internal HMAC control plane:

```text
tiktok-vip-mabar-queue/
├── backend/                     # Backend utama (Rust: Axum 0.8, Tokio, SQLx 0.8 + SQLite WAL)
│   ├── migrations/              # Skema migrasi database multi-tenant (0001_multi_tenant.sql)
│   ├── src/
│   │   ├── adapters/            # Adapter koneksi eksternal
│   │   ├── api/                 # Handler REST (auth, streamer, queue, webhook, public) & WsHub
│   │   ├── domain/              # Model domain & aturan bisnis
│   │   ├── repository/          # Layer akses data SQLite
│   │   ├── services/            # Layanan antrian, ingest, moderasi, dan AFK watcher
│   │   ├── config.rs            # Loader konfigurasi environment
│   │   ├── crypto.rs            # Utilitas enkripsi AES-256-GCM & token URL-safe
│   │   └── seed.rs              # Seeder akun dan sesi demo
│   ├── tests/                   # Integration tests backend
│   ├── .env.example             # Contoh konfigurasi environment backend
│   └── Cargo.toml
├── ingestor-node/               # Sidecar konektor TikTok Live multi-room (Node.js + TypeScript)
│   ├── src/                     # Control plane HTTP, RoomManager, RoomWorker, normalizer, forwarder
│   ├── package.json
│   └── tsconfig.json
├── frontend/                    # Antarmuka web (React 18, TypeScript, Vite 6, Tailwind CSS v4)
│   ├── src/
│   │   ├── pages/               # Login, Register, Dashboard, Settings, PublicQueue, Overlay
│   │   ├── components/          # Komponen UI
│   │   ├── lib/                 # Client API & helper
│   │   └── types/               # Definisi tipe TypeScript
│   ├── package.json
│   └── vite.config.ts
├── PRD.md                       # Dokumen kebutuhan produk (Product Requirements Document)
├── TECH.md                      # Spesifikasi teknis sistem
├── REWRITE_MULTI_STREAMER_PLAN.md # Rencana dan desain arsitektur multi-streamer
└── LICENSE                      # Lisensi MIT
```

---

## Prasyarat & instalasi lokal

### Prasyarat
- **Rust** (toolchain stabil + `cargo`)
- **Node.js** (disarankan v20+ / v22+) dan **npm**

### 1. Konfigurasi & jalankan `backend` (Rust)

1. Masuk ke folder `backend` dan salin file contoh environment:
   ```bash
   cd backend
   cp .env.example .env
   ```
   *(Di Windows PowerShell: `Copy-Item .env.example .env`)*

2. Sesuaikan nilai di `backend/.env`:
   - `DATABASE_URL`: Default `sqlite://data/mabar_queue.db?mode=rwc`
   - `BIND_ADDR`: Default `127.0.0.1:8080`
   - `INGEST_HMAC_SECRET`: Secret bersama untuk komunikasi HMAC antara `backend` dan `ingestor-node`
   - `JWT_OR_SESSION_SECRET`: Secret penandatanganan sesi/token
   - `MASTER_ENCRYPTION_KEY`: Kunci hex 64 karakter (32 byte) untuk enkripsi AES-256-GCM secret webhook
   - `INGESTOR_CONTROL_URL`: Default `http://127.0.0.1:8090`
   - `ALLOWED_ORIGINS`: Default `http://localhost:5173,http://127.0.0.1:5173`
   - `SEED_DEMO_ACCOUNT`: Set `true` untuk membuat akun dan sesi demo otomatis saat startup

3. Jalankan backend:
   ```bash
   cargo run
   ```
   Backend akan berjalan di `http://127.0.0.1:8080` dan otomatis menjalankan migrasi SQLite.

#### Akun demo (`SEED_DEMO_ACCOUNT=true`)
Jika `SEED_DEMO_ACCOUNT=true`, backend otomatis menyiapkan data demo idempoten berikut:
- **Streamer**: username `demo_streamer` / password `demo1234`
- **Moderator**: username `demo_mod` / password `demo1234`
- **Slug halaman publik**: `demo-mabar` (`/q/demo-mabar`)
- **Token overlay OBS**: `demo-overlay-token` (`/overlay/demo-overlay-token`)
- **Kode sesi demo**: `demo-s1` (status `LIVE`)

### 2. Build & jalankan `ingestor-node` (Sidecar TikTok Live)

1. Masuk ke folder `ingestor-node`, pasang dependensi, dan compile TypeScript:
   ```bash
   cd ingestor-node
   npm install
   npm run build
   ```

2. Jalankan sidecar (pastikan `INGEST_HMAC_SECRET` sama dengan `backend/.env`):
   ```bash
   npm start
   ```
   Variabel environment yang didukung oleh `ingestor-node`:
   - `BACKEND_BASE_URL` (default: `http://127.0.0.1:8080`)
   - `INGEST_HMAC_SECRET` (default: `dev-internal-ingest-secret-change-me`)
   - `INGESTOR_CONTROL_HOST` (default: `127.0.0.1`)
   - `INGESTOR_CONTROL_PORT` (default: `8090`)
   - `MAX_CONCURRENT_ROOMS` (default: `50`)
   - `EULERSTREAM_API_KEY` *(opsional)* — direkomendasikan saat menangani banyak room bersamaan
   - `TIKTOK_PROXY_URLS` *(opsional)* — daftar URL proxy dipisahkan koma

### 3. Jalankan `frontend` (React + Vite)

1. Masuk ke folder `frontend` dan pasang dependensi:
   ```bash
   cd frontend
   npm install
   ```

2. Jalankan server development:
   ```bash
   npm run dev
   ```
   Frontend berjalan di `http://localhost:5173` dan otomatis meneruskan request `/api` dan `/ws` ke `http://127.0.0.1:8080` (lihat `frontend/vite.config.ts`).

---

## Pengujian & build

Jalankan perintah berikut pada masing-masing direktori komponen untuk memverifikasi pengujian dan build:

- **Backend (Rust)**:
  ```bash
  cd backend
  cargo test
  ```
- **Ingestor Sidecar (Node.js / TypeScript)**:
  ```bash
  cd ingestor-node
  npm run build
  ```
- **Frontend (React / TypeScript / Vite)**:
  ```bash
  cd frontend
  npm run build
  ```

---

## Lisensi

Proyek ini dilisensikan di bawah **MIT License** — lihat file [LICENSE](LICENSE) untuk detail lengkap (`Copyright (c) 2026 Khairul122`).
