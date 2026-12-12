# Product Requirements Document (PRD): Sistem Antrian Mabar VIP TikTok Live

**Versi:** 1.0  
**Tanggal:** 6 Desember 2026  
**Target Stack Backend:** Rust  
**Status:** Draft Siap Implementasi  

---

## 1. Ringkasan Produk & Masalah yang Diselesaikan

### 1.1 Latar Belakang
Streamer game di TikTok Live (seperti Mobile Legends, PUBG Mobile, Valorant, Free Fire, Honor of Kings, dan Roblox) sering membuka sesi *main bareng* (mabar) sebagai daya tarik utama interaksi dan monetisasi melalui TikTok Gift maupun platform donasi lokal (Saweria/SociaBuzz). Pada praktiknya, pengelolaan antrian mabar masih dilakukan secara manual (membaca chat yang berjalan sangat cepat, mencatat ID game di Notepad/Excel, atau memanggil nama secara lisan).

### 1.2 Masalah Utama yang Diselesaikan
1. **Chat TikTok Live terlalu cepat & tenggelam:** Komentar berisi ID game dari penonton yang sudah mengirim gift sering terlewat oleh streamer atau moderator.
2. **Sengketa urutan & multi-match kacau:** Penonton yang mengirim gift paket besar (misalnya untuk 3–5 match) sering lupa atau diperdebatkan sisa jatah mainnya, sementara penonton reguler (gratis) sulit mendapatkan giliran yang adil.
3. **Bottleneck pemain AFK:** Ketika nama pemain dipanggil tetapi yang bersangkutan tidak kunjung masuk *room/lobby* game, streamer kehilangan momentum siaran tanpa aturan timer dan *skip/hold* yang konsisten.
4. **Pertanyaan berulang di kolom komentar:** Penonton terus menanyakan *"giliran saya kapan?"* atau *"antrian nomor berapa?"* karena tidak ada halaman publik maupun overlay OBS yang menampilkan status antrian secara *real-time*.
5. **Risiko penyalahgunaan & teks tidak pantas:** Nickname atau pesan donasi yang mengandung kata kasar/XSS dapat langsung tampil di layar stream (OBS) jika tidak disaring, dan spam perintah chat dapat membebani sistem.

### 1.3 Solusi Produk
Membangun **Sistem Antrian Mabar VIP TikTok Live** berbasis backend **Rust** yang cepat, tahan *spike* chat/gift, dan bekerja *real-time* via WebSocket, dengan kapabilitas utama:
- Penangkapan otomatis event Gift & Chat TikTok Live serta webhook donasi eksternal (Saweria/SociaBuzz/TikFinity).
- Mesin antrian prioritas berbasis aturan (VIP multi-match vs Reguler FIFO dengan opsi rasio adil).
- Mekanisme klaim ID & nickname game otomatis maupun via tautan/kode klaim.
- Kontrol moderator *real-time* (Call Next, AFK Countdown, Hold, Skip, Start/Finish Match, Carry-Over antar-sesi).
- OBS Browser Source Overlay dan halaman publik cek antrian penonton.

---

## 2. Asumsi & Batasan Awal

| No | Asumsi | Status Verifikasi | Catatan |
|----|--------|-------------------|---------|
| A1 | TikTok tidak menyediakan API publik resmi untuk membaca chat/gift Live untuk developer umum. | **Terverifikasi** | Integrasi membutuhkan connector komunitas/protokol WebCast tidak resmi atau bridge pihak ketiga (mis. TikFinity). |
| A2 | Mayoritas streamer game Indonesia memakai Saweria/SociaBuzz sebagai jalur VIP alternatif karena potongan koin TikTok tinggi (~50%+) dan pesan donasi bisa langsung memuat ID game. | **Terverifikasi (konteks pasar)** | Saweria menyediakan HTTP Webhook resmi bertanda tangan HMAC; SociaBuzz menyediakan TRIBE Webhook dengan token. |
| A3 | Satu instance aplikasi MVP dipakai oleh 1 streamer aktif per deployment (single-tenant atau lokal/VPS kecil) dengan 1–3 moderator. | **Asumsi desain MVP** | Skema database tetap menyertakan `streamer_id` agar siap diperluas ke multi-tenant pada Fase 2. |
| A4 | Pemain mengisi ID game & nickname secara mandiri (*self-service*) melalui format chat atau form web klaim; tidak ada integrasi langsung ke API internal game (MLBB/PUBG/Valorant). | **Asumsi desain** | Validasi format ID dilakukan secara sintaksis (regex/panjang karakter), verifikasi lobby tetap oleh streamer/mod. |

---

## 3. Persona & Alur Pengguna

### 3.1 Persona
1. **Streamer (Host / Owner):** Pemilik siaran TikTok Live dan akun game. Mengatur aturan paket VIP, membuka/menutup antrian reguler, memantau overlay OBS, serta menentukan perpindahan match dan penutupan sesi.
2. **Moderator (Admin Sesi):** Kepercayaan streamer yang bertugas memantau dashboard secara aktif saat streamer fokus bermain—memverifikasi ID game, memanggil pemain berikutnya, menekan Hold/Skip bila pemain AFK, dan memblokir pelaku spam/kata kasar.
3. **Penonton VIP:** Penonton yang mengirim TikTok Gift sesuai ambang paket atau berdonasi via Saweria/SociaBuzz untuk memperoleh slot prioritas (1 atau beberapa match).
4. **Penonton Reguler:** Penonton gratis yang mendaftar mabar melalui perintah chat (saat kuota reguler dibuka) dan bersedia menunggu di jalur antrian FIFO.

### 3.2 Alur Utama (User Flows)

#### A. Alur Penonton VIP (Gift TikTok / Donasi Saweria)
1. Penonton mengirim Gift (misal: *Rosa* / *TikTok Universe* sesuai paket) di TikTok Live **atau** melakukan pembayaran di Saweria dengan menyertakan ID game di pesan donasi.
2. Sistem menerima event secara *real-time*, memverifikasi keaslian (dan idempotensi agar tidak ganda), lalu membuat **Entitlement VIP** dengan jumlah match (`matches_total`, misal 3 match).
3. **Pencocokan ID Game:**
   - **Kasus 1 (Otomatis):** Penonton sudah pernah bermain sebelumnya (ID tersimpan di profil), atau mengetik chat `!id 12345678(9012) Nickname`, atau ID terdeteksi dari pesan donasi Saweria -> antrian langsung berstatus `QUEUED`.
   - **Kasus 2 (Belum ada ID):** Antrian berstatus `WAITING_CLAIM`. Sistem menampilkan notifikasi di OBS/Dashboard *"VIP @username silakan ketik `!id <ID_Game> <Nickname>` atau klaim lewat link antrian"*. Penonton bisa mengklaim melalui chat atau halaman publik menggunakan kode klaim singkat / username TikTok.
4. Saat giliran tiba, Moderator menekan **Call Next** -> status menjadi `CALLED`, *AFK Countdown* berjalan (misal 60 detik) di OBS Overlay dan halaman publik.
5. Penonton masuk lobby game -> Moderator menekan **Start Match** (`IN_MATCH`).
6. Match selesai -> Moderator menekan **Finish Match**. Jika `matches_remaining > 0`, sistem otomatis menempatkan pemain kembali ke antrian VIP sesuai kebijakan sesi (*Main Beruntun* atau *Antri Ulang di Jalur VIP*).

#### B. Alur Penonton Reguler
1. Streamer/Moderator membuka pintu antrian reguler (`regular_queue_open = true`).
2. Penonton mengetik perintah di chat TikTok Live, misal: `!mabar 87654321(1234) ProPlayer`.
3. Sistem mengecek rate limit per user, daftar blokir, batas kapasitas antrian reguler, dan filter kata kasar pada nickname.
4. Jika lolos, pemain masuk antrian tier `REGULAR` secara FIFO (di belakang tier `VIP`, atau disisipkan sesuai rasio misal 3 VIP : 1 Reguler).
5. Penonton memantau nomor antrian & estimasi waktu di **Halaman Cek Antrian Penonton**.

#### C. Alur Moderator & Streamer (Kendali Sesi)
1. Sebelum Live: Streamer membuat sesi baru (`Game`, `Judul`, `Paket VIP`, `Opsi Carry-Over dari sesi sebelumnya`).
2. Saat Live: Streamer menyalakan koneksi TikTok Live (atau TikFinity/Saweria webhook), lalu menempel URL **OBS Browser Source** ke OBS Studio.
3. Selama bermain: Moderator mengelola antrian dari dashboard web tanpa mengganggu layar game streamer:
   - Memanggil pemain (`Call Next`), memulai match (`Start Match` hingga `N` slot sesuai kapasitas party game, misal 4 orang untuk squad/5-man MLBB).
   - Menangani pemain AFK: **Hold** (pindahkan ke daftar tunggu sementara) atau **Skip** (lewati dan terapkan aturan hangus/ekor).
   - Menyelesaikan match massal (`Finish Current Match`).
4. Akhir Live: Streamer menutup sesi dan memilih **Carry-Over** (bawa sisa match VIP & antrian ke sesi berikutnya) atau **Reset** (arsipkan sesi).

---

## 4. Lingkup Fitur: MVP vs Fase 2

### 4.1 Fitur Inti MVP (Wajib Ada di Rilis Pertama)

| Kode | Fitur | Deskripsi Ringkas |
|------|-------|-------------------|
| **MVP-01** | **Ingestion Multi-Sumber** | Menangkap event Gift, Chat (`!mabar`, `!id`), dan Join dari TikTok Live (melalui Sidecar Adapter utama atau Native Rust opsional) + endpoint webhook **Saweria** & **TikFinity** (+ adapter eksperimental SociaBuzz). |
| **MVP-02** | **Mesin Antrian Prioritas VIP vs Reguler** | Tier `VIP` selalu didahulukan di atas `REGULAR` (FIFO di masing-masing tier). Mendukung konfigurasi **rasio anti-starvation** (contoh: setiap `3` pemain VIP, sistem mengizinkan `1` pemain Reguler naik jika tersedia) serta *manual override/reorder* oleh Moderator. |
| **MVP-03** | **Klaim ID & Nickname Game** | Mendukung 3 cara klaim: (1) perintah chat TikTok `!id <game_id> <nickname>`, (2) auto-fill dari histori `players` berdasarkan `tiktok_user_id`, (3) form klaim web di halaman antrian publik menggunakan `claim_code` 6 karakter yang tampil/diberikan saat gift masuk. |
| **MVP-04** | **Multi-Match VIP** | Paket VIP dapat memberikan `1..N` match (berdasarkan jenis gift/total koin atau nominal Saweria). Melacak `matches_total` & `matches_remaining`. Mendukung 2 mode pasca-match: `consecutive` (tetap di posisi terdepan sampai habis) atau `requeue_tail` (kembali ke ekor antrian VIP). |
| **MVP-05** | **Countdown AFK, Hold & Skip** | Timer hitung mundur otomatis ketika status berubah menjadi `CALLED` (default 60 detik, dapat diatur 30–180 detik). Moderator dapat menekan **Hold** (maksimal `N` kali, misal 2x, match VIP tidak hangus) atau **Skip** (opsi konfigurasi: *hangus 1 match* atau *dorong ke ekor antrian*). |
| **MVP-06** | **Carry-Over & Reset Sesi** | Saat sesi diakhiri, streamer dapat memindahkan seluruh entri `QUEUED`/`ON_HOLD`/`WAITING_CLAIM` beserta sisa `matches_remaining` VIP ke sesi baru (**Carry-Over**), atau mereset bersih sesi baru (**Reset**). |
| **MVP-07** | **OBS Browser Source Overlay** | Halaman HTML ringan berlatar transparan khusus OBS (`/overlay/:token`), diperbarui real-time lewat WebSocket: menampilkan pemain `IN_MATCH`, daftar `CALLED` + timer AFK, `UP NEXT` (3–5 antrian berikutnya), dan toast alert saat VIP baru masuk. |
| **MVP-08** | **Halaman Cek Antrian Penonton** | Halaman web publik responsif (mobile-first) di `/q/:session_slug`: menampilkan daftar antrian tersamarkan sebagian/aman, fitur cari `@username` TikTok, posisi antrian, estimasi tunggu, status klaim ID, dan form klaim ID mandiri. |
| **MVP-09** | **Rate Limit & Filter Kata Kasar** | Pembatasan frekuensi perintah chat per user (cooldown, misal 10 detik) dan rate limit API publik; daftar *profanity/bad-word filter* (kata kasar ID/EN + regex pola promosi judol/spam) yang memblokir atau menyensor (`***`) sebelum tampil di OBS dan halaman publik. |
| **MVP-10** | **Dashboard Streamer & Moderator** | Panel kontrol real-time untuk mengoperasikan antrian, melihat log event mentah/error webhook, mengelola daftar ban user, dan mengatur paket VIP. |

### 4.2 Fitur Fase 2 (Pasca-MVP)
1. **Multi-Tenant SaaS & Self-Service Onboarding:** Registrasi streamer mandiri, isolasi workspace penuh, dan manajemen langganan.
2. **Role / Rank Queue Filtering:** Pemain menyertakan role (misal Roamer/Jungler/Marksman) atau tier rank sehingga moderator dapat menyeimbangkan komposisi tim.
3. **Integrasi Discord Bot:** Notifikasi otomatis ke channel Discord saat antrian VIP dipanggil atau saat match dimulai.
4. **Analitik & Leaderboard Mabar:** Statistik total match per sesi, rata-rata waktu tunggu, top VIP supporter mingguan/bulanan, dan estimasi waktu tunggu berbasis ML/moving average.
5. **Mode Lelang / Bidding Slot:** Penonton bersaing menaikkan donasi dalam jendela waktu tertentu untuk memperebutkan 1 slot instan.
6. **Integrasi Penuh SociaBuzz:** Setelah payload JSON webhook SociaBuzz TRIBE diverifikasi lewat pengujian akun live.

---

## 5. Functional Requirements (FR)

| ID | Kebutuhan Fungsional | Prioritas |
|----|----------------------|-----------|
| **FR-01** | Sistem harus mampu menerima event TikTok Live (gift, chat, join) melalui adapter yang terpasang dan meneruskannya ke mesin antrian secara asinkron tanpa memblokir HTTP handler. | Must |
| **FR-02** | Untuk gift TikTok bertipe *streak/combo*, sistem hanya menghitung dan memproses pemberian slot VIP berdasarkan delta/nilai akhir yang terkonfirmasi (`repeat_end = true` atau pencatatan selisih streak) agar satu combo tidak dihitung ganda berkali-kali. | Must |
| **FR-03** | Sistem harus memverifikasi tanda tangan webhook (`Saweria-Callback-Signature` HMAC-SHA256) dan secret token (`TikFinity` / `SociaBuzz` / `Internal Ingestor`) sebelum memproses transaksi menjadi slot VIP. | Must |
| **FR-04** | Setiap event transaksi eksternal (`external_tx_id`) wajib bersifat idempoten; webhook yang dikirim ulang tidak boleh membuat `entitlement` atau `queue_entry` duplikat. | Must |
| **FR-05** | Sistem harus mendukung pemetaan fleksibel antara trigger (nama/ID gift TikTok atau nominal minimum Saweria dalam IDR) ke jumlah `matches_granted` dan `tier_weight`. | Must |
| **FR-06** | Penonton dapat mendaftarkan/memperbarui ID dan nickname game via chat (`!id` / `!mabar`), via form klaim web dengan `claim_code`, atau diinput manual oleh Moderator. | Must |
| **FR-07** | Mesin antrian harus mengurutkan pemain berdasarkan: (1) status aktif (`CALLED` -> `QUEUED`), (2) prioritas tier (`VIP` sesuai `tier_weight` & rasio anti-starvation vs `REGULAR`), (3) `priority_score` / waktu masuk (FIFO). | Must |
| **FR-08** | Saat pemain dipanggil (`CALLED`), sistem mencatat `afk_deadline_at` di server dan menyiarkan countdown ke Dashboard, OBS Overlay, dan halaman publik. | Must |
| **FR-09** | Moderator dapat memanggil lebih dari 1 pemain sekaligus (`batch call` sesuai ukuran party game, misal 4 slot tim) ke status `CALLED` atau `IN_MATCH`. | Must |
| **FR-10** | Moderator dapat menandai pemain `ON_HOLD` (posisi ditangguhkan sementara) dan mengembalikannya ke antrian aktif (`REQUEUE`), atau melakukan `SKIP` sesuai aturan penalti sesi. | Must |
| **FR-11** | Saat `Finish Match` dijalankan, `matches_remaining` pemain VIP berkurang 1. Jika masih `> 0`, entri baru/berikutnya dibuat otomatis sesuai kebijakan `match_requeue_mode` (`consecutive` atau `requeue_tail`). | Must |
| **FR-12** | Streamer dapat menutup sesi dengan opsi `carry_over_to_new_session` untuk memindahkan sisa antrian dan sisa match VIP yang belum terpakai. | Must |
| **FR-13** | Semua input teks bebas (`game_nickname`, `message`) wajib melewati filter kata kasar dan *HTML sanitization* sebelum disimpan/disiarkan ke OBS Overlay dan halaman publik. | Must |
| **FR-14** | Chat command dari penonton wajib dibatasi dengan rate limit per `tiktok_user_id` dan fitur ban/blacklist user. | Must |

---

## 6. Non-Functional Requirements (NFR)

| Kategori | Target & Spesifikasi |
|----------|----------------------|
| **Performa & Latensi** | Perubahan status antrian dari aksi Moderator atau event gift hingga tampil di OBS Browser Source & Dashboard harus terjadi dalam **< 500 ms** (p95) pada koneksi lokal/VPS normal. |
| **Konkurensi & Skalabilitas** | Backend Rust (`Axum` + `Tokio`) harus sanggup menangani **minimal 1.000 koneksi WebSocket penonton publik secara bersamaan** per sesi stream dengan penggunaan RAM < 256 MB. |
| **Keandalan & Auto-Reconnect** | Jika koneksi TikTok Live terputus sementara, adapter melakukan *exponential backoff reconnect* otomatis tanpa menghapus state antrian yang sudah tersimpan di database. |
| **Konsistensi Data (ACID)** | Mutasi antrian, pemotongan `matches_remaining`, dan deduplikasi transaksi wajib dieksekusi di dalam transaksi database atomik (`SQLx transaction`). |
| **Keamanan** | Password/token autentikasi di-hash (`Argon2id` atau token acak kriptografis), secret webhook diverifikasi dalam *constant-time*, proteksi XSS pada semua output UI/OBS, serta CORS ketat untuk endpoint admin. |
| **Observabilitas** | Logging terstruktur (`tracing`) mencatat setiap event ingestion, kegagalan parsing, aksi moderator (`audit_logs`), dan status koneksi WebSocket untuk memudahkan debugging saat stream berlangsung. |

---

## 7. Edge Cases & Penanganan

1. **TikTok Gift Combo / Streak (`repeat_count`):**
   - *Masalah:* TikTok mengirim paket event berulang setiap detik selama penonton mengetuk gift beruntun (misal 1x, 2x, 3x... hingga *streak end*).
   - *Penanganan:* Gunakan `GiftStreakTracker` (atau `repeatEnd` di connector) dan simpan `last_counted_repeat` per `streak_group_id`. Hanya selisih/nilai final yang dikonversi menjadi match VIP, bukan menjumlahkan 1+2+3.
2. **Penonton mengirim Gift sebelum mengetik ID Game:**
   - *Penanganan:* Tetap buat `entitlement` dan masukkan ke antrian dalam status `WAITING_CLAIM` dengan `claim_code` unik (6 karakter alfanumerik) agar hak VIP tidak hilang. Pemain tetap bisa dipantau di tab *Menunggu Klaim* dan langsung naik ke `QUEUED` begitu ID diisi.
3. **Penonton mengganti `@username` TikTok di tengah sesi / antar-sesi:**
   - *Penanganan:* Identitas utama pemain di tabel `players` menggunakan `tiktok_user_id` numerik/unik permanen dari TikTok, bukan hanya `unique_id` (`@handle`).
4. **Salah ketik ID Game saat sudah berstatus `CALLED`:**
   - *Penanganan:* Moderator memiliki tombol *Edit ID Game* langsung di kartu antrian `CALLED` atau penonton dapat mengupdate sebelum status menjadi `IN_MATCH`.
5. **Streamer / Server crash di tengah match berlangsung:**
   - *Penanganan:* Seluruh status (`CALLED`, `IN_MATCH`, `afk_deadline_at`, `matches_remaining`) tersimpan persisten di database. Saat server menyala kembali, dashboard memuat snapshot terakhir dari DB tanpa kehilangan urutan antrian.
6. **Penonton AFK berulang kali dengan sengaja menunda:**
   - *Penanganan:* Terapkan batas `max_hold_count` (misal maks 2 kali `ON_HOLD` per sesi). Jika melebihi batas dan masih tidak hadir saat dipanggil, Moderator hanya bisa memilih `SKIP` (mengurangi 1 match atau mengeluarkan dari antrian reguler).
7. **Webhook Saweria dikirim ulang oleh server pengirim (retry) karena timeout jaringan:**
   - *Penanganan:* Kolom `external_tx_id` (menggunakan `id` UUID dari payload Saweria) memiliki constraint `UNIQUE`. Request ulang mengembalikan HTTP `200 OK` (idempotent no-op) tanpa menambah saldo match lagi.
8. **Spam chat `!mabar` atau `!id` oleh bot/penonton bersamaan:**
   - *Penanganan:* Rate limiter per `tiktok_user_id` (misal 1 command / 10 detik) dan batas maksimal 1 entri aktif di tier `REGULAR` per user dalam 1 waktu.
9. **Nickname atau pesan donasi mengandung XSS (`<script>`) atau kata kasar/promosi judi online:**
   - *Penanganan:* Sanitasi strip tag HTML pada layer validasi backend + pencocokan daftar blokir/sensor kata kasar sebelum broadcast WebSocket.

---

## 8. Metrik Keberhasilan (Success Metrics)

| Metrik | Target MVP | Cara Pengukuran |
|--------|------------|-----------------|
| **Akurasi Pencatatan VIP** | **100%** (0 slot hilang & 0 duplikasi akibat combo/retry) | Audit kecocokan antara `raw_ingestion_events` valid vs `entitlements` |
| **Latensi Update Overlay OBS** | **< 500 ms** (p95) dari aksi Moderator/Gift ke tampilan OBS | Timestamp event server vs timestamp render WebSocket klien |
| **Waktu Rata-rata Transisi Match** | Turun menjadi **< 45 detik** antar-match | Selisih `completed_at` match N ke `started_at` match N+1 |
| **Tingkat Klaim Mandiri Penonton** | **>= 80%** VIP mengisi ID tanpa perlu bantuan ketik Moderator | Rasio `entitlements` yang diklaim via `!id` / halaman web publik |
| **Stabilitas Sesi Stream** | **0 crash** selama sesi live 4 jam nonstop | Monitoring uptime proses Rust backend & auto-reconnect log |
