package httpapi

import (
	"errors"
	"net/http"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"github.com/kimjoe1689/health-monitor-system/server/internal/google"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
)

const clientSessionTTL = 12 * time.Hour

// This server takes Google ID tokens only. The sign-in through the browser,
// with its tickets, exists on the Worker, which has the public address.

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
	role, err := account.AppRole(body.Role)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if body.Password != "" && len(body.Password) < 8 {
		writeError(w, http.StatusBadRequest, account.ErrPassword.Error())
		return
	}
	who, ok := h.googleIdentity(w, r, body.IDToken, http.StatusForbidden, "google sign-in is required for a new account")
	if !ok {
		return
	}
	if body.Email != "" {
		if typed, err := account.NormalizeGoogleEmail(body.Email); err != nil || typed != who.Email {
			writeError(w, http.StatusBadRequest, "email does not match the google account")
			return
		}
	}
	id, err := h.store.RegisterGoogle(r.Context(), who, account.DisplayName(body.DisplayName, who.Email), role, body.Password)
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "email already registered")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "register failed")
		return
	}
	h.clientSession(w, r, id, http.StatusCreated)
}

func (h *handler) loginGoogle(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDToken string `json:"id_token"`
	}
	if !decode(w, r, &body) {
		return
	}
	who, ok := h.googleIdentity(w, r, body.IDToken, http.StatusUnauthorized, google.ErrToken.Error())
	if !ok {
		return
	}
	id, err := h.store.GoogleAccount(r.Context(), who)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrGoogleNotLinked) {
		writeJSON(w, http.StatusNotFound, map[string]any{
			"error": "account not bound", "email": who.Email, "account_exists": errors.Is(err, store.ErrGoogleNotLinked),
		})
		return
	}
	if err != nil {
		h.storeError(w, r, err, "google login failed")
		return
	}
	h.clientSession(w, r, id, http.StatusOK)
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
	name, err := account.NormalizeGoogleEmail(body.Username)
	if err != nil {
		name = store.LoginAccountName(body.Username)
	}
	attempt, ok := h.guardLogin(w, r, store.ActorClient, name, body.Password)
	if !ok {
		return
	}
	who, ok := h.googleIdentity(w, r, body.IDToken, http.StatusUnauthorized, google.ErrToken.Error())
	if !ok {
		return
	}
	id, err := h.store.LinkGoogle(r.Context(), name, body.Password, who)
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
	h.clientSession(w, r, id, http.StatusOK)
}

// googleIdentity answers the request itself when the token is not accepted.
func (h *handler) googleIdentity(w http.ResponseWriter, r *http.Request, token string, status int, refusal string) (google.Identity, bool) {
	settings, err := h.store.GoogleSettings(r.Context())
	if err != nil {
		h.storeError(w, r, err, "google login failed")
		return google.Identity{}, false
	}
	if !settings.Enabled || token == "" {
		writeError(w, status, refusal)
		return google.Identity{}, false
	}
	who, err := h.google.Verify(r.Context(), token, []string{settings.WebClientID, settings.AndroidClient, settings.IOSClient})
	if err != nil {
		if !errors.Is(err, google.ErrToken) {
			h.logger.Warn("google keys are not available", "error", err)
		}
		writeError(w, status, refusal)
		return google.Identity{}, false
	}
	return who, true
}

func (h *handler) clientSession(w http.ResponseWriter, r *http.Request, id int64, status int) {
	token, user, err := h.store.OpenAppSession(r.Context(), id, clientSessionTTL)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusForbidden, "account is disabled")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "login failed")
		return
	}
	writeJSON(w, status, map[string]any{
		"token": token, "username": user.Username, "email": user.Email, "display_name": user.DisplayName,
		"role": user.Role, "roles": rolesOrPublic(user), "audience": "client", "user": publicAppUser(user),
	})
}
