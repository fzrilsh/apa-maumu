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

	// 2026-12-20 23:59:00 WIB
	day1 := time.Date(2026, 12, 20, 23, 59, 0, 0, loc)
	date1 := CurrentWIBDate(day1)

	// 1) File bytes limit: 15 MB = 15728640
	res, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "pdf", SizeBytes: 10 * 1024 * 1024}, day1)
	if err != nil {
		t.Fatalf("unexpected error on 10MB: %v", err)
	}
	if res.Status.FileBytesUsed != 10*1024*1024 {
		t.Fatalf("expected 10MB used, got %d", res.Status.FileBytesUsed)
	}

	// Adding 6MB should fail (16MB > 15MB)
	_, err = st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "compress", SizeBytes: 6 * 1024 * 1024}, day1)
	if !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("expected ErrQuotaExceeded over 15MB, got %v", err)
	}

	// Adding exact remaining 5MB should succeed
	res, err = st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "word", SizeBytes: 5 * 1024 * 1024}, day1)
	if err != nil {
		t.Fatalf("expected exact 15MB to succeed, got %v", err)
	}
	if res.Status.FileBytesUsed != MaxFileBytesPerDay {
		t.Fatalf("expected %d bytes used, got %d", MaxFileBytesPerDay, res.Status.FileBytesUsed)
	}

	// 2) /cv limit: 1x/day
	if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "cv"}, day1); err != nil {
		t.Fatalf("first cv should succeed: %v", err)
	}
	if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "cv"}, day1); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("second cv should fail with ErrQuotaExceeded, got %v", err)
	}

	// 3) /qr limit: 10x/day
	for i := 0; i < MaxQRPerDay; i++ {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "qr"}, day1); err != nil {
			t.Fatalf("qr #%d should succeed: %v", i+1, err)
		}
	}
	if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "qr"}, day1); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("qr #11 should fail with ErrQuotaExceeded, got %v", err)
	}

	// 4) AI messages: 20x/day
	for i := 0; i < MaxAIMsgPerDay; i++ {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{AIAction: true}, day1); err != nil {
			t.Fatalf("ai #%d should succeed: %v", i+1, err)
		}
	}
	if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{AIAction: true}, day1); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("ai #21 should fail with ErrQuotaExceeded, got %v", err)
	}

	// 5) Rollover at 00:00:00 WIB resets all limits
	day2 := time.Date(2026, 12, 21, 0, 0, 0, 0, loc)
	date2 := CurrentWIBDate(day2)
	if date2 == date1 {
		t.Fatalf("expected date2 != date1")
	}
	res2, err := st.AuthorizeAndConsumeQuota(ctx, date2, "id1", "ip1", QuotaRequest{Tool: "cv"}, day2)
	if err != nil {
		t.Fatalf("cv after midnight WIB should reset and succeed: %v", err)
	}
	if res2.Status.CVUsed != 1 || res2.Status.FileBytesUsed != 0 || res2.Status.AIUsed != 0 {
		t.Fatalf("unexpected reset status: %+v", res2.Status)
	}
}

func TestMemoryStoreCGNATAndSoftIPGuard(t *testing.T) {
	ctx := context.Background()
	st := NewMemoryStore()
	now := time.Now()
	today := CurrentWIBDate(now)

	// 3 separate devices on same CGNAT IP should each get 1 CV (soft limit = 3x).
	for i, dev := range []string{"devA", "devB", "devC"} {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, today, dev, "cgnat-ip", QuotaRequest{Tool: "cv"}, now); err != nil {
			t.Fatalf("device %d (%s) should succeed under CGNAT 3x soft guard: %v", i+1, dev, err)
		}
	}

	// 4th device on same IP exceeds 3x soft IP aggregate guard.
	if _, err := st.AuthorizeAndConsumeQuota(ctx, today, "devD", "cgnat-ip", QuotaRequest{Tool: "cv"}, now); !errors.Is(err, ErrQuotaExceeded) {
		t.Fatalf("4th device on same IP should hit soft IP limit, got %v", err)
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
