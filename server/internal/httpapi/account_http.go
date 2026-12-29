package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/netip"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
)

const (
	registerLimit  = 5
	registerWindow = time.Minute
)

func (h *handler) registerAccount(w http.ResponseWriter, r *http.Request) {
	if !h.registerLimit.allow(clientIP(r), time.Now(), registerLimit, registerWindow) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, "too many registrations")
		return
	}
	var body struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		Role        string `json:"role"`
		DisplayName string `json:"display_name"`
		IDToken     string `json:"id_token"`
	}
	if !decode(w, r, &body) {
		return
	}
	email, err := account.NormalizeGoogleEmail(body.Email)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	role, err := account.AppRole(body.Role)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(body.Password) < 8 {
		writeError(w, http.StatusBadRequest, account.ErrPassword.Error())
		return
	}
	provider, err := account.Provider(email, body.IDToken)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	user, err := h.store.RegisterAppUser(r.Context(), email, account.DisplayName(body.DisplayName, email), role, body.Password, provider)
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "email already registered")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "register failed")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"user": publicAppUser(user)})
}

func (h *handler) loginGoogle(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDToken string `json:"id_token"`
	}
	if !decode(w, r, &body) {
		return
	}
	email, err := h.verifiedGoogleEmail(r, body.IDToken)
	if err != nil {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	token, user, err := h.store.LoginVerifiedEmail(r.Context(), email, 12*time.Hour)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "account not bound", "email": email})
		return
	}
	if err != nil {
		h.storeError(w, r, err, "google login failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token, "email": user.Email, "display_name": user.DisplayName,
		"role": user.Role, "roles": user.Roles, "audience": "client", "user": publicAppUser(user),
	})
}

func (h *handler) bindGoogle(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
		IDToken  string `json:"id_token"`
	}
	if !decode(w, r, &body) {
		return
	}
	attempt, ok := h.guardLogin(w, r, store.ActorClient, body.Username, body.Password)
	if !ok {
		return
	}
	email, err := h.verifiedGoogleEmail(r, body.IDToken)
	if err != nil {
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	token, user, err := h.store.BindGoogleToUsername(r.Context(), body.Username, body.Password, email, 12*time.Hour)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	conflict := errors.Is(err, store.ErrConflict)
	if err != nil && !conflict {
		h.storeError(w, r, err, "google bind failed")
		return
	}
	// The password was right in both remaining cases.
	if !h.finishAttempt(w, r, attempt, "google bind failed") {
		return
	}
	if conflict {
		writeError(w, http.StatusConflict, "email already registered")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token, "username": strings.TrimSpace(body.Username), "email": user.Email, "display_name": user.DisplayName,
		"role": user.Role, "roles": user.Roles, "audience": "client", "user": publicAppUser(user),
	})
}

func (h *handler) verifiedGoogleEmail(r *http.Request, token string) (string, error) {
	token = strings.TrimSpace(token)
	if os.Getenv("BYLW_GOOGLE_TEST") == "1" && strings.HasPrefix(token, "test.") {
		return account.NormalizeGoogleEmail(strings.TrimPrefix(token, "test."))
	}
	settings, err := h.store.GoogleSettings(r.Context())
	if err != nil {
		return "", err
	}
	if !settings.Enabled {
		return "", errors.New("google sign-in is off")
	}
	response, err := http.Get("https://oauth2.googleapis.com/tokeninfo?id_token=" + url.QueryEscape(token))
	if err != nil {
		return "", account.ErrIDToken
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if response.StatusCode != http.StatusOK {
		return "", account.ErrIDToken
	}
	var claims struct {
		Aud           string `json:"aud"`
		Email         string `json:"email"`
		EmailVerified string `json:"email_verified"`
	}
	if err := json.Unmarshal(body, &claims); err != nil {
		return "", account.ErrIDToken
	}
	allowed := map[string]bool{}
	for _, id := range []string{settings.WebClientID, settings.AndroidClient, settings.IOSClient} {
		if strings.TrimSpace(id) != "" {
			allowed[strings.TrimSpace(id)] = true
		}
	}
	if !allowed[claims.Aud] || (claims.EmailVerified != "true" && claims.EmailVerified != "True") {
		return "", account.ErrIDToken
	}
	return account.NormalizeGoogleEmail(claims.Email)
}

func (h *handler) loginAccount(w http.ResponseWriter, r *http.Request, email, password string) {
	normalized, err := account.NormalizeGoogleEmail(email)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	attempt, ok := h.guardLogin(w, r, store.ActorClient, normalized, password)
	if !ok {
		return
	}
	token, user, err := h.store.LoginAppUser(r.Context(), normalized, password, 12*time.Hour)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "login failed")
		return
	}
	if !h.finishAttempt(w, r, attempt, "login failed") {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":        token,
		"email":        user.Email,
		"display_name": user.DisplayName,
		"role":         user.Role,
		"audience":     "client",
		"user":         publicAppUser(user),
	})
}

func (h *handler) accountMe(w http.ResponseWriter, r *http.Request) {
	token := bearer(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "login required")
		return
	}
	user, err := h.store.AppUserByToken(r.Context(), token)
	if err == nil {
		body := publicAppUser(user)
		body["audience"] = "client"
		writeJSON(w, http.StatusOK, body)
		return
	}
	if !errors.Is(err, store.ErrNotFound) {
		h.storeError(w, r, err, "session lookup failed")
		return
	}
	staff, err := h.store.UserByToken(r.Context(), token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "login required")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":           staff.ID,
		"username":     staff.Username,
		"display_name": staff.Username,
		"role":         staff.Role,
		"audience":     "console",
	})
}

func (h *handler) adminListUsers(w http.ResponseWriter, r *http.Request) {
	email := strings.TrimSpace(r.URL.Query().Get("email"))
	role := strings.TrimSpace(r.URL.Query().Get("role"))
	if role != "" && role != "admin" {
		if _, err := account.AppRole(role); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	accounts, err := h.store.SearchManagedAccounts(r.Context(), email, role, kind, limit, offset)
	if err != nil {
		h.storeError(w, r, err, "user search failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": accounts, "limit": boundLimit(limit), "offset": boundOffset(offset)})
}

func (h *handler) createManagedAccount(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Kind        string   `json:"kind"`
		Username    string   `json:"username"`
		Email       string   `json:"email"`
		DisplayName string   `json:"display_name"`
		Roles       []string `json:"roles"`
		Password    string   `json:"password"`
	}
	if !decode(w, r, &body) {
		return
	}
	if h.refusePublished(w, body.Password) {
		return
	}
	item, err := h.store.CreateManagedAccount(r.Context(), body.Kind, body.Username, body.Email, body.DisplayName, body.Password, body.Roles)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusBadRequest, "account kind is invalid")
		return
	}
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "account update was rejected")
		return
	}
	if errors.Is(err, account.ErrEmailInvalid) || errors.Is(err, account.ErrEmailRequired) || errors.Is(err, account.ErrPassword) || errors.Is(err, account.ErrManagedPassword) || errors.Is(err, account.ErrUsername) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		h.storeError(w, r, err, "account create failed")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"account": item})
}

func (h *handler) updateManagedAccount(w http.ResponseWriter, r *http.Request) {
	kind := chi.URLParam(r, "kind")
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "account id is invalid")
		return
	}
	var body struct {
		Email    *string  `json:"email"`
		Username *string  `json:"username"`
		Roles    []string `json:"roles"`
		Password string   `json:"password"`
		AgeYears *int     `json:"age_years"`
		Sex      *string  `json:"sex"`
	}
	if !decode(w, r, &body) {
		return
	}
	if h.refusePublished(w, body.Password) {
		return
	}
	// Check the profile before anything is written, so a bad age cannot leave the account half-saved.
	if kind == "client" {
		age, sex := 0, ""
		if body.AgeYears != nil {
			age = *body.AgeYears
		}
		if body.Sex != nil {
			sex = *body.Sex
		}
		if !store.ValidPatientProfile(age, sex) {
			writeError(w, http.StatusBadRequest, "profile is invalid")
			return
		}
	}
	item, err := h.store.UpdateManagedAccount(r.Context(), kind, id, body.Email, body.Username, body.Roles, body.Password)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "account update was rejected")
		return
	}
	if errors.Is(err, account.ErrEmailInvalid) || errors.Is(err, account.ErrEmailRequired) || errors.Is(err, account.ErrPassword) || errors.Is(err, account.ErrManagedPassword) || errors.Is(err, account.ErrUsername) {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err != nil {
		h.storeError(w, r, err, "account update failed")
		return
	}
	if kind == "client" && (body.AgeYears != nil || body.Sex != nil) {
		age := item.AgeYears
		sex := item.Sex
		if body.AgeYears != nil {
			age = *body.AgeYears
		}
		if body.Sex != nil {
			sex = strings.TrimSpace(*body.Sex)
		}
		if err := h.store.SavePatientProfile(r.Context(), id, age, sex); err != nil {
			if errors.Is(err, store.ErrConflict) {
				writeError(w, http.StatusBadRequest, "profile is invalid")
				return
			}
			h.storeError(w, r, err, "profile save failed")
			return
		}
		item.AgeYears = age
		item.Sex = sex
	}
	writeJSON(w, http.StatusOK, map[string]any{"account": item})
}

func (h *handler) setManagedAccountStatus(w http.ResponseWriter, r *http.Request) {
	kind := chi.URLParam(r, "kind")
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "account id is invalid")
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if !decode(w, r, &body) {
		return
	}
	item, err := h.store.SetManagedAccountStatus(r.Context(), kind, id, strings.TrimSpace(body.Status))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "account not found")
		return
	}
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "account update was rejected")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "account status failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"account": item})
}

func (h *handler) adminUserByEmail(w http.ResponseWriter, r *http.Request) {
	email, err := account.NormalizeGoogleEmail(r.URL.Query().Get("email"))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	user, err := h.store.AppUserByEmail(r.Context(), email)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "user lookup failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": publicAppUser(user)})
}

func publicAppUser(user store.AppUser) map[string]any {
	var last any
	if user.LastLoginAt != nil {
		last = user.LastLoginAt.UTC().Format(time.RFC3339Nano)
	}
	return map[string]any{
		"id":            user.ID,
		"email":         visibleAccountEmail(user.Email),
		"display_name":  user.DisplayName,
		"role":          user.Role,
		"roles":         rolesOrPublic(user),
		"auth_provider": user.AuthProvider,
		"status":        user.Status,
		"created_at":    user.CreatedAt.UTC().Format(time.RFC3339Nano),
		"updated_at":    user.UpdatedAt.UTC().Format(time.RFC3339Nano),
		"last_login_at": last,
		"device_count":  user.DeviceCount,
	}
}

func visibleAccountEmail(email string) string {
	if strings.HasSuffix(strings.ToLower(email), "@local.invalid") {
		return ""
	}
	return email
}

func rolesOrPublic(user store.AppUser) []string {
	if len(user.Roles) > 0 {
		return user.Roles
	}
	if user.Role == "" {
		return []string{}
	}
	return []string{user.Role}
}

func boundLimit(limit int) int {
	if limit <= 0 || limit > 100 {
		return 50
	}
	return limit
}

func boundOffset(offset int) int {
	if offset < 0 {
		return 0
	}
	return offset
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	return network(host)
}

// network keeps the /64 of an IPv6 address: one customer gets at least that
// much, so the rest says nothing about who is asking.
func network(host string) string {
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	addr = addr.Unmap().WithZone("")
	if addr.Is4() {
		return addr.String()
	}
	return netip.PrefixFrom(addr, 64).Masked().String()
}

type rateWindow struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

func newRateWindow() *rateWindow {
	return &rateWindow{hits: map[string][]time.Time{}}
}

func (w *rateWindow) allow(key string, now time.Time, limit int, window time.Duration) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	prev := w.hits[key]
	recent := make([]time.Time, 0, len(prev)+1)
	for _, at := range prev {
		if now.Sub(at) < window {
			recent = append(recent, at)
		}
	}
	if len(recent) >= limit {
		w.hits[key] = recent
		return false
	}
	w.hits[key] = append(recent, now)
	return true
}
