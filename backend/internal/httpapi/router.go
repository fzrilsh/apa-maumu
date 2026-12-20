package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"apamaumu/backend/internal/config"
	"apamaumu/backend/internal/gemini"
	"apamaumu/backend/internal/security"
	"apamaumu/backend/internal/store"
	"apamaumu/backend/internal/worker"
)

// Server bundles all dependencies for HTTP handlers.
type Server struct {
	cfg     config.Config
	store   store.Store
	guard   *security.Guard
	gemini  *gemini.Client
	worker  *worker.Worker
	nowFunc func() time.Time
}

// NewServer constructs a Server.
func NewServer(cfg config.Config, st store.Store, g *security.Guard, gem *gemini.Client, wk *worker.Worker) *Server {
	return &Server{
		cfg:     cfg,
		store:   st,
		guard:   g,
		gemini:  gem,
		worker:  wk,
		nowFunc: time.Now,
	}
}

// SetNowFunc overrides the clock (primarily for tests).
func (s *Server) SetNowFunc(fn func() time.Time) {
	if fn != nil {
		s.nowFunc = fn
	}
}

// Router builds the chi router with API routes and SPA static fallback.
func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.Recoverer)
	r.Use(securityHeaders)

	r.Get("/healthz", s.handleHealthz)

	r.Route("/api", func(api chi.Router) {
		api.Get("/status", s.handleStatus)
		api.Post("/quota/authorize", s.handleQuotaAuthorize)
		api.Post("/chat", s.handleChat)
		api.Post("/worker/office-to-pdf", s.handleOfficeToPDF)
		api.Post("/worker/compress-pdf", s.handleCompressPDF)
		api.Get("/files/{jobId}", s.handleDownloadFile)
		api.Delete("/files/{jobId}", s.handleDeleteFile)
		api.NotFound(func(w http.ResponseWriter, r *http.Request) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "Endpoint tidak ditemukan.")
		})
	})

	r.Handle("/*", s.spaHandler())
	return r
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	if err := s.store.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"status": "unhealthy",
			"error":  "database unreachable",
		})
		return
	}
	if err := s.worker.CheckTempWritable(); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"status": "unhealthy",
			"error":  "temp dir not writable",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	now := s.nowFunc()
	cc, err := s.guard.Evaluate(r.Context(), w, r)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal memeriksa status keamanan.")
		return
	}

	var quotaStatus store.QuotaStatus
	if cc.IdentityHash != "" {
		usage, err := s.store.GetQuotaUsage(r.Context(), store.CurrentWIBDate(now), cc.IdentityHash)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal membaca data kuota.")
			return
		}
		quotaStatus = usage.ToStatus(now)
	} else {
		quotaStatus = (store.QuotaUsage{}).ToStatus(now)
	}

	var aiExhausted bool
	var aiRetryAfter, aiMessage string
	if circuitErr, err := s.gemini.CheckCircuit(r.Context()); err == nil && circuitErr != nil {
		aiExhausted = true
		aiRetryAfter = circuitErr.RetryAfter.Format(time.RFC3339)
		aiMessage = circuitErr.Message
	}

	turnstileSiteKey := ""
	if cc.TurnstileRequired && s.cfg.TurnstileSiteKey != "" {
		turnstileSiteKey = s.cfg.TurnstileSiteKey
	} else if s.cfg.TurnstileSiteKey != "" && s.cfg.TurnstileSecretKey != "" {
		turnstileSiteKey = s.cfg.TurnstileSiteKey
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"quota":               quotaStatus,
		"vpn_blocked":         cc.VPNBlocked,
		"vpn_reason":          cc.VPNReason,
		"ai_global_exhausted": aiExhausted,
		"ai_retry_after":      aiRetryAfter,
		"ai_message":          aiMessage,
		"turnstile_required":  cc.TurnstileRequired,
		"turnstile_site_key":  turnstileSiteKey,
		"github_repo_url":     s.cfg.GitHubRepoURL,
	})
}

type quotaAuthorizeReq struct {
	Tool           string `json:"tool"`
	SizeBytes      int64  `json:"size_bytes"`
	TurnstileToken string `json:"turnstile_token,omitempty"`
}

func (s *Server) handleQuotaAuthorize(w http.ResponseWriter, r *http.Request) {
	now := s.nowFunc()
	cc, err := s.guard.Evaluate(r.Context(), w, r)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal memverifikasi akses.")
		return
	}
	if cc.VPNBlocked {
		writeError(w, http.StatusForbidden, "VPN_OR_TOR_BLOCKED", "Akses lewat VPN, Proxy, atau Tor tidak diizinkan agar layanan tetap gratis untuk pemakaian pribadi.")
		return
	}

	var req quotaAuthorizeReq
	if err := decodeJSON(r, &req, 64<<10); err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Format permintaan tidak valid.")
		return
	}

	if !s.enforceTurnstileOrRespond(w, r, cc, req.TurnstileToken) {
		return
	}

	req.Tool = strings.TrimSpace(strings.ToLower(req.Tool))
	if !store.ValidateQuotaTool(req.Tool) || req.SizeBytes < 0 {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Alat atau ukuran berkas tidak valid.")
		return
	}

	res, err := s.store.AuthorizeAndConsumeQuota(
		r.Context(),
		store.CurrentWIBDate(now),
		cc.IdentityHash,
		cc.IPHash,
		store.QuotaRequest{Tool: req.Tool, SizeBytes: req.SizeBytes},
		now,
	)
	if err != nil {
		if errors.Is(err, store.ErrQuotaExceeded) {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"code":    "QUOTA_EXCEEDED",
				"message": res.Reason,
				"quota":   res.Status,
			})
			return
		}
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Permintaan kuota tidak dapat diproses.")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"authorized": true,
		"quota":      res.Status,
	})
}

func (s *Server) handleChat(w http.ResponseWriter, r *http.Request) {
	now := s.nowFunc()
	cc, err := s.guard.Evaluate(r.Context(), w, r)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal memverifikasi akses.")
		return
	}
	if cc.VPNBlocked {
		writeError(w, http.StatusForbidden, "VPN_OR_TOR_BLOCKED", "Akses lewat VPN, Proxy, atau Tor tidak diizinkan agar layanan tetap gratis untuk pemakaian pribadi.")
		return
	}

	var req gemini.ChatRequest
	if err := decodeJSON(r, &req, 512<<10); err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Format pesan tidak valid.")
		return
	}

	if !s.enforceTurnstileOrRespond(w, r, cc, req.TurnstileToken) {
		return
	}

	mode := strings.TrimSpace(strings.ToLower(req.Mode))
	if mode == "" {
		mode = "route"
	}
	if mode != "route" && mode != "cv" {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Mode obrolan tidak valid.")
		return
	}
	req.Mode = mode

	if mode == "route" && strings.TrimSpace(req.Message) == "" {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Pesan tidak boleh kosong.")
		return
	}
	if mode == "cv" && strings.TrimSpace(req.Message) == "" && (len(req.CVInput) == 0 || string(req.CVInput) == "null") {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Isi data atau cerita pengalamanmu dulu untuk membuat CV.")
		return
	}

	// Fast-fail if AI key is missing or global circuit breaker is already open (before touching user quota).
	if s.cfg.GeminiAPIKey == "" {
		writeError(w, http.StatusServiceUnavailable, "AI_NOT_CONFIGURED", "Layanan asisten AI belum aktif pada server ini. Kamu tetap bisa memakai semua alat lewat tombol /.")
		return
	}
	if circuitErr, err := s.gemini.CheckCircuit(r.Context()); err == nil && circuitErr != nil {
		writeCircuitError(w, circuitErr)
		return
	}

	quotaReq := store.QuotaRequest{AIAction: true}
	if mode == "cv" {
		quotaReq = store.QuotaRequest{Tool: "cv"}
	}

	if qCheck, err := s.store.CheckQuotaAvailable(
		r.Context(),
		store.CurrentWIBDate(now),
		cc.IdentityHash,
		cc.IPHash,
		quotaReq,
		now,
	); err != nil {
		if errors.Is(err, store.ErrQuotaExceeded) {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"code":    "QUOTA_EXCEEDED",
				"message": qCheck.Reason,
				"quota":   qCheck.Status,
			})
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal memeriksa kuota.")
		return
	}

	chatResp, err := s.gemini.Generate(r.Context(), req)
	if err != nil {
		var circuitErr *gemini.CircuitError
		if errors.As(err, &circuitErr) {
			writeCircuitError(w, circuitErr)
			return
		}
		if errors.Is(err, gemini.ErrRateLimited) {
			writeError(w, http.StatusTooManyRequests, "AI_RATE_LIMITED", "Asisten AI sedang ramai, coba kirim ulang beberapa detik lagi.")
			return
		}
		if errors.Is(err, gemini.ErrNotConfigured) {
			writeError(w, http.StatusServiceUnavailable, "AI_NOT_CONFIGURED", "Layanan asisten AI belum aktif pada server ini. Kamu tetap bisa memakai semua alat lewat tombol /.")
			return
		}
		writeError(w, http.StatusBadGateway, "AI_UPSTREAM_ERROR", "Asisten AI sedang mengalami gangguan sementara. Silakan coba lagi sebentar.")
		return
	}

	// Only consume daily user quota after Gemini succeeds.
	qRes, err := s.store.AuthorizeAndConsumeQuota(
		r.Context(),
		store.CurrentWIBDate(now),
		cc.IdentityHash,
		cc.IPHash,
		quotaReq,
		now,
	)
	if err != nil {
		if errors.Is(err, store.ErrQuotaExceeded) {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"code":    "QUOTA_EXCEEDED",
				"message": qRes.Reason,
				"quota":   qRes.Status,
			})
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal mencatat kuota.")
		return
	}

	resp := map[string]any{
		"reply": chatResp.Reply,
		"quota": qRes.Status,
	}
	if chatResp.SuggestedTool != "" {
		resp["suggested_tool"] = chatResp.SuggestedTool
	}
	if chatResp.CVData != nil {
		resp["cv_data"] = chatResp.CVData
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleOfficeToPDF(w http.ResponseWriter, r *http.Request) {
	s.handleWorkerUpload(w, r, "pdf", func(filename string, data []byte) error {
		if _, ok := worker.ValidateOfficeMagic(filename, data); !ok {
			return worker.ErrInvalidFileType
		}
		return nil
	}, func(filename string, data []byte, _ string) (worker.JobResult, error) {
		return s.worker.ConvertOfficeToPDF(r.Context(), filename, data)
	})
}

func (s *Server) handleCompressPDF(w http.ResponseWriter, r *http.Request) {
	s.handleWorkerUpload(w, r, "compress", func(_ string, data []byte) error {
		if !worker.ValidatePDFMagic(data) {
			return worker.ErrInvalidFileType
		}
		return nil
	}, func(filename string, data []byte, level string) (worker.JobResult, error) {
		return s.worker.CompressPDF(r.Context(), filename, data, level)
	})
}

func (s *Server) handleWorkerUpload(
	w http.ResponseWriter,
	r *http.Request,
	toolName string,
	validateMagic func(filename string, data []byte) error,
	execFn func(filename string, data []byte, level string) (worker.JobResult, error),
) {
	now := s.nowFunc()
	cc, err := s.guard.Evaluate(r.Context(), w, r)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal memverifikasi akses.")
		return
	}
	if cc.VPNBlocked {
		writeError(w, http.StatusForbidden, "VPN_OR_TOR_BLOCKED", "Akses lewat VPN, Proxy, atau Tor tidak diizinkan agar layanan tetap gratis untuk pemakaian pribadi.")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, worker.MaxUploadBytes+(1<<20))
	if err := r.ParseMultipartForm(worker.MaxUploadBytes + (512 << 10)); err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Ukuran file melebihi batas maksimal 15 MB.")
		return
	}
	if r.MultipartForm != nil {
		defer func() { _ = r.MultipartForm.RemoveAll() }()
	}

	turnstileToken := r.FormValue("turnstile_token")
	if !s.enforceTurnstileOrRespond(w, r, cc, turnstileToken) {
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "File unggahan tidak ditemukan.")
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, worker.MaxUploadBytes+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Gagal membaca file unggahan.")
		return
	}
	if int64(len(data)) > worker.MaxUploadBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Ukuran file melebihi batas maksimal 15 MB.")
		return
	}

	if err := validateMagic(header.Filename, data); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_FILE_TYPE", "Format file tidak didukung atau isi file tidak cocok dengan ekstensinya.")
		return
	}

	quotaReq := store.QuotaRequest{Tool: toolName, SizeBytes: int64(len(data))}
	if qCheck, err := s.store.CheckQuotaAvailable(
		r.Context(),
		store.CurrentWIBDate(now),
		cc.IdentityHash,
		cc.IPHash,
		quotaReq,
		now,
	); err != nil {
		if errors.Is(err, store.ErrQuotaExceeded) {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"code":    "QUOTA_EXCEEDED",
				"message": qCheck.Reason,
				"quota":   qCheck.Status,
			})
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal memeriksa kuota.")
		return
	}

	level := r.FormValue("level")
	jobRes, err := execFn(header.Filename, data, level)
	if err != nil {
		if errors.Is(err, worker.ErrServiceBusy) {
			writeError(w, http.StatusServiceUnavailable, "SERVICE_BUSY", "Layanan sedang memproses dokumen lain. Silakan coba lagi beberapa detik lagi.")
			return
		}
		if errors.Is(err, worker.ErrInvalidFileType) {
			writeError(w, http.StatusBadRequest, "INVALID_FILE_TYPE", "Format file tidak valid.")
			return
		}
		if errors.Is(err, worker.ErrFileTooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "FILE_TOO_LARGE", "Ukuran file melebihi batas 15 MB.")
			return
		}
		writeError(w, http.StatusInternalServerError, "WORKER_FAILED", "Gagal memproses dokumen. Pastikan file tidak rusak atau terkunci sandi.")
		return
	}

	qRes, err := s.store.AuthorizeAndConsumeQuota(
		r.Context(),
		store.CurrentWIBDate(now),
		cc.IdentityHash,
		cc.IPHash,
		quotaReq,
		now,
	)
	if err != nil {
		_ = s.worker.DeleteJob(jobRes.JobID, extractQueryParam(jobRes.DeleteURL, "sig"), extractQueryParam(jobRes.DeleteURL, "exp"))
		if errors.Is(err, store.ErrQuotaExceeded) {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"code":    "QUOTA_EXCEEDED",
				"message": qRes.Reason,
				"quota":   qRes.Status,
			})
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal mencatat kuota.")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"job_id":         jobRes.JobID,
		"filename":       jobRes.Filename,
		"original_bytes": jobRes.OriginalBytes,
		"size_bytes":     jobRes.SizeBytes,
		"download_url":   jobRes.DownloadURL,
		"delete_url":     jobRes.DeleteURL,
		"expires_at":     jobRes.ExpiresAt,
		"ttl_seconds":    jobRes.TTLSeconds,
		"quota":          qRes.Status,
	})
}

func (s *Server) handleDownloadFile(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")
	sig := r.URL.Query().Get("sig")
	exp := r.URL.Query().Get("exp")

	meta, rc, err := s.worker.ResolveDownload(jobID, sig, exp)
	if err != nil {
		if errors.Is(err, worker.ErrInvalidSignature) {
			writeError(w, http.StatusForbidden, "INVALID_SIGNATURE", "Tautan unduhan tidak valid.")
			return
		}
		writeError(w, http.StatusGone, "FILE_EXPIRED", "File sudah kedaluwarsa dan dihapus otomatis setelah 1 menit.")
		return
	}
	defer rc.Close()

	safeName := strings.ReplaceAll(filepath.Base(meta.Filename), `"`, "")
	disposition := "attachment"
	if r.URL.Query().Get("inline") == "1" {
		disposition = "inline"
	}

	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="%s"`, disposition, safeName))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, rc)
}

func (s *Server) handleDeleteFile(w http.ResponseWriter, r *http.Request) {
	jobID := chi.URLParam(r, "jobId")
	sig := r.URL.Query().Get("sig")
	exp := r.URL.Query().Get("exp")

	if err := s.worker.DeleteJob(jobID, sig, exp); err != nil {
		writeError(w, http.StatusForbidden, "INVALID_SIGNATURE", "Tautan hapus tidak valid.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"deleted": true,
		"job_id":  jobID,
	})
}

func (s *Server) enforceTurnstileOrRespond(w http.ResponseWriter, r *http.Request, cc security.ClientContext, token string) bool {
	ok, err := s.guard.EnforceTurnstile(r.Context(), cc, token)
	if err != nil || !ok {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"code":               "TURNSTILE_REQUIRED",
			"turnstile_required": true,
			"turnstile_site_key": s.cfg.TurnstileSiteKey,
			"message":            "Mohon selesaikan verifikasi keamanan terlebih dahulu.",
		})
		return false
	}
	return true
}

func (s *Server) spaHandler() http.Handler {
	staticRoot := filepath.Clean(s.cfg.StaticDir)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}

		reqPath := filepath.Clean("/" + r.URL.Path)
		if reqPath == "/" {
			reqPath = "/index.html"
		}
		target := filepath.Join(staticRoot, strings.TrimPrefix(reqPath, "/"))

		if info, err := os.Stat(target); err == nil && !info.IsDir() {
			http.ServeFile(w, r, target)
			return
		}

		indexFile := filepath.Join(staticRoot, "index.html")
		if _, err := os.Stat(indexFile); err == nil {
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, indexFile)
			return
		}

		http.NotFound(w, r)
	})
}

func writeCircuitError(w http.ResponseWriter, err *gemini.CircuitError) {
	writeJSON(w, http.StatusServiceUnavailable, map[string]any{
		"code":        "AI_GLOBAL_QUOTA_EXHAUSTED",
		"retry_after": err.RetryAfter.Format(time.RFC3339),
		"message":     err.Message,
	})
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"code":    code,
		"message": message,
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func decodeJSON(r *http.Request, dst any, maxBytes int64) error {
	defer r.Body.Close()
	dec := json.NewDecoder(io.LimitReader(r.Body, maxBytes))
	return dec.Decode(dst)
}

func extractQueryParam(rawURL, key string) string {
	idx := strings.IndexByte(rawURL, '?')
	if idx < 0 {
		return ""
	}
	for _, part := range strings.Split(rawURL[idx+1:], "&") {
		kv := strings.SplitN(part, "=", 2)
		if len(kv) == 2 && kv[0] == key {
			return kv[1]
		}
	}
	return ""
}
