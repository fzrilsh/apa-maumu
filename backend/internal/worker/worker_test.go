package worker

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"apamaumu/backend/internal/config"
	"apamaumu/backend/internal/security"
	"apamaumu/backend/internal/store"
)

type fakeRunner struct {
	delay   time.Duration
	onRun   func(inputPath string)
	failErr error
}

func (f fakeRunner) OfficeToPDF(ctx context.Context, inputPath, outDir, _ string) error {
	if f.onRun != nil {
		f.onRun(inputPath)
	}
	if f.delay > 0 {
		select {
		case <-time.After(f.delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if f.failErr != nil {
		return f.failErr
	}
	return os.WriteFile(filepath.Join(outDir, "input.pdf"), []byte("%PDF-1.4\n%fake-converted\n"), 0o600)
}

func (f fakeRunner) CompressPDF(ctx context.Context, inputPath, outputPath, _ string) error {
	if f.onRun != nil {
		f.onRun(inputPath)
	}
	if f.delay > 0 {
		select {
		case <-time.After(f.delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if f.failErr != nil {
		return f.failErr
	}
	return os.WriteFile(outputPath, []byte("%PDF-1.4\n%small\n"), 0o600)
}

func (f fakeRunner) ProtectPDF(ctx context.Context, inputPath, outputPath, action, password string) error {
	if f.onRun != nil {
		f.onRun(inputPath)
	}
	if f.delay > 0 {
		select {
		case <-time.After(f.delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if f.failErr != nil {
		return f.failErr
	}
	if action == "unlock" && password == "wrong-pw" {
		return ErrWrongPassword
	}
	return os.WriteFile(outputPath, []byte("%PDF-1.4\n%protected\n"), 0o600)
}

func buildMinimalDocxBytes(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, name := range []string{"[Content_Types].xml", "word/document.xml"} {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write([]byte("<xml/>"))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestMagicByteValidation(t *testing.T) {
	docx := buildMinimalDocxBytes(t)
	if ext, ok := ValidateOfficeMagic("skripsi.docx", docx); !ok || ext != ".docx" {
		t.Fatalf("expected valid docx, got ext=%q ok=%v", ext, ok)
	}
	if _, ok := ValidateOfficeMagic("fake.docx", []byte("not-a-zip")); ok {
		t.Fatalf("expected fake docx to fail magic check")
	}
	if _, ok := ValidateOfficeMagic("mismatch.xlsx", docx); ok {
		t.Fatalf("expected docx renamed to xlsx to fail OOXML directory check")
	}
	if !ValidatePDFMagic([]byte("%PDF-1.7\n...")) {
		t.Fatalf("expected valid PDF magic to pass")
	}
	if ValidatePDFMagic([]byte("<html>not pdf</html>")) {
		t.Fatalf("expected non-PDF to fail magic check")
	}
}

func TestWorkerConcurrencySemaphoreAndInputDeletion(t *testing.T) {
	tmp := t.TempDir()
	g := security.NewGuard(config.Config{AppHMACSecret: "worker-secret"}, store.NewMemoryStore())
	wk, err := NewWorker(tmp, g)
	if err != nil {
		t.Fatal(err)
	}
	wk.SetTimeouts(80*time.Millisecond, 5*time.Second, time.Minute, 10*time.Second)

	started := make(chan struct{})
	wk.SetRunner(fakeRunner{
		delay: 250 * time.Millisecond,
		onRun: func(inputPath string) {
			select {
			case <-started:
			default:
				close(started)
			}
		},
	})

	docx := buildMinimalDocxBytes(t)

	var wg sync.WaitGroup
	var res1 JobResult
	var err1, err2 error

	wg.Add(1)
	go func() {
		defer wg.Done()
		res1, err1 = wk.ConvertOfficeToPDF(context.Background(), "laporan.docx", docx)
	}()

	<-started
	// Second concurrent job waits >80ms queue timeout and returns ErrServiceBusy
	_, err2 = wk.CompressPDF(context.Background(), "besar.pdf", []byte("%PDF-1.4\n1234567890"), "seimbang")
	wg.Wait()

	if err1 != nil {
		t.Fatalf("first job failed: %v", err1)
	}
	if !errors.Is(err2, ErrServiceBusy) {
		t.Fatalf("expected ErrServiceBusy for 2nd concurrent job, got %v", err2)
	}

	// Verify input file was immediately deleted and only output.pdf + .meta.json remain
	jobDir := filepath.Join(tmp, res1.JobID)
	if _, err := os.Stat(filepath.Join(jobDir, "input.docx")); !os.IsNotExist(err) {
		t.Fatalf("expected input.docx to be deleted immediately after conversion")
	}
	if _, err := os.Stat(filepath.Join(jobDir, outputFileName)); err != nil {
		t.Fatalf("expected output.pdf to exist: %v", err)
	}
}

func TestWorkerHMACDownloadReaperAndInstantDelete(t *testing.T) {
	tmp := t.TempDir()
	g := security.NewGuard(config.Config{AppHMACSecret: "worker-secret"}, store.NewMemoryStore())
	wk, err := NewWorker(tmp, g)
	if err != nil {
		t.Fatal(err)
	}
	wk.SetRunner(fakeRunner{})

	now := time.Now()
	wk.SetNowFunc(func() time.Time { return now })

	res, err := wk.CompressPDF(context.Background(), "lampiran.pdf", []byte("%PDF-1.4\ncontent-bytes"), "maksimal")
	if err != nil {
		t.Fatalf("compress failed: %v", err)
	}

	// Parse sig & exp from download URL
	q := strings.SplitN(res.DownloadURL, "?", 2)[1]
	var sig, exp string
	for _, part := range strings.Split(q, "&") {
		kv := strings.SplitN(part, "=", 2)
		if kv[0] == "sig" {
			sig = kv[1]
		} else if kv[0] == "exp" {
			exp = kv[1]
		}
	}

	// Tampered signature -> ErrInvalidSignature
	if _, _, err := wk.ResolveDownload(res.JobID, "tampered", exp); !errors.Is(err, ErrInvalidSignature) {
		t.Fatalf("expected ErrInvalidSignature, got %v", err)
	}

	// Valid download succeeds
	meta, rc, err := wk.ResolveDownload(res.JobID, sig, exp)
	if err != nil {
		t.Fatalf("expected valid download, got %v", err)
	}
	b, _ := io.ReadAll(rc)
	_ = rc.Close()
	if meta.Filename != "lampiran-kompres.pdf" || !bytes.HasPrefix(b, []byte("%PDF-1.4")) {
		t.Fatalf("unexpected downloaded file: meta=%+v bytes=%q", meta, string(b))
	}

	// Advance clock by 61 seconds -> ResolveDownload returns ErrFileExpired & Reaper removes dir
	now = now.Add(61 * time.Second)
	if _, _, err := wk.ResolveDownload(res.JobID, sig, exp); !errors.Is(err, ErrFileExpired) {
		t.Fatalf("expected ErrFileExpired after 61s, got %v", err)
	}

	// Test Reaper directly on a fresh job after 61s
	now = time.Now()
	res2, err := wk.CompressPDF(context.Background(), "reap.pdf", []byte("%PDF-1.4\nreap"), "ringan")
	if err != nil {
		t.Fatal(err)
	}
	if removed := wk.ReapExpired(); removed != 0 {
		t.Fatalf("expected 0 removed before TTL, got %d", removed)
	}
	now = now.Add(61 * time.Second)
	if removed := wk.ReapExpired(); removed != 1 {
		t.Fatalf("expected 1 directory reaped after TTL, got %d", removed)
	}
	if _, err := os.Stat(filepath.Join(tmp, res2.JobID)); !os.IsNotExist(err) {
		t.Fatalf("expected job dir %s to be deleted by reaper", res2.JobID)
	}

	// Test instant DeleteJob
	now = time.Now()
	res3, err := wk.CompressPDF(context.Background(), "del.pdf", []byte("%PDF-1.4\ndel"), "seimbang")
	if err != nil {
		t.Fatal(err)
	}
	q3 := strings.SplitN(res3.DeleteURL, "?", 2)[1]
	var sig3, exp3 string
	for _, part := range strings.Split(q3, "&") {
		kv := strings.SplitN(part, "=", 2)
		if kv[0] == "sig" {
			sig3 = kv[1]
		} else if kv[0] == "exp" {
			exp3 = kv[1]
		}
	}
	if err := wk.DeleteJob(res3.JobID, sig3, exp3); err != nil {
		t.Fatalf("delete job error: %v", err)
	}
	if _, _, err := wk.ResolveDownload(res3.JobID, sig3, exp3); !errors.Is(err, ErrFileExpired) {
		t.Fatalf("expected ErrFileExpired after instant delete, got %v", err)
	}
}

func TestWorkerProtectPDFAndErrors(t *testing.T) {
	tmp := t.TempDir()
	g := security.NewGuard(config.Config{AppHMACSecret: "protect-secret"}, store.NewMemoryStore())
	wk, err := NewWorker(tmp, g)
	if err != nil {
		t.Fatal(err)
	}
	wk.SetRunner(fakeRunner{})

	// 1) Invalid params
	if _, err := wk.ProtectPDF(context.Background(), "doc.pdf", []byte("%PDF-1.4\nok"), "invalid", "secret"); !errors.Is(err, ErrInvalidProtectParams) {
		t.Fatalf("expected ErrInvalidProtectParams for bad action, got %v", err)
	}
	if _, err := wk.ProtectPDF(context.Background(), "doc.pdf", []byte("%PDF-1.4\nok"), "lock", ""); !errors.Is(err, ErrInvalidProtectParams) {
		t.Fatalf("expected ErrInvalidProtectParams for empty password, got %v", err)
	}
	if _, err := wk.ProtectPDF(context.Background(), "doc.pdf", []byte("%PDF-1.4\nok"), "lock", strings.Repeat("a", 129)); !errors.Is(err, ErrInvalidProtectParams) {
		t.Fatalf("expected ErrInvalidProtectParams for >128 char password, got %v", err)
	}

	// 2) Lock success deletes input immediately and writes output
	resLock, err := wk.ProtectPDF(context.Background(), "kontrak.pdf", []byte("%PDF-1.4\ndata"), "lock", "rahasia123")
	if err != nil {
		t.Fatalf("expected lock success, got %v", err)
	}
	if resLock.Filename != "kontrak-terkunci.pdf" || resLock.TTLSeconds != 60 {
		t.Fatalf("unexpected lock result: %+v", resLock)
	}
	if _, err := os.Stat(filepath.Join(tmp, resLock.JobID, "input.pdf")); !os.IsNotExist(err) {
		t.Fatalf("expected input.pdf to be deleted immediately")
	}

	// 3) Unlock success
	resUnlock, err := wk.ProtectPDF(context.Background(), "kontrak.pdf", []byte("%PDF-1.4\ndata"), "unlock", "rahasia123")
	if err != nil {
		t.Fatalf("expected unlock success, got %v", err)
	}
	if resUnlock.Filename != "kontrak-terbuka.pdf" {
		t.Fatalf("expected kontrak-terbuka.pdf, got %q", resUnlock.Filename)
	}

	// 4) Wrong password cleans up jobDir and returns ErrWrongPassword
	if _, err := wk.ProtectPDF(context.Background(), "kontrak.pdf", []byte("%PDF-1.4\ndata"), "unlock", "wrong-pw"); !errors.Is(err, ErrWrongPassword) {
		t.Fatalf("expected ErrWrongPassword, got %v", err)
	}

	// 5) Missing qpdf returns ErrToolUnavailable
	wkUnavailable, err := NewWorker(t.TempDir(), g)
	if err != nil {
		t.Fatal(err)
	}
	wkUnavailable.SetRunner(fakeRunner{failErr: ErrToolUnavailable})
	if _, err := wkUnavailable.ProtectPDF(context.Background(), "kontrak.pdf", []byte("%PDF-1.4\ndata"), "lock", "secret"); !errors.Is(err, ErrToolUnavailable) {
		t.Fatalf("expected ErrToolUnavailable, got %v", err)
	}
}
