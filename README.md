<p align="center">
  <img src="frontend/public/mumu-icon.svg" width="84" alt="Apa Mau-mu mascot Mumu" />
</p>

<h1 align="center">Apa Mau-mu</h1>

<p align="center">
  Single-screen conversational and slash-command (<code>/</code>) PWA for everyday digital tasks in Bahasa Indonesia.<br />
  Zero login, browser-first processing, and automatic 1-minute ephemeral file deletion.
</p>

<p align="center">
  <a href="https://apamaumu.fazrilsh.com"><img src="https://img.shields.io/badge/Live_App-apamaumu.fazrilsh.com-0F6B5B?style=for-the-badge" alt="Live App" /></a>
  <a href="https://github.com/fzrilsh/apa-maumu/pkgs/container/apa-maumu"><img src="https://img.shields.io/badge/GHCR-apa--maumu:latest-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="GHCR Image" /></a>
  <a href="https://fazrilsh.com/blog/kenapa-saya-bikin-apa-maumu-pwa-olah-pdf-dokumen-dari-hp"><img src="https://img.shields.io/badge/Story-Read_Blog_Post-57534A?style=for-the-badge" alt="Read Blog Post" /></a>
</p>

<p align="center">
  <a href="https://github.com/fzrilsh/apa-maumu/actions/workflows/ci.yml"><img src="https://github.com/fzrilsh/apa-maumu/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-0F6B5B?style=flat-square" alt="License MIT" /></a>
  <a href="https://github.com/fzrilsh/apa-maumu/stargazers"><img src="https://img.shields.io/github/stars/fzrilsh/apa-maumu?style=social" alt="GitHub Stars" /></a>
  <a href="https://go.dev/"><img src="https://img.shields.io/badge/Go-1.24%2B-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go 1.24+" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19_%2B_TypeScript-3178C6?style=flat-square&logo=react&logoColor=white" alt="React 19 + TypeScript" /></a>
  <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" /></a>
</p>

<p align="center">
  <a href="https://apamaumu.fazrilsh.com">
    <img src="frontend/public/og-image.png" alt="Apa Mau-mu preview featuring Mumu mascot and single-screen command bar" width="840" />
  </a>
</p>

---

## Table of Contents

- [Why Apa Mau-mu](#why-apa-mau-mu)
- [Built-In Tools](#built-in-tools)
  - [Document and PDF Tools](#document-and-pdf-tools)
  - [Writing and Application Tools](#writing-and-application-tools)
  - [Image, OCR, and Utility Tools](#image-ocr-and-utility-tools)
- [Architecture](#architecture)
- [Global AI Capacity and Ephemeral Lifecycle](#global-ai-capacity-and-ephemeral-lifecycle)
- [Security and Privacy](#security-and-privacy)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Quick Start with GHCR (Recommended)](#quick-start-with-ghcr-recommended)
  - [Configuration and Environment Variables](#configuration-and-environment-variables)
  - [Local Development](#local-development)
- [Tech Stack](#tech-stack)
- [Testing](#testing)
- [Contributing](#contributing)
- [License](#license)

---

## Why Apa Mau-mu

- **Single-Screen Slash-Command and Minimal Mobile-First UI:** No nested tool menus, account walls, or cluttered navbars. Type `/` or pick a tile from the 3 grouped sections, read the project story via the header blog icon, inspect `Status & Privacy` from the minimal composer footer link, and get mobile-friendly stacked file pickers and `Lanjut ke:` vertical action lists.
- **Chat-First File Attachment & Smart Routing:** Attach files directly inside the composer alongside a natural-language prompt. Native Gemini Function Calling (`11` tool declarations) routes the request, passes your attached files straight into the matching tool, and auto-fills or auto-runs parameters across all 10 tools.
- **Browser-First Processing and Tool Chaining:** Merging/normalizing PDFs, 4-corner perspective document scanning, Word `.docx` XML formatting, portrait background removal, image/target-size compression, OCR + `.xlsx`/`.csv` table export, and QR generation run directly in the browser, with 1-click handoff (`Lanjut ke:`) between compatible tools.
- **Zero Accounts and 1-Minute Ephemeral Cleanup:** No sign-up, no login walls, and no stored chat or file history. Client `ObjectURL` handles and server temporary jobs are automatically deleted after `01:00`.
- **Lightweight Single-Container Footprint:** Runs as one non-root Go + static PWA container (`apamaumu-app`) bounded to a `512 MB` memory limit and `0.75` CPU.

---

## Built-In Tools

### Document and PDF Tools

| Command | Tool Name | Capabilities | Execution Engine |
| --- | --- | --- | --- |
| `/pdf` (`gabung`, `edit`, `kunci`) | Olah & Edit PDF | Three integrated sub-commands: `gabung` merges photos, PDFs, blank pages, and Office files (`.docx`, `.pptx`, `.xlsx`) with uniform A4 normalization on by default, reorder, rotate, duplicate, and range extraction; `edit` annotates with text (`1-72 pt`), signature, highlight, draw, shapes, whiteout, redact, or images; `kunci` encrypts or decrypts PDFs with AES-256 passwords. | Browser (`pdf-lib`, `pdfjs-dist`) + Server LibreOffice & `qpdf` workers |
| `/scan` | Rapikan Foto Dokumen | Interactive 4-corner draggable perspective warp (`solveHomography`) with `Hitam-Putih Bersih`, `Warna Tajam`, and `Asli Diluruskan` filters plus chaining into `/pdf` or `/compress`. | Browser Canvas (`scanEngine`) |
| `/word` | Rapikan Word | Reformat `.docx` documents (or plain text) with presets: Skripsi `4-4-3-3`, Makalah `3-3-3-3`, Surat Resmi F4/A4, Jurnal APA/IEEE, or Custom margins while preserving text, tables, and images. | Browser OpenXML (`jszip`, `docx`) |
| `/berkas` | Paket Berkas Lamaran | Guided slot assembler (`Lamaran Kerja (HRD)` 5-slot or `Daftar Ulang / Beasiswa` 4-slot + custom slots) that normalizes pages to A4 and auto-compresses output under a chosen target (`1 MB`, `2 MB`, `5 MB`, or unlimited). | Browser (`pdfEngine`, `compressEngine`) + Server workers |

### Writing and Application Tools

| Command | Tool Name | Capabilities | Execution Engine |
| --- | --- | --- | --- |
| `/cv` | Bikin CV Kerja | Evaluate, curate, and rewrite CVs using Harvard + Google XYZ/STAR rules (filtering personal fluff, never fabricating metrics) into editable 1-column `.docx` files with Mumu review notes. | Gemini API proxy + Browser (`docx`, `pdfjs-dist`, `jszip`) |
| `/surat` | Bikin Surat Resmi | Draft formal Indonesian letters (`Izin`, `Kuasa`, `Resign`, `Pernyataan`, `Lamaran`) with optional Meterai / e-Meterai marker box and direct canvas signature into matching `.pdf` and `.docx` files (single clean signature block, ready to chain into `/pdf edit` or `/pdf kunci`). | Gemini API proxy + Browser (`pdf-lib`, `docx`) |

### Image, OCR, and Utility Tools

| Command | Tool Name | Capabilities | Execution Engine |
| --- | --- | --- | --- |
| `/pas-photo` | Pas Foto | Remove portrait background on-device and crop 300 DPI `3x4` or `4x6` print-ready photos on Red (`#DB1514`) or Blue (`#0090FF`) backgrounds. | Browser WASM (`@imgly/background-removal`) + Canvas |
| `/compress` | Kecilin File | Compress JPG/PNG/WebP images or PDFs across quality profiles (`ringan`, `seimbang`, `maksimal`) or Target Ukuran (KB) presets (`200 KB`, `500 KB`, `1 MB`, `2 MB`, or custom) with a strict anti-bloat invariant (`compressedBytes <= originalBytes`). Prefers `.jpg` output for opaque images and keeps `.webp` only when alpha transparency is present. | Browser Canvas / `pdfjs-dist` + Server Ghostscript worker |
| `/extract` | Salin Teks Foto | Extract Indonesian and English text from photos, receipts, screenshots, or PDFs into copyable text, `.txt`, or structured `.xlsx` / `.csv` tables. | Browser WASM (`tesseract.js`, `ind+eng`) + Gemini API proxy + `jszip` |
| `/qr` | Bikin QR Code | Generate sharp PNG and SVG QR codes for URLs, plain text, WhatsApp links, and WiFi credentials, with 1-click clipboard image copy (`Salin Gambar`). | Browser (`qrcode`) |

---

## Architecture

Apa Mau-mu runs as a single Docker container (`apamaumu-app`) that serves both the compiled React + Vite PWA bundle and the Go API/worker backend. Heavy document conversions (`.docx`/`.pptx`/`.xlsx` via LibreOffice headless), deep PDF compression (Ghostscript), and AES-256 PDF lock/unlock (`qpdf`) are serialized behind a `concurrency = 1` semaphore channel (`30s` execution timeout, `15s` queue wait) inside a `100 MB` `tmpfs` mount at `/tmp/apamaumu`, purged every `10` seconds by a background reaper goroutine after the `60`-second TTL expires.

```mermaid
flowchart LR
  User["Browser / Mobile PWA"] --> CF["Cloudflare Edge + Turnstile"]
  CF --> Tunnel["Cloudflare Tunnel"]
  Tunnel --> GoApp["apamaumu-app (Single Docker Container)"]

  subgraph GoApp["apamaumu-app (512 MB RAM Limit)"]
    Static["Static SPA + PWA Server"]
    Guard["Guard: CF-Connecting-IP + HMAC Cookie + Anti-VPN + Rate Limit"]
    AI["Gemini Proxy + 429 Circuit Breaker"]
    Worker["Document Worker (Semaphore = 1): LibreOffice + Ghostscript + qpdf"]
    Reaper["1-Min TTL File Reaper Goroutine (/tmp/apamaumu)"]
  end

  Guard --> PG["PostgreSQL (apamaumu DB)"]
  Guard --> IPAPI["IP Reputation API (24h PG Cache)"]
  AI --> Gemini["Google AI Studio"]
```

---

## Global AI Capacity and Ephemeral Lifecycle

There are **zero per-user daily quotas** across all 10 tools (`file_bytes_max: 0`, `cv_max: 0`, `qr_max: 0`, `ai_max: 0`). Server document workers enforce a `25 MB` per-file upload safety cap, and temporary files expire automatically after `60 seconds`.

| Category | Limit / Retention | Scope |
| --- | --- | --- |
| Per-user daily quota | Unlimited across all 10 tools (`25 MB` max per server upload) | `/pdf` (`gabung`, `edit`, `kunci`), `/scan`, `/word`, `/berkas`, `/cv`, `/surat`, `/pas-photo`, `/compress`, `/extract`, `/qr` |
| Shared AI capacity | Global `429` circuit breaker only (resets `15:00 WIB`) | `/cv`, `/surat`, OCR-to-table (`/extract`), and free-text intent routing |
| Temporary file TTL | `60 seconds` (`01:00` countdown) | Automatic `ObjectURL` revocation, server reaper purge, and instant `DELETE /api/files/{jobId}` |

> [!NOTE]
> When Google AI Studio returns `429 Resource Exhausted`, the persistent global circuit breaker activates in `system_circuit_state` until `15:00 WIB` and disables only AI-backed features (`/cv`, `/surat`, OCR table structuring, and free-text routing) with `"Kuota pemakaian global sudah habis, kembali lagi {waktu}"`. All eight deterministic tools (`/pdf`, `/scan`, `/word`, `/berkas`, `/pas-photo`, `/compress`, `/extract` OCR, `/qr`) remain fully available via `/` commands.

---

## Security and Privacy

- **1-Minute Ephemeral Deletion & Password Hygiene:** Server worker input files are removed immediately after processing, output folders under `/tmp/apamaumu/{job_id}` are deleted by a 10-second reaper goroutine after `60s`, download URLs require HMAC-SHA256 signatures, client `ObjectURL` handles are revoked on expiry, reset, or page unload, and `/api/worker/pdf-protect` passwords are passed directly to `qpdf` without shell interpolation or logging.
- **LLM Scope Lock and Anti-Prompt-Injection:** Gemini calls use the `x-goog-api-key` header (never query strings), strict payload caps (`500` chars for `route`, `24,000` chars for `/cv`, `6,000` runes for `/surat`, `16,000` runes for `table`), mode-split deterministic injection pre-checks, `<untrusted_user_input>` / `<untrusted_cv_data>` / `<untrusted_surat_data>` / `<untrusted_table_data>` XML delimiters, native Gemini Function Calling (`functionDeclarations` with `11` tool declarations, `attachment_mimes`, and `mode: "ANY"`) for `route`, strict JSON `responseSchema` for `cv`/`surat`/`table`, `in_scope` gating, HTTP `503` on upstream errors (preserving JSON responses behind Cloudflare), and deterministic canned refusals.
- **Anti-VPN, Rate Limiting, and Browser Headers:** Two-layer IP checks (`CF-IPCountry == "T1"` Tor block plus 24-hour cached IP reputation checks with Cloudflare Turnstile fail-safe), signed `HttpOnly` device cookies (`am_did`), per-IP burst rate limiting (`60 req/min` on `/api/*`, `8 req/min` on `/api/chat` and `/api/worker/*`), same-origin/CSRF checks on mutating endpoints, `Cache-Control: no-store` on `/api/*`, and strict `Content-Security-Policy` headers.

See [SECURITY.md](./SECURITY.md) for the complete security policy and responsible disclosure instructions.

---

## Getting Started

### Prerequisites

- **Containerized Deployment (Recommended):** Docker and Docker Compose
- **Local Development Without Docker:** Go `1.24+`, Node.js `22+`, and `npm`

### Quick Start with GHCR (Recommended)

1. Copy `.env.example` to `.env` and fill in your credentials (`DATABASE_URL`, `APP_HMAC_SECRET`, `GEMINI_API_KEY`, and optional Turnstile / IP check keys):
   ```bash
   cp .env.example .env
   ```
2. Pull the pre-built image and start the container:
   ```bash
   docker compose pull && docker compose up -d
   ```
3. Check container health:
   ```bash
   docker exec apamaumu-app /app/apamaumu -healthcheck
   ```

> [!TIP]
> GitHub Actions publishes `ghcr.io/fzrilsh/apa-maumu:latest` (`linux/amd64`) on every push to `main`, so production servers do not need to compile Node or Go locally. If you prefer building from source, run `docker compose up -d --build`.

### Configuration and Environment Variables

<details>
<summary><strong>Environment variables reference (.env.example)</strong></summary>

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8080` | HTTP server listen port inside the container. |
| `TEMP_DIR` | `/tmp/apamaumu` | Temporary directory for 1-minute worker jobs (`tmpfs` `100m` in Compose). |
| `STATIC_DIR` | `/app/static` | Directory containing the compiled React + Vite PWA bundle. |
| `GITHUB_REPO_URL` | `https://github.com/fzrilsh/apa-maumu` | Repository URL returned by `/api/status` for the header GitHub link. |
| `DATABASE_URL` | `postgres://apamaumu:change_me@infra-postgres-1:5432/apamaumu?sslmode=disable` | PostgreSQL DSN for quota, IP reputation cache, and circuit breaker tables. |
| `ALLOW_MEMORY_STORE` | `false` | Set `true` to use the in-memory store for local development without PostgreSQL. |
| `APP_HMAC_SECRET` | `replace-with-64-char-random-hex-secret` | HMAC-SHA256 key signing `am_did` device cookies and temporary file URLs. |
| `TRUST_CF_HEADERS` | `true` | Trust `CF-Connecting-IP` and `CF-IPCountry` headers behind Cloudflare Tunnel. |
| `COOKIE_SECURE` | `true` | Set `Secure` attribute on `am_did` cookies in HTTPS production. |
| `GEMINI_API_KEY` | `""` | Google AI Studio API key for `/cv`, `/surat`, OCR table structuring, and intent routing (optional for deterministic tools). |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID sent via `x-goog-api-key` header. |
| `TURNSTILE_SITE_KEY` | `""` | Cloudflare Turnstile public site key for fail-safe anti-abuse challenges. |
| `TURNSTILE_SECRET_KEY` | `""` | Cloudflare Turnstile server verification secret. |
| `IP_CHECK_API_KEY` | `""` | Optional `proxycheck.io` v2 API key (falls back to `ip-api.com` and Turnstile). |

</details>

> [!IMPORTANT]
> Never commit `.env` files, API keys, or HMAC secrets to version control. Always generate a fresh 64-character random hex secret for `APP_HMAC_SECRET` in production.

### Local Development

<details>
<summary><strong>Run locally without Docker or PostgreSQL</strong></summary>

1. Build the frontend bundle (or run `npm run dev` for Vite hot reload on `:5173` proxying `/api` to `:8080`):
   ```bash
   cd frontend
   npm ci
   npm run build
   ```
2. Start the Go backend using the in-memory store:
   ```bash
   cd ../backend
   ALLOW_MEMORY_STORE=true APP_HMAC_SECRET=local-dev-secret TRUST_CF_HEADERS=false STATIC_DIR=../frontend/dist go run ./cmd/server
   ```
3. Open `http://127.0.0.1:8080`.

</details>

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 6, Tailwind CSS v4, `vite-plugin-pwa`, Web Share Target API |
| Browser Tool Engines | `pdf-lib`, `pdfjs-dist`, `jszip`, `docx`, `@imgly/background-removal`, `tesseract.js`, `qrcode` |
| Backend and Guard | Go 1.24, `chi/v5`, `pgx/v5`, HMAC-SHA256 `am_did` cookie, 2-layer Anti-VPN, Turnstile, Gemini REST API |
| Document Workers | LibreOffice headless (`writer`, `calc`, `impress`), Ghostscript, `qpdf` (AES-256), `fonts-liberation`, `fonts-crosextra-carlito`, `fonts-crosextra-caladea` |
| Storage and Edge | PostgreSQL 16 (`ip_reputation_cache`, `daily_quota_usage`, `system_circuit_state`), Cloudflare Tunnel |
| CI/CD | GitHub Actions (`go test -race`, Vitest, Vite build, `linux/amd64` publish to GHCR) |

---

## Testing

```bash
# Backend checks
cd backend
go vet ./...
go test -race -count=1 -v ./...
go build ./...

# Frontend checks
cd ../frontend
npm test
npm run build
```

---

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) before opening an issue or pull request.

- [CHANGELOG.md](./CHANGELOG.md)
- [SECURITY.md](./SECURITY.md)

---

## License

Licensed under the [MIT License](./LICENSE).
