## Summary

Describe what changed and why.

## Area Affected

- [ ] Frontend UI / PWA (`frontend/src/components/`, `frontend/src/App.tsx`)
- [ ] Tool Engine (`frontend/src/tools/`)
- [ ] Backend API / Guard / Worker (`backend/`)
- [ ] Documentation / CI

## Verification

- [ ] `cd backend && go vet ./... && go test -race -count=1 ./... && go build ./...`
- [ ] `cd frontend && npm test && npm run build`
- [ ] Verified Light (`#F6F4EE`) and Dark (`#181715`) contrast and mobile responsiveness (`375px`)
- [ ] Checked for zero em dash characters and plain non-technical Indonesian user copy
- [ ] Confirmed no secrets or `.env` values are included
