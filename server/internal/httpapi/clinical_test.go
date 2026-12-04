package httpapi

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

func TestDoctorReviewAndPrescriptionFlow(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	care := createAndLogin(t, srv, admin, "care", "care-pass-1", "caregiver")
	doctor := registerAccount(t, srv, "doc.rx@gmail.com", "doctor-pass-1", "doctor", "Dr Ada", "203.0.113.40:1")
	if doctor.Code != http.StatusCreated {
		t.Fatalf("doctor %d %s", doctor.Code, doctor.Body.String())
	}
	patient := registerAccount(t, srv, "pat.rx@gmail.com", "patient-pass", "patient", "Pat", "203.0.113.41:1")
	if patient.Code != http.StatusCreated {
		t.Fatalf("patient %d %s", patient.Code, patient.Body.String())
	}
	docToken := accountToken(t, srv, "doc.rx@gmail.com", "doctor-pass-1")
	patToken := accountToken(t, srv, "pat.rx@gmail.com", "patient-pass")
	docID := accountID(t, srv, docToken)

	bad := do(t, srv, http.MethodPost, "/api/v1/doctor/credentials", map[string]string{
		"license_number": "LIC-1", "license_file_name": "a.txt", "license_mime_type": "text/plain", "license_data_base64": base64.StdEncoding.EncodeToString([]byte("no")),
	}, docToken)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("mime %d %s", bad.Code, bad.Body.String())
	}
	huge := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte("a"), (2<<20)+1))
	over := do(t, srv, http.MethodPost, "/api/v1/doctor/credentials", map[string]string{
		"license_number": "LIC-1", "license_file_name": "a.png", "license_mime_type": "image/png", "license_data_base64": huge,
	}, docToken)
	if over.Code != http.StatusBadRequest {
		t.Fatalf("size %d %s", over.Code, over.Body.String())
	}
	okCred := do(t, srv, http.MethodPost, "/api/v1/doctor/credentials", map[string]string{
		"license_number": "LIC-1", "license_file_name": "lic.png", "license_mime_type": "image/png",
		"license_data_base64": base64.StdEncoding.EncodeToString([]byte("png")),
	}, docToken)
	if okCred.Code != http.StatusOK || !bytes.Contains(okCred.Body.Bytes(), []byte(`"pending"`)) || bytes.Contains(okCred.Body.Bytes(), []byte("password_hash")) {
		t.Fatalf("credential %d %s", okCred.Code, okCred.Body.String())
	}
	profile := do(t, srv, http.MethodPut, "/api/v1/doctor/profile", map[string]any{
		"specialty": "cardiology", "hospital": "City Hospital", "years_experience": 12, "bio": "Heart clinic",
	}, docToken)
	if profile.Code != http.StatusOK || !bytes.Contains(profile.Body.Bytes(), []byte("cardiology")) {
		t.Fatalf("profile %d %s", profile.Code, profile.Body.String())
	}

	if do(t, srv, http.MethodGet, "/api/v1/admin/doctors?status=pending", nil, "").Code != http.StatusUnauthorized {
		t.Fatal("anon review list")
	}
	if do(t, srv, http.MethodPost, "/api/v1/admin/doctors/1/review", map[string]string{"decision": "approved"}, care).Code != http.StatusForbidden {
		t.Fatal("caregiver review")
	}
	early := do(t, srv, http.MethodPost, "/api/v1/patient/select-doctor", map[string]int64{"doctor_user_id": docID}, patToken)
	if early.Code != http.StatusForbidden {
		t.Fatalf("select pending %d %s", early.Code, early.Body.String())
	}
	deniedRx := do(t, srv, http.MethodPost, "/api/v1/doctor/prescriptions", map[string]any{
		"patient_user_id": docID, "medication_name": "Aspirin", "dosage": "100 mg", "frequency": "daily", "duration_days": 7,
	}, docToken)
	if deniedRx.Code != http.StatusForbidden {
		t.Fatalf("rx before approval %d %s", deniedRx.Code, deniedRx.Body.String())
	}

	review := do(t, srv, http.MethodPost, fmt.Sprintf("/api/v1/admin/doctors/%d/review", docID), map[string]string{"decision": "approved", "review_note": "ok"}, admin)
	if review.Code != http.StatusOK || !bytes.Contains(review.Body.Bytes(), []byte(`"approved"`)) {
		t.Fatalf("review %d %s", review.Code, review.Body.String())
	}
	again := do(t, srv, http.MethodPost, fmt.Sprintf("/api/v1/admin/doctors/%d/review", docID), map[string]string{"decision": "approved", "review_note": "ok"}, admin)
	if again.Code != http.StatusOK {
		t.Fatalf("repeat review %d %s", again.Code, again.Body.String())
	}
	file := do(t, srv, http.MethodGet, fmt.Sprintf("/api/v1/admin/doctors/%d/credential", docID), nil, admin)
	if file.Code != http.StatusOK || !bytes.Contains(file.Body.Bytes(), []byte("image/png")) {
		t.Fatalf("file %d %s", file.Code, file.Body.String())
	}

	picked := do(t, srv, http.MethodPost, "/api/v1/patient/select-doctor", map[string]int64{"doctor_user_id": docID}, patToken)
	if picked.Code != http.StatusOK || !bytes.Contains(picked.Body.Bytes(), []byte("cardiology")) || bytes.Contains(picked.Body.Bytes(), []byte("license_data")) {
		t.Fatalf("select %d %s", picked.Code, picked.Body.String())
	}
	other := registerAccount(t, srv, "other.rx@gmail.com", "patient-pass", "patient", "Other", "203.0.113.42:1")
	if other.Code != http.StatusCreated {
		t.Fatal(other.Body.String())
	}
	otherToken := accountToken(t, srv, "other.rx@gmail.com", "patient-pass")
	otherID := accountID(t, srv, otherToken)
	unlinked := do(t, srv, http.MethodPost, "/api/v1/doctor/prescriptions", map[string]any{
		"patient_user_id": otherID, "medication_name": "Aspirin", "dosage": "100 mg", "frequency": "daily", "duration_days": 7,
	}, docToken)
	if unlinked.Code != http.StatusForbidden {
		t.Fatalf("unlinked %d %s", unlinked.Code, unlinked.Body.String())
	}
	patID := accountID(t, srv, patToken)
	rx := do(t, srv, http.MethodPost, "/api/v1/doctor/prescriptions", map[string]any{
		"patient_user_id": patID, "medication_name": "Aspirin", "dosage": "100 mg", "frequency": "twice daily", "duration_days": 7, "instructions": "after food",
	}, docToken)
	if rx.Code != http.StatusCreated {
		t.Fatalf("rx %d %s", rx.Code, rx.Body.String())
	}
	mine := do(t, srv, http.MethodGet, "/api/v1/patient/prescriptions", nil, patToken)
	if mine.Code != http.StatusOK || !bytes.Contains(mine.Body.Bytes(), []byte("Aspirin")) || !bytes.Contains(mine.Body.Bytes(), []byte("Dr Ada")) {
		t.Fatalf("patient rx %d %s", mine.Code, mine.Body.String())
	}
	page := do(t, srv, http.MethodGet, "/", nil, "")
	if page.Code != http.StatusOK || !bytes.Contains(page.Body.Bytes(), []byte("nav.doctors")) {
		t.Fatal("admin page missing doctor review label")
	}
}

func TestConcurrentDoctorReviewAndSelection(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	_ = registerAccount(t, srv, "race.doc@gmail.com", "doctor-pass-1", "doctor", "Race Doc", "203.0.113.50:1")
	docToken := accountToken(t, srv, "race.doc@gmail.com", "doctor-pass-1")
	docID := accountID(t, srv, docToken)
	_ = do(t, srv, http.MethodPost, "/api/v1/doctor/credentials", map[string]string{
		"license_number": "LIC-9", "license_file_name": "lic.png", "license_mime_type": "image/png",
		"license_data_base64": base64.StdEncoding.EncodeToString([]byte("png")),
	}, docToken)
	var wg sync.WaitGroup
	codes := make([]int, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			body := bytes.NewBufferString(`{"decision":"approved","review_note":"ok"}`)
			req := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/admin/doctors/%d/review", docID), body)
			req.Header.Set("Authorization", "Bearer "+admin)
			req.Header.Set("Content-Type", "application/json")
			res := httptest.NewRecorder()
			srv.ServeHTTP(res, req)
			codes[i] = res.Code
		}(i)
	}
	wg.Wait()
	for _, code := range codes {
		if code != http.StatusOK {
			t.Fatalf("review codes %v", codes)
		}
	}
	_ = registerAccount(t, srv, "race.pat@gmail.com", "patient-pass", "patient", "Race Pat", "203.0.113.51:1")
	pat := accountToken(t, srv, "race.pat@gmail.com", "patient-pass")
	selectCodes := make([]int, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			body := bytes.NewBufferString(fmt.Sprintf(`{"doctor_user_id":%d}`, docID))
			req := httptest.NewRequest(http.MethodPost, "/api/v1/patient/select-doctor", body)
			req.Header.Set("Authorization", "Bearer "+pat)
			req.Header.Set("Content-Type", "application/json")
			res := httptest.NewRecorder()
			srv.ServeHTTP(res, req)
			selectCodes[i] = res.Code
		}(i)
	}
	wg.Wait()
	for _, code := range selectCodes {
		if code != http.StatusOK {
			t.Fatalf("select codes %v", selectCodes)
		}
	}
}

func accountToken(t *testing.T, h http.Handler, email, password string) string {
	t.Helper()
	res := do(t, h, http.MethodPost, "/api/v1/auth/login", map[string]string{"email": email, "password": password}, "")
	if res.Code != http.StatusOK {
		t.Fatalf("account login %d %s", res.Code, res.Body.String())
	}
	var body map[string]any
	decodeBody(t, res, &body)
	return body["token"].(string)
}

func accountID(t *testing.T, h http.Handler, token string) int64 {
	t.Helper()
	res := do(t, h, http.MethodGet, "/api/v1/auth/me", nil, token)
	if res.Code != http.StatusOK {
		t.Fatalf("me %d %s", res.Code, res.Body.String())
	}
	var body map[string]any
	decodeBody(t, res, &body)
	return int64(body["id"].(float64))
}
