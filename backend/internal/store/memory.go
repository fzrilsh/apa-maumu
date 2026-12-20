package store

import (
	"context"
	"sync"
	"time"
)

// MemoryStore is an in-memory Store implementation for local dev and unit tests.
type MemoryStore struct {
	mu      sync.RWMutex
	ipReps  map[string]IPReputation
	quotas  map[string]QuotaUsage // key: quotaDate + "|" + identityHash
	circuit map[string]CircuitState
}

// NewMemoryStore creates an initialized MemoryStore.
func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		ipReps:  make(map[string]IPReputation),
		quotas:  make(map[string]QuotaUsage),
		circuit: make(map[string]CircuitState),
	}
}

func (m *MemoryStore) Ping(_ context.Context) error { return nil }
func (m *MemoryStore) Close()                       {}

func (m *MemoryStore) GetIPReputation(_ context.Context, ipHash string, now time.Time) (*IPReputation, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	rep, ok := m.ipReps[ipHash]
	if !ok || !rep.ExpiresAt.After(now) {
		return nil, nil
	}
	copyRep := rep
	return &copyRep, nil
}

func (m *MemoryStore) UpsertIPReputation(_ context.Context, rep IPReputation) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.ipReps[rep.IPHash] = rep
	return nil
}

func quotaKey(quotaDate, identityHash string) string {
	return quotaDate + "|" + identityHash
}

func (m *MemoryStore) GetQuotaUsage(_ context.Context, quotaDate, identityHash string) (QuotaUsage, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	u, ok := m.quotas[quotaKey(quotaDate, identityHash)]
	if !ok {
		return QuotaUsage{QuotaDate: quotaDate, IdentityHash: identityHash}, nil
	}
	return u, nil
}

func (m *MemoryStore) HasIPActivityToday(_ context.Context, quotaDate, ipHash, excludeIdentityHash string) (bool, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, u := range m.quotas {
		if u.QuotaDate == quotaDate && u.IPHash == ipHash && u.IdentityHash != excludeIdentityHash {
			return true, nil
		}
	}
	return false, nil
}

func (m *MemoryStore) CheckQuotaAvailable(_ context.Context, quotaDate, identityHash, ipHash string, req QuotaRequest, now time.Time) (QuotaResult, error) {
	if !req.AIAction && !ValidateQuotaTool(req.Tool) {
		return QuotaResult{}, ErrInvalidTool
	}
	if req.SizeBytes < 0 {
		return QuotaResult{}, ErrInvalidTool
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	k := quotaKey(quotaDate, identityHash)
	u, ok := m.quotas[k]
	if !ok {
		u = QuotaUsage{
			QuotaDate:    quotaDate,
			IdentityHash: identityHash,
			IPHash:       ipHash,
		}
	}

	var ipFileBytes int64
	var ipCV, ipQR, ipAI int
	for _, row := range m.quotas {
		if row.QuotaDate == quotaDate && row.IPHash == ipHash {
			ipFileBytes += row.FileBytesUsed
			ipCV += row.CVCount
			ipQR += row.QRCount
			ipAI += row.AIMsgCount
		}
	}

	if _, reason, err := applyQuotaDelta(u, ipFileBytes, ipCV, ipQR, ipAI, req); err != nil {
		return QuotaResult{Status: u.ToStatus(now), Reason: reason}, err
	}
	return QuotaResult{Status: u.ToStatus(now)}, nil
}

func (m *MemoryStore) AuthorizeAndConsumeQuota(_ context.Context, quotaDate, identityHash, ipHash string, req QuotaRequest, now time.Time) (QuotaResult, error) {
	if !req.AIAction && !ValidateQuotaTool(req.Tool) {
		return QuotaResult{}, ErrInvalidTool
	}
	if req.SizeBytes < 0 {
		return QuotaResult{}, ErrInvalidTool
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	k := quotaKey(quotaDate, identityHash)
	u, ok := m.quotas[k]
	if !ok {
		u = QuotaUsage{
			QuotaDate:    quotaDate,
			IdentityHash: identityHash,
			IPHash:       ipHash,
		}
	}

	var ipFileBytes int64
	var ipCV, ipQR, ipAI int
	for _, row := range m.quotas {
		if row.QuotaDate == quotaDate && row.IPHash == ipHash {
			ipFileBytes += row.FileBytesUsed
			ipCV += row.CVCount
			ipQR += row.QRCount
			ipAI += row.AIMsgCount
		}
	}

	updated, reason, err := applyQuotaDelta(u, ipFileBytes, ipCV, ipQR, ipAI, req)
	if err != nil {
		return QuotaResult{Status: u.ToStatus(now), Reason: reason}, err
	}
	updated.UpdatedAt = now
	m.quotas[k] = updated
	return QuotaResult{Status: updated.ToStatus(now)}, nil
}

func (m *MemoryStore) GetCircuitState(_ context.Context, key string) (*CircuitState, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	st, ok := m.circuit[key]
	if !ok {
		return nil, nil
	}
	copySt := st
	if st.RetryAfter != nil {
		t := *st.RetryAfter
		copySt.RetryAfter = &t
	}
	return &copySt, nil
}

func (m *MemoryStore) SetCircuitState(_ context.Context, state CircuitState) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	copySt := state
	if state.RetryAfter != nil {
		t := *state.RetryAfter
		copySt.RetryAfter = &t
	}
	m.circuit[state.Key] = copySt
	return nil
}

func (m *MemoryStore) CleanupExpired(_ context.Context, now time.Time) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cutoff := now.In(wibLoc).AddDate(0, 0, -2).Format("2006-01-02")
	var deleted int64
	for k, u := range m.quotas {
		if u.QuotaDate < cutoff {
			delete(m.quotas, k)
			deleted++
		}
	}
	for k, rep := range m.ipReps {
		if rep.ExpiresAt.Before(now) {
			delete(m.ipReps, k)
			deleted++
		}
	}
	return deleted, nil
}
