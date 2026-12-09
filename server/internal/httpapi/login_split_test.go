package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

func TestConsoleAndClientLoginsStaySeparate(t *testing.T) {
	srv, _ := testServer(t)
	console := do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{
		"username": "admin", "password": "admin-pass-1",
	}, "")
	if console.Code != http.StatusOK || !strings.Contains(console.Body.String(), `"audience":"console"`) || strings.Contains(console.Body.String(), "password") {
		t.Fatalf("console %d %s", console.Code, console.Body.String())
	}
	crossed := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "admin", "password": "admin-pass-1",
	}, "")
	if crossed.Code != http.StatusBadRequest || !strings.Contains(crossed.Body.String(), "console sign-in is separate") {
		t.Fatalf("staff on client %d %s", crossed.Code, crossed.Body.String())
	}
	created := registerAccount(t, srv, "split.pat@gmail.com", "patient-pass", "patient", "Pat", "203.0.113.70:1")
	if created.Code != http.StatusCreated {
		t.Fatal(created.Body.String())
	}
	client := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"email": "split.pat@gmail.com", "password": "patient-pass",
	}, "")
	if client.Code != http.StatusOK || !strings.Contains(client.Body.String(), `"audience":"client"`) || strings.Contains(client.Body.String(), "password_hash") {
		t.Fatalf("client %d %s", client.Code, client.Body.String())
	}
	onConsole := do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{
		"email": "split.pat@gmail.com", "password": "patient-pass",
	}, "")
	if onConsole.Code != http.StatusBadRequest || !strings.Contains(onConsole.Body.String(), "client sign-in is separate") {
		t.Fatalf("client on console %d %s", onConsole.Code, onConsole.Body.String())
	}
	var session map[string]any
	decodeBody(t, client, &session)
	token, _ := session["token"].(string)
	adminUsers := do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, token)
	if adminUsers.Code != http.StatusUnauthorized {
		t.Fatalf("client token on console %d %s", adminUsers.Code, adminUsers.Body.String())
	}
	staff := login(t, srv, "admin", "admin-pass-1")
	rx := do(t, srv, http.MethodGet, "/api/v1/patient/prescriptions", nil, staff)
	if rx.Code != http.StatusUnauthorized {
		t.Fatalf("console token on client %d %s", rx.Code, rx.Body.String())
	}
}
