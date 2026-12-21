package store

import (
	"context"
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

	// 1) All 10 tools (including new scan, berkas, surat) have no per-user daily quota
	for _, tool := range []string{"pdf", "scan", "word", "berkas", "surat", "pas-photo", "compress", "extract"} {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: tool, SizeBytes: 50 * 1024 * 1024}, day1); err != nil {
			t.Fatalf("unexpected error on tool %s: %v", tool, err)
		}
	}

	// 2) /cv is also unlimited per user (10 consecutive calls succeed, CVMax == 0)
	var lastCV QuotaResult
	for i := 1; i <= 10; i++ {
		var err error
		lastCV, err = st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "cv"}, day1)
		if err != nil {
			t.Fatalf("cv #%d should succeed under unlimited per-user policy: %v", i, err)
		}
	}
	if lastCV.Status.CVUsed != 10 || lastCV.Status.CVMax != 0 || lastCV.Status.FileBytesMax != 0 {
		t.Fatalf("expected cv_used=10 and unlimited max (0), got %+v", lastCV.Status)
	}

	// 3) /qr has no per-user daily quota (25 calls succeed)
	for i := 0; i < 25; i++ {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{Tool: "qr"}, day1); err != nil {
			t.Fatalf("qr #%d should succeed: %v", i+1, err)
		}
	}

	// 4) AI route/surat/table messages have no per-user daily quota (35 calls succeed)
	for i := 0; i < 35; i++ {
		if _, err := st.AuthorizeAndConsumeQuota(ctx, date1, "id1", "ip1", QuotaRequest{AIAction: true}, day1); err != nil {
			t.Fatalf("ai #%d should succeed: %v", i+1, err)
		}
	}

	// 5) Rollover at 15:00:00 WIB starts a clean cycle date and advances NextResetWIB to next day 15:00 WIB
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
		t.Fatalf("cv at 15:00 WIB should succeed: %v", err)
	}
	if res2.Status.CVUsed != 1 || res2.Status.CVMax != 0 || res2.Status.FileBytesUsed != 0 || res2.Status.AIUsed != 0 || res2.Status.QRMax != 0 || res2.Status.AIMax != 0 {
		t.Fatalf("unexpected reset status: %+v", res2.Status)
	}
}

func TestMemoryStoreCGNATAndSoftIPGuard(t *testing.T) {
	ctx := context.Background()
	st := NewMemoryStore()
	now := time.Now()
	today := CurrentWIBDate(now)

	// Multiple CGNAT devices sharing one IP all succeed cleanly with no per-user cap.
	for i, dev := range []string{"devA", "devB", "devC", "devD"} {
		for n := 1; n <= 3; n++ {
			if _, err := st.AuthorizeAndConsumeQuota(ctx, today, dev, "cgnat-ip", QuotaRequest{Tool: "cv"}, now); err != nil {
				t.Fatalf("device %d (%s) cv #%d should succeed: %v", i+1, dev, n, err)
			}
		}
	}
	hasOther, err := st.HasIPActivityToday(ctx, today, "cgnat-ip", "devA")
	if err != nil || !hasOther {
		t.Fatalf("expected HasIPActivityToday=true for shared CGNAT IP, got hasOther=%v err=%v", hasOther, err)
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
