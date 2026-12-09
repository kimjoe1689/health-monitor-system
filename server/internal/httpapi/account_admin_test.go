package httpapi

import (
	"net/http"
	"strconv"
	"strings"
	"testing"
)

func TestAdminCanManageConsoleAndClientAccounts(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	created := registerAccount(t, srv, "multi.role@gmail.com", "patient-pass", "patient", "Pat", "203.0.113.77:1")
	if created.Code != http.StatusCreated {
		t.Fatal(created.Body.String())
	}
	list := do(t, srv, http.MethodGet, "/api/v1/admin/users?role=admin", nil, admin)
	if list.Code != http.StatusOK || !strings.Contains(list.Body.String(), `"kind":"console"`) || !strings.Contains(list.Body.String(), `"username":"admin"`) {
		t.Fatalf("admins %d %s", list.Code, list.Body.String())
	}
	var page struct {
		Users []struct {
			Kind  string `json:"kind"`
			ID    int64  `json:"id"`
			Email string `json:"email"`
		} `json:"users"`
	}
	all := do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, admin)
	decodeBody(t, all, &page)
	var consoleID, clientID int64
	for _, user := range page.Users {
		if user.Kind == "console" && consoleID == 0 {
			consoleID = user.ID
		}
		if user.Email == "multi.role@gmail.com" {
			clientID = user.ID
		}
	}
	if consoleID == 0 || clientID == 0 {
		t.Fatalf("ids console %d client %d", consoleID, clientID)
	}
	bound := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/console/"+strconv.FormatInt(consoleID, 10), map[string]any{
		"email": "admin.bind@gmail.com", "roles": []string{"admin", "caregiver"}, "password": "Admin-pass-99",
	}, admin)
	if bound.Code != http.StatusOK || !strings.Contains(bound.Body.String(), "admin.bind@gmail.com") || !strings.Contains(bound.Body.String(), "caregiver") {
		t.Fatalf("bind %d %s", bound.Code, bound.Body.String())
	}
	relogin := do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": "admin", "password": "Admin-pass-99"}, "")
	if relogin.Code != http.StatusOK {
		t.Fatalf("new password %d %s", relogin.Code, relogin.Body.String())
	}
	admin = func() string {
		var body map[string]any
		decodeBody(t, relogin, &body)
		return body["token"].(string)
	}()
	cleared := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/console/"+strconv.FormatInt(consoleID, 10), map[string]any{
		"email": "", "roles": []string{"admin"},
	}, admin)
	if cleared.Code != http.StatusOK || strings.Contains(cleared.Body.String(), "admin.bind@gmail.com") {
		t.Fatalf("unbind %d %s", cleared.Code, cleared.Body.String())
	}
	multi := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/client/"+strconv.FormatInt(clientID, 10), map[string]any{
		"roles": []string{"patient", "caregiver"},
	}, admin)
	if multi.Code != http.StatusOK || !strings.Contains(multi.Body.String(), "patient") || !strings.Contains(multi.Body.String(), "caregiver") {
		t.Fatalf("roles %d %s", multi.Code, multi.Body.String())
	}
	token := accountToken(t, srv, "multi.role@gmail.com", "patient-pass")
	if do(t, srv, http.MethodGet, "/api/v1/patient/prescriptions", nil, token).Code != http.StatusOK {
		t.Fatal("patient role missing")
	}
	if do(t, srv, http.MethodGet, "/api/v1/caregiver/patients", nil, token).Code != http.StatusOK {
		t.Fatal("caregiver role missing")
	}
	last := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/console/"+strconv.FormatInt(consoleID, 10), map[string]any{
		"roles": []string{"caregiver"},
	}, admin)
	if last.Code != http.StatusConflict {
		t.Fatalf("last admin %d %s", last.Code, last.Body.String())
	}
	pageHTML := do(t, srv, http.MethodGet, "/", nil, "")
	if !strings.Contains(pageHTML.Body.String(), "login.showPassword") || !strings.Contains(pageHTML.Body.String(), "users.generate") {
		t.Fatal("admin page missing password controls")
	}
}
