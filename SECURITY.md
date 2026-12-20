# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `v1.0.x` (main) | Yes |

## Implemented Security Controls

Apa Mau-mu processes personal documents and photos. The codebase implements the following controls:

- **1-Minute Ephemeral File Lifecycle:** Uploaded and generated server worker outputs under `/tmp/apamaumu/{job_id}` expire after 60 seconds and are deleted by a 10-second reaper goroutine. Input files are removed immediately after conversion, download URLs require HMAC-SHA256 signatures, and client-side `ObjectURL` handles are revoked on expiry or reset.
- **LLM Scope Lock and Prompt-Injection Defense:** Gemini API calls (`POST /api/chat`) enforce `x-goog-api-key` header transport, strict byte and character limits (`500` chars for intent routing, `24,000` chars for `/cv`), deterministic prompt-injection pre-checks, XML delimiter isolation (`<untrusted_user_input>`, `<untrusted_cv_data>`), strict JSON `responseSchema`, `in_scope` gating, and deterministic canned refusals.
- **Abuse, Anti-VPN, and Rate Controls:** Two-layer IP reputation checks (`CF-IPCountry` Tor block plus 24-hour cached IP reputation checks with Cloudflare Turnstile fail-safe), signed `HttpOnly` device cookies (`am_did`), per-IP burst rate limiting (`60 req/min` on `/api/*`, `8 req/min` on `/api/chat` and `/api/worker/*`), and daily quota caps (`15 MB` files, `1x /cv`, `10x /qr`, `20` AI messages).
- **Web Application Headers:** Same-origin/CSRF validation on mutating `/api/*` endpoints, `Cache-Control: no-store` on API responses, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and `Content-Security-Policy` with `frame-ancestors 'none'` and `object-src 'none'`.
- **Single-Concurrency Worker Isolation:** LibreOffice and Ghostscript run behind a `concurrency = 1` semaphore with magic-byte validation, `15 MB` size cap, `30s` execution timeout, and per-job temporary home directories.

## Reporting a Vulnerability

Please do not open public GitHub issues for security vulnerabilities or suspected bypasses.

1. Use GitHub Security Advisories (**Security -> Advisories -> Report a vulnerability**) on `https://github.com/fzrilsh/apa-maumu`.
2. Include a clear description of the affected component, reproduction steps, and potential impact.
3. We aim to acknowledge reports within 72 hours and provide a fix timeline once reproduced.
