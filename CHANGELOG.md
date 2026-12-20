# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
