package httpapi

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
)

func tooMany(w http.ResponseWriter, retryAfter int) {
	w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
	writeError(w, http.StatusTooManyRequests, "too many attempts")
}

// guardLogin counts the attempt first. When it returns false the answer has
// already been sent.
func (h *handler) guardLogin(w http.ResponseWriter, r *http.Request, kind, name, password string) (store.Attempt, bool) {
	attempt, err := h.store.StartLogin(r.Context(), kind, name, clientIP(r))
	if err != nil {
		h.storeError(w, r, err, "login failed")
		return attempt, false
	}
	if attempt.RetryAfter > 0 {
		tooMany(w, attempt.RetryAfter)
		return attempt, false
	}
	if !h.demo && account.IsPublishedPassword(password) {
		writeError(w, http.StatusForbidden, "password must be reset by an administrator")
		return attempt, false
	}
	return attempt, true
}

func (h *handler) finishAttempt(w http.ResponseWriter, r *http.Request, attempt store.Attempt, msg string) bool {
	if err := h.store.FinishAttempt(r.Context(), attempt); err != nil {
		h.storeError(w, r, err, msg)
		return false
	}
	return true
}

func (h *handler) refusePublished(w http.ResponseWriter, password string) bool {
	if h.demo || !account.IsPublishedPassword(password) {
		return false
	}
	writeError(w, http.StatusBadRequest, "password was published, choose another")
	return true
}

func (h *handler) logout(w http.ResponseWriter, r *http.Request) {
	var body struct {
		All bool `json:"all"`
	}
	if !decode(w, r, &body) {
		return
	}
	if err := h.store.EndSession(r.Context(), bearer(r), body.All); err != nil {
		h.storeError(w, r, err, "sign-out failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "signed out"})
}

// registrar returns nil when nobody with the right to register is signed in.
func (h *handler) registrar(r *http.Request) (*store.Registrar, error) {
	token := bearer(r)
	if token == "" {
		return nil, nil
	}
	staff, err := h.store.UserByToken(r.Context(), token)
	if err == nil {
		if staff.Role != "admin" && staff.Role != "caregiver" {
			return nil, nil
		}
		return &store.Registrar{Actor: store.Actor{Kind: store.ActorConsole, ID: staff.ID}, Role: staff.Role}, nil
	}
	if !errors.Is(err, store.ErrNotFound) {
		return nil, err
	}
	user, err := h.store.AppUserByToken(r.Context(), token)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &store.Registrar{Actor: store.Actor{Kind: store.ActorClient, ID: user.ID}, Role: user.Role}, nil
}

func (h *handler) revokeTokens(w http.ResponseWriter, r *http.Request) {
	staff, _ := principalFrom(r.Context())
	revoked, err := h.store.RevokeDeviceTokens(r.Context(), staff.actor, chi.URLParam(r, "device_id"))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "device not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "token revoke failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"revoked": revoked})
}
