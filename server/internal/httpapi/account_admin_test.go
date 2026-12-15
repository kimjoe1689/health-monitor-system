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
	if !strings.Contains(pageHTML.Body.String(), "login.showPassword") || !strings.Contains(pageHTML.Body.String(), "users.generate") || !strings.Contains(pageHTML.Body.String(), "users.add") || !strings.Contains(pageHTML.Body.String(), "users.actions") || !strings.Contains(pageHTML.Body.String(), "users.edit") || !strings.Contains(pageHTML.Body.String(), "users.disable") || !strings.Contains(pageHTML.Body.String(), `["admin", "doctor", "patient", "caregiver"]`) {
		t.Fatal("admin page missing password controls")
	}
	createdConsole := do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "console", "username": "desk-admin", "roles": []string{"admin", "caregiver"}, "password": "Desk-pass-99",
	}, admin)
	if createdConsole.Code != http.StatusCreated || !strings.Contains(createdConsole.Body.String(), "desk-admin") || !strings.Contains(createdConsole.Body.String(), "caregiver") {
		t.Fatalf("create console %d %s", createdConsole.Code, createdConsole.Body.String())
	}
	if do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": "desk-admin", "password": "Desk-pass-99"}, "").Code != http.StatusOK {
		t.Fatal("created console cannot sign in")
	}
	createdClient := do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "client", "email": "new.multi@gmail.com", "display_name": "New", "roles": []string{"patient", "doctor"}, "password": "Patient-pass-1",
	}, admin)
	if createdClient.Code != http.StatusCreated || !strings.Contains(createdClient.Body.String(), "patient") || !strings.Contains(createdClient.Body.String(), "doctor") {
		t.Fatalf("create client %d %s", createdClient.Code, createdClient.Body.String())
	}
	newToken := accountToken(t, srv, "new.multi@gmail.com", "Patient-pass-1")
	if do(t, srv, http.MethodGet, "/api/v1/patient/prescriptions", nil, newToken).Code != http.StatusOK {
		t.Fatal("new account is not a patient")
	}
	if do(t, srv, http.MethodGet, "/api/v1/doctor/profile", nil, newToken).Code != http.StatusOK {
		t.Fatal("new account is not a doctor")
	}
	if !strings.Contains(createdConsole.Body.String(), `"status":"active"`) || !strings.Contains(createdClient.Body.String(), `"status":"active"`) {
		t.Fatal("new accounts must start enabled")
	}
	var made struct {
		Account struct {
			ID int64 `json:"id"`
		} `json:"account"`
	}
	decodeBody(t, createdConsole, &made)
	disabled := do(t, srv, http.MethodPost, "/api/v1/admin/accounts/console/"+strconv.FormatInt(made.Account.ID, 10)+"/status", map[string]string{"status": "disabled"}, admin)
	if disabled.Code != http.StatusOK || !strings.Contains(disabled.Body.String(), `"status":"disabled"`) {
		t.Fatalf("disable console %d %s", disabled.Code, disabled.Body.String())
	}
	if do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": "desk-admin", "password": "Desk-pass-99"}, "").Code != http.StatusUnauthorized {
		t.Fatal("disabled console account can still sign in")
	}
	if do(t, srv, http.MethodPost, "/api/v1/admin/accounts/console/"+strconv.FormatInt(consoleID, 10)+"/status", map[string]string{"status": "disabled"}, admin).Code != http.StatusConflict {
		t.Fatal("last administrator was disabled")
	}
	enabled := do(t, srv, http.MethodPost, "/api/v1/admin/accounts/console/"+strconv.FormatInt(made.Account.ID, 10)+"/status", map[string]string{"status": "active"}, admin)
	if enabled.Code != http.StatusOK || do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": "desk-admin", "password": "Desk-pass-99"}, "").Code != http.StatusOK {
		t.Fatalf("enable console %d %s", enabled.Code, enabled.Body.String())
	}
	decodeBody(t, createdClient, &made)
	if do(t, srv, http.MethodPost, "/api/v1/admin/accounts/client/"+strconv.FormatInt(made.Account.ID, 10)+"/status", map[string]string{"status": "disabled"}, admin).Code != http.StatusOK {
		t.Fatal("client disable failed")
	}
	if do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"email": "new.multi@gmail.com", "password": "Patient-pass-1"}, "").Code != http.StatusUnauthorized {
		t.Fatal("disabled client can still sign in")
	}
	if do(t, srv, http.MethodGet, "/api/v1/patient/prescriptions", nil, newToken).Code != http.StatusUnauthorized {
		t.Fatal("disabled client session still works")
	}
	roles := []string{"admin", "doctor", "patient", "caregiver"}
	mixed := do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "console", "username": "mix-admin", "email": "mix.admin@gmail.com", "display_name": "Mix",
		"roles": roles, "password": "Mix-pass-99",
	}, admin)
	if mixed.Code != http.StatusCreated {
		t.Fatalf("mixed console %d %s", mixed.Code, mixed.Body.String())
	}
	for _, role := range roles {
		if !strings.Contains(mixed.Body.String(), role) {
			t.Fatalf("mixed console missing %s: %s", role, mixed.Body.String())
		}
	}
	listed := do(t, srv, http.MethodGet, "/api/v1/admin/users?email=mix.admin@gmail.com", nil, admin)
	var found struct {
		Users []struct {
			Kind string `json:"kind"`
		} `json:"users"`
	}
	decodeBody(t, listed, &found)
	if len(found.Users) != 1 || found.Users[0].Kind != "console" {
		t.Fatalf("mixed account listed twice: %+v", found.Users)
	}
	mixToken := login(t, srv, "mix-admin", "Mix-pass-99")
	if do(t, srv, http.MethodGet, "/api/v1/patient/prescriptions", nil, mixToken).Code != http.StatusOK {
		t.Fatal("console account with patient role cannot open prescriptions")
	}
	if do(t, srv, http.MethodGet, "/api/v1/doctor/profile", nil, mixToken).Code != http.StatusOK {
		t.Fatal("console account with doctor role cannot open the profile")
	}
	if do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"email": "mix.admin@gmail.com", "password": "Mix-pass-99"}, "").Code != http.StatusOK {
		t.Fatal("linked Gmail cannot sign in to the app")
	}
	clientAll := do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "client", "email": "all.roles@gmail.com", "display_name": "All",
		"roles": roles, "password": "All-pass-99",
	}, admin)
	if clientAll.Code != http.StatusCreated {
		t.Fatalf("mixed client %d %s", clientAll.Code, clientAll.Body.String())
	}
	consoleAsEmail := do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": "all.roles@gmail.com", "password": "All-pass-99"}, "")
	if consoleAsEmail.Code != http.StatusOK || !strings.Contains(consoleAsEmail.Body.String(), `"audience":"console"`) {
		t.Fatalf("client admin console login %d %s", consoleAsEmail.Code, consoleAsEmail.Body.String())
	}
	var consoleSession map[string]any
	decodeBody(t, consoleAsEmail, &consoleSession)
	if do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, consoleSession["token"].(string)).Code != http.StatusOK {
		t.Fatal("client admin token cannot open user management")
	}
	appToken := accountToken(t, srv, "all.roles@gmail.com", "All-pass-99")
	if do(t, srv, http.MethodGet, "/api/v1/patient/prescriptions", nil, appToken).Code != http.StatusOK || do(t, srv, http.MethodGet, "/api/v1/doctor/profile", nil, appToken).Code != http.StatusOK {
		t.Fatal("client account lost a clinical role")
	}
	rejected := do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "console", "username": "doc-only", "roles": []string{"doctor"}, "password": "Doctor-pass-1",
	}, admin)
	if rejected.Code != http.StatusBadRequest {
		t.Fatalf("clinical console account without email %d %s", rejected.Code, rejected.Body.String())
	}
}

func TestClientProfileIsStored(t *testing.T) {
	srv, _ := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	created := registerAccount(t, srv, "elder.profile@gmail.com", "patient-pass", "patient", "Elder", "203.0.113.77:9")
	if created.Code != http.StatusCreated {
		t.Fatal(created.Body.String())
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
	var clientID int64
	for _, user := range page.Users {
		if user.Email == "elder.profile@gmail.com" {
			clientID = user.ID
		}
	}
	if clientID == 0 {
		t.Fatal("profile account missing")
	}
	saved := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/client/"+strconv.FormatInt(clientID, 10), map[string]any{
		"roles": []string{"patient"}, "age_years": 72, "sex": "female",
	}, admin)
	if saved.Code != http.StatusOK || !strings.Contains(saved.Body.String(), `"age_years":72`) || !strings.Contains(saved.Body.String(), `"sex":"female"`) {
		t.Fatalf("save profile %d %s", saved.Code, saved.Body.String())
	}
	again := do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, admin)
	if again.Code != http.StatusOK || !strings.Contains(again.Body.String(), `"age_years":72`) {
		t.Fatalf("list profile %d %s", again.Code, again.Body.String())
	}
}

func TestUnboundDemoAccountSavesProfile(t *testing.T) {
	srv, st := testServer(t)
	if err := st.SeedDemoAccounts(t.Context()); err != nil {
		t.Fatal(err)
	}
	admin := login(t, srv, "admin", "admin-pass-1")
	var page struct {
		Users []struct {
			Kind     string   `json:"kind"`
			ID       int64    `json:"id"`
			Username string   `json:"username"`
			Email    string   `json:"email"`
			Roles    []string `json:"roles"`
		} `json:"users"`
	}
	decodeBody(t, do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, admin), &page)
	var id int64
	var roles []string
	for _, user := range page.Users {
		if user.Kind == "client" && user.Username == "patient2" {
			id, roles = user.ID, user.Roles
			if user.Email != "" {
				t.Fatalf("list shows the unbound placeholder %q", user.Email)
			}
		}
	}
	if id == 0 {
		t.Fatal("patient2 missing")
	}
	path := "/api/v1/admin/accounts/client/" + strconv.FormatInt(id, 10)
	saved := do(t, srv, http.MethodPut, path, map[string]any{
		"email": "patient2@local.invalid", "username": "patient2", "roles": roles, "age_years": 80, "sex": "male",
	}, admin)
	if saved.Code != http.StatusOK || !strings.Contains(saved.Body.String(), `"age_years":80`) || !strings.Contains(saved.Body.String(), `"sex":"male"`) {
		t.Fatalf("save %d %s", saved.Code, saved.Body.String())
	}
	bad := do(t, srv, http.MethodPut, path, map[string]any{
		"username": "patient2-renamed", "roles": roles, "age_years": 200,
	}, admin)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("bad age %d %s", bad.Code, bad.Body.String())
	}
	if after := do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, admin); strings.Contains(after.Body.String(), "patient2-renamed") {
		t.Fatal("a rejected profile still renamed the account")
	}
	if res := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "patient2", "password": "qwe123"}, ""); res.Code != http.StatusOK {
		t.Fatalf("patient2 login %d %s", res.Code, res.Body.String())
	}
}
