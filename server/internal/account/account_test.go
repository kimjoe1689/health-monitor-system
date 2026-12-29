package account

import "testing"

func TestNormalizeGoogleEmail(t *testing.T) {
	got, err := NormalizeGoogleEmail("  Ada.Lovelace@Gmail.com ")
	if err != nil || got != "ada.lovelace@gmail.com" {
		t.Fatalf("got %q %v", got, err)
	}
	if _, err := NormalizeGoogleEmail("ada@googlemail.com"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "ada@example.com", "ada@@gmail.com", ".ada@gmail.com", "ada.@gmail.com", "a..da@gmail.com", "not an email"} {
		if _, err := NormalizeGoogleEmail(bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}

func TestAppRoleRejectsAdmin(t *testing.T) {
	for _, role := range []string{"patient", "doctor", "caregiver"} {
		if _, err := AppRole(role); err != nil {
			t.Fatal(role, err)
		}
	}
	for _, role := range []string{"admin", "Admin", "", "nurse"} {
		if _, err := AppRole(role); err == nil {
			t.Fatalf("accepted %q", role)
		}
	}
}

func TestPasswordHashRoundTrip(t *testing.T) {
	hash, err := HashPassword("correct-horse")
	if err != nil {
		t.Fatal(err)
	}
	if stringsContains(hash, "correct-horse") {
		t.Fatal("hash stored the password")
	}
	ok, err := VerifyPassword("correct-horse", hash)
	if err != nil || !ok {
		t.Fatalf("verify ok=%v err=%v", ok, err)
	}
	ok, err = VerifyPassword("wrong-horse1", hash)
	if err != nil || ok {
		t.Fatalf("wrong password ok=%v err=%v", ok, err)
	}
	if _, err := HashPassword("short"); err == nil {
		t.Fatal("short password accepted")
	}
}

func TestOfflineIDToken(t *testing.T) {
	provider, err := Provider("ada@gmail.com", "")
	if err != nil || provider != ProviderEmail {
		t.Fatalf("%s %v", provider, err)
	}
	provider, err = Provider("ada@gmail.com", "test.ada@gmail.com")
	if err != nil || provider != ProviderOAuth {
		t.Fatalf("%s %v", provider, err)
	}
	if _, err := Provider("ada@gmail.com", "eyJhbGciOiJSUzI1NiJ9.real"); err == nil {
		t.Fatal("live token was accepted offline")
	}
}

func stringsContains(s, sub string) bool {
	return len(sub) > 0 && len(s) >= len(sub) && (s == sub || len(s) > 0 && contains(s, sub))
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}

func TestDemoPasswordNeedsBothSettings(t *testing.T) {
	for _, item := range []struct{ seed, password, want string }{
		{"", "", ""},
		{"true", "", ""},
		{"true", "short", ""},
		{"", "demo-pass", ""},
		{"1", "demo-pass", ""},
		{"true", "demo-pass", "demo-pass"},
	} {
		env := map[string]string{"BYLW_SEED_DEMO_ACCOUNTS": item.seed, "BYLW_DEMO_ACCOUNT_PASSWORD": item.password}
		if got := DemoPassword(func(key string) string { return env[key] }); got != item.want {
			t.Fatalf("seed %q password %q: got %q", item.seed, item.password, got)
		}
	}
}
