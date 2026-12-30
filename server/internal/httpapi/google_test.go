package httpapi

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/google"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
)

const testClient = "client-synthetic"

// The tests sign with a key of their own, so the server has no test-only way in.
var googleKey, strangerKey = newRSA(), newRSA()

func newRSA() *rsa.PrivateKey {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		panic(err)
	}
	return key
}

func init() {
	b64 := base64.RawURLEncoding.EncodeToString
	google.CertsURL = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=3600")
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{
			{"kid": "test-key", "kty": "RSA", "n": b64(googleKey.N.Bytes()), "e": "AQAB"},
		}})
	})).URL
}

func signed(key *rsa.PrivateKey, header, claims map[string]any) string {
	part := func(v any) string {
		raw, err := json.Marshal(v)
		if err != nil {
			panic(err)
		}
		return base64.RawURLEncoding.EncodeToString(raw)
	}
	text := part(header) + "." + part(claims)
	sum := sha256.Sum256([]byte(text))
	signature, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, sum[:])
	if err != nil {
		panic(err)
	}
	return text + "." + base64.RawURLEncoding.EncodeToString(signature)
}

// idToken is what Google would issue for the address. The same address always has the same subject.
func idToken(email string, changes ...map[string]any) string {
	now := time.Now().Unix()
	claims := map[string]any{
		"iss": "https://accounts.google.com", "aud": testClient, "sub": "sub-" + strings.ToLower(email),
		"email": email, "email_verified": true, "iat": now, "exp": now + 3600,
	}
	for _, change := range changes {
		maps.Copy(claims, change)
	}
	return signed(googleKey, map[string]any{"alg": "RS256", "kid": "test-key"}, claims)
}

func enableGoogle(t *testing.T, st *store.Store) {
	t.Helper()
	if _, err := st.SaveGoogleSettings(t.Context(), store.GoogleSettings{Enabled: true, WebClientID: testClient}, false); err != nil {
		t.Fatal(err)
	}
}

func googleSignIn(t *testing.T, h http.Handler, token string) *httptest.ResponseRecorder {
	t.Helper()
	return do(t, h, http.MethodPost, "/api/v1/auth/google", map[string]string{"id_token": token}, "")
}

func TestNewAccountNeedsGoogle(t *testing.T) {
	srv, _ := testServer(t)
	send := func(body map[string]any) *httptest.ResponseRecorder {
		return doFrom(t, srv, http.MethodPost, "/api/v1/auth/register", body, "", nextAddress())
	}
	for _, token := range []string{"", "test.typed@gmail.com", "a.b.c"} {
		want(t, send(map[string]any{"email": "typed@gmail.com", "password": "patient-pass", "role": "patient", "id_token": token}), http.StatusForbidden, "google sign-in is required")
	}
	token := idToken("fresh@gmail.com")
	want(t, send(map[string]any{"id_token": token, "role": "admin"}), http.StatusBadRequest, "role is not allowed")
	want(t, send(map[string]any{"id_token": token, "role": "patient", "email": "other@gmail.com"}), http.StatusBadRequest, "does not match")
	made := send(map[string]any{"id_token": token, "role": "doctor", "roles": []string{"admin"}})
	want(t, made, http.StatusCreated, `"roles":["doctor"]`)
	want(t, do(t, srv, http.MethodGet, "/api/v1/doctor/profile", nil, field(t, made, "token")), http.StatusOK, "unverified")
	for _, password := range []string{"", "!"} {
		want(t, do(t, srv, http.MethodPost, "/api/v1/auth/login", map[string]string{"email": "fresh@gmail.com", "password": password}, ""), http.StatusUnauthorized, "")
	}
	want(t, googleSignIn(t, srv, token), http.StatusOK, "fresh@gmail.com")
}

func TestGoogleTokenChecks(t *testing.T) {
	srv, _ := testServer(t)
	newPerson(t, srv, "target", "patient")
	now := time.Now().Unix()
	const email = "target@gmail.com"
	want(t, googleSignIn(t, srv, idToken(email)), http.StatusOK, "token")
	good := strings.Split(idToken(email), ".")
	other := strings.Split(idToken(email, map[string]any{"sub": "x"}), ".")
	claims := map[string]any{"iss": "https://accounts.google.com", "aud": testClient, "sub": "sub-" + email, "email": email, "email_verified": true, "iat": now, "exp": now + 3600}
	for name, token := range map[string]string{
		"signature":            signed(strangerKey, map[string]any{"alg": "RS256", "kid": "test-key"}, claims),
		"claims changed":       good[0] + "." + other[1] + "." + good[2],
		"issuer":               idToken(email, map[string]any{"iss": "https://accounts.example.com"}),
		"audience":             idToken(email, map[string]any{"aud": "another-app"}),
		"empty audience":       idToken(email, map[string]any{"aud": ""}),
		"expired":              idToken(email, map[string]any{"iat": now - 7200, "exp": now - 3600}),
		"no expiry":            idToken(email, map[string]any{"exp": nil}),
		"from the future":      idToken(email, map[string]any{"iat": now + 3600}),
		"address not verified": idToken(email, map[string]any{"email_verified": false}),
		"no subject":           idToken(email, map[string]any{"sub": ""}),
		"alg none":             signed(googleKey, map[string]any{"alg": "none", "kid": "test-key"}, claims),
		"alg HS256":            signed(googleKey, map[string]any{"alg": "HS256", "kid": "test-key"}, claims),
		"unknown key":          signed(googleKey, map[string]any{"alg": "RS256", "kid": "nobody"}, claims),
	} {
		if res := googleSignIn(t, srv, token); res.Code != http.StatusUnauthorized {
			t.Errorf("%s: %d %s", name, res.Code, res.Body.String())
		}
	}
}

func TestGoogleSubjectIsTheIdentity(t *testing.T) {
	srv, st := testServer(t)
	admin := login(t, srv, "admin", "admin-pass-1")
	// An address that was typed before this change and never proved.
	old := func(email, provider, username string) {
		want(t, do(t, srv, http.MethodPost, "/api/v1/admin/accounts", map[string]any{
			"kind": "client", "email": email, "username": username, "roles": []string{"patient"}, "password": secPass,
		}, admin), http.StatusCreated, email)
		if _, err := st.DB().Exec(`UPDATE app_users SET auth_provider = ? WHERE email = ?`, provider, email); err != nil {
			t.Fatal(err)
		}
	}
	bind := func(name, password, token string) *httptest.ResponseRecorder {
		return do(t, srv, http.MethodPost, "/api/v1/auth/google/bind", map[string]string{"username": name, "password": password, "id_token": token}, "")
	}

	old("keeper@gmail.com", "google_email", "")
	token := idToken("keeper@gmail.com")
	want(t, googleSignIn(t, srv, token), http.StatusNotFound, `"account_exists":true`)
	want(t, registerAccount(t, srv, "keeper@gmail.com", secPass, "patient", "K", nextAddress()), http.StatusConflict, "")
	want(t, bind("keeper@gmail.com", "wrong-pass-1", token), http.StatusUnauthorized, "")
	want(t, bind("keeper@gmail.com", secPass, idToken("someone.else@gmail.com")), http.StatusConflict, "")
	want(t, bind("Keeper@gmail.com", secPass, token), http.StatusOK, "token")
	want(t, bind("keeper@gmail.com", secPass, token), http.StatusOK, "token")
	want(t, googleSignIn(t, srv, token), http.StatusOK, "token")
	signIn(t, srv, "keeper@gmail.com", secPass)
	recycled := idToken("keeper@gmail.com", map[string]any{"sub": "sub-recycled"})
	want(t, googleSignIn(t, srv, recycled), http.StatusNotFound, "")
	want(t, bind("keeper@gmail.com", secPass, recycled), http.StatusConflict, "")

	// Bound before this change: no new step. A made-up token at registration left no username.
	old("bound.before@gmail.com", "google_oauth", "bound-before")
	want(t, googleSignIn(t, srv, idToken("bound.before@gmail.com")), http.StatusOK, "bound-before")
	old("made.up@gmail.com", "google_oauth", "")
	want(t, googleSignIn(t, srv, idToken("made.up@gmail.com")), http.StatusNotFound, "")

	user := newPerson(t, srv, "moving", "patient")
	save := func(email string) {
		want(t, do(t, srv, http.MethodPut, fmt.Sprintf("/api/v1/admin/accounts/client/%d", user.id), map[string]any{"email": email, "roles": []string{"patient"}}, admin), http.StatusOK, email)
	}
	save("moving@gmail.com")
	want(t, do(t, srv, http.MethodGet, "/api/v1/auth/me", nil, user.token), http.StatusOK, "")
	save("next.owner@gmail.com")
	want(t, do(t, srv, http.MethodGet, "/api/v1/auth/me", nil, user.token), http.StatusUnauthorized, "")
	want(t, googleSignIn(t, srv, idToken("moving@gmail.com")), http.StatusNotFound, "")

	stopped := newPerson(t, srv, "stopped", "patient")
	want(t, do(t, srv, http.MethodPost, fmt.Sprintf("/api/v1/admin/accounts/client/%d/status", stopped.id), map[string]string{"status": "disabled"}, admin), http.StatusOK, "")
	want(t, googleSignIn(t, srv, idToken(stopped.email)), http.StatusForbidden, "disabled")
}
