# Apa Mau-mu

[![CI](https://github.com/fzrilsh/apa-maumu/actions/workflows/ci.yml/badge.svg)](https://github.com/fzrilsh/apa-maumu/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0F6B5B.svg)](./LICENSE)
[![Go 1.24+](https://img.shields.io/badge/Go-1.24+-00ADD8.svg)](https://go.dev/)
[![React 19 + TypeScript](https://img.shields.io/badge/React-19%20%2B%20TypeScript-3178C6.svg)](https://react.dev/)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind%20CSS-v4-06B6D4.svg)](https://tailwindcss.com/)
[![Docker](https://img.shields.io/badge/Docker-Single--Container-2496ED.svg)](./Dockerfile)
[![Live App](https://img.shields.io/badge/Live-apamaumu.fazrilsh.com-0F6B5B.svg)](https://apamaumu.fazrilsh.com)

Single-screen conversational and slash-command (`/`) Progressive Web App for everyday micro-tasks in Indonesian, built with a **Code-First** execution model, zero login, and automatic **1-minute ephemeral file deletion**.

---

## Seven Built-In Tools

| Command | Tool Name | What It Does | Execution Engine |
| --- | --- | --- | --- |
| `/pdf` | Ubah ke PDF | Merge photos, PDFs, text, and Office files (`.docx`, `.pptx`, `.xlsx`), reorder pages via drag or keyboard, and export a single PDF. | Browser (`pdf-lib`, `pdfjs-dist`) + Server LibreOffice worker for Office files |
| `/word` | Rapikan Word | Reformat `.docx` documents (or plain text) with presets: Skripsi 4-4-3-3, Makalah 3-3-3-3, Surat Resmi F4/A4, Jurnal APA/IEEE, or Custom margins while preserving text, tables, and images. | Browser OpenXML (`jszip`, `docx`) |
| `/cv` | Bikin CV Kerja | Evaluate, curate, and rewrite CVs using Harvard + Google XYZ/STAR rules (filtering personal fluff, never fabricating metrics) into editable 1-column `.docx` files with Mumu review notes. | Gemini API proxy + Browser (`docx`, `pdfjs-dist`, `jszip`) |
| `/pas-photo` | Pas Foto | Remove portrait background on-device and crop 300 DPI `3x4` or `4x6` print-ready photos on Red (`#DB1514`) or Blue (`#0090FF`) backgrounds. | Browser WASM (`@imgly/background-removal`) + Canvas |
| `/compress` | Kecilin File | Compress JPG/PNG/WebP images in the browser or compress PDFs on the server across three quality profiles (`ringan`, `seimbang`, `maksimal`). | Browser Canvas (images) + Server Ghostscript worker (PDF) |
| `/extract` | Salin Teks Foto | Extract Indonesian and English text from photos, receipts, screenshots, or PDFs into copyable text and `.txt` download. | Browser WASM (`tesseract.js`, `ind+eng`) |
| `/qr` | Bikin QR Code | Generate sharp PNG and SVG QR codes for URLs, plain text, WhatsApp links, and WiFi credentials. | Browser (`qrcode`) |

---

## Architecture

Apa Mau-mu runs as a **single Docker container** (`apamaumu-app`) that serves both the compiled React + Vite PWA bundle and the Go API/worker backend, keeping deterministic processing in the browser to stay lightweight under a `512 MB` container memory limit.

```mermaid
flowchart LR
  User["Browser / Mobile PWA"] --> CF["Cloudflare Edge + Turnstile"]
  CF --> Tunnel["Cloudflare Tunnel"]
  Tunnel --> GoApp["apamaumu-app (Single Docker Container)"]

  subgraph GoApp["apamaumu-app (512 MB RAM Limit)"]
    Static["Static SPA + PWA Server"]
    Guard["Guard: CF-Connecting-IP + HMAC Cookie + Anti-VPN + Quota"]
    AI["Gemini Proxy + 429 Circuit Breaker"]
    Worker["Document Worker (Semaphore = 1): LibreOffice + Ghostscript"]
    Reaper["1-Min TTL File Reaper Goroutine (/tmp/apamaumu)"]
  end

  Guard --> PG["PostgreSQL (apamaumu DB)"]
  Guard --> IPAPI["IP Reputation API (24h PG Cache)"]
  AI --> Gemini["Google AI Studio"]
```

---

## Security and Privacy Highlights

- **Ephemeral 1-Minute Lifecycle:** No login, no accounts, and no persistent chat or document history. Browser `ObjectURL` handles are revoked automatically after `01:00` or on reset, and server worker files in `/tmp/apamaumu` are purged by a 10-second reaper goroutine (with instant `DELETE /api/files/{jobId}` support).
- **LLM Scope Lock and Anti-Prompt-Injection:** Gemini calls use `x-goog-api-key` headers, strict payload caps (`500` chars for intent routing, `24,000` chars for `/cv`), deterministic injection pre-checks, XML untrusted-input isolation, strict JSON `responseSchema`, `in_scope` enforcement, and a persistent global `429` circuit breaker that keeps all 6 deterministic tools active when AI quota is exhausted.
- **Anti-Abuse and Daily Quotas (WIB):** Per-identity (`CF-Connecting-IP` + signed `HttpOnly` `am_did` cookie) limits of `15 MB` file processing/day, `1x /cv`, `10x /qr`, and `20` AI messages/day, backed by 2-layer Anti-VPN checks, Turnstile fail-safe, per-IP burst rate limiting, same-origin CSRF checks, and strict `Content-Security-Policy` headers.

See [SECURITY.md](./SECURITY.md) for the full security policy and responsible disclosure process.

---

## Quickstart

### Prerequisites

- Go `1.24+`
- Node.js `22+` and `npm`
- Docker (for full LibreOffice and Ghostscript worker support)

### Option A: Local Development (Without Docker or PostgreSQL)

1. Build the frontend bundle (or run `npm run dev` for hot reload):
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

### Option B: Single-Container Docker Compose (Pre-built GHCR Image)

1. Copy `.env.example` to `.env` and fill in your `DATABASE_URL`, `APP_HMAC_SECRET`, `GEMINI_API_KEY`, and optional Turnstile/IP check credentials:
   ```bash
   cp .env.example .env
   ```
2. Pull the pre-built `ghcr.io/fzrilsh/apa-maumu:latest` image (built by GitHub Actions on every push to `main`) and start the container:
   ```bash
   docker compose pull && docker compose up -d
   ```

If you want to build locally from source instead of pulling from GHCR, run `docker compose up -d --build`.

The `apamaumu-app` container runs as a non-root user (`uid 1000`) with `mem_limit: 512m`, `cpus: "0.75"`, and a `100m` tmpfs mount at `/tmp/apamaumu`.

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

## Contributing and License

Contributions are welcome. Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) before opening a pull request.

Licensed under the [MIT License](./LICENSE).
