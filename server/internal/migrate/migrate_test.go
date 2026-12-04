package migrate

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	_ "modernc.org/sqlite"
)

func TestUpIsIdempotent(t *testing.T) {
	db := openDB(t)
	if err := Up(db); err != nil {
		t.Fatal(err)
	}
	if err := Up(db); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(1) FROM schema_migrations`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	entries, err := sqlFS.ReadDir("sql")
	if err != nil {
		t.Fatal(err)
	}
	if n != len(entries) {
		t.Fatalf("migrations applied = %d, want %d", n, len(entries))
	}
	for _, table := range []string{"events", "pairing_codes", "app_users", "app_sessions", "doctor_profiles", "patient_doctor_links", "prescriptions"} {
		if err := db.QueryRow(`SELECT COUNT(1) FROM sqlite_master WHERE type = 'table' AND name = ?`, table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Fatalf("%s table missing", table)
		}
	}
}

func TestMigrationsMatchWorker(t *testing.T) {
	worker, err := filepath.Glob(filepath.Join("..", "..", "..", "worker", "migrations", "*.sql"))
	if err != nil {
		t.Fatal(err)
	}
	entries, err := sqlFS.ReadDir("sql")
	if err != nil {
		t.Fatal(err)
	}
	if len(worker) != len(entries) {
		t.Fatalf("worker has %d migrations, server has %d", len(worker), len(entries))
	}
	for i, entry := range entries {
		ours, err := sqlFS.ReadFile("sql/" + entry.Name())
		if err != nil {
			t.Fatal(err)
		}
		theirs, err := os.ReadFile(worker[i])
		if err != nil {
			t.Fatal(err)
		}
		if normalize(string(ours)) != normalize(string(theirs)) {
			t.Fatalf("%s differs from %s", entry.Name(), filepath.Base(worker[i]))
		}
	}
}

func normalize(sql string) string {
	return strings.TrimSpace(strings.ReplaceAll(sql, "\r\n", "\n"))
}

func openDB(t *testing.T) *sql.DB {
	t.Helper()
	path := filepath.Join(t.TempDir(), "migrate.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`PRAGMA foreign_keys = ON`); err != nil {
		t.Fatal(err)
	}
	return db
}
