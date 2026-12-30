package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"github.com/kimjoe1689/health-monitor-system/server/internal/config"
	"github.com/kimjoe1689/health-monitor-system/server/internal/httpapi"
	"github.com/kimjoe1689/health-monitor-system/server/internal/lifecycle"
	"github.com/kimjoe1689/health-monitor-system/server/internal/migrate"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
	"golang.org/x/crypto/bcrypt"
)

const shutdownGrace = 15 * time.Second

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	err := run(ctx, os.Args[1:], os.Getenv, os.Stdout, os.Stderr, nil)
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if err != nil {
		var usage usageError
		code := 1
		if errors.As(err, &usage) {
			code = 2
		}
		fmt.Fprintln(os.Stderr, err)
		os.Exit(code)
	}
}

type usageError struct{ error }

// run serves until ctx ends, drains in-flight requests, and closes the
// database last. listening, when set, receives the bound address.
func run(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer, listening chan<- string) error {
	logger := slog.New(slog.NewTextHandler(stdout, nil))
	cfg, err := config.Load(args, getenv, stderr)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return err
		}
		return usageError{fmt.Errorf("load config: %w", err)}
	}
	stale := 15 * time.Minute
	if raw := getenv("BYLW_STALE_AFTER"); raw != "" {
		parsed, err := time.ParseDuration(raw)
		if err != nil {
			return usageError{fmt.Errorf("BYLW_STALE_AFTER: %w", err)}
		}
		stale = parsed
	}
	maxInFlight := 256
	if raw := getenv("BYLW_MAX_INFLIGHT"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 {
			return usageError{fmt.Errorf("BYLW_MAX_INFLIGHT must be a positive integer")}
		}
		maxInFlight = parsed
	}

	st, err := store.Open(cfg.DBPath)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer func() {
		if err := st.Close(); err != nil {
			logger.Error("close database", "err", err)
		} else {
			logger.Info("database closed")
		}
	}()
	if err := migrate.Up(st.DB()); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	if err := bootstrapAdmin(ctx, st, getenv, logger); err != nil {
		return err
	}
	demoPassword := account.DemoPassword(getenv)
	if demoPassword != "" {
		if err := st.SeedDemoAccounts(ctx, demoPassword); err != nil {
			return fmt.Errorf("seed demo accounts: %w", err)
		}
	} else if getenv("BYLW_SEED_DEMO_ACCOUNTS") == "true" {
		logger.Warn("demo accounts not seeded: BYLW_DEMO_ACCOUNT_PASSWORD needs at least 6 characters")
	}

	drain := &lifecycle.Drain{}
	srv := &http.Server{
		Handler: httpapi.New(st, stale,
			httpapi.WithLogger(logger),
			httpapi.WithMaxInFlight(maxInFlight, 2*time.Second),
			httpapi.WithDraining(drain.Draining),
			httpapi.WithDemoMode(demoPassword != "")),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      35 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    64 << 10,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
	}
	ln, err := net.Listen("tcp", cfg.Addr)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	logger.Info("listening", "addr", ln.Addr().String(), "db", cfg.DBPath)
	if listening != nil {
		listening <- ln.Addr().String()
	}
	if err := lifecycle.Serve(ctx, srv, ln, drain, shutdownGrace); err != nil {
		return fmt.Errorf("server stopped: %w", err)
	}
	logger.Info("shutdown complete")
	return nil
}

func bootstrapAdmin(ctx context.Context, st *store.Store, getenv func(string) string, logger *slog.Logger) error {
	user, pass := getenv("BYLW_BOOTSTRAP_ADMIN_USER"), getenv("BYLW_BOOTSTRAP_ADMIN_PASSWORD")
	if user == "" && pass == "" {
		return nil
	}
	if user == "" || len(pass) < 8 {
		return usageError{errors.New("bootstrap admin requires BYLW_BOOTSTRAP_ADMIN_USER and a password of at least 8 characters")}
	}
	n, err := st.CountUsers(ctx)
	if err != nil {
		return fmt.Errorf("count users: %w", err)
	}
	if n > 0 {
		return nil
	}
	if err := st.CreateUser(ctx, user, pass, "admin", bcrypt.DefaultCost); err != nil {
		return fmt.Errorf("bootstrap admin: %w", err)
	}
	logger.Info("bootstrapped admin", "username", user)
	return nil
}
