package httpapi

import (
	"bytes"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/schema"
)

// Concurrent re-submissions of one event_id must yield exactly one 201,
// only 200 duplicates otherwise, and never a 5xx.
func TestConcurrentDuplicateIngest(t *testing.T) {
	srv, st := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	token := createDevice(t, srv, admin, "phone-1", "phone")
	event := sampleEvent("evt-race")
	hash, _, err := schema.PayloadHash(event)
	if err != nil {
		t.Fatal(err)
	}
	const workers = 64
	codes := statusCounts(t, workers, func(int) *httptest.ResponseRecorder {
		return do(t, srv, http.MethodPost, "/api/v1/devices/phone-1/events", eventBody(event, hash), token)
	})
	if codes[http.StatusCreated] != 1 || codes[http.StatusOK] != workers-1 {
		t.Fatalf("status counts %v", codes)
	}
	stored, duplicates, conflicts, err := st.Counts(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if stored != 1 || duplicates != workers-1 || conflicts != 0 {
		t.Fatalf("stored=%d duplicates=%d conflicts=%d", stored, duplicates, conflicts)
	}
}

func TestConcurrentDistinctIngest(t *testing.T) {
	srv, st := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	token := createDevice(t, srv, admin, "phone-1", "phone")
	const n = 80
	bodies := make([]map[string]any, n)
	for i := range n {
		event := sampleEvent(fmt.Sprintf("evt-%03d", i))
		hash, _, err := schema.PayloadHash(event)
		if err != nil {
			t.Fatal(err)
		}
		bodies[i] = eventBody(event, hash)
	}
	codes := statusCounts(t, n, func(i int) *httptest.ResponseRecorder {
		return do(t, srv, http.MethodPost, "/api/v1/devices/phone-1/events", bodies[i], token)
	})
	if codes[http.StatusCreated] != n {
		t.Fatalf("status counts %v", codes)
	}
	stored, _, _, err := st.Counts(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if stored != n {
		t.Fatalf("stored=%d", stored)
	}
}

// Different payloads racing on one event_id: one wins, the rest are
// duplicates of the winner or 409 conflicts. The winner is what reads back.
func TestConcurrentConflictingIngest(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	token := createDevice(t, srv, admin, "phone-1", "phone")
	const n = 16
	bodies := make([]map[string]any, n)
	hashes := map[string]bool{}
	for i := range n {
		event := sampleEvent("evt-contested")
		event.MonotonicUS = int64(1000 + i%4)
		hash, _, err := schema.PayloadHash(event)
		if err != nil {
			t.Fatal(err)
		}
		hashes[hash] = true
		bodies[i] = eventBody(event, hash)
	}
	codes := statusCounts(t, n, func(i int) *httptest.ResponseRecorder {
		return do(t, srv, http.MethodPost, "/api/v1/devices/phone-1/events", bodies[i], token)
	})
	if codes[http.StatusCreated] != 1 || codes[http.StatusOK]+codes[http.StatusConflict] != n-1 {
		t.Fatalf("status counts %v", codes)
	}
	read := do(t, srv, http.MethodGet, "/api/v1/devices/phone-1/events/evt-contested", nil, token)
	var body struct {
		PayloadHash string `json:"payload_hash"`
	}
	decodeBody(t, read, &body)
	if !hashes[body.PayloadHash] {
		t.Fatalf("read back unknown hash %s", body.PayloadHash)
	}
}

func TestPairingMatchesWorker(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	if res := do(t, srv, http.MethodPost, "/api/v1/admin/devices", map[string]string{"device_id": "phone-1", "name": "phone"}, admin); res.Code != http.StatusCreated {
		t.Fatalf("device %d", res.Code)
	}
	if res := do(t, srv, http.MethodPost, "/api/v1/admin/devices/missing/pairing-codes", map[string]string{}, admin); res.Code != http.StatusNotFound {
		t.Fatalf("missing %d", res.Code)
	}
	if res := do(t, srv, http.MethodPost, "/api/v1/admin/devices/phone-1/pairing-codes", nil, ""); res.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous %d", res.Code)
	}
	issued := do(t, srv, http.MethodPost, "/api/v1/admin/devices/phone-1/pairing-codes", map[string]string{}, admin)
	if issued.Code != http.StatusCreated {
		t.Fatalf("issue %d %s", issued.Code, issued.Body.String())
	}
	var code struct {
		Code       string `json:"code"`
		TTLSeconds int    `json:"ttl_seconds"`
	}
	decodeBody(t, issued, &code)
	if len(code.Code) != 6 || code.TTLSeconds != 600 {
		t.Fatalf("code %+v", code)
	}
	codes := statusCounts(t, 12, func(int) *httptest.ResponseRecorder {
		return do(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": code.Code}, "")
	})
	if codes[http.StatusCreated] != 1 || codes[http.StatusBadRequest] != 11 {
		t.Fatalf("redeem status counts %v", codes)
	}
	if res := do(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": "12ab56"}, ""); res.Code != http.StatusBadRequest {
		t.Fatalf("malformed %d", res.Code)
	}

	token := createDevice(t, srv, admin, "phone-1", "phone")
	me := do(t, srv, http.MethodGet, "/api/v1/devices/me", nil, token)
	if me.Code != http.StatusOK || !strings.Contains(me.Body.String(), `"phone-1"`) {
		t.Fatalf("me %d %s", me.Code, me.Body.String())
	}
	event := sampleEvent("evt-0001")
	hash, _, _ := schema.PayloadHash(event)
	wrong := do(t, srv, http.MethodPost, "/api/v1/devices/other/events", eventBody(event, hash), token)
	var denied map[string]string
	decodeBody(t, wrong, &denied)
	if wrong.Code != http.StatusForbidden || denied["device_id"] != "phone-1" {
		t.Fatalf("wrong device %d %v", wrong.Code, denied)
	}
}

func TestRecovererHidesPanicDetails(t *testing.T) {
	var logs bytes.Buffer
	h := recoverer(slog.New(slog.NewTextHandler(&logs, nil)))(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("secret internal detail")
	}))
	res := httptest.NewRecorder()
	h.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/boom", nil))
	if res.Code != http.StatusInternalServerError {
		t.Fatalf("status %d", res.Code)
	}
	if strings.Contains(res.Body.String(), "secret") || strings.Contains(res.Body.String(), "goroutine") {
		t.Fatalf("panic leaked to client: %s", res.Body.String())
	}
	if !strings.Contains(res.Body.String(), `"internal error"`) {
		t.Fatalf("body %s", res.Body.String())
	}
	if !strings.Contains(logs.String(), "secret internal detail") {
		t.Fatal("panic not logged server-side")
	}
}

func TestLimitInFlightSheds(t *testing.T) {
	release := make(chan struct{})
	var entered atomic.Int32
	h := limitInFlight(2, 20*time.Millisecond)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		entered.Add(1)
		<-release
		w.WriteHeader(http.StatusNoContent)
	}))
	var wg sync.WaitGroup
	for range 2 {
		wg.Go(func() {
			h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
		})
	}
	for entered.Load() < 2 {
		time.Sleep(time.Millisecond)
	}
	res := httptest.NewRecorder()
	h.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/", nil))
	close(release)
	wg.Wait()
	if res.Code != http.StatusServiceUnavailable || res.Header().Get("Retry-After") == "" {
		t.Fatalf("saturated status %d", res.Code)
	}
}

func TestBodyLimit(t *testing.T) {
	srv, _ := testServer(t)
	big := bytes.Repeat([]byte("a"), MaxBodyBytes+1)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(big))
	res := httptest.NewRecorder()
	srv.ServeHTTP(res, req)
	if res.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("declared oversize %d", res.Code)
	}
	req = httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", io.MultiReader(bytes.NewReader(big)))
	req.ContentLength = -1
	res = httptest.NewRecorder()
	srv.ServeHTTP(res, req)
	if res.Code != http.StatusBadRequest {
		t.Fatalf("streamed oversize %d", res.Code)
	}
}

func TestReadyAndDraining(t *testing.T) {
	_, st := testServer(t)
	var draining atomic.Bool
	h := New(st, time.Minute, WithDraining(draining.Load))
	if res := do(t, h, http.MethodGet, "/ready", nil, ""); res.Code != http.StatusOK {
		t.Fatalf("ready %d %s", res.Code, res.Body.String())
	}
	draining.Store(true)
	res := do(t, h, http.MethodGet, "/ready", nil, "")
	if res.Code != http.StatusServiceUnavailable || !strings.Contains(res.Body.String(), "draining") {
		t.Fatalf("draining %d %s", res.Code, res.Body.String())
	}
	if res := do(t, h, http.MethodGet, "/health", nil, ""); res.Code != http.StatusOK {
		t.Fatalf("health while draining %d", res.Code)
	}
}

func statusCounts(t *testing.T, n int, call func(int) *httptest.ResponseRecorder) map[int]int {
	t.Helper()
	var mu sync.Mutex
	codes := map[int]int{}
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			res := call(i)
			mu.Lock()
			codes[res.Code]++
			mu.Unlock()
			if res.Code >= 500 {
				t.Errorf("5xx under concurrency: %d %s", res.Code, res.Body.String())
			}
		})
	}
	wg.Wait()
	return codes
}
