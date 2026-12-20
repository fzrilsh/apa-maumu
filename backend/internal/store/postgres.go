package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const migrationSQL = `
CREATE TABLE IF NOT EXISTS ip_reputation_cache (
  ip_hash        TEXT PRIMARY KEY,
  is_blocked     BOOLEAN NOT NULL,
  block_reason   TEXT,
  provider       TEXT NOT NULL,
  checked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at     TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ip_rep_expires ON ip_reputation_cache (expires_at);

CREATE TABLE IF NOT EXISTS daily_quota_usage (
  quota_date       DATE NOT NULL,
  identity_hash    TEXT NOT NULL,
  ip_hash          TEXT NOT NULL,
  file_bytes_used  BIGINT NOT NULL DEFAULT 0,
  cv_count         INT NOT NULL DEFAULT 0,
  qr_count         INT NOT NULL DEFAULT 0,
  ai_msg_count     INT NOT NULL DEFAULT 0,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (quota_date, identity_hash)
);

CREATE INDEX IF NOT EXISTS idx_quota_ip_date ON daily_quota_usage (quota_date, ip_hash);

CREATE TABLE IF NOT EXISTS system_circuit_state (
  key            TEXT PRIMARY KEY,
  is_exhausted   BOOLEAN NOT NULL DEFAULT FALSE,
  retry_after    TIMESTAMPTZ,
  reason         TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`

// PostgresStore implements Store using pgx/v5 with bounded connection pooling.
type PostgresStore struct {
	pool *pgxpool.Pool
}

// NewPostgresStore connects to PostgreSQL (MaxConns=4, MinConns=1) and runs startup migrations.
func NewPostgresStore(ctx context.Context, dsn string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse postgres dsn: %w", err)
	}
	cfg.MaxConns = 4
	cfg.MinConns = 1

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	if _, err := pool.Exec(ctx, migrationSQL); err != nil {
		pool.Close()
		return nil, fmt.Errorf("run migrations: %w", err)
	}
	return &PostgresStore{pool: pool}, nil
}

func (s *PostgresStore) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func (s *PostgresStore) Close() {
	s.pool.Close()
}

func (s *PostgresStore) GetIPReputation(ctx context.Context, ipHash string, now time.Time) (*IPReputation, error) {
	const q = `
		SELECT ip_hash, is_blocked, COALESCE(block_reason, ''), provider, checked_at, expires_at
		FROM ip_reputation_cache
		WHERE ip_hash = $1 AND expires_at > $2
	`
	var rep IPReputation
	err := s.pool.QueryRow(ctx, q, ipHash, now).Scan(
		&rep.IPHash,
		&rep.IsBlocked,
		&rep.BlockReason,
		&rep.Provider,
		&rep.CheckedAt,
		&rep.ExpiresAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &rep, nil
}

func (s *PostgresStore) UpsertIPReputation(ctx context.Context, rep IPReputation) error {
	const q = `
		INSERT INTO ip_reputation_cache (ip_hash, is_blocked, block_reason, provider, checked_at, expires_at)
		VALUES ($1, $2, NULLIF($3, ''), $4, $5, $6)
		ON CONFLICT (ip_hash) DO UPDATE SET
			is_blocked = EXCLUDED.is_blocked,
			block_reason = EXCLUDED.block_reason,
			provider = EXCLUDED.provider,
			checked_at = EXCLUDED.checked_at,
			expires_at = EXCLUDED.expires_at
	`
	_, err := s.pool.Exec(ctx, q, rep.IPHash, rep.IsBlocked, rep.BlockReason, rep.Provider, rep.CheckedAt, rep.ExpiresAt)
	return err
}

func (s *PostgresStore) GetQuotaUsage(ctx context.Context, quotaDate, identityHash string) (QuotaUsage, error) {
	const q = `
		SELECT quota_date::text, identity_hash, ip_hash, file_bytes_used, cv_count, qr_count, ai_msg_count, updated_at
		FROM daily_quota_usage
		WHERE quota_date = $1::date AND identity_hash = $2
	`
	var u QuotaUsage
	err := s.pool.QueryRow(ctx, q, quotaDate, identityHash).Scan(
		&u.QuotaDate,
		&u.IdentityHash,
		&u.IPHash,
		&u.FileBytesUsed,
		&u.CVCount,
		&u.QRCount,
		&u.AIMsgCount,
		&u.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return QuotaUsage{QuotaDate: quotaDate, IdentityHash: identityHash}, nil
	}
	return u, err
}

func (s *PostgresStore) HasIPActivityToday(ctx context.Context, quotaDate, ipHash, excludeIdentityHash string) (bool, error) {
	const q = `
		SELECT EXISTS (
			SELECT 1 FROM daily_quota_usage
			WHERE quota_date = $1::date AND ip_hash = $2 AND identity_hash <> $3
		)
	`
	var exists bool
	err := s.pool.QueryRow(ctx, q, quotaDate, ipHash, excludeIdentityHash).Scan(&exists)
	return exists, err
}

func (s *PostgresStore) CheckQuotaAvailable(ctx context.Context, quotaDate, identityHash, ipHash string, req QuotaRequest, now time.Time) (QuotaResult, error) {
	if !req.AIAction && !ValidateQuotaTool(req.Tool) {
		return QuotaResult{}, ErrInvalidTool
	}
	if req.SizeBytes < 0 {
		return QuotaResult{}, ErrInvalidTool
	}

	u, err := s.GetQuotaUsage(ctx, quotaDate, identityHash)
	if err != nil {
		return QuotaResult{}, err
	}

	const aggQ = `
		SELECT COALESCE(SUM(file_bytes_used), 0), COALESCE(SUM(cv_count), 0), COALESCE(SUM(qr_count), 0), COALESCE(SUM(ai_msg_count), 0)
		FROM daily_quota_usage
		WHERE quota_date = $1::date AND ip_hash = $2
	`
	var ipFileBytes int64
	var ipCV, ipQR, ipAI int
	if err := s.pool.QueryRow(ctx, aggQ, quotaDate, ipHash).Scan(&ipFileBytes, &ipCV, &ipQR, &ipAI); err != nil {
		return QuotaResult{}, err
	}

	if _, reason, err := applyQuotaDelta(u, ipFileBytes, ipCV, ipQR, ipAI, req); err != nil {
		return QuotaResult{Status: u.ToStatus(now), Reason: reason}, err
	}
	return QuotaResult{Status: u.ToStatus(now)}, nil
}

func (s *PostgresStore) AuthorizeAndConsumeQuota(ctx context.Context, quotaDate, identityHash, ipHash string, req QuotaRequest, now time.Time) (QuotaResult, error) {
	if !req.AIAction && !ValidateQuotaTool(req.Tool) {
		return QuotaResult{}, ErrInvalidTool
	}
	if req.SizeBytes < 0 {
		return QuotaResult{}, ErrInvalidTool
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return QuotaResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Ensure row exists and lock it.
	const upsertQ = `
		INSERT INTO daily_quota_usage (quota_date, identity_hash, ip_hash, updated_at)
		VALUES ($1::date, $2, $3, $4)
		ON CONFLICT (quota_date, identity_hash) DO NOTHING
	`
	if _, err := tx.Exec(ctx, upsertQ, quotaDate, identityHash, ipHash, now); err != nil {
		return QuotaResult{}, err
	}

	const lockQ = `
		SELECT file_bytes_used, cv_count, qr_count, ai_msg_count, updated_at
		FROM daily_quota_usage
		WHERE quota_date = $1::date AND identity_hash = $2
		FOR UPDATE
	`
	var u QuotaUsage
	u.QuotaDate = quotaDate
	u.IdentityHash = identityHash
	u.IPHash = ipHash
	if err := tx.QueryRow(ctx, lockQ, quotaDate, identityHash).Scan(
		&u.FileBytesUsed, &u.CVCount, &u.QRCount, &u.AIMsgCount, &u.UpdatedAt,
	); err != nil {
		return QuotaResult{}, err
	}

	const aggQ = `
		SELECT COALESCE(SUM(file_bytes_used), 0), COALESCE(SUM(cv_count), 0), COALESCE(SUM(qr_count), 0), COALESCE(SUM(ai_msg_count), 0)
		FROM daily_quota_usage
		WHERE quota_date = $1::date AND ip_hash = $2
	`
	var ipFileBytes int64
	var ipCV, ipQR, ipAI int
	if err := tx.QueryRow(ctx, aggQ, quotaDate, ipHash).Scan(&ipFileBytes, &ipCV, &ipQR, &ipAI); err != nil {
		return QuotaResult{}, err
	}

	updated, reason, err := applyQuotaDelta(u, ipFileBytes, ipCV, ipQR, ipAI, req)
	if err != nil {
		return QuotaResult{Status: u.ToStatus(now), Reason: reason}, err
	}

	const updateQ = `
		UPDATE daily_quota_usage
		SET file_bytes_used = $3, cv_count = $4, qr_count = $5, ai_msg_count = $6, updated_at = $7
		WHERE quota_date = $1::date AND identity_hash = $2
	`
	if _, err := tx.Exec(ctx, updateQ, quotaDate, identityHash, updated.FileBytesUsed, updated.CVCount, updated.QRCount, updated.AIMsgCount, now); err != nil {
		return QuotaResult{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return QuotaResult{}, err
	}
	return QuotaResult{Status: updated.ToStatus(now)}, nil
}

func (s *PostgresStore) GetCircuitState(ctx context.Context, key string) (*CircuitState, error) {
	const q = `
		SELECT key, is_exhausted, retry_after, COALESCE(reason, ''), updated_at
		FROM system_circuit_state
		WHERE key = $1
	`
	var st CircuitState
	err := s.pool.QueryRow(ctx, q, key).Scan(&st.Key, &st.IsExhausted, &st.RetryAfter, &st.Reason, &st.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &st, nil
}

func (s *PostgresStore) SetCircuitState(ctx context.Context, state CircuitState) error {
	const q = `
		INSERT INTO system_circuit_state (key, is_exhausted, retry_after, reason, updated_at)
		VALUES ($1, $2, $3, NULLIF($4, ''), $5)
		ON CONFLICT (key) DO UPDATE SET
			is_exhausted = EXCLUDED.is_exhausted,
			retry_after = EXCLUDED.retry_after,
			reason = EXCLUDED.reason,
			updated_at = EXCLUDED.updated_at
	`
	_, err := s.pool.Exec(ctx, q, state.Key, state.IsExhausted, state.RetryAfter, state.Reason, state.UpdatedAt)
	return err
}

func (s *PostgresStore) CleanupExpired(ctx context.Context, now time.Time) (int64, error) {
	cutoffDate := now.In(wibLoc).AddDate(0, 0, -2).Format("2006-01-02")
	tag1, err := s.pool.Exec(ctx, `DELETE FROM daily_quota_usage WHERE quota_date < $1::date`, cutoffDate)
	if err != nil {
		return 0, err
	}
	tag2, err := s.pool.Exec(ctx, `DELETE FROM ip_reputation_cache WHERE expires_at < $1`, now)
	if err != nil {
		return tag1.RowsAffected(), err
	}
	return tag1.RowsAffected() + tag2.RowsAffected(), nil
}

// applyQuotaDelta validates individual and CGNAT-friendly soft IP aggregate limits,
// returning clean user-facing Indonesian rejection reasons without internal error prefixes.
func applyQuotaDelta(u QuotaUsage, ipFileBytes int64, ipCV, ipQR, ipAI int, req QuotaRequest) (QuotaUsage, string, error) {
	if req.AIAction {
		if u.AIMsgCount+1 > MaxAIMsgPerDay {
			msg := "Batas 20 pesan AI per hari sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		if ipAI+1 > MaxAIMsgPerDay*SoftIPMultiplier {
			msg := "Batas pemakaian AI harian dari jaringan ini sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		u.AIMsgCount++
		return u, "", nil
	}

	switch req.Tool {
	case "cv":
		if u.CVCount+1 > MaxCVPerDay {
			msg := "Batas pembuatan CV 1x per hari sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		if ipCV+1 > MaxCVPerDay*SoftIPMultiplier {
			msg := "Batas pembuatan CV harian dari jaringan ini sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		if req.SizeBytes > 0 {
			if u.FileBytesUsed+req.SizeBytes > MaxFileBytesPerDay {
				msg := "Kuota ukuran file harian maksimal 15 MB sudah tercapai."
				return u, msg, ErrQuotaExceeded
			}
			if ipFileBytes+req.SizeBytes > MaxFileBytesPerDay*int64(SoftIPMultiplier) {
				msg := "Kuota ukuran file harian dari jaringan ini sudah tercapai."
				return u, msg, ErrQuotaExceeded
			}
			u.FileBytesUsed += req.SizeBytes
		}
		u.CVCount++
		return u, "", nil

	case "qr":
		if u.QRCount+1 > MaxQRPerDay {
			msg := "Batas pembuatan QR Code 10x per hari sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		if ipQR+1 > MaxQRPerDay*SoftIPMultiplier {
			msg := "Batas pembuatan QR Code harian dari jaringan ini sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		u.QRCount++
		return u, "", nil

	case "pdf", "word", "pas-photo", "compress", "extract":
		if u.FileBytesUsed+req.SizeBytes > MaxFileBytesPerDay {
			msg := "Kuota file harian maksimal 15 MB sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		if ipFileBytes+req.SizeBytes > MaxFileBytesPerDay*int64(SoftIPMultiplier) {
			msg := "Kuota file harian dari jaringan ini sudah tercapai."
			return u, msg, ErrQuotaExceeded
		}
		u.FileBytesUsed += req.SizeBytes
		return u, "", nil

	default:
		return u, "", ErrInvalidTool
	}
}
