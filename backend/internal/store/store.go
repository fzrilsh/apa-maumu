package store

import (
	"context"
	"errors"
	"time"
)

const (
	MaxFileBytesPerDay int64 = 0 // unlimited
	MaxCVPerDay        int   = 0 // unlimited (global AI circuit breaker only)
	MaxQRPerDay        int   = 0 // unlimited
	MaxAIMsgPerDay     int   = 0 // unlimited
	SoftIPMultiplier   int   = 3

	CircuitKeyGeminiGlobal = "gemini_global_quota"
)

var (
	// ErrQuotaExceeded indicates a daily quota limit was exceeded.
	ErrQuotaExceeded = errors.New("daily quota exceeded")
	// ErrInvalidTool indicates an unsupported tool or metric name.
	ErrInvalidTool = errors.New("invalid tool")

	wibLoc = loadWIBLocation()
)

func loadWIBLocation() *time.Location {
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		return time.FixedZone("WIB", 7*3600)
	}
	return loc
}

// WIBLocation returns the Asia/Jakarta timezone location.
func WIBLocation() *time.Location {
	return wibLoc
}

// CurrentWIBDate returns the quota cycle date (YYYY-MM-DD) in Asia/Jakarta,
// rolling over daily at 15:00 WIB to align with the Google AI Studio reset window.
func CurrentWIBDate(now time.Time) string {
	return now.In(wibLoc).Add(-15 * time.Hour).Format("2006-01-02")
}

// NextResetWIB returns the next 15:00 WIB timestamp.
func NextResetWIB(now time.Time) time.Time {
	wibNow := now.In(wibLoc)
	candidate := time.Date(wibNow.Year(), wibNow.Month(), wibNow.Day(), 15, 0, 0, 0, wibLoc)
	if !wibNow.Before(candidate) {
		candidate = candidate.AddDate(0, 0, 1)
	}
	return candidate
}

// IPReputation caches VPN/Proxy/Tor/Datacenter detection results for 24h.
type IPReputation struct {
	IPHash      string
	IsBlocked   bool
	BlockReason string
	Provider    string
	CheckedAt   time.Time
	ExpiresAt   time.Time
}

// QuotaUsage represents a single identity's usage on a given WIB date.
type QuotaUsage struct {
	QuotaDate     string
	IdentityHash  string
	IPHash        string
	FileBytesUsed int64
	CVCount       int
	QRCount       int
	AIMsgCount    int
	UpdatedAt     time.Time
}

// QuotaStatus is the JSON-serializable quota view returned by API endpoints.
type QuotaStatus struct {
	FileBytesUsed int64  `json:"file_bytes_used"`
	FileBytesMax  int64  `json:"file_bytes_max"`
	CVUsed        int    `json:"cv_used"`
	CVMax         int    `json:"cv_max"`
	QRUsed        int    `json:"qr_used"`
	QRMax         int    `json:"qr_max"`
	AIUsed        int    `json:"ai_used"`
	AIMax         int    `json:"ai_max"`
	ResetAtWIB    string `json:"reset_at_wib"`
}

// ToStatus converts raw QuotaUsage into the public QuotaStatus contract.
func (u QuotaUsage) ToStatus(now time.Time) QuotaStatus {
	return QuotaStatus{
		FileBytesUsed: u.FileBytesUsed,
		FileBytesMax:  MaxFileBytesPerDay,
		CVUsed:        u.CVCount,
		CVMax:         MaxCVPerDay,
		QRUsed:        u.QRCount,
		QRMax:         MaxQRPerDay,
		AIUsed:        u.AIMsgCount,
		AIMax:         MaxAIMsgPerDay,
		ResetAtWIB:    NextResetWIB(now).Format(time.RFC3339),
	}
}

// QuotaRequest specifies what quota resource to check and charge.
type QuotaRequest struct {
	Tool      string
	SizeBytes int64
	AIAction  bool // true for free-form AI chat messages
}

// QuotaResult carries the outcome of an atomic quota check-and-increment.
type QuotaResult struct {
	Status QuotaStatus
	Reason string
}

// CircuitState represents the global AI quota circuit breaker persisted state.
type CircuitState struct {
	Key         string
	IsExhausted bool
	RetryAfter  *time.Time
	Reason      string
	UpdatedAt   time.Time
}

// Store abstracts PostgreSQL and in-memory persistence.
type Store interface {
	Ping(ctx context.Context) error
	Close()

	GetIPReputation(ctx context.Context, ipHash string, now time.Time) (*IPReputation, error)
	UpsertIPReputation(ctx context.Context, rep IPReputation) error

	GetQuotaUsage(ctx context.Context, quotaDate, identityHash string) (QuotaUsage, error)
	HasIPActivityToday(ctx context.Context, quotaDate, ipHash, excludeIdentityHash string) (bool, error)
	CheckQuotaAvailable(ctx context.Context, quotaDate, identityHash, ipHash string, req QuotaRequest, now time.Time) (QuotaResult, error)
	AuthorizeAndConsumeQuota(ctx context.Context, quotaDate, identityHash, ipHash string, req QuotaRequest, now time.Time) (QuotaResult, error)

	GetCircuitState(ctx context.Context, key string) (*CircuitState, error)
	SetCircuitState(ctx context.Context, state CircuitState) error

	CleanupExpired(ctx context.Context, now time.Time) (int64, error)
}

// ValidateQuotaTool checks whether a tool name is valid for quota authorization.
func ValidateQuotaTool(tool string) bool {
	switch tool {
	case "pdf", "scan", "word", "berkas", "cv", "surat", "pas-photo", "compress", "extract", "qr":
		return true
	default:
		return false
	}
}
