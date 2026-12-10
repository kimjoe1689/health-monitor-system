package httpapi

import (
	"net/http"
	"strings"
	"testing"

	"github.com/kimjoe1689/health-monitor-system/server/schema"
)

func TestCollectedReadingBelongsToTheChosenAccount(t *testing.T) {
	srv, st := testServer(t)
	if err := st.SeedDemoAccounts(t.Context()); err != nil {
		t.Fatal(err)
	}
	admin := login(t, srv, "admin", "admin-pass-1")
	list := do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, admin)
	var page struct {
		Users []struct {
			Kind     string `json:"kind"`
			ID       int64  `json:"id"`
			Username string `json:"username"`
		} `json:"users"`
	}
	decodeBody(t, list, &page)
	var doctorID int64
	for _, user := range page.Users {
		if user.Username == "doctor1" && user.Kind == "client" {
			doctorID = user.ID
		}
	}
	if doctorID == 0 {
		t.Fatalf("doctor1 missing: %s", list.Body.String())
	}
	deviceToken := createDevice(t, srv, admin, "web-own", "web")
	assigned := do(t, srv, http.MethodPost, "/api/v1/admin/devices/web-own/owner", map[string]any{"kind": "client", "id": doctorID}, admin)
	if assigned.Code != http.StatusOK {
		t.Fatalf("assign %d %s", assigned.Code, assigned.Body.String())
	}
	wall := "2026-12-10T09:00:00Z"
	event, err := schema.Prepare(schema.Event{
		EventID: "evt-own", DeviceID: "web-own", SessionID: "sess-own",
		SensorAddress: "AA-BB-CC-DD-EE-11", SensorKind: schema.KindHeartRate, SensorModel: "Magene H303",
		MeasurementType: schema.TypeHeartRate, Unit: "bpm", MonotonicUS: 1000,
		WallTimeUTC: &wall, ClockState: schema.ClockNTPSynced, OperatingState: schema.OpNominal,
		Values: map[string]any{"bpm": 72.0},
	})
	if err != nil {
		t.Fatal(err)
	}
	hash, _, err := schema.PayloadHash(event)
	if err != nil {
		t.Fatal(err)
	}
	stored := do(t, srv, http.MethodPost, "/api/v1/devices/web-own/events", eventBody(event, hash), deviceToken)
	if stored.Code != http.StatusCreated {
		t.Fatalf("ingest %d %s", stored.Code, stored.Body.String())
	}
	rows := do(t, srv, http.MethodGet, "/api/v1/dashboard/events", nil, admin)
	if rows.Code != http.StatusOK || !strings.Contains(rows.Body.String(), `"owner_username":"doctor1"`) {
		t.Fatalf("records %d %s", rows.Code, rows.Body.String())
	}
	doctor := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "doctor2", "password": "qwe123"}, "")
	if doctor.Code != http.StatusOK {
		t.Fatalf("doctor login %d %s", doctor.Code, doctor.Body.String())
	}
	var session map[string]any
	decodeBody(t, doctor, &session)
	token := session["token"].(string)
	phone := createDevice(t, srv, admin, "phone-own", "phone")
	bound := do(t, srv, http.MethodPost, "/api/v1/patient/devices/phone-own/bind", nil, token)
	if bound.Code != http.StatusOK {
		t.Fatalf("client bind %d %s", bound.Code, bound.Body.String())
	}
	event.EventID = "evt-phone"
	event.DeviceID = "phone-own"
	event, err = schema.Prepare(event)
	if err != nil {
		t.Fatal(err)
	}
	hash, _, err = schema.PayloadHash(event)
	if err != nil {
		t.Fatal(err)
	}
	if do(t, srv, http.MethodPost, "/api/v1/devices/phone-own/events", eventBody(event, hash), phone).Code != http.StatusCreated {
		t.Fatal("phone ingest")
	}
	again := do(t, srv, http.MethodGet, "/api/v1/dashboard/events", nil, admin)
	if !strings.Contains(again.Body.String(), `"owner_username":"doctor2"`) {
		t.Fatalf("client owner missing: %s", again.Body.String())
	}
	t.Setenv("BYLW_GOOGLE_TEST", "1")
	boundGoogle := do(t, srv, http.MethodPost, "/api/v1/auth/google/bind", map[string]string{
		"username": "doctor1", "password": "qwe123", "id_token": "test.doctor.one@gmail.com",
	}, "")
	if boundGoogle.Code != http.StatusOK || !strings.Contains(boundGoogle.Body.String(), "doctor.one@gmail.com") {
		t.Fatalf("bind google %d %s", boundGoogle.Code, boundGoogle.Body.String())
	}
	googleLogin := do(t, srv, http.MethodPost, "/api/v1/auth/google", map[string]string{"id_token": "test.doctor.one@gmail.com"}, "")
	if googleLogin.Code != http.StatusOK || !strings.Contains(googleLogin.Body.String(), `"audience":"client"`) {
		t.Fatalf("google login %d %s", googleLogin.Code, googleLogin.Body.String())
	}
	one := do(t, srv, http.MethodGet, "/api/v1/dashboard/events?owner=doctor1", nil, admin)
	if one.Code != http.StatusOK || !strings.Contains(one.Body.String(), `"owner_username":"doctor1"`) || strings.Contains(one.Body.String(), `"owner_username":"doctor2"`) {
		t.Fatalf("account filter %d %s", one.Code, one.Body.String())
	}
}
