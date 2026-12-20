package store

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestMemoryStoreQuotaLimitsAndWIBReset(t *testing.T) {
	ctx := context.Background()
	st := NewMemoryStore()
	loc := WIBLocation()

	// 2026-12-20 14:59:00 WIB (just before 15:00 WIB reset)
	day1 := time.Date(2026, 12, 20, 14, 59, 0, 0, loc)
	date1 := CurrentWIBDate(day1)

	next1 := NextResetWIB(day1)
	expectedNext1 := time.Date(2026, 12, 20, 15, 0, 0, 0, loc)
	if !next1.Equal(expectedNext1) {
		t.Fatalf("expected NextResetWIB=%s, got %s", expectedNext1, next1)
	}

	// 1) File tools have no per-user daily quota (200 MB + 150 MB succeed)
	res, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "pdf", SizeBytes: 200 * 1024 * 1024}, day1)
	if err != nil {
		t.Fatalf("unexpected error on 200MB pdf: %v", err)
	}
	res, err = st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "compress", SizeBytes: 150 * 1024 * 1024}, day1)
	if err != nil {
		t.Fatalf("unexpected error on 150MB compress: %v", err)
	}
	if res.Status.FileBytesUsed != 350*1024*1024 || res.Status.FileBytesMax != 0 {
		t.Fatalf("expected 350MB used and unlimited max (0), got %+v", res.Status)
	}

	// 2) /cv limit: 2x/day
	for i := 1; i <= 2; i++ {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "cv"}, day1); err != nil {
			t.Fatalf("cv #%d should succeed: %v", i, err)
		}
	}
	if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "cv"}, day1); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("3rd cv should fail with ErrQuotaExceeded, got %v", err)
	}

	// 3) /qr has no per-user daily quota (25 calls succeed)
	for i := 0; i < 25; i++ {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "qr"}, day1); err != nil {
			t.Fatalf("qr #%d should succeed: %v", i+1, err)
		}
	}

	// 4) AI route messages have no per-user daily quota (35 calls succeed)
	for i := 0; i < 35; i++ {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{AIAction: true}, day1); err != nil {
			t.Fatalf("ai #%d should succeed: %v", i+1, err)
		}
	}

	// 5) Rollover at 15:00:00 WIB resets /cv limit and advances NextResetWIB to next day 15:00 WIB
	day2 := time.Date(2026, 12, 20, 15, 0, 0, 0, loc)
	date2 := CurrentWIBDate(day2)
	if date2 == date1 {
		t.Fatalf("expected date2 != date1 across 15:00 WIB rollover")
	}
	next2 := NextResetWIB(day2)
	expectedNext2 := time.Date(2026, 12, 21, 15, 0, 0, 0, loc)
	if !next2.Equal(expectedNext2) {
		t.Fatalf("expected NextResetWIB=%s after 15:00 WIB, got %s", expectedNext2, next2)
	}
	res2, err := st.AuthorizeAndConsumeQuota(ctx, date2, "id1", "ip1", QuotaRequest{Tool: "cv"}, day2)
	if err != nil {
		t.Fatalf("cv at 15:00 WIB should reset and succeed: %v", err)
	}
	if res2.Status.CVUsed != 1 || res2.Status.CVMax != 2 || res2.Status.FileBytesUsed != 0 || res2.Status.AIUsed != 0 {
		t.Fatalf("unexpected reset status: %+v", res2.Status)
	}
}

func TestMemoryStoreCGNATAndSoftIPGuard(t *testing.T) {
	ctx := context.Background()
	st := NewMemoryStore()
	now := time.Now()
	today := CurrentWIBDate(now)

	// 3 separate devices on same CGNAT IP each get 2 CVs (soft limit = 3x * 2 = 6).
	for i, dev := range []string{"devA", "devB", "devC"} {
		for n := 1; n <= 2; n++ {
			if _, err := st.AuthorizeAndConsumeQuota(ctx, today, dev, "cgnat-ip", QuotaRequest{Tool: "cv"}, now); err != nil {
				t.Fatalf("device %d (%s) cv #%d should succeed under CGNAT 3x soft guard: %v", i+1, dev, n, err)
			}
		}
	}

	// 4th device (7th CV on same IP) exceeds 3x soft IP aggregate guard.
	if _, err := st.AuthorizeAndConsumeQuota(ctx, today, "devD", "cgnat-ip", QuotaRequest{Tool: "cv"}, now); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("4th device (7th CV) on same IP should hit soft IP limit, got %v", err)
	}
}

func TestMemoryStoreCleanupExpired(t *testing.T) {
	ctx := context.Background()
	st := NewMemoryStore()
	loc := WIBLocation()
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, loc)

	oldDate := "2026-12-17"
	recentDate := "2026-12-19"
	_, _ = st.AuthorizeAndConsumeQuota(ctx, oldDate, "id1", "ip1", QuotaRequest{Tool: "qr"}, now)
	_, _ = st.AuthorizeAndConsumeQuota(ctx, recentDate, "id1", "ip1", QuotaRequest{Tool: "qr"}, now)

	_ = st.UpsertIPReputation(ctx, IPReputation{
		IPHash:    "expired-ip",
		IsBlocked: true,
		Provider:  "proxycheck",
		CheckedAt: now.Add(-48 * time.Hour),
		ExpiresAt: now.Add(-1 * time.Hour),
	})
	_ = st.UpsertIPReputation(ctx, IPReputation{
		IPHash:    "fresh-ip",
		IsBlocked: false,
		Provider:  "proxycheck",
		CheckedAt: now,
		ExpiresAt: now.Add(23 * time.Hour),
	})

	deleted, err := st.CleanupExpired(ctx, now)
	if err != nil {
		t.Fatalf("cleanup error: %v", err)
	}
	if deleted != 2 {
		t.Fatalf("expected 2 expired records removed, got %d", deleted)
	}

	uOld, _ := st.GetQuotaUsage(ctx, oldDate, "id1")
	if uOld.QRCount != 0 {
		t.Fatalf("expected old quota row deleted")
	}
	uRecent, _ := st.GetQuotaUsage(ctx, recentDate, "id1")
	if uRecent.QRCount != 1 {
		t.Fatalf("expected recent quota row preserved")
	}
}
