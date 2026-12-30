package httpapi

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
)

func (h *handler) publicGoogleConfig(w http.ResponseWriter, r *http.Request) {
	settings, err := h.store.GoogleSettings(r.Context())
	if err != nil {
		h.storeError(w, r, err, "google config failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":                  settings.Enabled,
		"google_web_client_id":     settings.WebClientID,
		"google_android_client_id": settings.AndroidClient,
		"google_ios_client_id":     settings.IOSClient,
		"google_redirect_uri":      settings.RedirectURI,
	})
}

func (h *handler) getGoogleSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := h.store.GoogleSettings(r.Context())
	if err != nil {
		h.storeError(w, r, err, "google settings failed")
		return
	}
	writeJSON(w, http.StatusOK, publicGoogle(settings))
}

func (h *handler) putGoogleSettings(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Enabled       bool   `json:"google_login_enabled"`
		WebClientID   string `json:"google_web_client_id"`
		AndroidClient string `json:"google_android_client_id"`
		IOSClient     string `json:"google_ios_client_id"`
		RedirectURI   string `json:"google_redirect_uri"`
		Secret        string `json:"google_client_secret"`
	}
	if !decode(w, r, &body) {
		return
	}
	saved, err := h.store.SaveGoogleSettings(r.Context(), store.GoogleSettings{
		Enabled: body.Enabled, WebClientID: body.WebClientID, AndroidClient: body.AndroidClient,
		IOSClient: body.IOSClient, RedirectURI: body.RedirectURI, Secret: body.Secret,
	}, strings.TrimSpace(body.Secret) == "")
	if err != nil {
		h.storeError(w, r, err, "google settings failed")
		return
	}
	writeJSON(w, http.StatusOK, publicGoogle(saved))
}

func publicGoogle(settings store.GoogleSettings) map[string]any {
	return map[string]any{
		"google_login_enabled":     settings.Enabled,
		"google_web_client_id":     settings.WebClientID,
		"google_android_client_id": settings.AndroidClient,
		"google_ios_client_id":     settings.IOSClient,
		"google_redirect_uri":      settings.RedirectURI,
		"has_client_secret":        settings.HasSecret,
		"client_secret_mask":       settings.SecretMask,
	}
}

func (h *handler) bindDevice(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireClinical(w, r)
	if !ok {
		return
	}
	var body struct {
		DeviceToken string `json:"device_token"`
	}
	if !decode(w, r, &body) {
		return
	}
	err := h.store.BindDevice(r.Context(), user.ID, chi.URLParam(r, "device_id"), strings.TrimSpace(body.DeviceToken))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "device not found")
		return
	}
	if errors.Is(err, store.ErrForbidden) {
		writeError(w, http.StatusForbidden, "device authorization required")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "bind device failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "bound"})
}

func (h *handler) unbindDevice(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireClinical(w, r)
	if !ok {
		return
	}
	err := h.store.UnbindDevice(r.Context(), user.ID, chi.URLParam(r, "device_id"))
	if errors.Is(err, store.ErrForbidden) {
		writeError(w, http.StatusForbidden, "device is not yours")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "unbind device failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "unbound"})
}

func (h *handler) assignDeviceOwner(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Kind string `json:"kind"`
		ID   int64  `json:"id"`
	}
	if !decode(w, r, &body) {
		return
	}
	ownerID := body.ID
	if body.Kind == "console" {
		linked, err := h.store.LinkedAppUser(r.Context(), body.ID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "account has no app profile")
			return
		}
		ownerID = linked.ID
	} else if body.Kind != "client" || ownerID <= 0 {
		writeError(w, http.StatusBadRequest, "account is required")
		return
	}
	if _, err := h.store.AppUserByID(r.Context(), ownerID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "account not found")
			return
		}
		h.storeError(w, r, err, "account lookup failed")
		return
	}
	staff, _ := principalFrom(r.Context())
	err := h.store.AssignDevice(r.Context(), staff.actor, chi.URLParam(r, "device_id"), ownerID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "device not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "bind device failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "bound"})
}

func (h *handler) linkCaregiver(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "patient")
	if !ok {
		return
	}
	var body struct {
		Email string `json:"email"`
	}
	if !decode(w, r, &body) {
		return
	}
	care, err := h.store.LinkCaregiver(r.Context(), user.ID, strings.ToLower(strings.TrimSpace(body.Email)))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "caregiver not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "link caregiver failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"caregiver": publicAppUser(care)})
}

func (h *handler) unlinkCaregiver(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "patient")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(chi.URLParam(r, "caregiver_user_id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "caregiver_user_id is invalid")
		return
	}
	err = h.store.UnlinkCaregiver(r.Context(), user.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "caregiver not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "unlink caregiver failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "removed"})
}

func (h *handler) patientCaregivers(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "patient")
	if !ok {
		return
	}
	list, err := h.store.PatientCaregivers(r.Context(), user.ID)
	if err != nil {
		h.storeError(w, r, err, "caregivers failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"caregivers": publicUsers(list)})
}

func (h *handler) caregiverPatients(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "caregiver")
	if !ok {
		return
	}
	list, err := h.store.CaregiverPatients(r.Context(), user.ID)
	if err != nil {
		h.storeError(w, r, err, "patients failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"patients": publicUsers(list)})
}

func (h *handler) caregiverPrescriptions(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "caregiver")
	if !ok {
		return
	}
	patientID, _ := strconv.ParseInt(r.URL.Query().Get("patient_user_id"), 10, 64)
	linked, err := h.store.CaregiverLinked(r.Context(), user.ID, patientID)
	if err != nil {
		h.storeError(w, r, err, "caregiver prescriptions failed")
		return
	}
	if !linked {
		writeError(w, http.StatusForbidden, "patient is not linked")
		return
	}
	since, ok := sinceQuery(w, r)
	if !ok {
		return
	}
	list, err := h.store.PatientPrescriptions(r.Context(), patientID)
	if err != nil {
		h.storeError(w, r, err, "caregiver prescriptions failed")
		return
	}
	intakes, err := h.store.RecentIntakes(r.Context(), patientID, since)
	if err != nil {
		h.storeError(w, r, err, "caregiver prescriptions failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"prescriptions": list, "intakes": intakes})
}

func (h *handler) patientMetrics(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	patientID, err := strconv.ParseInt(chi.URLParam(r, "patient_user_id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "patient_user_id is invalid")
		return
	}
	if err := h.store.DoctorCanSee(r.Context(), user.ID, patientID); err != nil {
		if errors.Is(err, store.ErrNotApproved) || errors.Is(err, store.ErrNotLinked) {
			writeError(w, http.StatusForbidden, "patient metrics are not available")
			return
		}
		h.storeError(w, r, err, "metrics failed")
		return
	}
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	points, err := h.store.PatientMetrics(r.Context(), patientID, q.Get("type"), q.Get("from"), q.Get("to"), limit)
	if err != nil {
		h.storeError(w, r, err, "metrics failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"patient_user_id": patientID,
		"metrics":         points,
		"note":            "out_of_range is a display hint, not a clinical diagnosis",
	})
}

func (h *handler) recordIntake(w http.ResponseWriter, r *http.Request) {
	token := bearer(r)
	user, err := h.store.AppUserByToken(r.Context(), token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "login required")
		return
	}
	if user.Role != "patient" && user.Role != "caregiver" {
		writeError(w, http.StatusForbidden, "role required")
		return
	}
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "prescription id is invalid")
		return
	}
	var body struct {
		Scheduled string `json:"scheduled_time"`
		Status    string `json:"status"`
		Note      string `json:"note"`
	}
	if !decode(w, r, &body) {
		return
	}
	at := time.Now()
	if raw := strings.TrimSpace(body.Scheduled); raw != "" {
		if at, err = time.Parse(time.RFC3339, raw); err != nil {
			writeError(w, http.StatusBadRequest, "scheduled_time must be RFC3339")
			return
		}
	}
	if at.After(time.Now().Add(24 * time.Hour)) {
		writeError(w, http.StatusBadRequest, "scheduled_time is out of range")
		return
	}
	// A dose belongs to a whole minute, so a repeated tap or a second request is the same dose.
	body.Scheduled = at.UTC().Truncate(time.Minute).Format(time.RFC3339)
	if body.Status == "" {
		body.Status = "taken"
	}
	item, err := h.store.RecordIntake(r.Context(), id, user.ID, user.Role, body.Scheduled, body.Status, strings.TrimSpace(body.Note))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "prescription not found")
		return
	}
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusBadRequest, "status must be taken, skipped, or missed")
		return
	}
	if errors.Is(err, store.ErrNotLinked) {
		writeError(w, http.StatusForbidden, "intake is not allowed")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "intake failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"intake": item})
}

func (h *handler) prescriptionIntakes(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "prescription id is invalid")
		return
	}
	list, err := h.store.PrescriptionIntakes(r.Context(), id, user.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "prescription not found")
		return
	}
	if errors.Is(err, store.ErrNotLinked) {
		writeError(w, http.StatusForbidden, "prescription is not yours")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "intakes failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"intakes": list})
}

func publicUsers(list []store.AppUser) []map[string]any {
	out := make([]map[string]any, 0, len(list))
	for _, user := range list {
		out = append(out, publicAppUser(user))
	}
	return out
}

// sinceQuery reads an optional time. It is "" when it was not sent.
func sinceQuery(w http.ResponseWriter, r *http.Request) (string, bool) {
	raw := r.URL.Query().Get("since")
	if raw == "" {
		return "", true
	}
	at, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, "since must be RFC3339")
		return "", false
	}
	return at.UTC().Format(time.RFC3339), true
}
