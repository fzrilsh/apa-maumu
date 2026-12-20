# Apa Mau-mu

Superapp PWA berbasis percakapan dan perintah slash (`/`) untuk menyelesaikan pekerjaan mikro harian dalam satu layar, tanpa login dan dengan penghapusan file otomatis dalam 1 menit.

## Fitur Utama (7 Alat)

- `/pdf`: Ubah gambar, PDF, teks, dan file Office (`.docx`, `.pptx`, `.xlsx`) menjadi PDF serta atur urutan halaman.
- `/word`: Rapikan format file `.docx` atau teks mentah (Skripsi 4-4-3-3, Makalah, Surat Resmi, Jurnal, Custom).
- `/cv`: Susun dan rapikan CV ATS 1-kolom (ekspor `.pdf` dan `.docx`).
- `/pas-photo`: Buat pas foto `3x4` atau `4x6` berlatar merah atau biru langsung di browser.
- `/compress`: Kecilkan ukuran gambar (browser) atau dokumen PDF (server Ghostscript).
- `/extract`: Salin teks dari foto atau PDF lewat OCR di browser.
- `/qr`: Buat kode QR `.png` dan `.svg` untuk tautan, teks, WhatsApp, atau WiFi.

## Arsitektur Singkat

- **Frontend:** React, Vite, TypeScript, Tailwind CSS v4, dan `vite-plugin-pwa` (pemrosesan dominan di browser + Web Share Target).
- **Backend:** Go (`chi/v5` + `pgx/v5`), menyajikan file statis PWA sekaligus API guard (Anti-VPN 2 lapis, signed `am_did` cookie, kuota harian WIB, proxy Gemini dengan circuit breaker global `429`, serta antrian worker LibreOffice/Ghostscript `concurrency=1` dengan auto-hapus 1 menit).
- **Database:** PostgreSQL (`ip_reputation_cache`, `daily_quota_usage`, `system_circuit_state`) atau mode memori lokal (`ALLOW_MEMORY_STORE=true`) untuk pengembangan dan pengujian.

## Menjalankan Secara Lokal

### 1. Build Frontend

```bash
cd frontend
npm install
npm run build
```

Untuk pengembangan UI dengan hot-reload (memproxy `/api` ke `http://127.0.0.1:8080`):

```bash
cd frontend
npm run dev
```

### 2. Jalankan Backend Go

```bash
cd backend
ALLOW_MEMORY_STORE=true STATIC_DIR=../frontend/dist go run ./cmd/server
```

Atau jalankan semua unit test backend dan frontend:

```bash
cd backend && go test -v ./...
cd frontend && npm test
```

## Deployment Docker (Single-Container)

Salin `.env.example` menjadi `.env`, isi kredensial (`DATABASE_URL`, `APP_HMAC_SECRET`, `GEMINI_API_KEY`, kunci Turnstile/IP check bila dipakai), lalu jalankan:

```bash
cp .env.example .env
docker compose up -d --build
```

Container `apamaumu-app` berjalan sebagai user non-root dengan batas `mem_limit: 512m`, `cpus: "0.75"`, dan `tmpfs` `/tmp/apamaumu` berbatas `100m`.
