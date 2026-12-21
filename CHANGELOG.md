# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-21

### Added
- **Expanded Tool Suite (10 Main Commands + `/pdf` Sub-Commands):**
  - `/scan`: Interactive 4-corner draggable perspective warp (`solveHomography`) with `Hitam-Putih Bersih`, `Warna Tajam`, and `Asli Diluruskan` filters in the browser.
  - `/surat`: Formal Indonesian letter generator (`Izin`, `Kuasa`, `Resign`, `Pernyataan`, `Lamaran`) with optional Meterai / e-Meterai marker box, direct canvas signature pad, and matching `.pdf` / `.docx` outputs.
  - `/berkas`: Guided slot assembler (`Lamaran Kerja (HRD)` and `Daftar Ulang / Beasiswa` presets plus custom slots) with uniform A4 normalization and target output size limits.
  - `/pdf` integrated sub-commands: `gabung` (uniform A4 normalization on by default), `edit` (text `1-72 pt`, signature, highlight, shapes, whiteout, redact, and image annotations), and `kunci` (AES-256 PDF lock/unlock via `qpdf` with browser unlock fallback).
  - `/extract` table mode: AI-assisted conversion of OCR text into structured `.xlsx` / `.csv` spreadsheets.
- **1-Click Tool Chaining (`Lanjut ke:`):** Result cards pass generated files straight into compatible follow-up tools without download and re-upload.
- **Chat-First File Attachment & Native Gemini Function Calling:** Users can attach files directly in the composer (`#attached-files-bar`) before sending a prompt; backend `mode=route` uses native Gemini Function Calling (`11` `functionDeclarations` + `attachment_mimes`) to route, forward attached files, and auto-fill or auto-run parameters across all 10 tools.
- **Target Size Compression & QR Clipboard Copy:** `/compress` adds Target Ukuran (KB) presets (`200 KB`, `500 KB`, `1 MB`, `2 MB`, custom) with strict anti-bloat protection (`compressedBytes <= originalBytes`); `/qr` adds a 1-click `Salin Gambar` PNG clipboard copy button.
- **Navbar Blog Link & Updated Open Graph Card:** Added a header icon button linking to the project story blog post and updated `og-image.png` to timeless copy.

### Changed
- **Removed Per-User Daily Quotas:** All 10 tools now run without per-user daily limits, protected by the `25 MB` per-file server upload cap, burst rate limiting, anti-VPN checks, Turnstile, and the shared global Gemini `429` circuit breaker (`15:00 WIB` reset).
- **JPG-First Image Compression:** `/compress` now prefers `.jpg` output for opaque images and retains `.webp` only when alpha transparency is detected.
- **Minimal Mobile-First Shell & Preview UX:** Removed the navbar quota button in favor of a centered `Status & Privacy` footer link opening the info modal, converted `Lanjut ke:` and file-picker layouts to full-width stacked controls on mobile, and ensured all tool card forms scroll cleanly to the top when opened.

### Fixed
- Eliminated duplicate sender name rendering in `/surat` closing signature blocks.
- Fixed Gemini `route` schema HTTP `400` / Cloudflare HTML `502` by removing empty enum values via native Function Calling and returning JSON HTTP `503` on upstream errors.
- Fixed scroll-position drift when opening tool cards from a scrolled home screen or AI chat routing (`overflow-anchor: none` and deterministic scroll-to-top handling).
- Removed the redundant `"Kembali ke Urutan Halaman"` button and dead duplicate PDF reorder overlay (`workbench.type === 'pdf'`) inside the file preview workbench panel.
- Fixed duplicate empty upload box in `/scan` and mobile file-picker layout squeezing across tool cards.

## [1.0.0] - 2026-12-20

### Added
- Single-screen conversational and slash-command (`/`) PWA built with React 19, Vite, TypeScript, Tailwind CSS v4, and `vite-plugin-pwa` (including Web Share Target support).
- Seven micro-utility tools:
  - `/pdf`: Browser PDF merge, page reorder (drag and keyboard), image/PDF/text import via `pdf-lib` and `pdfjs-dist`, plus Office (`.docx`, `.pptx`, `.xlsx`) conversion via server LibreOffice worker.
  - `/word`: Deterministic OpenXML `.docx` formatting presets (`skripsi` 4-4-3-3, `makalah` 3-3-3-3, `surat`, `jurnal`, `custom`) via `jszip` and `docx`.
  - `/cv`: ATS recruiter evaluator, curator, and Google XYZ/STAR rewriter generating editable Harvard-standard `.docx` resumes with live "Catatan Evaluasi Mumu" feedback.
  - `/pas-photo`: On-device portrait background removal (`@imgly/background-removal`) and 300 DPI `3x4` / `4x6` crop on Red (`#DB1514`) or Blue (`#0090FF`) backgrounds.
  - `/compress`: Browser Canvas image compression and server Ghostscript PDF compression (`ringan`, `seimbang`, `maksimal`).
  - `/extract`: On-device Indonesian + English OCR via `tesseract.js`.
  - `/qr`: Deterministic PNG and SVG QR code generator for URLs, plain text, WhatsApp links, and WiFi credentials.
- Lightweight Go backend (`chi` + `pgx/v5`) serving static SPA assets, PostgreSQL quota persistence (`ip_reputation_cache`, `daily_quota_usage`, `system_circuit_state`), in-memory dev store option, Gemini proxy with global `429` circuit breaker, concurrency=1 worker queue, and 1-minute ephemeral file reaper.
- Hardened LLM scope lock, anti-prompt-injection XML fencing, burst rate limiting, CSRF/same-origin checks, and strict security headers.
- Multi-stage non-root Docker build and resource-bounded `docker-compose.yml` (`512m` memory limit, `0.75` CPU).
