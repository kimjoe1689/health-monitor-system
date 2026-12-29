package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
	"github.com/kimjoe1689/health-monitor-system/server/schema"
)

const secPass = "synthetic-pass-1"

// oldPassword is the value the repository used to ship.
const oldPassword = "qwe123"

type secPerson struct {
	id    int64
	token string
	email string
}

var secAddress atomic.Int64

func nextAddress() string {
	n := secAddress.Add(1)
	return fmt.Sprintf("198.18.%d.%d:9", n/250, n%250+1)
}

func doFrom(t *testing.T, h http.Handler, method, path string, body any, token, remote string) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Error(err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.RemoteAddr = remote
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	return res
}

func want(t *testing.T, res *httptest.ResponseRecorder, code int, text string) {
	t.Helper()
	if res.Code != code || !strings.Contains(res.Body.String(), text) {
		t.Fatalf("got %d %s, want %d %q", res.Code, res.Body.String(), code, text)
	}
}

func field(t *testing.T, res *httptest.ResponseRecorder, name string) string {
	t.Helper()
	var body map[string]any
	decodeBody(t, res, &body)
	value, _ := body[name].(string)
	if value == "" {
		t.Fatalf("%s missing: %s", name, res.Body.String())
	}
	return value
}

func signIn(t *testing.T, h http.Handler, email, password string) string {
	t.Helper()
	res := do(t, h, http.MethodPost, "/api/v1/auth/login", map[string]string{"email": email, "password": password}, "")
	want(t, res, http.StatusOK, "token")
	return field(t, res, "token")
}

func newPerson(t *testing.T, h http.Handler, name, role string) secPerson {
	t.Helper()
	email := name + "@gmail.com"
	want(t, registerAccount(t, h, email, secPass, role, name, nextAddress()), http.StatusCreated, email)
	token := signIn(t, h, email, secPass)
	return secPerson{id: accountID(t, h, token), token: token, email: email}
}

func register(t *testing.T, h http.Handler, device, deviceToken, token string) *httptest.ResponseRecorder {
	t.Helper()
	body := map[string]string{"device_id": device, "name": "synthetic"}
	if deviceToken != "" {
		body["device_token"] = deviceToken
	}
	return do(t, h, http.MethodPost, "/api/v1/devices/register", body, token)
}

func collector(t *testing.T, h http.Handler, device, token string) string {
	t.Helper()
	res := register(t, h, device, "", token)
	want(t, res, http.StatusCreated, `"device_id":"`+device+`"`)
	return field(t, res, "token")
}

func bind(t *testing.T, h http.Handler, device, deviceToken, token string) *httptest.ResponseRecorder {
	t.Helper()
	var body any
	if deviceToken != "" {
		body = map[string]string{"device_token": deviceToken}
	}
	return do(t, h, http.MethodPost, "/api/v1/patient/devices/"+device+"/bind", body, token)
}

func upload(t *testing.T, h http.Handler, device, token, id string) *httptest.ResponseRecorder {
	t.Helper()
	event := sampleEvent(id)
	event.DeviceID = device
	hash, _, err := schema.PayloadHash(event)
	if err != nil {
		t.Fatal(err)
	}
	return do(t, h, http.MethodPost, "/api/v1/devices/"+device+"/events", eventBody(event, hash), token)
}

func deviceMe(t *testing.T, h http.Handler, token string) int {
	t.Helper()
	return do(t, h, http.MethodGet, "/api/v1/devices/me", nil, token).Code
}

func eventOwner(t *testing.T, st *store.Store, id string) int64 {
	t.Helper()
	var owner int64
	if err := st.DB().QueryRow(`SELECT COALESCE(owner_user_id, 0) FROM events WHERE event_id = ?`, id).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	return owner
}

func audits(t *testing.T, st *store.Store, action, subject string) int {
	t.Helper()
	var n int
	if err := st.DB().QueryRow(`SELECT COUNT(1) FROM access_audit WHERE action = ? AND subject_id = ?`, action, subject).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func linkedDoctor(t *testing.T, h http.Handler, admin, name string, patient secPerson) secPerson {
	t.Helper()
	doctor := newPerson(t, h, name, "doctor")
	want(t, do(t, h, http.MethodPost, "/api/v1/doctor/credentials", map[string]string{
		"license_number": "LIC-S", "license_file_name": "lic.png", "license_mime_type": "image/png", "license_data_base64": "cG5n",
	}, doctor.token), http.StatusOK, "")
	want(t, do(t, h, http.MethodPost, fmt.Sprintf("/api/v1/admin/doctors/%d/review", doctor.id), map[string]string{"decision": "approved"}, admin), http.StatusOK, "")
	want(t, do(t, h, http.MethodPost, "/api/v1/patient/select-doctor", map[string]int64{"doctor_user_id": doctor.id}, patient.token), http.StatusOK, "")
	return doctor
}

func TestDeviceIDIsNotACredential(t *testing.T) {
	srv, st := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	care := createAndLogin(t, srv, admin, "sec-care", "care-pass-1", "caregiver")
	owner := newPerson(t, srv, "sec.owner", "patient")
	thief := newPerson(t, srv, "sec.thief", "patient")
	first := collector(t, srv, "sec-dev", owner.token)

	known := register(t, srv, "sec-dev", "", "")
	unknown := register(t, srv, "sec-none", "", "")
	want(t, known, http.StatusUnauthorized, "sign-in or device token required")
	if unknown.Code != known.Code || unknown.Body.String() != known.Body.String() {
		t.Fatalf("anonymous answers differ: %s / %s", known.Body.String(), unknown.Body.String())
	}
	want(t, register(t, srv, "sec-dev", "", "not-a-session"), http.StatusUnauthorized, "sign-in or device token required")
	want(t, register(t, srv, "sec-dev", "", thief.token), http.StatusForbidden, "device authorization required")
	want(t, register(t, srv, "sec-dev", "", care), http.StatusForbidden, "device authorization required")
	var n int
	if err := st.DB().QueryRow(`SELECT COUNT(1) FROM devices WHERE device_id = 'sec-none'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("anonymous caller created a device: %d %v", n, err)
	}

	renamed := do(t, srv, http.MethodPost, "/api/v1/devices/register", map[string]string{"device_id": "sec-dev", "name": "other", "device_token": first}, "")
	want(t, renamed, http.StatusCreated, "")
	var name string
	if err := st.DB().QueryRow(`SELECT name FROM devices WHERE device_id = 'sec-dev'`).Scan(&name); err != nil || name != "synthetic" {
		t.Fatalf("name %q %v", name, err)
	}
	second := field(t, renamed, "token")
	if deviceMe(t, srv, first) != http.StatusUnauthorized || deviceMe(t, srv, second) != http.StatusOK {
		t.Fatal("rotation kept the old token or broke the new one")
	}
	want(t, register(t, srv, "sec-dev", first, ""), http.StatusUnauthorized, "")

	third := collector(t, srv, "sec-dev", owner.token)
	if deviceMe(t, srv, second) != http.StatusUnauthorized || deviceMe(t, srv, third) != http.StatusOK {
		t.Fatal("renewal by the owner did not replace the token")
	}
	issued := collector(t, srv, "sec-dev", admin)
	if deviceMe(t, srv, third) != http.StatusOK || deviceMe(t, srv, issued) != http.StatusOK {
		t.Fatal("an administrator's extra token must not end the others")
	}

	path := "/api/v1/admin/devices/sec-dev/tokens"
	want(t, do(t, srv, http.MethodDelete, path, nil, care), http.StatusForbidden, "admin required")
	want(t, do(t, srv, http.MethodDelete, path, nil, admin), http.StatusOK, `{"revoked":2}`)
	want(t, do(t, srv, http.MethodDelete, "/api/v1/admin/devices/missing/tokens", nil, admin), http.StatusNotFound, "device not found")
	if deviceMe(t, srv, issued) != http.StatusUnauthorized {
		t.Fatal("revoked token still works")
	}

	collector(t, srv, "sec-care-dev", care)
	want(t, do(t, srv, http.MethodPost, path, nil, admin), http.StatusCreated, "token")
	for action, count := range map[string]int{
		"device.register": 1, "device.token.rotate": 1, "device.token.renew": 1, "device.token.issue": 2, "device.token.revoke": 1,
	} {
		if got := audits(t, st, action, "sec-dev"); got != count {
			t.Fatalf("%s audited %d times, want %d", action, got, count)
		}
	}
}

func TestDeviceTokenBelongsToOneDevice(t *testing.T) {
	srv, _ := testServer(t)
	owner := newPerson(t, srv, "sec.two", "patient")
	other := newPerson(t, srv, "sec.other", "patient")
	a := collector(t, srv, "sec-a", owner.token)
	collector(t, srv, "sec-b", owner.token)
	want(t, upload(t, srv, "sec-b", a, "evt-cross"), http.StatusForbidden, "")
	want(t, register(t, srv, "sec-b", a, ""), http.StatusUnauthorized, "")
	want(t, bind(t, srv, "sec-b", a, other.token), http.StatusForbidden, "device authorization required")
}

func TestConcurrentTokenRotationHasOneWinner(t *testing.T) {
	srv, st := testServer(t)
	owner := newPerson(t, srv, "sec.rotate", "patient")
	token := collector(t, srv, "sec-rot", owner.token)
	codes := statusCounts(t, 16, func(int) *httptest.ResponseRecorder { return register(t, srv, "sec-rot", token, "") })
	if codes[http.StatusCreated] != 1 || codes[http.StatusUnauthorized] != 15 {
		t.Fatalf("status counts %v", codes)
	}
	var live int
	if err := st.DB().QueryRow(`SELECT COUNT(1) FROM device_tokens WHERE device_id = 'sec-rot' AND revoked_at IS NULL`).Scan(&live); err != nil || live != 1 {
		t.Fatalf("live tokens %d %v", live, err)
	}
	if n := audits(t, st, "device.token.rotate", "sec-rot"); n != 1 {
		t.Fatalf("rotations audited %d", n)
	}
}

func TestConcurrentFirstRegistrationHasOneOwner(t *testing.T) {
	srv, _ := testServer(t)
	people := make([]secPerson, 6)
	for i := range people {
		people[i] = newPerson(t, srv, fmt.Sprintf("sec.new%d", i), "patient")
	}
	codes := statusCounts(t, len(people), func(i int) *httptest.ResponseRecorder { return register(t, srv, "sec-new", "", people[i].token) })
	if codes[http.StatusCreated] != 1 || codes[http.StatusForbidden] != len(people)-1 {
		t.Fatalf("status counts %v", codes)
	}
}

func TestTransferKeepsHistoryWithTheFirstOwner(t *testing.T) {
	srv, st := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	first := newPerson(t, srv, "sec.first", "patient")
	second := newPerson(t, srv, "sec.second", "patient")
	token := collector(t, srv, "sec-own", first.token)
	want(t, bind(t, srv, "sec-own", "", first.token), http.StatusOK, "bound")
	want(t, bind(t, srv, "missing", "", first.token), http.StatusNotFound, "device not found")
	want(t, upload(t, srv, "sec-own", token, "evt-first"), http.StatusCreated, "")
	want(t, bind(t, srv, "sec-own", "", second.token), http.StatusForbidden, "device authorization required")

	one := linkedDoctor(t, srv, admin, "sec.docone", first)
	two := linkedDoctor(t, srv, admin, "sec.doctwo", second)
	want(t, bind(t, srv, "sec-own", token, second.token), http.StatusOK, "bound")
	want(t, upload(t, srv, "sec-own", token, "evt-second"), http.StatusCreated, "")
	seen := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/doctor/patients/%d/metrics", first.id), nil, one.token)
	want(t, seen, http.StatusOK, "evt-first")
	if strings.Contains(seen.Body.String(), "evt-second") {
		t.Fatal("the old owner's doctor sees new readings")
	}
	seen = do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/doctor/patients/%d/metrics", second.id), nil, two.token)
	want(t, seen, http.StatusOK, "evt-second")
	if strings.Contains(seen.Body.String(), "evt-first") {
		t.Fatal("the new owner's doctor sees old readings")
	}

	want(t, do(t, srv, http.MethodPost, "/api/v1/admin/devices/sec-own/owner", map[string]any{"kind": "client", "id": first.id}, admin), http.StatusOK, "bound")
	if eventOwner(t, st, "evt-first") != first.id || eventOwner(t, st, "evt-second") != second.id {
		t.Fatal("an administrator's transfer moved stored readings")
	}
	if n := audits(t, st, "device.transfer", "sec-own"); n != 2 {
		t.Fatalf("transfers audited %d", n)
	}
	if audits(t, st, "doctor.select", strconv.FormatInt(one.id, 10)) != 1 {
		t.Fatal("doctor selection not audited")
	}
}

func TestTransferEndsEarlierTokens(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	a := newPerson(t, srv, "sec.moveda", "patient")
	b := newPerson(t, srv, "sec.movedb", "patient")
	token := collector(t, srv, "sec-moved", a.token)
	issued := do(t, srv, http.MethodPost, "/api/v1/admin/devices/sec-moved/pairing-codes", nil, admin)
	want(t, issued, http.StatusCreated, "code")
	want(t, do(t, srv, http.MethodPost, "/api/v1/admin/devices/sec-moved/owner", map[string]any{"kind": "client", "id": b.id}, admin), http.StatusOK, "bound")
	want(t, bind(t, srv, "sec-moved", token, a.token), http.StatusForbidden, "device authorization required")
	want(t, upload(t, srv, "sec-moved", token, "evt-late"), http.StatusUnauthorized, "")
	want(t, do(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": field(t, issued, "code")}, ""), http.StatusBadRequest, "")

	// Taking the phone over keeps the phone's own token and no other.
	mine := collector(t, srv, "sec-moved", b.token)
	extra := createDevice(t, srv, admin, "sec-moved", "x")
	want(t, bind(t, srv, "sec-moved", mine, a.token), http.StatusOK, "bound")
	if deviceMe(t, srv, mine) != http.StatusOK || deviceMe(t, srv, extra) != http.StatusUnauthorized {
		t.Fatal("wrong token kept after a takeover")
	}
}

func TestOnlyTheFirstBindingClaimsReadings(t *testing.T) {
	srv, st := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	guest := newPerson(t, srv, "sec.guest", "patient")
	next := newPerson(t, srv, "sec.next", "patient")
	token := createDevice(t, srv, admin, "sec-kiosk", "kiosk")
	want(t, upload(t, srv, "sec-kiosk", token, "evt-before"), http.StatusCreated, "")
	want(t, bind(t, srv, "sec-kiosk", token, guest.token), http.StatusOK, "bound")
	if eventOwner(t, st, "evt-before") != guest.id {
		t.Fatal("the first owner did not get the earlier reading")
	}
	issued := do(t, srv, http.MethodPost, "/api/v1/admin/devices/sec-kiosk/pairing-codes", nil, admin)
	want(t, issued, http.StatusCreated, "code")
	path := "/api/v1/patient/devices/sec-kiosk/bind"
	want(t, do(t, srv, http.MethodDelete, path, nil, next.token), http.StatusForbidden, "device is not yours")
	want(t, do(t, srv, http.MethodDelete, path, nil, guest.token), http.StatusOK, "unbound")
	want(t, do(t, srv, http.MethodDelete, path, nil, guest.token), http.StatusForbidden, "device is not yours")
	if deviceMe(t, srv, token) != http.StatusUnauthorized {
		t.Fatal("unbind left the collector signed in")
	}
	want(t, do(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": field(t, issued, "code")}, ""), http.StatusBadRequest, "")
	again := createDevice(t, srv, admin, "sec-kiosk", "kiosk")
	want(t, upload(t, srv, "sec-kiosk", again, "evt-between"), http.StatusCreated, "")
	want(t, bind(t, srv, "sec-kiosk", again, next.token), http.StatusOK, "bound")
	if eventOwner(t, st, "evt-before") != guest.id || eventOwner(t, st, "evt-between") != 0 {
		t.Fatal("a later binding claimed readings")
	}
	if audits(t, st, "device.bind", "sec-kiosk") != 2 || audits(t, st, "device.unbind", "sec-kiosk") != 1 {
		t.Fatal("bind or unbind not audited")
	}
}

func TestCaregiverLinksAreAuditedWithoutSecrets(t *testing.T) {
	srv, st := testServer(t)
	patient := newPerson(t, srv, "sec.pat", "patient")
	care := newPerson(t, srv, "sec.care", "caregiver")
	token := collector(t, srv, "sec-audit", patient.token)
	want(t, do(t, srv, http.MethodPost, "/api/v1/patient/caregivers", map[string]string{"email": care.email}, patient.token), http.StatusOK, "")
	path := fmt.Sprintf("/api/v1/patient/caregivers/%d", care.id)
	want(t, do(t, srv, http.MethodDelete, path, nil, patient.token), http.StatusOK, "removed")
	want(t, do(t, srv, http.MethodDelete, path, nil, patient.token), http.StatusNotFound, "")
	subject := strconv.FormatInt(care.id, 10)
	if audits(t, st, "caregiver.link", subject) != 1 || audits(t, st, "caregiver.unlink", subject) != 1 {
		t.Fatal("caregiver changes not audited once each")
	}
	var leaked int
	if err := st.DB().QueryRow(`SELECT COUNT(1) FROM access_audit WHERE instr(detail || subject_id, ?) > 0 OR instr(detail, ?) > 0`, token, secPass).Scan(&leaked); err != nil || leaked != 0 {
		t.Fatalf("audit holds a secret: %d %v", leaked, err)
	}
}

func TestWholeDatabaseRoutesNeedStaffRole(t *testing.T) {
	srv, st := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	care := createAndLogin(t, srv, admin, "sec-care", "care-pass-1", "caregiver")
	doctor := createAndLogin(t, srv, admin, "sec-doc", "Doctor-pass-1", "caregiver")
	if _, err := st.DB().Exec(`UPDATE account_roles SET role = 'doctor' WHERE account_kind = 'console' AND account_id = (SELECT id FROM users WHERE username = 'sec-doc')`); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{
		"/api/v1/dashboard/events", "/api/v1/dashboard/devices", "/api/v1/dashboard/conflicts", "/api/v1/dashboard/series?type=blood_pressure",
		"/api/v1/exports/events.csv", "/api/v1/exports/events.json", "/api/v1/exports/reconciliation.json", "/api/v1/ground-truth",
	} {
		want(t, do(t, srv, http.MethodGet, path, nil, doctor), http.StatusForbidden, `"forbidden"`)
		for _, token := range []string{admin, care} {
			res := do(t, srv, http.MethodGet, path, nil, token)
			want(t, res, http.StatusOK, "")
			if res.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("%s may be cached", path)
			}
		}
	}
	want(t, do(t, srv, http.MethodPost, "/api/v1/ground-truth", map[string]string{}, doctor), http.StatusForbidden, `"forbidden"`)
	// That account may not register collectors either.
	want(t, register(t, srv, "sec-doc-dev", "", doctor), http.StatusUnauthorized, "")
	if denied := do(t, srv, http.MethodGet, "/api/v1/auth/me", nil, ""); denied.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("error answers may be cached")
	}
}

func TestPasswordGuessesAreThrottled(t *testing.T) {
	srv, st := testServer(t)
	user := newPerson(t, srv, "sec.brute", "patient")
	path := "/api/v1/auth/login"
	remote := nextAddress()
	for i := range 8 {
		want(t, doFrom(t, srv, http.MethodPost, path, map[string]string{"email": user.email, "password": fmt.Sprintf("wrong-%d", i)}, "", remote), http.StatusUnauthorized, "invalid credentials")
	}
	right := map[string]string{"email": user.email, "password": secPass}
	// The counters are in the database, so a restart does not reset them.
	for _, h := range []http.Handler{srv, New(st, time.Minute)} {
		blocked := doFrom(t, h, http.MethodPost, path, right, "", remote)
		want(t, blocked, http.StatusTooManyRequests, "too many attempts")
		if wait, err := strconv.Atoi(blocked.Header().Get("Retry-After")); err != nil || wait < 1 || wait > 900 {
			t.Fatalf("Retry-After %q", blocked.Header().Get("Retry-After"))
		}
	}
	want(t, doFrom(t, srv, http.MethodPost, path, right, "", nextAddress()), http.StatusOK, "token")
	if _, err := st.DB().Exec(`UPDATE login_attempts SET window_start = window_start - 900000`); err != nil {
		t.Fatal(err)
	}
	want(t, doFrom(t, srv, http.MethodPost, path, right, "", remote), http.StatusOK, "token")
}

func TestSuccessfulSignInsAreNotCounted(t *testing.T) {
	srv, st := testServer(t)
	user := newPerson(t, srv, "sec.often", "patient")
	for range 70 {
		signIn(t, srv, user.email, secPass)
	}
	var failures int
	if err := st.DB().QueryRow(`SELECT COALESCE(SUM(failures), 0) FROM login_attempts`).Scan(&failures); err != nil || failures != 0 {
		t.Fatalf("failures %d %v", failures, err)
	}
}

func TestParallelPasswordGuessesAreCounted(t *testing.T) {
	srv, _ := testServer(t)
	user := newPerson(t, srv, "sec.parallel", "patient")
	remote := nextAddress()
	codes := statusCounts(t, 24, func(i int) *httptest.ResponseRecorder {
		return doFrom(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"email": user.email, "password": fmt.Sprintf("wrong-%d", i)}, "", remote)
	})
	if codes[http.StatusUnauthorized] != 8 || codes[http.StatusTooManyRequests] != 16 {
		t.Fatalf("status counts %v", codes)
	}
}

func TestOtherSignInRoutesAreThrottled(t *testing.T) {
	srv, _ := testServer(t)
	t.Setenv("BYLW_GOOGLE_TEST", "1")
	for path, body := range map[string]map[string]string{
		"/api/v1/admin/login":      {"username": "admin", "password": "wrong-pass"},
		"/api/v1/auth/login":       {"username": "sec-nobody", "password": "wrong-pass"},
		"/api/v1/auth/google/bind": {"username": "patient1", "password": "wrong-pass", "id_token": "test.sec.bind@gmail.com"},
	} {
		remote := nextAddress()
		for range 8 {
			want(t, doFrom(t, srv, http.MethodPost, path, body, "", remote), http.StatusUnauthorized, "invalid credentials")
		}
		want(t, doFrom(t, srv, http.MethodPost, path, body, "", remote), http.StatusTooManyRequests, "too many attempts")
	}

	// One address trying many names runs into the address limit.
	remote := nextAddress()
	limited := 0
	for i := range 65 {
		if doFrom(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": fmt.Sprintf("sec-%d", i), "password": "wrong-pass"}, "", remote).Code == http.StatusTooManyRequests {
			limited++
		}
	}
	if limited != 5 {
		t.Fatalf("limited %d of 65", limited)
	}
}

func TestGuessingFromManyAddressesDoesNotLockOutTheOwner(t *testing.T) {
	srv, _ := testServer(t)
	user := newPerson(t, srv, "sec.locked", "patient")
	path := "/api/v1/auth/login"
	right := map[string]string{"email": user.email, "password": secPass}
	home := nextAddress()
	want(t, doFrom(t, srv, http.MethodPost, path, right, "", home), http.StatusOK, "token")
	for i := range 105 {
		doFrom(t, srv, http.MethodPost, path, map[string]string{"email": user.email, "password": fmt.Sprintf("wrong-%d", i)}, "", nextAddress())
	}
	want(t, doFrom(t, srv, http.MethodPost, path, right, "", nextAddress()), http.StatusTooManyRequests, "too many attempts")
	want(t, doFrom(t, srv, http.MethodPost, path, right, "", home), http.StatusOK, "token")
}

func TestOneIPv6NetworkIsOneCaller(t *testing.T) {
	for in, out := range map[string]string{
		"2001:db8:1:2:3:4:5:6": "2001:db8:1:2::/64", "2001:db8:1:2::9": "2001:db8:1:2::/64",
		"::1": "::/64", "::ffff:192.0.2.7": "192.0.2.7", "192.0.2.7": "192.0.2.7", "local": "local",
	} {
		if got := network(in); got != out {
			t.Errorf("network(%q) = %q, want %q", in, got, out)
		}
	}
	srv, _ := testServer(t)
	limited := 0
	for i := range 25 {
		remote := fmt.Sprintf("[2001:db8:7:7::%x]:1000", i+1)
		if doFrom(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": strconv.Itoa(800000 + i)}, "", remote).Code == http.StatusTooManyRequests {
			limited++
		}
	}
	if limited != 5 {
		t.Fatalf("limited %d of 25", limited)
	}
}

func TestPairingGuessesHaveASharedLimit(t *testing.T) {
	srv, _ := testServer(t)
	limited := 0
	for i := range 205 {
		if doFrom(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": strconv.Itoa(700000 + i)}, "", nextAddress()).Code == http.StatusTooManyRequests {
			limited++
		}
	}
	if limited != 5 {
		t.Fatalf("limited %d of 205", limited)
	}
}

func TestPairingGuessesAreThrottled(t *testing.T) {
	srv, _ := testServer(t)
	remote := nextAddress()
	for i := range 20 {
		want(t, doFrom(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": strconv.Itoa(900000 + i)}, "", remote), http.StatusBadRequest, "pairing code rejected")
	}
	blocked := doFrom(t, srv, http.MethodPost, "/api/v1/devices/pair", map[string]string{"code": "900100"}, "", remote)
	want(t, blocked, http.StatusTooManyRequests, "too many attempts")
	if blocked.Header().Get("Retry-After") == "" {
		t.Fatal("missing Retry-After")
	}
}

func TestSignOutEndsSessions(t *testing.T) {
	srv, _ := testServer(t)
	me := func(token string) int { return do(t, srv, http.MethodGet, "/api/v1/auth/me", nil, token).Code }
	user := newPerson(t, srv, "sec.logout", "patient")
	second, third := signIn(t, srv, user.email, secPass), signIn(t, srv, user.email, secPass)
	want(t, do(t, srv, http.MethodPost, "/api/v1/auth/logout", nil, user.token), http.StatusOK, `{"status":"signed out"}`)
	if me(user.token) != http.StatusUnauthorized || me(second) != http.StatusOK {
		t.Fatal("sign-out must end this session only")
	}
	want(t, do(t, srv, http.MethodPost, "/api/v1/auth/logout", map[string]bool{"all": true}, second), http.StatusOK, "signed out")
	if me(second) != http.StatusUnauthorized || me(third) != http.StatusUnauthorized {
		t.Fatal("all sessions must end")
	}
	staff := login(t, srv, "admin", "admin-pass-1")
	want(t, do(t, srv, http.MethodPost, "/api/v1/auth/logout", map[string]any{}, staff), http.StatusOK, "signed out")
	if me(staff) != http.StatusUnauthorized {
		t.Fatal("console session survived sign-out")
	}
	want(t, do(t, srv, http.MethodPost, "/api/v1/auth/logout", nil, ""), http.StatusOK, "signed out")
}

func TestPasswordResetAndDisableEndSessions(t *testing.T) {
	srv, st := testServer(t)
	me := func(token string) int { return do(t, srv, http.MethodGet, "/api/v1/auth/me", nil, token).Code }
	admin := login(t, srv, "admin", "admin-pass-1")
	user := newPerson(t, srv, "sec.reset", "patient")
	account := fmt.Sprintf("/api/v1/admin/accounts/client/%d", user.id)
	want(t, do(t, srv, http.MethodPut, account, map[string]any{"roles": []string{"patient"}}, admin), http.StatusOK, "")
	if me(user.token) != http.StatusOK {
		t.Fatal("an edit without a password ended the session")
	}
	want(t, do(t, srv, http.MethodPut, account, map[string]any{"roles": []string{"patient"}, "password": "synthetic-pass-2"}, admin), http.StatusOK, "")
	if me(user.token) != http.StatusUnauthorized {
		t.Fatal("session survived a password reset")
	}
	fresh := signIn(t, srv, user.email, "synthetic-pass-2")
	for _, status := range []string{"disabled", "active"} {
		want(t, do(t, srv, http.MethodPost, account+"/status", map[string]string{"status": status}, admin), http.StatusOK, status)
	}
	if me(fresh) != http.StatusUnauthorized {
		t.Fatal("a disabled account's session came back")
	}
	expired := signIn(t, srv, user.email, "synthetic-pass-2")
	if _, err := st.DB().Exec(`UPDATE app_sessions SET expires_at = '2026-01-01T00:00:00Z'`); err != nil {
		t.Fatal(err)
	}
	if me(expired) != http.StatusUnauthorized {
		t.Fatal("expired session accepted")
	}

	// A console account and its linked app record share the password.
	made := do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "console", "username": "sec-linked", "email": "sec.linked@gmail.com", "roles": []string{"caregiver", "patient"}, "password": "Linked-pass-1",
	}, admin)
	want(t, made, http.StatusCreated, "")
	var body struct {
		Account struct {
			ID int64 `json:"id"`
		} `json:"account"`
	}
	decodeBody(t, made, &body)
	console, app := login(t, srv, "sec-linked", "Linked-pass-1"), signIn(t, srv, "sec.linked@gmail.com", "Linked-pass-1")
	want(t, do(t, srv, http.MethodPut, fmt.Sprintf("/api/v1/admin/accounts/console/%d", body.Account.ID), map[string]any{
		"roles": []string{"caregiver", "patient"}, "password": "Linked-pass-2",
	}, admin), http.StatusOK, "")
	if me(console) != http.StatusUnauthorized || me(app) != http.StatusUnauthorized {
		t.Fatal("a linked session survived the reset")
	}
}

func TestPublishedPasswordIsRefusedOutsideDemoMode(t *testing.T) {
	srv, st := testServer(t)
	if err := st.SeedDemoAccounts(t.Context(), oldPassword); err != nil {
		t.Fatal(err)
	}
	t.Setenv("BYLW_GOOGLE_TEST", "1")
	admin := login(t, srv, "admin", "admin-pass-1")
	reset := "password must be reset by an administrator"
	want(t, do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "patient1", "password": oldPassword}, ""), http.StatusForbidden, reset)
	want(t, do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": "admin", "password": oldPassword}, ""), http.StatusForbidden, reset)
	want(t, do(t, srv, http.MethodPost, "/api/v1/auth/google/bind", map[string]string{
		"username": "patient1", "password": oldPassword, "id_token": "test.sec.pub@gmail.com",
	}, ""), http.StatusForbidden, reset)

	choose := "password was published, choose another"
	want(t, do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "console", "username": "sec-pub", "roles": []string{"caregiver"}, "password": oldPassword,
	}, admin), http.StatusBadRequest, choose)
	user := newPerson(t, srv, "sec.pub", "patient")
	want(t, do(t, srv, http.MethodPut, fmt.Sprintf("/api/v1/admin/accounts/client/%d", user.id), map[string]any{
		"roles": []string{"patient"}, "password": oldPassword,
	}, admin), http.StatusBadRequest, choose)

	demo := New(st, time.Minute, WithDemoMode(true))
	want(t, do(t, demo, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "patient1", "password": oldPassword}, ""), http.StatusOK, "token")
}
