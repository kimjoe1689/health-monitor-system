package main

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

func TestRunServesAndShutsDownCleanly(t *testing.T) {
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "bylw.db")
	env := map[string]string{
		"BYLW_ADDR":                     "127.0.0.1:0",
		"BYLW_DB":                       dbPath,
		"BYLW_BOOTSTRAP_ADMIN_USER":     "admin",
		"BYLW_BOOTSTRAP_ADMIN_PASSWORD": "admin-pass-1",
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	listening := make(chan string, 1)
	var logs bytes.Buffer
	done := make(chan error, 1)
	go func() {
		done <- run(ctx, nil, func(k string) string { return env[k] }, &logs, io.Discard, listening)
	}()
	var addr string
	select {
	case addr = <-listening:
	case err := <-done:
		t.Fatalf("run exited early: %v\n%s", err, logs.String())
	case <-time.After(30 * time.Second):
		t.Fatal("server did not start")
	}
	for _, path := range []string{"/health", "/ready"} {
		res, err := http.Get("http://" + addr + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("%s = %d", path, res.StatusCode)
		}
	}
	login, err := http.Post("http://"+addr+"/api/v1/admin/login", "application/json",
		strings.NewReader(`{"username":"admin","password":"admin-pass-1"}`))
	if err != nil {
		t.Fatal(err)
	}
	login.Body.Close()
	if login.StatusCode != http.StatusOK {
		t.Fatalf("bootstrapped admin login = %d", login.StatusCode)
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("run: %v\n%s", err, logs.String())
		}
	case <-time.After(30 * time.Second):
		t.Fatal("shutdown hung")
	}
	if !strings.Contains(logs.String(), "database closed") {
		t.Fatalf("database not closed on shutdown:\n%s", logs.String())
	}
	if info, err := os.Stat(dbPath + "-wal"); err == nil && info.Size() > 0 {
		t.Fatalf("WAL not checkpointed on close: %d bytes", info.Size())
	}
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var check string
	if err := db.QueryRow(`PRAGMA integrity_check`).Scan(&check); err != nil || check != "ok" {
		t.Fatalf("integrity_check %q %v", check, err)
	}
}

func TestRunRejectsBadConfig(t *testing.T) {
	env := map[string]string{"BYLW_DB": filepath.Join(t.TempDir(), "x.db"), "BYLW_MAX_INFLIGHT": "0"}
	err := run(t.Context(), nil, func(k string) string { return env[k] }, io.Discard, io.Discard, nil)
	var usage usageError
	if !errors.As(err, &usage) {
		t.Fatalf("want usage error, got %v", err)
	}
}

func TestRunSeedsDemoAccountsOnlyWhenAsked(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "demo.db")
	count := func(env map[string]string) int {
		t.Helper()
		env["BYLW_ADDR"], env["BYLW_DB"] = "127.0.0.1:0", dbPath
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		listening, done := make(chan string, 1), make(chan error, 1)
		go func() {
			done <- run(ctx, nil, func(k string) string { return env[k] }, io.Discard, io.Discard, listening)
		}()
		select {
		case <-listening:
			cancel()
		case err := <-done:
			t.Fatalf("run exited early: %v", err)
		case <-time.After(30 * time.Second):
			t.Fatal("server did not start")
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		db, err := sql.Open("sqlite", dbPath)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		var n int
		if err := db.QueryRow(`SELECT COUNT(1) FROM app_users`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(map[string]string{}); n != 0 {
		t.Fatalf("default start seeded %d accounts", n)
	}
	if n := count(map[string]string{"BYLW_SEED_DEMO_ACCOUNTS": "true"}); n != 0 {
		t.Fatalf("start without a password seeded %d accounts", n)
	}
	if n := count(map[string]string{"BYLW_SEED_DEMO_ACCOUNTS": "true", "BYLW_DEMO_ACCOUNT_PASSWORD": "demo-pass-1"}); n != 6 {
		t.Fatalf("demo start seeded %d accounts", n)
	}
}
