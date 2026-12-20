package gemini

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"apamaumu/backend/internal/config"
	"apamaumu/backend/internal/store"
)

const (
	consecutive429Window    = time.Minute
	consecutive429Threshold = 3
)

var (
	// ErrCircuitOpen indicates global Gemini quota is exhausted.
	ErrCircuitOpen = errors.New("global gemini quota exhausted")
	// ErrRateLimited indicates a transient 429 before tripping the global circuit breaker.
	ErrRateLimited = errors.New("gemini transient rate limit")
	// ErrNotConfigured indicates GEMINI_API_KEY is missing.
	ErrNotConfigured = errors.New("gemini api key not configured")
)

// CircuitError carries structured retry info for HTTP 503 AI_GLOBAL_QUOTA_EXHAUSTED.
type CircuitError struct {
	RetryAfter time.Time
	Message    string
}

func (e *CircuitError) Error() string {
	return e.Message
}

func (e *CircuitError) Unwrap() error {
	return ErrCircuitOpen
}

// CVExperience describes one work or organization entry in an ATS CV.
type CVExperience struct {
	Role    string   `json:"role"`
	Company string   `json:"company"`
	Period  string   `json:"period"`
	Bullets []string `json:"bullets"`
}

// CVEducation describes one education entry in an ATS CV.
type CVEducation struct {
	Degree      string `json:"degree"`
	Institution string `json:"institution"`
	Period      string `json:"period"`
	Details     string `json:"details,omitempty"`
}

// CVData is the deterministic ATS-safe JSON structure rendered by the frontend.
type CVData struct {
	FullName            string         `json:"fullName"`
	RoleTitle           string         `json:"roleTitle"`
	Email               string         `json:"email,omitempty"`
	Phone               string         `json:"phone,omitempty"`
	Location            string         `json:"location,omitempty"`
	LinkedInOrPortfolio string         `json:"linkedinOrPortfolio,omitempty"`
	Summary             string         `json:"summary"`
	Experiences         []CVExperience `json:"experiences"`
	Education           []CVEducation  `json:"education"`
	Skills              []string       `json:"skills"`
	Certifications      []string       `json:"certifications,omitempty"`
}

// ChatRequest mirrors POST /api/chat payload.
type ChatRequest struct {
	Mode           string          `json:"mode"`
	Message        string          `json:"message"`
	LockedTool     string          `json:"locked_tool,omitempty"`
	CVInput        json.RawMessage `json:"cv_input,omitempty"`
	TurnstileToken string          `json:"turnstile_token,omitempty"`
}

// ChatResponse is the structured response returned by Client.
type ChatResponse struct {
	Reply         string  `json:"reply"`
	SuggestedTool string  `json:"suggested_tool,omitempty"`
	CVData        *CVData `json:"cv_data,omitempty"`
}

// Client wraps Google AI Studio Gemini calls and the persistent global circuit breaker.
type Client struct {
	cfg        config.Config
	store      store.Store
	httpClient *http.Client
	nowFunc    func() time.Time

	mu          sync.Mutex
	recent429At []time.Time
}

// NewClient creates a Gemini Client.
func NewClient(cfg config.Config, st store.Store) *Client {
	return &Client{
		cfg:   cfg,
		store: st,
		httpClient: &http.Client{
			Timeout: 25 * time.Second,
		},
		nowFunc: time.Now,
	}
}

// SetHTTPClient overrides the HTTP client (primarily for tests).
func (c *Client) SetHTTPClient(hc *http.Client) {
	if hc != nil {
		c.httpClient = hc
	}
}

// SetNowFunc overrides the clock (primarily for tests).
func (c *Client) SetNowFunc(fn func() time.Time) {
	if fn != nil {
		c.nowFunc = fn
	}
}

// CheckCircuit inspects system_circuit_state and returns a CircuitError if exhausted.
func (c *Client) CheckCircuit(ctx context.Context) (*CircuitError, error) {
	now := c.nowFunc()
	st, err := c.store.GetCircuitState(ctx, store.CircuitKeyGeminiGlobal)
	if err != nil {
		return nil, err
	}
	if st == nil || !st.IsExhausted {
		return nil, nil
	}
	if st.RetryAfter != nil && !now.Before(*st.RetryAfter) {
		// Retry window reached; allow probe call.
		return nil, nil
	}
	retry := NextGlobalResetWIB(now)
	if st.RetryAfter != nil {
		retry = st.RetryAfter.In(store.WIBLocation())
	}
	return &CircuitError{
		RetryAfter: retry,
		Message:    FormatExhaustedMessage(now, retry),
	}, nil
}

// Generate sends a structured prompt to Gemini, enforcing the global circuit breaker.
func (c *Client) Generate(ctx context.Context, req ChatRequest) (ChatResponse, error) {
	if circuitErr, err := c.CheckCircuit(ctx); err != nil {
		return ChatResponse{}, err
	} else if circuitErr != nil {
		return ChatResponse{}, circuitErr
	}

	if c.cfg.GeminiAPIKey == "" {
		return ChatResponse{}, ErrNotConfigured
	}

	payload := buildGeminiPayload(req)
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return ChatResponse{}, err
	}

	endpoint := fmt.Sprintf("%s/v1beta/models/%s:generateContent?key=%s",
		c.cfg.GeminiBaseURL, c.cfg.GeminiModel, c.cfg.GeminiAPIKey)

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return ChatResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return ChatResponse{}, fmt.Errorf("gemini request failed: %w", err)
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return ChatResponse{}, err
	}

	if resp.StatusCode == http.StatusTooManyRequests {
		return ChatResponse{}, c.handle429(ctx, respBytes)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return ChatResponse{}, fmt.Errorf("gemini HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(respBytes)))
	}

	c.reset429History()
	c.clearCircuitIfSet(ctx)

	return parseGeminiResponse(req.Mode, respBytes)
}

func (c *Client) handle429(ctx context.Context, body []byte) error {
	now := c.nowFunc()
	bodyStr := string(body)

	// Record 429 timestamp within 1-minute sliding window.
	c.mu.Lock()
	cutoff := now.Add(-consecutive429Window)
	var kept []time.Time
	for _, ts := range c.recent429At {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	kept = append(kept, now)
	c.recent429At = kept
	consecutiveCount := len(kept)
	c.mu.Unlock()

	if shouldTripCircuit(bodyStr, consecutiveCount) {
		retryAt := NextGlobalResetWIB(now)
		_ = c.store.SetCircuitState(ctx, store.CircuitState{
			Key:         store.CircuitKeyGeminiGlobal,
			IsExhausted: true,
			RetryAfter:  &retryAt,
			Reason:      "429 Resource Exhausted",
			UpdatedAt:   now,
		})
		return &CircuitError{
			RetryAfter: retryAt,
			Message:    FormatExhaustedMessage(now, retryAt),
		}
	}

	return ErrRateLimited
}

func (c *Client) reset429History() {
	c.mu.Lock()
	c.recent429At = nil
	c.mu.Unlock()
}

func (c *Client) clearCircuitIfSet(ctx context.Context) {
	st, err := c.store.GetCircuitState(ctx, store.CircuitKeyGeminiGlobal)
	if err == nil && st != nil && st.IsExhausted {
		now := c.nowFunc()
		_ = c.store.SetCircuitState(ctx, store.CircuitState{
			Key:         store.CircuitKeyGeminiGlobal,
			IsExhausted: false,
			RetryAfter:  nil,
			Reason:      "",
			UpdatedAt:   now,
		})
	}
}

func shouldTripCircuit(body string, consecutive429 int) bool {
	if consecutive429 >= consecutive429Threshold {
		return true
	}
	upper := strings.ToUpper(body)
	isPerMinuteOnly := (strings.Contains(upper, "PERMINUTE") || strings.Contains(upper, "PER MINUTE") || strings.Contains(upper, "RPM")) &&
		!strings.Contains(upper, "PERDAY") && !strings.Contains(upper, "PER DAY") && !strings.Contains(upper, "DAILY")
	if isPerMinuteOnly {
		return false
	}
	if strings.Contains(upper, "RESOURCE_EXHAUSTED") || strings.Contains(upper, "PERDAY") || strings.Contains(upper, "DAILY") || strings.Contains(upper, "QUOTA") {
		return true
	}
	return false
}

// NextGlobalResetWIB estimates the next 15:00 WIB reset (00:00 Pacific Time).
func NextGlobalResetWIB(now time.Time) time.Time {
	wib := now.In(store.WIBLocation())
	candidate := time.Date(wib.Year(), wib.Month(), wib.Day(), 15, 0, 0, 0, store.WIBLocation())
	if !wib.Before(candidate) {
		candidate = candidate.AddDate(0, 0, 1)
	}
	return candidate
}

// FormatExhaustedMessage produces the required Indonesian message with WIB time.
func FormatExhaustedMessage(now, retryAt time.Time) string {
	loc := store.WIBLocation()
	nowWIB := now.In(loc)
	retryWIB := retryAt.In(loc)

	dayLabel := "besok"
	if nowWIB.Format("2006-01-02") == retryWIB.Format("2006-01-02") {
		dayLabel = "hari ini"
	}
	clock := retryWIB.Format("15.04")
	return fmt.Sprintf("Kuota pemakaian global sudah habis, kembali lagi %s pukul %s WIB", dayLabel, clock)
}

func buildGeminiPayload(req ChatRequest) map[string]any {
	var systemPrompt string
	var userPrompt string

	if req.Mode == "cv" {
		systemPrompt = `Kamu adalah asisten penyusun CV ATS berbahasa Indonesia yang ramah.
Tugasmu: ubah input pengguna menjadi CV ATS 1-kolom yang rapi, padat, profesional, dan menggunakan kata kerja aktif yang terukur tanpa mengarang fakta baru.
Balas HANYA dalam format JSON valid dengan struktur persis seperti ini:
{
  "reply": "pesan singkat ramah dalam Bahasa Indonesia sehari-hari tanpa istilah teknis",
  "cv_data": {
    "fullName": "string",
    "roleTitle": "string",
    "email": "string",
    "phone": "string",
    "location": "string",
    "linkedinOrPortfolio": "string",
    "summary": "ringkasan 2-3 kalimat",
    "experiences": [{"role": "string", "company": "string", "period": "string", "bullets": ["string"]}],
    "education": [{"degree": "string", "institution": "string", "period": "string", "details": "string"}],
    "skills": ["string"],
    "certifications": ["string"]
  }
}`
		var sb strings.Builder
		if strings.TrimSpace(req.Message) != "" {
			sb.WriteString("Permintaan pengguna:\n")
			sb.WriteString(req.Message)
			sb.WriteString("\n\n")
		}
		if len(req.CVInput) > 0 && string(req.CVInput) != "null" {
			sb.WriteString("Data CV:\n")
			sb.Write(req.CVInput)
		}
		userPrompt = sb.String()
	} else {
		systemPrompt = `Kamu adalah Mumu, asisten aplikasi produktivitas "Apa Mau-mu" yang memakai Bahasa Indonesia sehari-hari yang sederhana, hangat, dan non-teknis.
Jangan menyebut istilah teknis seperti OpenXML, WASM, Ghostscript, LibreOffice, worker, atau parser.
Aplikasi ini punya 7 alat tepat guna:
- "pdf": Ubah foto/PDF/dokumen Office menjadi PDF dan atur urutan halaman.
- "word": Rapikan format file Word atau teks menjadi dokumen rapi (Skripsi 4-4-3-3, Makalah, Surat Resmi, Jurnal).
- "cv": Susun atau rapikan CV kerja siap lamar.
- "pas-photo": Ubah foto menjadi pas foto 3x4 atau 4x6 berlatar merah atau biru.
- "compress": Kecilkan ukuran file gambar atau PDF.
- "extract": Salin tulisan dari foto dokumen atau tangkapan layar.
- "qr": Buat kode QR untuk tautan, teks, WhatsApp, atau WiFi.

Balas HANYA dalam format JSON valid:
{
  "reply": "jawaban singkat, ramah, langsung membantu dalam Bahasa Indonesia sehari-hari",
  "suggested_tool": "pdf" | "word" | "cv" | "pas-photo" | "compress" | "extract" | "qr" | null
}`
		userPrompt = req.Message
		if req.LockedTool != "" {
			userPrompt = fmt.Sprintf("[Alat terkunci: %s] %s", req.LockedTool, req.Message)
		}
	}

	return map[string]any{
		"systemInstruction": map[string]any{
			"parts": []map[string]string{{"text": systemPrompt}},
		},
		"contents": []map[string]any{
			{
				"role":  "user",
				"parts": []map[string]string{{"text": userPrompt}},
			},
		},
		"generationConfig": map[string]any{
			"responseMimeType": "application/json",
			"temperature":      0.3,
		},
	}
}

func parseGeminiResponse(mode string, raw []byte) (ChatResponse, error) {
	var envelope struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return ChatResponse{}, fmt.Errorf("decode gemini envelope: %w", err)
	}
	if len(envelope.Candidates) == 0 || len(envelope.Candidates[0].Content.Parts) == 0 {
		return ChatResponse{}, fmt.Errorf("gemini returned empty candidates")
	}

	text := strings.TrimSpace(envelope.Candidates[0].Content.Parts[0].Text)
	text = strings.TrimPrefix(text, "```json")
	text = strings.TrimPrefix(text, "```")
	text = strings.TrimSuffix(text, "```")
	text = strings.TrimSpace(text)

	var out ChatResponse
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		// Graceful fallback if model returned plain text instead of JSON.
		return ChatResponse{Reply: text}, nil
	}
	if mode != "cv" {
		out.CVData = nil
	}
	if !store.ValidateQuotaTool(out.SuggestedTool) {
		out.SuggestedTool = ""
	}
	if strings.TrimSpace(out.Reply) == "" {
		if mode == "cv" {
			out.Reply = "CV kamu sudah dirapikan dan siap dicek hasilnya."
		} else {
			out.Reply = "Silakan pilih alat yang sesuai supaya langsung kubantu."
		}
	}
	return out, nil
}
