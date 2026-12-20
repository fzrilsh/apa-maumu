package config

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"strconv"
	"strings"
)

// Config holds all runtime configuration loaded from environment variables.
type Config struct {
	Port               string
	DatabaseURL        string
	AllowMemoryStore   bool
	AppHMACSecret      string
	GeminiAPIKey       string
	GeminiModel        string
	GeminiBaseURL      string
	TurnstileSiteKey   string
	TurnstileSecretKey string
	TurnstileVerifyURL string
	IPCheckAPIKey      string
	ProxyCheckBaseURL  string
	IPAPIBaseURL       string
	TrustCFHeaders     bool
	CookieSecure       bool
	TempDir            string
	StaticDir          string
	GitHubRepoURL      string
}

// Load reads environment variables and applies safe defaults.
func Load() Config {
	dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	allowMem := parseBool(os.Getenv("ALLOW_MEMORY_STORE"), dbURL == "")

	secret := strings.TrimSpace(os.Getenv("APP_HMAC_SECRET"))
	if secret == "" {
		buf := make([]byte, 32)
		if _, err := rand.Read(buf); err == nil {
			secret = hex.EncodeToString(buf)
		} else {
			secret = "apamaumu-ephemeral-dev-secret"
		}
	}

	staticDir := strings.TrimSpace(os.Getenv("STATIC_DIR"))
	if staticDir == "" {
		if info, err := os.Stat("./static"); err == nil && info.IsDir() {
			staticDir = "./static"
		} else if info, err := os.Stat("../frontend/dist"); err == nil && info.IsDir() {
			staticDir = "../frontend/dist"
		} else {
			staticDir = "./static"
		}
	}

	return Config{
		Port:               getEnvOrDefault("PORT", "8080"),
		DatabaseURL:        dbURL,
		AllowMemoryStore:   allowMem,
		AppHMACSecret:      secret,
		GeminiAPIKey:       strings.TrimSpace(os.Getenv("GEMINI_API_KEY")),
		GeminiModel:        getEnvOrDefault("GEMINI_MODEL", "gemini-3.5-flash-lite"),
		GeminiBaseURL:      strings.TrimRight(getEnvOrDefault("GEMINI_BASE_URL", "https://generativelanguage.googleapis.com"), "/"),
		TurnstileSiteKey:   strings.TrimSpace(os.Getenv("TURNSTILE_SITE_KEY")),
		TurnstileSecretKey: strings.TrimSpace(os.Getenv("TURNSTILE_SECRET_KEY")),
		TurnstileVerifyURL: getEnvOrDefault("TURNSTILE_VERIFY_URL", "https://challenges.cloudflare.com/turnstile/v0/siteverify"),
		IPCheckAPIKey:      strings.TrimSpace(os.Getenv("IP_CHECK_API_KEY")),
		ProxyCheckBaseURL:  strings.TrimRight(getEnvOrDefault("PROXYCHECK_BASE_URL", "https://proxycheck.io"), "/"),
		IPAPIBaseURL:       strings.TrimRight(getEnvOrDefault("IPAPI_BASE_URL", "http://ip-api.com"), "/"),
		TrustCFHeaders:     parseBool(os.Getenv("TRUST_CF_HEADERS"), false),
		CookieSecure:       parseBool(os.Getenv("COOKIE_SECURE"), false),
		TempDir:            getEnvOrDefault("TEMP_DIR", "/tmp/apamaumu"),
		StaticDir:          staticDir,
		GitHubRepoURL:      getEnvOrDefault("GITHUB_REPO_URL", "https://github.com/apa-maumu/apa-maumu"),
	}
}

func getEnvOrDefault(key, def string) string {
	if val := strings.TrimSpace(os.Getenv(key)); val != "" {
		return val
	}
	return def
}

func parseBool(val string, def bool) bool {
	val = strings.TrimSpace(val)
	if val == "" {
		return def
	}
	b, err := strconv.ParseBool(val)
	if err != nil {
		return def
	}
	return b
}
