package httpapi

import (
	"net/http"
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
	staff := do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"username": "admin", "password": "admin-pass-1"}, "")
	if staff.Code != http.StatusBadRequest || !strings.Contains(staff.Body.String(), "console sign-in is separate") {
		t.Fatalf("staff %d %s", staff.Code, staff.Body.String())
	}
}
