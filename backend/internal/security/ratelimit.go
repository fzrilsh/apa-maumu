package security

import (
	"sync"
	"time"
)

// RateLimiter enforces per-key sliding-window request limits.
type RateLimiter struct {
	limit   int
	window  time.Duration
	nowFunc func() time.Time

	mu      sync.Mutex
	buckets map[string][]time.Time
	ops     int
}

// NewRateLimiter creates a sliding-window limiter allowing `limit` requests per `window`.
func NewRateLimiter(limit int, window time.Duration) *RateLimiter {
	return &RateLimiter{
		limit:   limit,
		window:  window,
		nowFunc: time.Now,
		buckets: make(map[string][]time.Time),
	}
}

// SetNowFunc overrides the clock (primarily for tests).
func (rl *RateLimiter) SetNowFunc(fn func() time.Time) {
	if fn != nil {
		rl.nowFunc = fn
	}
}

// Allow checks whether `key` is within limit and records the request if allowed.
// Returns (allowed, retryAfterSeconds).
func (rl *RateLimiter) Allow(key string) (bool, int) {
	now := rl.nowFunc()
	cutoff := now.Add(-rl.window)

	rl.mu.Lock()
	defer rl.mu.Unlock()

	rl.ops++
	if rl.ops%512 == 0 {
		rl.pruneExpiredLocked(cutoff)
	}

	hits := rl.buckets[key]
	kept := hits[:0]
	for _, ts := range hits {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}

	if len(kept) >= rl.limit {
		rl.buckets[key] = kept
		oldest := kept[0]
		wait := oldest.Add(rl.window).Sub(now)
		retrySec := int(wait.Seconds()) + 1
		if retrySec < 1 {
			retrySec = 1
		}
		return false, retrySec
	}

	kept = append(kept, now)
	rl.buckets[key] = kept
	return true, 0
}

func (rl *RateLimiter) pruneExpiredLocked(cutoff time.Time) {
	for k, hits := range rl.buckets {
		valid := false
		for _, ts := range hits {
			if ts.After(cutoff) {
				valid = true
				break
			}
		}
		if !valid {
			delete(rl.buckets, k)
		}
	}
}
