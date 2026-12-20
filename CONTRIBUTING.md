# Contributing to Apa Mau-mu

Thank you for considering a contribution to Apa Mau-mu.

## Local Development Setup

### Prerequisites
- Go `1.24+`
- Node.js `22+` and `npm`
- Optional for full container worker testing (`LibreOffice` and `Ghostscript`): Docker

### Running Locally

1. Start the Go backend in development mode (in-memory quota store, no local PostgreSQL required):
   ```bash
   cd backend
   ALLOW_MEMORY_STORE=true APP_HMAC_SECRET=local-dev-secret TRUST_CF_HEADERS=false go run ./cmd/server
   ```
2. Start the frontend Vite dev server (proxies `/api/*` and `/healthz` to `http://127.0.0.1:8080`):
   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

## Adding a New Tool to the Registry

Apa Mau-mu follows a **Code-First, AI-when-needed** architecture. Keep deterministic file work in code and only use AI when language reasoning is strictly required.

1. Define types in `frontend/src/types/tools.ts`.
2. Implement the deterministic engine module in `frontend/src/tools/<tool>Engine.ts` and export it from `frontend/src/tools/index.ts`.
3. Add unit tests in `frontend/src/tools/__tests__/tools.test.ts` verifying real output bytes or structure.
4. Register the slash command metadata in `frontend/src/lib/toolRegistry.ts` using plain, everyday Indonesian copy (avoid technical jargon in user-facing text).
5. Build the inline card component in `frontend/src/components/tools/` and wire it into `frontend/src/App.tsx`.
6. If quota categories or server workers change, update `backend/internal/httpapi/router.go` and `backend/internal/store/`.

## Commit and Branch Conventions

- Branch from `main` using descriptive names: `feat/...`, `fix/...`, `docs/...`, `refactor/...`.
- Use Conventional Commits: `feat(cv): ...`, `fix(worker): ...`, `docs: ...`.

## Pre-PR Verification Checklist

Run these checks before opening a pull request:

```bash
# Backend
cd backend && go vet ./... && go test -race -count=1 ./... && go build ./...

# Frontend
cd ../frontend && npm test && npm run build
```

Also verify UI and copy hygiene:
- Zero em dash characters in user-facing copy and docs.
- Plain, non-technical Indonesian copy across UI labels, progress text, and errors.
- Working Light (`#F6F4EE`) and Dark (`#181715`) theme contrast.
- Minimum `44x44px` touch targets and zero horizontal overflow on mobile (`360px` to `375px`).
- Never commit `.env` files, API keys, or compiled binaries.
