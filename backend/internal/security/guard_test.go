package security

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"apamaumu/backend/internal/config"
	"apamaumu/backend/internal/store"
)

func TestExtractIPAndSignedCookie(t *testing.T) {
	st := store.NewMemoryStore()
	cfg := config.Config{
		AppHMACSecret:  "test-secret-key-1234",
		TrustCFHeaders: true,
	}
	g := NewGuard(cfg, st)

	req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	req.RemoteAddr = "172.18.0.5:43210"
	req.Header.Set("CF-Connecting-IP", "114.124.16.88")

	rec := httptest.NewRecorder()
	cc, err := g.Evaluate(context.Background(), rec, req)
	if err != nil {
		t.Fatalf("evaluate error: %v", err)
	}
	if cc.IP != "114.124.16.88" {
		t.Fatalf("expected CF-Connecting-IP, got %s", cc.IP)
	}
	if !cc.IsNewDevice {
		t.Fatalf("expected new device cookie on first request")
	}

	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != DeviceCookieName {
		t.Fatalf("expected %s cookie to be issued, got %+v", DeviceCookieName, cookies)
	}
	if !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteLaxMode {
		t.Fatalf("unexpected cookie flags: %+v", cookies[0])
	}

	// Second request with valid cookie reuses same IdentityHash
	req2 := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	req2.RemoteAddr = "172.18.0.5:43211"
	req2.Header.Set("CF-Connecting-IP", "114.124.16.88")
	req2.AddCookie(cookies[0])

	cc2, err := g.Evaluate(context.Background(), httptest.NewRecorder(), req2)
	if err != nil {
		t.Fatalf("evaluate2 error: %v", err)
	}
	if cc2.IsNewDevice || cc2.IdentityHash != cc.IdentityHash {
		t.Fatalf("expected existing device identity %s, got %s (new=%v)", cc.IdentityHash, cc2.IdentityHash, cc2.IsNewDevice)
	}

	// Tampered cookie is rejected and replaced
	tampered := *cookies[0]
	tampered.Value = tampered.Value + "deadbeef"
	req3 := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	req3.Header.Set("CF-Connecting-IP", "114.124.16.88")
	req3.AddCookie(&tampered)
	cc3, err := g.Evaluate(context.Background(), httptest.NewRecorder(), req3)
	if err != nil {
		t.Fatalf("evaluate3 error: %v", err)
	}
	if !cc3.IsNewDevice || cc3.IdentityHash == cc.IdentityHash {
		t.Fatalf("expected tampered cookie to be rejected")
	}

	// Plain HTTP localhost must omit Secure even when COOKIE_SECURE=true; HTTPS keeps Secure=true
	gSecure := NewGuard(config.Config{AppHMACSecret: "sec", CookieSecure: true, TrustCFHeaders: true}, st)

	reqLocal := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	reqLocal.RemoteAddr = "127.0.0.1:54321"
	recLocal := httptest.NewRecorder()
	if _, err := gSecure.Evaluate(context.Background(), recLocal, reqLocal); err != nil {
		t.Fatal(err)
	}
	if cLocal := recLocal.Result().Cookies(); len(cLocal) != 1 || cLocal[0].Secure {
		t.Fatalf("expected Secure=false on plain HTTP localhost, got %+v", cLocal)
	}

	reqHTTPS := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	reqHTTPS.RemoteAddr = "127.0.0.1:54321"
	reqHTTPS.Header.Set("X-Forwarded-Proto", "https")
	recHTTPS := httptest.NewRecorder()
	if _, err := gSecure.Evaluate(context.Background(), recHTTPS, reqHTTPS); err != nil {
		t.Fatal(err)
	}
	if cHTTPS := recHTTPS.Result().Cookies(); len(cHTTPS) != 1 || !cHTTPS[0].Secure {
		t.Fatalf("expected Secure=true when X-Forwarded-Proto=https, got %+v", cHTTPS)
	}
}

func TestAntiVPNLayersAndCache(t *testing.T) {
	st := store.NewMemoryStore()

	// Layer 1: Tor via CF-IPCountry == T1
	gTor := NewGuard(config.Config{AppHMACSecret: "sec", TrustCFHeaders: true}, st)
	reqTor := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	reqTor.Header.Set("CF-Connecting-IP", "198.51.100.20")
	reqTor.Header.Set("CF-IPCountry", "T1")
	ccTor, err := gTor.Evaluate(context.Background(), httptest.NewRecorder(), reqTor)
	if err != nil {
		t.Fatalf("tor evaluate error: %v", err)
	}
	if !ccTor.VPNBlocked || ccTor.VPNReason != "tor" {
		t.Fatalf("expected Tor block, got blocked=%v reason=%q", ccTor.VPNBlocked, ccTor.VPNReason)
	}

	// Layer 2: proxycheck.io VPN detection + 24h cache hit
	var hits atomic.Int32
	proxySrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "ok",
			"203.0.113.99": map[string]string{
				"proxy": "yes",
				"vpn":   "yes",
				"type":  "VPN",
			},
		})
	}))
	defer proxySrv.Close()

	gVPN := NewGuard(config.Config{
		AppHMACSecret:     "sec",
		TrustCFHeaders:    true,
		ProxyCheckBaseURL: proxySrv.URL,
		IPAPIBaseURL:      proxySrv.URL,
	}, st)

	reqVPN := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	reqVPN.Header.Set("CF-Connecting-IP", "203.0.113.99")
	cc1, err := gVPN.Evaluate(context.Background(), httptest.NewRecorder(), reqVPN)
	if err != nil || !cc1.VPNBlocked || cc1.VPNReason != "vpn" {
		t.Fatalf("expected proxycheck VPN block, got blocked=%v reason=%q err=%v", cc1.VPNBlocked, cc1.VPNReason, err)
	}

	// Second request hits 24h cache without calling proxycheck again
	cc2, err := gVPN.Evaluate(context.Background(), httptest.NewRecorder(), reqVPN)
	if err != nil || !cc2.VPNBlocked {
		t.Fatalf("expected cached VPN block, got blocked=%v err=%v", cc2.VPNBlocked, err)
	}
	if hits.Load() != 1 {
		t.Fatalf("expected 1 external lookup due to 24h cache, got %d", hits.Load())
	}
}

func TestAntiVPNFallbackAndFailSafeTurnstile(t *testing.T) {
	st := store.NewMemoryStore()

	// Primary proxycheck fails (500), fallback ip-api marks hosting -> datacenter
	primaryFail := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer primaryFail.Close()

	ipAPISrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":  "success",
			"proxy":   false,
			"hosting": true,
		})
	}))
	defer ipAPISrv.Close()

	gFallback := NewGuard(config.Config{
		AppHMACSecret:     "sec",
		TrustCFHeaders:    true,
		ProxyCheckBaseURL: primaryFail.URL,
		IPAPIBaseURL:      ipAPISrv.URL,
	}, st)

	req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	req.Header.Set("CF-Connecting-IP", "198.51.100.50")
	cc, err := gFallback.Evaluate(context.Background(), httptest.NewRecorder(), req)
	if err != nil || !cc.VPNBlocked || cc.VPNReason != "datacenter" {
		t.Fatalf("expected ip-api datacenter fallback block, got blocked=%v reason=%q err=%v", cc.VPNBlocked, cc.VPNReason, err)
	}

	// Both providers down -> fail-safe Turnstile required instead of blocking
	turnstileSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		_ = json.NewEncoder(w).Encode(map[string]bool{
			"success": r.FormValue("response") == "valid-token",
		})
	}))
	defer turnstileSrv.Close()

	gFailSafe := NewGuard(config.Config{
		AppHMACSecret:      "sec",
		TrustCFHeaders:     true,
		ProxyCheckBaseURL:  primaryFail.URL,
		IPAPIBaseURL:       primaryFail.URL,
		TurnstileSecretKey: "ts-secret",
		TurnstileVerifyURL: turnstileSrv.URL,
	}, st)
	gFailSafe.SetNowFunc(func() time.Time { return time.Now() })

	reqFS := httptest.NewRequest(http.MethodPost, "/api/quota/authorize", nil)
	reqFS.Header.Set("CF-Connecting-IP", "198.51.100.77")
	ccFS, err := gFailSafe.Evaluate(context.Background(), httptest.NewRecorder(), reqFS)
	if err != nil {
		t.Fatalf("fail-safe evaluate error: %v", err)
	}
	if ccFS.VPNBlocked {
		t.Fatalf("fail-safe should NOT hard-block user")
	}
	if !ccFS.TurnstileRequired || !ccFS.TurnstileFailSafe {
		t.Fatalf("expected fail-safe TurnstileRequired=true, got %+v", ccFS)
	}

	okEmpty, _ := gFailSafe.EnforceTurnstile(context.Background(), ccFS, "")
	if okEmpty {
		t.Fatalf("empty turnstile token should be rejected")
	}
	okValid, err := gFailSafe.EnforceTurnstile(context.Background(), ccFS, "valid-token")
	if err != nil || !okValid {
		t.Fatalf("valid turnstile token should pass, got ok=%v err=%v", okValid, err)
	}
}
