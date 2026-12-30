package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/schema"
)

func TestAdminUsersLoadAndGoogleSecretMask(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	created := registerAccount(t, srv, "ada.monitor@gmail.com", "patient-pass", "patient", "Ada", "203.0.113.90:1")
	if created.Code != http.StatusCreated {
		t.Fatalf("register %d %s", created.Code, created.Body.String())
	}
	list := do(t, srv, http.MethodGet, "/api/v1/admin/users?email=ADA&role=patient", nil, admin)
	if list.Code != http.StatusOK || !strings.Contains(list.Body.String(), "ada.monitor@gmail.com") {
		t.Fatalf("users %d %s", list.Code, list.Body.String())
	}
	secret := "super-secret-value"
	saved := do(t, srv, http.MethodPut, "/api/v1/admin/settings/google-oauth", map[string]any{
		"google_login_enabled": true, "google_web_client_id": "web-id",
		"google_android_client_id": "android-id", "google_ios_client_id": "ios-id",
		"google_redirect_uri": "https://example.test/oauth", "google_client_secret": secret,
	}, admin)
	if saved.Code != http.StatusOK || strings.Contains(saved.Body.String(), secret) || !strings.Contains(saved.Body.String(), `"has_client_secret":true`) {
		t.Fatalf("save secret %d %s", saved.Code, saved.Body.String())
	}
	kept := do(t, srv, http.MethodPut, "/api/v1/admin/settings/google-oauth", map[string]any{
		"google_login_enabled": true, "google_web_client_id": "web-id", "google_client_secret": "  ",
	}, admin)
	if kept.Code != http.StatusOK || strings.Contains(kept.Body.String(), secret) || !strings.Contains(kept.Body.String(), "alue") {
		t.Fatalf("keep secret %d %s", kept.Code, kept.Body.String())
	}
	anon := do(t, srv, http.MethodGet, "/api/v1/admin/settings/google-oauth", nil, "")
	if anon.Code != http.StatusUnauthorized {
		t.Fatalf("anon settings %d", anon.Code)
	}
	pub := do(t, srv, http.MethodGet, "/api/v1/auth/google/config", nil, "")
	if pub.Code != http.StatusOK || strings.Contains(pub.Body.String(), secret) || strings.Contains(pub.Body.String(), "https://example.test/oauth") || !strings.Contains(pub.Body.String(), `"enabled":true`) || !strings.Contains(pub.Body.String(), "web-id") {
		t.Fatalf("public config %d %s", pub.Code, pub.Body.String())
	}
	page := do(t, srv, http.MethodGet, "/", nil, "")
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), "settings.googleTitle") || !strings.Contains(page.Body.String(), "users.schemaMissing") {
		t.Fatal("admin page missing google or schema copy")
	}
}

func TestDoctorMetricsCaregiverAndIdempotentIntake(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	if registerAccount(t, srv, "doc.mon@gmail.com", "doctor-pass-1", "doctor", "Dr Ada", "203.0.113.91:1").Code != http.StatusCreated {
		t.Fatal("doctor")
	}
	if registerAccount(t, srv, "pat.mon@gmail.com", "patient-pass", "patient", "Pat", "203.0.113.92:1").Code != http.StatusCreated {
		t.Fatal("patient")
	}
	if registerAccount(t, srv, "care.mon@gmail.com", "care-pass-1", "caregiver", "Care", "203.0.113.93:1").Code != http.StatusCreated {
		t.Fatal("caregiver")
	}
	docToken := accountToken(t, srv, "doc.mon@gmail.com", "doctor-pass-1")
	patToken := accountToken(t, srv, "pat.mon@gmail.com", "patient-pass")
	careToken := accountToken(t, srv, "care.mon@gmail.com", "care-pass-1")
	docID := accountID(t, srv, docToken)
	patID := accountID(t, srv, patToken)
	careID := accountID(t, srv, careToken)

	cred := do(t, srv, http.MethodPost, "/api/v1/doctor/credentials", map[string]string{
		"license_number": "LIC-M", "license_file_name": "lic.png", "license_mime_type": "image/png",
		"license_data_base64": "cG5n",
	}, docToken)
	if cred.Code != http.StatusOK {
		t.Fatalf("credential %d %s", cred.Code, cred.Body.String())
	}
	denied := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/doctor/patients/%d/metrics", patID), nil, docToken)
	if denied.Code != http.StatusForbidden {
		t.Fatalf("unapproved metrics %d %s", denied.Code, denied.Body.String())
	}
	review := do(t, srv, http.MethodPost, fmt.Sprintf("/api/v1/admin/doctors/%d/review", docID), map[string]string{"decision": "approved"}, admin)
	if review.Code != http.StatusOK {
		t.Fatalf("review %d %s", review.Code, review.Body.String())
	}
	still := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/doctor/patients/%d/metrics", patID), nil, docToken)
	if still.Code != http.StatusForbidden {
		t.Fatalf("unlinked metrics %d %s", still.Code, still.Body.String())
	}
	if do(t, srv, http.MethodPost, "/api/v1/patient/select-doctor", map[string]int64{"doctor_user_id": docID}, patToken).Code != http.StatusOK {
		t.Fatal("select")
	}
	deviceToken := createDevice(t, srv, admin, "ring-mon", "ring")
	wall := "2026-12-05T08:15:09Z"
	event, err := schema.Prepare(schema.Event{
		EventID: "evt-mon", DeviceID: "ring-mon", SessionID: "sess-mon",
		SensorAddress: "AA-BB-CC-DD-EE-09", SensorKind: schema.KindBloodPressure, SensorModel: "Yuwell YE680B",
		MeasurementType: schema.TypeBloodPressure, Unit: "mmHg", MonotonicUS: 1000,
		WallTimeUTC: &wall, ClockState: schema.ClockNTPSynced, OperatingState: schema.OpNominal,
		Values: map[string]any{"systolic": 180.0, "diastolic": 110.0, "pulse": 72.0},
	})
	if err != nil {
		t.Fatal(err)
	}
	hash, _, err := schema.PayloadHash(event)
	if err != nil {
		t.Fatal(err)
	}
	stored := do(t, srv, http.MethodPost, "/api/v1/devices/ring-mon/events", eventBody(event, hash), deviceToken)
	if stored.Code != http.StatusCreated && stored.Code != http.StatusOK {
		t.Fatalf("ingest %d %s", stored.Code, stored.Body.String())
	}
	if do(t, srv, http.MethodPost, "/api/v1/patient/devices/ring-mon/bind", map[string]string{"device_token": deviceToken}, patToken).Code != http.StatusOK {
		t.Fatal("bind")
	}
	metrics := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/doctor/patients/%d/metrics?type=blood_pressure", patID), nil, docToken)
	if metrics.Code != http.StatusOK || !strings.Contains(metrics.Body.String(), `"out_of_range":true`) {
		t.Fatalf("metrics %d %s", metrics.Code, metrics.Body.String())
	}
	rx := do(t, srv, http.MethodPost, "/api/v1/doctor/prescriptions", map[string]any{
		"patient_user_id": patID, "medication_name": "Aspirin", "dosage": "100 mg", "frequency": "daily",
		"duration_days": 7, "reference_event_id": "evt-mon", "reference_note": "blood_pressure",
	}, docToken)
	if rx.Code != http.StatusCreated {
		t.Fatalf("rx %d %s", rx.Code, rx.Body.String())
	}
	var created map[string]any
	decodeBody(t, rx, &created)
	rxID := int64(created["prescription"].(map[string]any)["id"].(float64))

	linked := do(t, srv, http.MethodPost, "/api/v1/patient/caregivers", map[string]string{"email": "care.mon@gmail.com"}, patToken)
	if linked.Code != http.StatusOK {
		t.Fatalf("link %d %s", linked.Code, linked.Body.String())
	}
	mine := do(t, srv, http.MethodGet, "/api/v1/patient/caregivers", nil, patToken)
	if mine.Code != http.StatusOK || !strings.Contains(mine.Body.String(), "care.mon@gmail.com") {
		t.Fatalf("caregivers %d %s", mine.Code, mine.Body.String())
	}
	patients := do(t, srv, http.MethodGet, "/api/v1/caregiver/patients", nil, careToken)
	if patients.Code != http.StatusOK || !strings.Contains(patients.Body.String(), "pat.mon@gmail.com") {
		t.Fatalf("patients %d %s", patients.Code, patients.Body.String())
	}
	stranger := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/caregiver/prescriptions?patient_user_id=%d", docID), nil, careToken)
	if stranger.Code != http.StatusForbidden {
		t.Fatalf("stranger rx %d", stranger.Code)
	}
	seen := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/caregiver/prescriptions?patient_user_id=%d", patID), nil, careToken)
	if seen.Code != http.StatusOK || !strings.Contains(seen.Body.String(), "Aspirin") {
		t.Fatalf("care rx %d %s", seen.Code, seen.Body.String())
	}
	slot := "2026-12-05T08:00:00Z"
	var wg sync.WaitGroup
	codes := make([]int, 8)
	ids := make([]int64, 8)
	bodies := make([]string, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			token := patToken
			if i%2 == 1 {
				token = careToken
			}
			res := postIntake(srv, fmt.Sprintf("/api/v1/prescriptions/%d/intake", rxID), map[string]string{
				"scheduled_time": slot, "status": "taken", "note": "on time",
			}, token)
			codes[i] = res.Code
			bodies[i] = res.Body.String()
			var payload map[string]any
			_ = json.Unmarshal(res.Body.Bytes(), &payload)
			if intake, ok := payload["intake"].(map[string]any); ok {
				if id, ok := intake["id"].(float64); ok {
					ids[i] = int64(id)
				}
			}
		}(i)
	}
	wg.Wait()
	for i, code := range codes {
		if code != http.StatusOK || ids[i] == 0 || ids[i] != ids[0] {
			t.Fatalf("intake %d code %d id %d body %s", i, code, ids[i], bodies[i])
		}
	}
	// A day in UTC starts at 08:00 in Manila. The time asked for decides, not the date.
	care := fmt.Sprintf("/api/v1/caregiver/prescriptions?patient_user_id=%d", patID)
	for _, c := range []struct {
		path, token string
		status, n   int
	}{
		{"/api/v1/patient/prescriptions", patToken, 200, 0}, // released apps still get the UTC day
		{"/api/v1/patient/prescriptions?since=2026-12-05T08:00:00Z", patToken, 200, 1},
		{"/api/v1/patient/prescriptions?since=2026-12-05T16:00:00%2B08:00", patToken, 200, 1},
		{"/api/v1/patient/prescriptions?since=2026-12-05T08:01:00Z", patToken, 200, 0},
		{"/api/v1/patient/prescriptions?since=yesterday", patToken, 400, 0},
		{care + "&since=2026-12-05T08:00:00Z", careToken, 200, 1},
		{care + "&since=yesterday", careToken, 400, 0},
	} {
		res := do(t, srv, http.MethodGet, c.path, nil, c.token)
		if got := strings.Count(res.Body.String(), `"scheduled_time"`); res.Code != c.status || got != c.n {
			t.Fatalf("%s: %d with %d doses, want %d with %d", c.path, res.Code, got, c.status, c.n)
		}
	}
	if bad := postIntake(srv, fmt.Sprintf("/api/v1/prescriptions/%d/intake", rxID), map[string]string{"scheduled_time": "this morning"}, patToken); bad.Code != http.StatusBadRequest {
		t.Fatalf("bad time %d", bad.Code)
	}
	take := func(at string) (int, int64) {
		res := postIntake(srv, fmt.Sprintf("/api/v1/prescriptions/%d/intake", rxID), map[string]string{"scheduled_time": at}, patToken)
		var payload struct {
			Intake struct {
				ID int64 `json:"id"`
			} `json:"intake"`
		}
		_ = json.Unmarshal(res.Body.Bytes(), &payload)
		return res.Code, payload.Intake.ID
	}
	for _, same := range []string{"2026-12-05T16:00:00+08:00", "2026-12-05T08:00:41Z"} {
		if code, id := take(same); code != http.StatusOK || id != ids[0] {
			t.Fatalf("%s: %d, dose %d instead of %d", same, code, id, ids[0])
		}
	}
	if code, id := take("2026-12-05T20:00:00Z"); code != http.StatusOK || id == ids[0] {
		t.Fatalf("a second dose on the same day: %d, dose %d", code, id)
	}
	if code, _ := take(time.Now().Add(25 * time.Hour).UTC().Format(time.RFC3339)); code != http.StatusBadRequest {
		t.Fatalf("a dose a day ahead: %d", code)
	}
	log := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/doctor/prescriptions/%d/intakes", rxID), nil, docToken)
	if log.Code != http.StatusOK || !strings.Contains(log.Body.String(), `"taken"`) {
		t.Fatalf("intakes %d %s", log.Code, log.Body.String())
	}
	if do(t, srv, http.MethodDelete, fmt.Sprintf("/api/v1/patient/caregivers/%d", careID), nil, patToken).Code != http.StatusOK {
		t.Fatal("unlink")
	}
}

func postIntake(h http.Handler, path string, body any, token string) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	_ = json.NewEncoder(&buf).Encode(body)
	req := httptest.NewRequest(http.MethodPost, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	return res
}
