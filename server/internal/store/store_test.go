package store_test

import (
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/migrate"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
	"github.com/kimjoe1689/health-monitor-system/server/schema"
	_ "modernc.org/sqlite"
)

func openStore(t *testing.T) (*store.Store, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "store.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if err := migrate.Up(st.DB()); err != nil {
		t.Fatal(err)
	}
	return st, path
}

func event(t *testing.T, id string, monotonic int64) (schema.Event, string, string) {
	t.Helper()
	wall := "2026-11-27T08:15:09Z"
	ev, err := schema.Prepare(schema.Event{
		EventID: id, DeviceID: "phone-1", SessionID: "sess-1",
		SensorAddress: "AA-BB-CC-DD-EE-01", SensorKind: schema.KindHeartRate, SensorModel: "H303",
		MeasurementType: schema.TypeHeartRate, Unit: "bpm", MonotonicUS: monotonic,
		WallTimeUTC: &wall, ClockState: schema.ClockNTPSynced, OperatingState: schema.OpNominal,
		Values: map[string]any{"bpm": 72.0},
	})
	if err != nil {
		t.Fatal(err)
	}
	hash, canonical, err := schema.PayloadHash(ev)
	if err != nil {
		t.Fatal(err)
	}
	return ev, hash, string(canonical)
}

func TestPragmasApplyToEveryConnection(t *testing.T) {
	st, _ := openStore(t)
	var mode string
	var sync, fk, busy int
	row := st.DB().QueryRow(`SELECT * FROM pragma_journal_mode, pragma_synchronous, pragma_foreign_keys, pragma_busy_timeout`)
	if err := row.Scan(&mode, &sync, &fk, &busy); err != nil {
		t.Fatal(err)
	}
	if mode != "wal" || sync != 1 || fk != 1 || busy != 5000 {
		t.Fatalf("writer pragmas journal=%s synchronous=%d foreign_keys=%d busy_timeout=%d", mode, sync, fk, busy)
	}
}

func TestConcurrentIngestStoresOnce(t *testing.T) {
	st, _ := openStore(t)
	ev, hash, canonical := event(t, "evt-same", 1)
	const workers = 48
	results := make(chan string, workers)
	errs := make(chan error, workers)
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			out, err := st.Ingest(t.Context(), ev, hash, canonical)
			if err != nil {
				errs <- err
				return
			}
			results <- out.Result
		})
	}
	wg.Wait()
	close(results)
	close(errs)
	for err := range errs {
		t.Fatalf("ingest error under contention: %v", err)
	}
	counts := map[string]int{}
	for r := range results {
		counts[r]++
	}
	if counts["stored"] != 1 || counts["duplicate"] != workers-1 {
		t.Fatalf("results %v, want 1 stored and %d duplicate", counts, workers-1)
	}
	stored, duplicates, conflicts, err := st.Counts(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if stored != 1 || duplicates != workers-1 || conflicts != 0 {
		t.Fatalf("counts stored=%d duplicates=%d conflicts=%d", stored, duplicates, conflicts)
	}
}

func TestConcurrentDistinctEventsAllStored(t *testing.T) {
	st, _ := openStore(t)
	const n = 120
	var wg sync.WaitGroup
	errs := make(chan error, n)
	for i := range n {
		ev, hash, canonical := event(t, fmt.Sprintf("evt-%03d", i), int64(i))
		wg.Go(func() {
			out, err := st.Ingest(t.Context(), ev, hash, canonical)
			if err == nil && out.Result != "stored" {
				err = fmt.Errorf("%s: %s", ev.EventID, out.Result)
			}
			if err != nil {
				errs <- err
			}
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	stored, _, _, err := st.Counts(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if stored != n {
		t.Fatalf("stored = %d, want %d", stored, n)
	}
}

func TestConflictKeepsFirstReceipt(t *testing.T) {
	st, _ := openStore(t)
	first, firstHash, firstBody := event(t, "evt-x", 1)
	changed, changedHash, changedBody := event(t, "evt-x", 2)
	if _, err := st.Ingest(t.Context(), first, firstHash, firstBody); err != nil {
		t.Fatal(err)
	}
	out, err := st.Ingest(t.Context(), changed, changedHash, changedBody)
	if err != nil {
		t.Fatal(err)
	}
	if out.Result != "conflict" || out.PayloadHash != firstHash {
		t.Fatalf("got %+v", out)
	}
	got, err := st.GetEvent(t.Context(), "phone-1", "evt-x")
	if err != nil {
		t.Fatal(err)
	}
	if got.PayloadHash != firstHash {
		t.Fatal("conflict replaced the first receipt")
	}
}

// Another process holding the write lock must make writers wait, not fail.
func TestWriteWaitsForExternalLock(t *testing.T) {
	st, path := openStore(t)
	other, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)")
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	other.SetMaxOpenConns(1)
	tx, err := other.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`INSERT INTO devices(device_id, name, created_at) VALUES ('lock', 'lock', 'x')`); err != nil {
		t.Fatal(err)
	}
	released := make(chan struct{})
	go func() {
		time.Sleep(300 * time.Millisecond)
		_ = tx.Commit()
		close(released)
	}()
	ev, hash, canonical := event(t, "evt-locked", 1)
	start := time.Now()
	out, err := st.Ingest(t.Context(), ev, hash, canonical)
	if err != nil {
		t.Fatalf("ingest while locked: %v", err)
	}
	<-released
	if out.Result != "stored" {
		t.Fatalf("result %s", out.Result)
	}
	if time.Since(start) < 250*time.Millisecond {
		t.Fatal("ingest did not wait for the external writer")
	}
}

func TestPairingCodeRedeemsOnceUnderContention(t *testing.T) {
	st, _ := openStore(t)
	if err := st.UpsertDevice(t.Context(), "phone-1", "phone"); err != nil {
		t.Fatal(err)
	}
	code, err := st.IssuePairingCode(t.Context(), "phone-1")
	if err != nil {
		t.Fatal(err)
	}
	const workers = 24
	var wg sync.WaitGroup
	var mu sync.Mutex
	won, rejected := 0, 0
	for range workers {
		wg.Go(func() {
			_, deviceID, err := st.RedeemPairingCode(t.Context(), code.Code)
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil && deviceID == "phone-1":
				won++
			case errors.Is(err, store.ErrPairingRejected):
				rejected++
			default:
				t.Errorf("redeem: %v", err)
			}
		})
	}
	wg.Wait()
	if won != 1 || rejected != workers-1 {
		t.Fatalf("won=%d rejected=%d", won, rejected)
	}
	if _, err := st.IssuePairingCode(t.Context(), "missing"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("missing device: %v", err)
	}
}

func TestReadyNeedsMigratedSchema(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "empty.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if st.Ready(t.Context()) == nil {
		t.Fatal("ready before migrations")
	}
	if err := migrate.Up(st.DB()); err != nil {
		t.Fatal(err)
	}
	if err := st.Ready(t.Context()); err != nil {
		t.Fatal(err)
	}
}
