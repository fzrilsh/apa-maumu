package worker

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"apamaumu/backend/internal/security"
	"apamaumu/backend/internal/store"
)

const (
	MaxUploadBytes    int64 = 25 * 1024 * 1024 // 25 MB per server upload (OOM-safe under 512 MB container)
	QueueWaitTimeout        = 15 * time.Second
	ExecTimeout             = 30 * time.Second
	OutputTTL               = 60 * time.Second // 1 minute
	ReaperInterval          = 10 * time.Second
	metaFileName            = ".meta.json"
	outputFileName          = "output.pdf"
)

var (
	ErrServiceBusy      = errors.New("worker service busy")
	ErrInvalidFileType  = errors.New("invalid or unsupported file format")
	ErrFileTooLarge     = errors.New("file exceeds 25 MB per-file upload limit")
	ErrInvalidSignature     = errors.New("invalid file signature")
	ErrFileExpired          = errors.New("file expired or already deleted")
	ErrWrongPassword        = errors.New("wrong pdf password")
	ErrToolUnavailable      = errors.New("worker tool unavailable")
	ErrInvalidProtectParams = errors.New("invalid pdf protect parameters")

	validJobIDRe = regexp.MustCompile(`^[a-zA-Z0-9_-]{8,64}$`)
)

// JobMeta persists expiration metadata alongside ephemeral output files.
type JobMeta struct {
	JobID         string    `json:"job_id"`
	Filename      string    `json:"filename"`
	OriginalBytes int64     `json:"original_bytes"`
	SizeBytes     int64     `json:"size_bytes"`
	CreatedAt     time.Time `json:"created_at"`
	ExpiresAt     time.Time `json:"expires_at"`
}

// JobResult is returned after a successful office-to-pdf or compress-pdf job.
type JobResult struct {
	JobID         string `json:"job_id"`
	Filename      string `json:"filename"`
	OriginalBytes int64  `json:"original_bytes,omitempty"`
	SizeBytes     int64  `json:"size_bytes"`
	DownloadURL   string `json:"download_url"`
	DeleteURL     string `json:"delete_url"`
	ExpiresAt     string `json:"expires_at"`
	TTLSeconds    int    `json:"ttl_seconds"`
}

// Runner abstracts external CLI execution (soffice / gs / qpdf) for testability.
type Runner interface {
	OfficeToPDF(ctx context.Context, inputPath, outDir, profileDir string) error
	CompressPDF(ctx context.Context, inputPath, outputPath, level string) error
	ProtectPDF(ctx context.Context, inputPath, outputPath, action, password string) error
}

type execRunner struct{}

func (execRunner) OfficeToPDF(ctx context.Context, inputPath, outDir, profileDir string) error {
	profileURL := "file://" + profileDir
	cmd := exec.CommandContext(ctx,
		"soffice",
		"--headless",
		"--norestore",
		"--nofirststartwizard",
		"--nologo",
		"--nolockcheck",
		"--nodefault",
		"-env:UserInstallation="+profileURL,
		"--convert-to", "pdf",
		"--outdir", outDir,
		inputPath,
	)
	cmd.Env = append(os.Environ(), "HOME="+outDir)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("libreoffice failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (execRunner) CompressPDF(ctx context.Context, inputPath, outputPath, level string) error {
	preset := "/ebook"
	switch level {
	case "ringan":
		preset = "/printer"
	case "seimbang":
		preset = "/ebook"
	case "maksimal":
		preset = "/screen"
	}

	cmd := exec.CommandContext(ctx,
		"gs",
		"-sDEVICE=pdfwrite",
		"-dCompatibilityLevel=1.4",
		"-dPDFSETTINGS="+preset,
		"-dNOPAUSE",
		"-dQUIET",
		"-dBATCH",
		"-sOutputFile="+outputPath,
		inputPath,
	)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("ghostscript failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (execRunner) ProtectPDF(ctx context.Context, inputPath, outputPath, action, password string) error {
	if _, err := exec.LookPath("qpdf"); err != nil {
		return ErrToolUnavailable
	}

	var args []string
	switch action {
	case "lock":
		args = []string{"--encrypt", password, password, "256", "--", inputPath, outputPath}
	case "unlock":
		args = []string{"--password=" + password, "--decrypt", inputPath, outputPath}
	default:
		return ErrInvalidProtectParams
	}

	cmd := exec.CommandContext(ctx, "qpdf", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return ErrToolUnavailable
		}
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) && exitErr.ExitCode() == 3 {
			// qpdf exit code 3 means output was generated with minor warnings.
			if info, statErr := os.Stat(outputPath); statErr == nil && info.Size() > 0 {
				return nil
			}
		}
		lowerOut := strings.ToLower(string(out))
		if strings.Contains(lowerOut, "invalid password") ||
			strings.Contains(lowerOut, "incorrect password") ||
			(action == "unlock" && strings.Contains(lowerOut, "password")) {
			return ErrWrongPassword
		}
		// Never include password or raw command output in error messages.
		return fmt.Errorf("qpdf %s failed: %w", action, err)
	}
	return nil
}

// Worker manages the concurrency=1 document processing queue and 1-minute TTL storage.
type Worker struct {
	tempDir          string
	guard            *security.Guard
	sem              chan struct{}
	runner           Runner
	queueWaitTimeout time.Duration
	execTimeout      time.Duration
	ttl              time.Duration
	reaperInterval   time.Duration
	nowFunc          func() time.Time
}

// NewWorker initializes the temp directory and concurrency=1 semaphore.
func NewWorker(tempDir string, guard *security.Guard) (*Worker, error) {
	if err := os.MkdirAll(tempDir, 0o750); err != nil {
		return nil, fmt.Errorf("create temp dir %s: %w", tempDir, err)
	}
	return &Worker{
		tempDir:          tempDir,
		guard:            guard,
		sem:              make(chan struct{}, 1),
		runner:           execRunner{},
		queueWaitTimeout: QueueWaitTimeout,
		execTimeout:      ExecTimeout,
		ttl:              OutputTTL,
		reaperInterval:   ReaperInterval,
		nowFunc:          time.Now,
	}, nil
}

// SetRunner overrides the external CLI runner (for tests).
func (w *Worker) SetRunner(r Runner) {
	if r != nil {
		w.runner = r
	}
}

// SetTimeouts overrides queue wait, exec, TTL, and reaper intervals (for tests).
func (w *Worker) SetTimeouts(queueWait, execTimeout, ttl, reaperInterval time.Duration) {
	if queueWait > 0 {
		w.queueWaitTimeout = queueWait
	}
	if execTimeout > 0 {
		w.execTimeout = execTimeout
	}
	if ttl > 0 {
		w.ttl = ttl
	}
	if reaperInterval > 0 {
		w.reaperInterval = reaperInterval
	}
}

// SetNowFunc overrides the clock (for tests).
func (w *Worker) SetNowFunc(fn func() time.Time) {
	if fn != nil {
		w.nowFunc = fn
	}
}

// CheckTempWritable verifies TempDir exists and is writable for /healthz.
func (w *Worker) CheckTempWritable() error {
	if err := os.MkdirAll(w.tempDir, 0o750); err != nil {
		return err
	}
	probe, err := os.CreateTemp(w.tempDir, ".healthz-*")
	if err != nil {
		return err
	}
	name := probe.Name()
	_ = probe.Close()
	return os.Remove(name)
}

// StartReaper runs a background loop cleaning expired job directories every 10 seconds.
func (w *Worker) StartReaper(ctx context.Context) {
	ticker := time.NewTicker(w.reaperInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			w.ReapExpired()
		}
	}
}

// ReapExpired removes any job directory under TempDir whose TTL has elapsed.
func (w *Worker) ReapExpired() int {
	entries, err := os.ReadDir(w.tempDir)
	if err != nil {
		return 0
	}
	now := w.nowFunc()
	removed := 0
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		jobDir := filepath.Join(w.tempDir, entry.Name())
		meta, err := readMeta(filepath.Join(jobDir, metaFileName))
		expired := false
		if err == nil {
			if !now.Before(meta.ExpiresAt) {
				expired = true
			}
		} else {
			if info, statErr := entry.Info(); statErr == nil && now.Sub(info.ModTime()) >= w.ttl {
				expired = true
			}
		}
		if expired {
			if os.RemoveAll(jobDir) == nil {
				removed++
			}
		}
	}
	return removed
}

// ConvertOfficeToPDF validates an uploaded .docx/.pptx/.xlsx file and converts it via LibreOffice.
func (w *Worker) ConvertOfficeToPDF(ctx context.Context, origFilename string, data []byte) (JobResult, error) {
	if int64(len(data)) > MaxUploadBytes {
		return JobResult{}, ErrFileTooLarge
	}
	ext, ok := ValidateOfficeMagic(origFilename, data)
	if !ok {
		return JobResult{}, ErrInvalidFileType
	}

	release, err := w.acquireSemaphore(ctx)
	if err != nil {
		return JobResult{}, err
	}
	defer release()

	jobID := generateJobID()
	jobDir := filepath.Join(w.tempDir, jobID)
	if err := os.MkdirAll(jobDir, 0o750); err != nil {
		return JobResult{}, err
	}

	inputPath := filepath.Join(jobDir, "input"+ext)
	profileDir := filepath.Join(jobDir, "lo-profile")
	if err := os.WriteFile(inputPath, data, 0o600); err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}

	// Always remove input file and temporary LibreOffice profile immediately after conversion.
	defer func() {
		_ = os.Remove(inputPath)
		_ = os.RemoveAll(profileDir)
	}()

	execCtx, cancel := context.WithTimeout(ctx, w.execTimeout)
	defer cancel()

	if err := w.runner.OfficeToPDF(execCtx, inputPath, jobDir, profileDir); err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}

	generatedPDF := filepath.Join(jobDir, "input.pdf")
	outputPDF := filepath.Join(jobDir, outputFileName)
	if _, err := os.Stat(generatedPDF); err == nil {
		if err := os.Rename(generatedPDF, outputPDF); err != nil {
			_ = os.RemoveAll(jobDir)
			return JobResult{}, err
		}
	}

	outInfo, err := os.Stat(outputPDF)
	if err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, fmt.Errorf("missing converted pdf output: %w", err)
	}

	outFilename := replaceExt(filepath.Base(origFilename), ".pdf")
	return w.finalizeJob(jobID, jobDir, outFilename, int64(len(data)), outInfo.Size())
}

// CompressPDF validates an uploaded PDF file and compresses it via Ghostscript.
func (w *Worker) CompressPDF(ctx context.Context, origFilename string, data []byte, level string) (JobResult, error) {
	if int64(len(data)) > MaxUploadBytes {
		return JobResult{}, ErrFileTooLarge
	}
	if !ValidatePDFMagic(data) {
		return JobResult{}, ErrInvalidFileType
	}
	level = NormalizeCompressLevel(level)

	release, err := w.acquireSemaphore(ctx)
	if err != nil {
		return JobResult{}, err
	}
	defer release()

	jobID := generateJobID()
	jobDir := filepath.Join(w.tempDir, jobID)
	if err := os.MkdirAll(jobDir, 0o750); err != nil {
		return JobResult{}, err
	}

	inputPath := filepath.Join(jobDir, "input.pdf")
	outputPDF := filepath.Join(jobDir, outputFileName)
	if err := os.WriteFile(inputPath, data, 0o600); err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}

	// Remove input file immediately after Ghostscript finishes.
	defer func() {
		_ = os.Remove(inputPath)
	}()

	execCtx, cancel := context.WithTimeout(ctx, w.execTimeout)
	defer cancel()

	if err := w.runner.CompressPDF(execCtx, inputPath, outputPDF, level); err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}

	outInfo, err := os.Stat(outputPDF)
	if err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, fmt.Errorf("missing compressed pdf output: %w", err)
	}

	// If Ghostscript produced a larger file (e.g. already optimized PDF), keep the smaller original bytes?
	// No, Ghostscript output is what was compressed, or if input was smaller we still serve valid output.
	outFilename := buildCompressedFilename(origFilename)
	return w.finalizeJob(jobID, jobDir, outFilename, int64(len(data)), outInfo.Size())
}

// ProtectPDF locks or unlocks a PDF using qpdf behind the concurrency=1 semaphore with 1-minute TTL.
func (w *Worker) ProtectPDF(ctx context.Context, origFilename string, data []byte, action, password string) (JobResult, error) {
	action = strings.ToLower(strings.TrimSpace(action))
	if action != "lock" && action != "unlock" {
		return JobResult{}, ErrInvalidProtectParams
	}
	if password == "" || utf8.RuneCountInString(password) > 128 {
		return JobResult{}, ErrInvalidProtectParams
	}
	if int64(len(data)) > MaxUploadBytes {
		return JobResult{}, ErrFileTooLarge
	}
	if !ValidatePDFMagic(data) {
		return JobResult{}, ErrInvalidFileType
	}

	release, err := w.acquireSemaphore(ctx)
	if err != nil {
		return JobResult{}, err
	}
	defer release()

	jobID := generateJobID()
	jobDir := filepath.Join(w.tempDir, jobID)
	if err := os.MkdirAll(jobDir, 0o750); err != nil {
		return JobResult{}, err
	}

	inputPath := filepath.Join(jobDir, "input.pdf")
	outputPDF := filepath.Join(jobDir, outputFileName)
	if err := os.WriteFile(inputPath, data, 0o600); err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}

	// Remove input file immediately after qpdf finishes.
	defer func() {
		_ = os.Remove(inputPath)
	}()

	execCtx, cancel := context.WithTimeout(ctx, w.execTimeout)
	defer cancel()

	if err := w.runner.ProtectPDF(execCtx, inputPath, outputPDF, action, password); err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}

	outInfo, err := os.Stat(outputPDF)
	if err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, fmt.Errorf("missing protected pdf output: %w", err)
	}

	outFilename := buildProtectedFilename(origFilename, action)
	return w.finalizeJob(jobID, jobDir, outFilename, int64(len(data)), outInfo.Size())
}

func (w *Worker) finalizeJob(jobID, jobDir, filename string, origBytes, sizeBytes int64) (JobResult, error) {
	now := w.nowFunc()
	expiresAt := now.Add(w.ttl)

	meta := JobMeta{
		JobID:         jobID,
		Filename:      filename,
		OriginalBytes: origBytes,
		SizeBytes:     sizeBytes,
		CreatedAt:     now,
		ExpiresAt:     expiresAt,
	}
	metaBytes, err := json.Marshal(meta)
	if err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}
	if err := os.WriteFile(filepath.Join(jobDir, metaFileName), metaBytes, 0o600); err != nil {
		_ = os.RemoveAll(jobDir)
		return JobResult{}, err
	}

	expUnix := strconv.FormatInt(expiresAt.Unix(), 10)
	sig := w.signFileToken(jobID, expUnix)
	signedURL := fmt.Sprintf("/api/files/%s?sig=%s&exp=%s", jobID, url.QueryEscape(sig), url.QueryEscape(expUnix))

	return JobResult{
		JobID:         jobID,
		Filename:      filename,
		OriginalBytes: origBytes,
		SizeBytes:     sizeBytes,
		DownloadURL:   signedURL,
		DeleteURL:     signedURL,
		ExpiresAt:     expiresAt.In(store.WIBLocation()).Format(time.RFC3339),
		TTLSeconds:    int(w.ttl.Seconds()),
	}, nil
}

// ResolveDownload verifies HMAC token + TTL and opens the output PDF for streaming.
func (w *Worker) ResolveDownload(jobID, sig, expStr string) (JobMeta, io.ReadCloser, error) {
	if !validJobIDRe.MatchString(jobID) {
		return JobMeta{}, nil, ErrInvalidSignature
	}
	expUnix, err := strconv.ParseInt(expStr, 10, 64)
	if err != nil || !w.verifyFileToken(jobID, expStr, sig) {
		return JobMeta{}, nil, ErrInvalidSignature
	}

	now := w.nowFunc()
	if now.Unix() > expUnix {
		_ = os.RemoveAll(filepath.Join(w.tempDir, jobID))
		return JobMeta{}, nil, ErrFileExpired
	}

	jobDir := filepath.Join(w.tempDir, jobID)
	meta, err := readMeta(filepath.Join(jobDir, metaFileName))
	if err != nil {
		return JobMeta{}, nil, ErrFileExpired
	}
	if !now.Before(meta.ExpiresAt) {
		_ = os.RemoveAll(jobDir)
		return JobMeta{}, nil, ErrFileExpired
	}

	f, err := os.Open(filepath.Join(jobDir, outputFileName))
	if err != nil {
		return JobMeta{}, nil, ErrFileExpired
	}
	return meta, f, nil
}

// DeleteJob verifies HMAC signature and immediately removes the job directory.
func (w *Worker) DeleteJob(jobID, sig, expStr string) error {
	if !validJobIDRe.MatchString(jobID) {
		return ErrInvalidSignature
	}
	if _, err := strconv.ParseInt(expStr, 10, 64); err != nil || !w.verifyFileToken(jobID, expStr, sig) {
		return ErrInvalidSignature
	}
	return os.RemoveAll(filepath.Join(w.tempDir, jobID))
}

func (w *Worker) acquireSemaphore(ctx context.Context) (func(), error) {
	timer := time.NewTimer(w.queueWaitTimeout)
	defer timer.Stop()

	select {
	case w.sem <- struct{}{}:
		return func() { <-w.sem }, nil
	case <-timer.C:
		return nil, ErrServiceBusy
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (w *Worker) signFileToken(jobID, expUnix string) string {
	return w.guard.SignPayload("file:" + jobID + ":" + expUnix)
}

func (w *Worker) verifyFileToken(jobID, expUnix, sig string) bool {
	return w.guard.VerifySignature("file:"+jobID+":"+expUnix, sig)
}

// ValidateOfficeMagic checks extension, ZIP magic bytes, and OOXML archive layout.
func ValidateOfficeMagic(filename string, data []byte) (string, bool) {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(filename)))
	var expectedPrefix string
	switch ext {
	case ".docx":
		expectedPrefix = "word/"
	case ".pptx":
		expectedPrefix = "ppt/"
	case ".xlsx":
		expectedPrefix = "xl/"
	default:
		return "", false
	}

	if len(data) < 4 || !bytes.HasPrefix(data, []byte{'P', 'K', 0x03, 0x04}) {
		return "", false
	}

	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", false
	}

	hasContentTypes := false
	hasOfficeDir := false
	for _, f := range zr.File {
		if f.Name == "[Content_Types].xml" {
			hasContentTypes = true
		}
		if strings.HasPrefix(f.Name, expectedPrefix) {
			hasOfficeDir = true
		}
		if hasContentTypes && hasOfficeDir {
			return ext, true
		}
	}
	return "", false
}

// ValidatePDFMagic checks the standard %PDF- file signature.
func ValidatePDFMagic(data []byte) bool {
	trimmed := bytes.TrimLeft(data, " \t\r\n")
	return bytes.HasPrefix(trimmed, []byte("%PDF-"))
}

// NormalizeCompressLevel maps compression options to supported levels.
func NormalizeCompressLevel(level string) string {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "ringan":
		return "ringan"
	case "maksimal", "kecil", "kecil_pol":
		return "maksimal"
	default:
		return "seimbang"
	}
}

func readMeta(path string) (JobMeta, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return JobMeta{}, err
	}
	var m JobMeta
	if err := json.Unmarshal(raw, &m); err != nil {
		return JobMeta{}, err
	}
	return m, nil
}

func generateJobID() string {
	buf := make([]byte, 12)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func replaceExt(name, newExt string) string {
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	if base == "" || base == "." || base == "/" {
		base = "dokumen"
	}
	return base + newExt
}

func buildCompressedFilename(name string) string {
	base := filepath.Base(strings.TrimSpace(name))
	if base == "" || base == "." || base == "/" {
		return "kompres.pdf"
	}
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	if stem == "" {
		stem = "kompres"
	}
	return stem + "-kompres.pdf"
}

func buildProtectedFilename(name, action string) string {
	suffix := "-terkunci.pdf"
	fallback := "dokumen-terkunci.pdf"
	if action == "unlock" {
		suffix = "-terbuka.pdf"
		fallback = "dokumen-terbuka.pdf"
	}
	base := filepath.Base(strings.TrimSpace(name))
	if base == "" || base == "." || base == "/" {
		return fallback
	}
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	if stem == "" {
		return fallback
	}
	return stem + suffix
}
