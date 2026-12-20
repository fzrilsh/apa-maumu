package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"apamaumu/backend/internal/config"
	"apamaumu/backend/internal/gemini"
	"apamaumu/backend/internal/httpapi"
	"apamaumu/backend/internal/security"
	"apamaumu/backend/internal/store"
	"apamaumu/backend/internal/worker"
)

func main() {
	healthcheck := flag.Bool("healthcheck", false, "run HTTP healthcheck against local server")
	flag.Parse()

	cfg := config.Load()

	if *healthcheck {
		client := &http.Client{Timeout: 3 * time.Second}
		resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%s/healthz", cfg.Port))
		if err != nil || resp.StatusCode != http.StatusOK {
			log.Fatalf("healthcheck failed: %v", err)
		}
		_ = resp.Body.Close()
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	var st store.Store
	if cfg.AllowMemoryStore || cfg.DatabaseURL == "" {
		log.Println("storage: using in-memory store (dev/test mode)")
		st = store.NewMemoryStore()
	} else {
		pgStore, err := store.NewPostgresStore(ctx, cfg.DatabaseURL)
		if err != nil {
			log.Fatalf("storage: postgres init failed: %v", err)
		}
		st = pgStore
		log.Println("storage: connected to PostgreSQL and applied migrations")
	}
	defer st.Close()

	guard := security.NewGuard(cfg, st)
	gemClient := gemini.NewClient(cfg, st)
	wk, err := worker.NewWorker(cfg.TempDir, guard)
	if err != nil {
		log.Fatalf("worker: init failed: %v", err)
	}

	// Start 10-second ephemeral file reaper goroutine.
	go wk.StartReaper(ctx)

	// Start daily database cleanup goroutine (runs on startup + every 24 hours).
	go func() {
		runCleanup := func() {
			cleanCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
			defer cancel()
			if deleted, err := st.CleanupExpired(cleanCtx, time.Now()); err != nil {
				log.Printf("cleanup: error: %v", err)
			} else if deleted > 0 {
				log.Printf("cleanup: removed %d expired rows", deleted)
			}
		}
		runCleanup()
		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runCleanup()
			}
		}
	}()

	srv := httpapi.NewServer(cfg, st, guard, gemClient, wk)
	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Router(),
		ReadHeaderTimeout: 10 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Printf("apamaumu backend listening on :%s (static=%s, temp=%s)", cfg.Port, cfg.StaticDir, cfg.TempDir)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server error: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("shutting down gracefully...")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}
