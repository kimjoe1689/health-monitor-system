package httpapi

import (
	"net/http"
	"strconv"
	"strings"
	"testing"
)

func TestDemoAccountsSignInWithoutEmail(t *testing.T) {
	srv, st := testServer(t)
	if err := st.SeedDemoAccounts(t.Context()); err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct{ username, role string }{
		{"doctor1", "doctor"},
		{"doctor2", "doctor"},
		{"patient1", "patient"},
		{"patient2", "patient"},
		{"caregiver1", "caregiver"},
		{"caregiver2", "caregiver"},
	} {
		res := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": item.username, "password": "qwe123"}, "")
		if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"role":"`+item.role+`"`) || !strings.Contains(res.Body.String(), `"email":""`) || !strings.Contains(res.Body.String(), `"audience":"client"`) {
			t.Fatalf("%s %d %s", item.username, res.Code, res.Body.String())
		}
	}
	named := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "Patient 1", "password": "qwe123"}, "")
	if named.Code != http.StatusOK || !strings.Contains(named.Body.String(), `"username":"patient1"`) {
		t.Fatalf("display name login %d %s", named.Code, named.Body.String())
	}
	staff := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "admin", "password": "admin-pass-1"}, "")
	if staff.Code != http.StatusBadRequest || !strings.Contains(staff.Body.String(), "console sign-in is separate") {
		t.Fatalf("staff %d %s", staff.Code, staff.Body.String())
	}
}

func TestManagedSaveAcceptsSixCharacterPassword(t *testing.T) {
	srv, st := testServer(t)
	if err := st.SeedDemoAccounts(t.Context()); err != nil {
		t.Fatal(err)
	}
	admin := login(t, srv, "admin", "admin-pass-1")
	list := do(t, srv, http.MethodGet, "/api/v1/admin/users", nil, admin)
	var page struct {
		Users []struct {
			Kind        string `json:"kind"`
			ID          int64  `json:"id"`
			Username    string `json:"username"`
			DisplayName string `json:"display_name"`
		} `json:"users"`
	}
	decodeBody(t, list, &page)
	var consoleID, patientID int64
	for _, user := range page.Users {
		if user.Username == "admin" {
			consoleID = user.ID
		}
		if user.DisplayName == "病人1" {
			patientID = user.ID
		}
	}
	if consoleID == 0 || patientID == 0 {
		t.Fatalf("ids console %d patient %d body %s", consoleID, patientID, list.Body.String())
	}
	saved := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/console/"+strconv.FormatInt(consoleID, 10), map[string]any{
		"email": "", "roles": []string{"admin"}, "password": "qwe123",
	}, admin)
	if saved.Code != http.StatusOK {
		t.Fatalf("save admin %d %s", saved.Code, saved.Body.String())
	}
	if do(t, srv, http.MethodPost, "/api/v1/admin/login", map[string]string{"username": "admin", "password": "qwe123"}, "").Code != http.StatusOK {
		t.Fatal("admin password was not saved")
	}
	created := do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
		"kind": "console", "username": "desk2", "roles": []string{"caregiver"}, "password": "qwe123",
	}, admin)
	if created.Code != http.StatusCreated {
		t.Fatalf("create %d %s", created.Code, created.Body.String())
	}
	short := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/console/"+strconv.FormatInt(consoleID, 10), map[string]any{
		"email": "", "roles": []string{"admin"}, "password": "abc12",
	}, admin)
	if short.Code != http.StatusBadRequest || strings.Contains(short.Body.String(), "existing") {
		t.Fatalf("short password %d %s", short.Code, short.Body.String())
	}
	kept := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/client/"+strconv.FormatInt(patientID, 10), map[string]any{
		"email": "", "roles": []string{"patient"}, "password": "qwe123",
	}, admin)
	if kept.Code != http.StatusOK {
		t.Fatalf("keep client email %d %s", kept.Code, kept.Body.String())
	}
	if do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "patient1", "password": "qwe123"}, "").Code != http.StatusOK {
		t.Fatal("patient login failed after save")
	}
}

func TestAdminCanRenameUsername(t *testing.T) {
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
		if user.Username == "admin" && user.Kind != "console" {
			t.Fatalf("admin kind %s", user.Kind)
		}
		if user.Username == "doctor1" {
			if user.Kind != "client" {
				t.Fatalf("doctor kind %s", user.Kind)
			}
			doctorID = user.ID
		}
	}
	if doctorID == 0 {
		t.Fatalf("doctor1 missing: %s", list.Body.String())
	}
	renamed := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/client/"+strconv.FormatInt(doctorID, 10), map[string]any{
		"username": "doctor1b", "roles": []string{"doctor"}, "email": "",
	}, admin)
	if renamed.Code != http.StatusOK || !strings.Contains(renamed.Body.String(), `"username":"doctor1b"`) {
		t.Fatalf("rename %d %s", renamed.Code, renamed.Body.String())
	}
	if do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "doctor1b", "password": "qwe123"}, "").Code != http.StatusOK {
		t.Fatal("renamed doctor cannot sign in")
	}
	clash := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/client/"+strconv.FormatInt(doctorID, 10), map[string]any{
		"username": "admin", "roles": []string{"doctor"}, "email": "",
	}, admin)
	if clash.Code != http.StatusConflict {
		t.Fatalf("clash %d %s", clash.Code, clash.Body.String())
	}
	bad := do(t, srv, http.MethodPut, "/api/v1/admin/accounts/client/"+strconv.FormatInt(doctorID, 10), map[string]any{
		"username": "bad name", "roles": []string{"doctor"}, "email": "",
	}, admin)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("bad username %d %s", bad.Code, bad.Body.String())
	}
}
