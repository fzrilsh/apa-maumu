package security

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"apamaumu/backend/internal/config"
	"apamaumu/backend/internal/store"
)

const (
	DeviceCookieName = "am_did"
	deviceCookieTTL  = 30 * 24 * time.Hour
	ipCacheTTL       = 24 * time.Hour
	ipLookupTimeout  = 2 * time.Second
)

// ClientContext carries verified request identity and security state.
type ClientContext struct {
	IP                string
	IPHash            string
	DeviceID          string
	IdentityHash      string
	IsNewDevice       bool
	VPNBlocked        bool
	VPNReason         string
	TurnstileRequired bool
	TurnstileFailSafe bool
}

// Guard handles IP extraction, signed device cookies, 2-layer Anti-VPN, and Turnstile.
type Guard struct {
	cfg        config.Config
	store      store.Store
	httpClient *http.Client
	nowFunc    func() time.Time
}

// NewGuard constructs a security Guard.
func NewGuard(cfg config.Config, st store.Store) *Guard {
	return &Guard{
		cfg:   cfg,
		store: st,
		httpClient: &http.Client{
			Timeout: ipLookupTimeout,
		},
		nowFunc: time.Now,
	}
}

// SetHTTPClient overrides the HTTP client (primarily for tests).
func (g *Guard) SetHTTPClient(c *http.Client) {
	if c != nil {
		g.httpClient = c
	}
}

// SetNowFunc overrides the clock (primarily for tests).
func (g *Guard) SetNowFunc(fn func() time.Time) {
	if fn != nil {
		g.nowFunc = fn
	}
}

// ExtractClientIP extracts the client IP from CF-Connecting-IP (when trusted) or RemoteAddr.
func (g *Guard) ExtractClientIP(r *http.Request) string {
	if g.cfg.TrustCFHeaders {
		if cfIP := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cfIP != "" {
			if parsed := net.ParseIP(cfIP); parsed != nil {
				return parsed.String()
			}
		}
	}

	host := strings.TrimSpace(r.RemoteAddr)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if parsed := net.ParseIP(host); parsed != nil {
		return parsed.String()
	}
	return "127.0.0.1"
}

// Evaluate inspects the request for Anti-VPN, signed device cookie, and Turnstile requirement.
// If the visitor is not VPN-blocked and had no valid am_did cookie, it issues a new signed cookie on w.
func (g *Guard) Evaluate(ctx context.Context, w http.ResponseWriter, r *http.Request) (ClientContext, error) {
	now := g.nowFunc()
	ip := g.ExtractClientIP(r)
	ipHash := g.HashValue(ip)

	cc := ClientContext{
		IP:     ip,
		IPHash: ipHash,
	}

	// Layer 1a: Tor detection via Cloudflare header.
	if g.cfg.TrustCFHeaders && strings.EqualFold(strings.TrimSpace(r.Header.Get("CF-IPCountry")), "T1") {
		cc.VPNBlocked = true
		cc.VPNReason = "tor"
		return cc, nil
	}

	// Layer 1b: 24h IP reputation cache lookup.
	cached, err := g.store.GetIPReputation(ctx, ipHash, now)
	if err != nil {
		return cc, err
	}
	if cached != nil {
		cc.VPNBlocked = cached.IsBlocked
		cc.VPNReason = cached.BlockReason
	} else if !isLocalOrPrivateIP(ip) {
		// Layer 2: External IP reputation check with 2s timeout + fail-safe.
		blocked, reason, provider, ok := g.checkExternalIPReputation(ctx, ip)
		if ok {
			cc.VPNBlocked = blocked
			cc.VPNReason = reason
			_ = g.store.UpsertIPReputation(ctx, store.IPReputation{
				IPHash:      ipHash,
				IsBlocked:   blocked,
				BlockReason: reason,
				Provider:    provider,
				CheckedAt:   now,
				ExpiresAt:   now.Add(ipCacheTTL),
			})
		} else {
			// Fail-safe: require Turnstile verification instead of hard-blocking.
			cc.TurnstileFailSafe = true
			cc.TurnstileRequired = true
		}
	}

	if cc.VPNBlocked {
		return cc, nil
	}

	// Device cookie verification or issuance.
	deviceID, valid := g.readDeviceCookie(r)
	if !valid {
		deviceID = generateRandomID()
		cc.IsNewDevice = true
		if w != nil {
			g.writeDeviceCookie(w, r, deviceID)
		}
	}
	cc.DeviceID = deviceID
	cc.IdentityHash = g.HashValue(ipPrefix(ip) + "|" + deviceID)

	// Anti-incognito check: new device cookie on an IP with activity today triggers Turnstile.
	if cc.IsNewDevice && g.cfg.TurnstileSecretKey != "" {
		today := store.CurrentWIBDate(now)
		hasActivity, err := g.store.HasIPActivityToday(ctx, today, ipHash, cc.IdentityHash)
		if err == nil && hasActivity {
			cc.TurnstileRequired = true
		}
	}

	return cc, nil
}

// VerifyTurnstile validates a Cloudflare Turnstile token if Turnstile is configured.
func (g *Guard) VerifyTurnstile(ctx context.Context, token, ip string) (bool, error) {
	if g.cfg.TurnstileSecretKey == "" {
		return true, nil
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return false, nil
	}

	form := url.Values{}
	form.Set("secret", g.cfg.TurnstileSecretKey)
	form.Set("response", token)
	if ip != "" {
		form.Set("remoteip", ip)
	}

	reqCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, g.cfg.TurnstileVerifyURL, strings.NewReader(form.Encode()))
	if err != nil {
		return false, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("turnstile status %d", resp.StatusCode)
	}

	var result struct {
		Success bool `json:"success"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return false, err
	}
	return result.Success, nil
}

// EnforceTurnstile checks if Turnstile is required for this request and verifies the supplied token.
// Returns (true, nil) if allowed, (false, nil) if Turnstile token is missing/invalid.
func (g *Guard) EnforceTurnstile(ctx context.Context, cc ClientContext, token string) (bool, error) {
	if !cc.TurnstileRequired || g.cfg.TurnstileSecretKey == "" {
		return true, nil
	}
	return g.VerifyTurnstile(ctx, token, cc.IP)
}

func (g *Guard) checkExternalIPReputation(ctx context.Context, ip string) (blocked bool, reason string, provider string, ok bool) {
	// Primary: proxycheck.io v2
	if b, rsn, err := g.queryProxyCheck(ctx, ip); err == nil {
		return b, rsn, "proxycheck", true
	}
	// Fallback: ip-api.com
	if b, rsn, err := g.queryIPAPI(ctx, ip); err == nil {
		return b, rsn, "ipapi", true
	}
	return false, "", "", false
}

func (g *Guard) queryProxyCheck(ctx context.Context, ip string) (bool, string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, ipLookupTimeout)
	defer cancel()

	u := fmt.Sprintf("%s/v2/%s?vpn=1&asn=1", g.cfg.ProxyCheckBaseURL, url.PathEscape(ip))
	if g.cfg.IPCheckAPIKey != "" {
		u += "&key=" + url.QueryEscape(g.cfg.IPCheckAPIKey)
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u, nil)
	if err != nil {
		return false, "", err
	}

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return false, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return false, "", fmt.Errorf("proxycheck HTTP %d", resp.StatusCode)
	}

	var raw map[string]json.RawMessage
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return false, "", err
	}

	var status string
	if stRaw, exists := raw["status"]; exists {
		_ = json.Unmarshal(stRaw, &status)
	}
	if status != "ok" && status != "warning" {
		return false, "", fmt.Errorf("proxycheck status %q", status)
	}

	entryRaw, exists := raw[ip]
	if !exists {
		return false, "", fmt.Errorf("proxycheck missing ip entry")
	}

	var entry struct {
		Proxy string `json:"proxy"`
		VPN   string `json:"vpn"`
		Type  string `json:"type"`
	}
	if err := json.Unmarshal(entryRaw, &entry); err != nil {
		return false, "", err
	}

	if strings.EqualFold(entry.Proxy, "yes") || strings.EqualFold(entry.VPN, "yes") {
		return true, normalizeBlockReason(entry.Type), nil
	}
	return false, "", nil
}

func (g *Guard) queryIPAPI(ctx context.Context, ip string) (bool, string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, ipLookupTimeout)
	defer cancel()

	u := fmt.Sprintf("%s/json/%s?fields=status,proxy,hosting", g.cfg.IPAPIBaseURL, url.PathEscape(ip))
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u, nil)
	if err != nil {
		return false, "", err
	}

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return false, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return false, "", fmt.Errorf("ip-api HTTP %d", resp.StatusCode)
	}

	var res struct {
		Status  string `json:"status"`
		Proxy   bool   `json:"proxy"`
		Hosting bool   `json:"hosting"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil {
		return false, "", err
	}
	if res.Status != "success" {
		return false, "", fmt.Errorf("ip-api status %q", res.Status)
	}
	if res.Proxy {
		return true, "proxy", nil
	}
	if res.Hosting {
		return true, "datacenter", nil
	}
	return false, "", nil
}

func normalizeBlockReason(t string) string {
	lower := strings.ToLower(strings.TrimSpace(t))
	switch {
	case strings.Contains(lower, "tor"):
		return "tor"
	case strings.Contains(lower, "vpn"):
		return "vpn"
	case strings.Contains(lower, "hosting"), strings.Contains(lower, "datacenter"), strings.Contains(lower, "cloud"):
		return "datacenter"
	default:
		return "proxy"
	}
}

// HashValue hashes an input string with the server HMAC secret using SHA-256.
func (g *Guard) HashValue(value string) string {
	sum := sha256.Sum256([]byte(value + "|" + g.cfg.AppHMACSecret))
	return hex.EncodeToString(sum[:])
}

// SignPayload computes an HMAC-SHA256 hex signature using AppHMACSecret.
func (g *Guard) SignPayload(payload string) string {
	mac := hmac.New(sha256.New, []byte(g.cfg.AppHMACSecret))
	mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}

// VerifySignature compares an HMAC-SHA256 hex signature in constant time.
func (g *Guard) VerifySignature(payload, sigHex string) bool {
	expected := g.SignPayload(payload)
	gotBytes, err := hex.DecodeString(sigHex)
	if err != nil {
		return false
	}
	expBytes, err := hex.DecodeString(expected)
	if err != nil {
		return false
	}
	return hmac.Equal(gotBytes, expBytes)
}

func (g *Guard) readDeviceCookie(r *http.Request) (string, bool) {
	c, err := r.Cookie(DeviceCookieName)
	if err != nil || c.Value == "" {
		return "", false
	}
	parts := strings.Split(c.Value, ".")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", false
	}
	if !g.VerifySignature(parts[0], parts[1]) {
		return "", false
	}
	return parts[0], true
}

func (g *Guard) writeDeviceCookie(w http.ResponseWriter, r *http.Request, deviceID string) {
	sig := g.SignPayload(deviceID)
	isHTTPS := r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	secure := g.cfg.CookieSecure || isHTTPS
	// Allow plain HTTP localhost/private-network dev testing even if COOKIE_SECURE=true in .env.
	if isLocalOrPrivateIP(g.ExtractClientIP(r)) && !isHTTPS {
		secure = false
	}
	http.SetCookie(w, &http.Cookie{
		Name:     DeviceCookieName,
		Value:    deviceID + "." + sig,
		Path:     "/",
		MaxAge:   int(deviceCookieTTL.Seconds()),
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
}

func generateRandomID() string {
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func isLocalOrPrivateIP(raw string) bool {
	ip := net.ParseIP(raw)
	if ip == nil {
		return true
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified() || ip.IsLinkLocalUnicast()
}

func ipPrefix(raw string) string {
	ip := net.ParseIP(raw)
	if ip == nil {
		return raw
	}
	if v4 := ip.To4(); v4 != nil {
		return fmt.Sprintf("%d.%d.%d.0/24", v4[0], v4[1], v4[2])
	}
	mask := net.CIDRMask(48, 128)
	return ip.Mask(mask).String() + "/48"
}
