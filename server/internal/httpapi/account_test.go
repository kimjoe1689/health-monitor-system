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
)

func TestGoogleAccountRegisterLoginAndAdminSearch(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	care := createAndLogin(t, srv, admin, "care", "care-pass-1", "caregiver")

	badRole := registerAccount(t, srv, "ada@gmail.com", "patient-pass", "admin", "Ada", "203.0.113.1:1")
	if badRole.Code != http.StatusBadRequest {
		t.Fatalf("admin role %d %s", badRole.Code, badRole.Body.String())
	}
	badMail := registerAccount(t, srv, "ada@example.com", "patient-pass", "patient", "Ada", "203.0.113.1:2")
	if badMail.Code != http.StatusForbidden {
		t.Fatalf("mail %d %s", badMail.Code, badMail.Body.String())
	}
	created := registerAccount(t, srv, "  Ada@Gmail.com ", "patient-pass", "patient", "Ada Lovelace", "203.0.113.1:3")
	if created.Code != http.StatusCreated || bytes.Contains(created.Body.Bytes(), []byte("password_hash")) {
		t.Fatalf("create %d %s", created.Code, created.Body.String())
	}
	again := registerAccount(t, srv, "ada@gmail.com", "patient-pass", "doctor", "Ada", "203.0.113.2:1")
	if again.Code != http.StatusConflict {
		t.Fatalf("duplicate %d %s", again.Code, again.Body.String())
	}

	loginRes := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"email": "ADA@gmail.com", "password": "patient-pass",
	}, "")
	if loginRes.Code != http.StatusOK || !bytes.Contains(loginRes.Body.Bytes(), []byte(`"role":"patient"`)) {
		t.Fatalf("login %d %s", loginRes.Code, loginRes.Body.String())
	}
	var session map[string]any
	decodeBody(t, loginRes, &session)
	token, _ := session["token"].(string)
	me := do(t, srv, http.MethodGet, "/api/v1/auth/me", nil, token)
	if me.Code != http.StatusOK || !bytes.Contains(me.Body.Bytes(), []byte("ada@gmail.com")) || bytes.Contains(me.Body.Bytes(), []byte("password")) {
		t.Fatalf("me %d %s", me.Code, me.Body.String())
	}

	doctor := registerAccount(t, srv, "doc@googlemail.com", "doctor-pass-1", "doctor", "Doc", "203.0.113.3:1")
	if doctor.Code != http.StatusCreated {
		t.Fatalf("doctor %d %s", doctor.Code, doctor.Body.String())
	}

	anon := do(t, srv, http.MethodGet, "/api/v1/admin/users?email=ada", nil, "")
	if anon.Code != http.StatusUnauthorized {
		t.Fatalf("anon %d", anon.Code)
	}
	forbidden := do(t, srv, http.MethodGet, "/api/v1/admin/users?email=ada", nil, care)
	if forbidden.Code != http.StatusForbidden {
		t.Fatalf("care %d %s", forbidden.Code, forbidden.Body.String())
	}
	list := do(t, srv, http.MethodGet, "/api/v1/admin/users?email=ADA&role=patient", nil, admin)
	if list.Code != http.StatusOK || !bytes.Contains(list.Body.Bytes(), []byte("ada@gmail.com")) || bytes.Contains(list.Body.Bytes(), []byte("doc@googlemail.com")) {
		t.Fatalf("search %d %s", list.Code, list.Body.String())
	}
	one := do(t, srv, http.MethodGet, "/api/v1/admin/users/by-email?email=ada@gmail.com", nil, admin)
	if one.Code != http.StatusOK || !bytes.Contains(one.Body.Bytes(), []byte("Ada Lovelace")) {
		t.Fatalf("by email %d %s", one.Code, one.Body.String())
	}
	missing := do(t, srv, http.MethodGet, "/api/v1/admin/users/by-email?email=missing@gmail.com", nil, admin)
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing %d %s", missing.Code, missing.Body.String())
	}

	// Existing staff login is unchanged.
	if login(t, srv, "admin", "admin-pass-1") == "" {
		t.Fatal("admin login broke")
	}
}

func TestConcurrentRegisterIsConflict(t *testing.T) {
	srv, _ := testServer(t)
	const n = 12
	codes := make([]int, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			body := bytes.NewBufferString(`{"id_token":"` + idToken("race@gmail.com") + `","password":"patient-pass","role":"caregiver","display_name":"Race"}`)
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/register", body)
			req.RemoteAddr = fmt.Sprintf("198.51.100.%d:9", i+1)
			req.Header.Set("Content-Type", "application/json")
			res := httptest.NewRecorder()
			srv.ServeHTTP(res, req)
			codes[i] = res.Code
		}(i)
	}
	wg.Wait()
	created, conflict, other := 0, 0, 0
	for _, code := range codes {
		switch code {
		case http.StatusCreated:
			created++
		case http.StatusConflict:
			conflict++
		default:
			other++
		}
	}
	if created != 1 || conflict != n-1 || other != 0 {
		t.Fatalf("created=%d conflict=%d other=%d codes=%v", created, conflict, other, codes)
	}
}

func TestRegisterRateLimit(t *testing.T) {
	srv, _ := testServer(t)
	var limited bool
	for i := 0; i < 6; i++ {
		res := registerAccount(t, srv, fmt.Sprintf("user%d@gmail.com", i), "patient-pass", "patient", "U", "203.0.113.9:1")
		if res.Code == http.StatusTooManyRequests {
			limited = true
			if res.Header().Get("Retry-After") == "" {
				t.Fatal("missing Retry-After")
			}
		}
	}
	if !limited {
		t.Fatal("rate limit did not trip")
	}
}

func registerAccount(t *testing.T, h http.Handler, email, password, role, name, remote string) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(map[string]string{
		"id_token": idToken(strings.TrimSpace(email)), "email": email, "password": password, "role": role, "display_name": name,
	})
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/register", bytes.NewReader(body))
	req.RemoteAddr = remote
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	return res
}
