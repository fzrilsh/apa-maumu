# Stage 1: Build React + Vite PWA frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Build static Go binary
FROM golang:1.24-alpine AS backend-builder
WORKDIR /app/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/apamaumu ./cmd/server

# Stage 3: Ultra-lightweight runtime with LibreOffice, Ghostscript & Office fonts
FROM debian:bookworm-slim AS runtime

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    tzdata \
    libreoffice-writer-nogui \
    libreoffice-calc-nogui \
    libreoffice-impress-nogui \
    ghostscript \
    qpdf \
    fonts-liberation \
    fonts-dejavu \
    fonts-crosextra-carlito \
    fonts-crosextra-caladea \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --gid 1000 apamaumu \
    && useradd --uid 1000 --gid 1000 --create-home --shell /usr/sbin/nologin apamaumu \
    && mkdir -p /app/static /tmp/apamaumu \
    && chown -R apamaumu:apamaumu /app /tmp/apamaumu

WORKDIR /app
COPY --from=backend-builder /out/apamaumu /app/apamaumu
COPY --from=frontend-builder /app/frontend/dist /app/static

USER apamaumu

ENV PORT=8080 \
    STATIC_DIR=/app/static \
    TEMP_DIR=/tmp/apamaumu \
    TZ=Asia/Jakarta

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["/app/apamaumu", "-healthcheck"]

CMD ["/app/apamaumu"]
