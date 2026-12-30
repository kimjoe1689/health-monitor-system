package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/kimjoe1689/health-monitor-system/server/internal/clinical"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
)

const credentialBodyBytes = 3 << 20

func clinicalRole(user store.AppUser) bool {
	return user.HasRole("patient") || user.HasRole("doctor") || user.HasRole("caregiver")
}

func (h *handler) requireClinical(w http.ResponseWriter, r *http.Request) (store.AppUser, bool) {
	token := bearer(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "login required")
		return store.AppUser{}, false
	}
	user, err := h.store.AppUserByToken(r.Context(), token)
	if err == nil {
		if clinicalRole(user) {
			return user, true
		}
		writeError(w, http.StatusForbidden, "role required")
		return store.AppUser{}, false
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		h.storeError(w, r, err, "session lookup failed")
		return store.AppUser{}, false
	}
	staff, staffErr := h.store.UserByToken(r.Context(), token)
	if errors.Is(staffErr, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, "login required")
		return store.AppUser{}, false
	}
	if staffErr != nil {
		h.storeError(w, r, staffErr, "session lookup failed")
		return store.AppUser{}, false
	}
	linked, err := h.store.LinkedAppUser(r.Context(), staff.ID)
	if err != nil || linked.Status != "active" || !clinicalRole(linked) {
		writeError(w, http.StatusUnauthorized, "login required")
		return store.AppUser{}, false
	}
	return linked, true
}

func (h *handler) requireAppRole(w http.ResponseWriter, r *http.Request, role string) (store.AppUser, bool) {
	token := bearer(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "login required")
		return store.AppUser{}, false
	}
	user, err := h.store.AppUserByToken(r.Context(), token)
	if err == nil {
		if !user.HasRole(role) {
			writeError(w, http.StatusForbidden, "role required")
			return store.AppUser{}, false
		}
		return user, true
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		h.storeError(w, r, err, "session lookup failed")
		return store.AppUser{}, false
	}
	staff, staffErr := h.store.UserByToken(r.Context(), token)
	if errors.Is(staffErr, store.ErrNotFound) || staffErr == nil && !staffHasRole(staff, role) {
		writeError(w, http.StatusUnauthorized, "login required")
		return store.AppUser{}, false
	}
	if staffErr != nil {
		h.storeError(w, r, staffErr, "session lookup failed")
		return store.AppUser{}, false
	}
	linked, err := h.store.LinkedAppUser(r.Context(), staff.ID)
	if err != nil || linked.Status != "active" || !linked.HasRole(role) {
		writeError(w, http.StatusUnauthorized, "login required")
		return store.AppUser{}, false
	}
	return linked, true
}

func staffHasRole(user store.User, role string) bool {
	if len(user.Roles) == 0 {
		return user.Role == role
	}
	for _, item := range user.Roles {
		if item == role {
			return true
		}
	}
	return false
}

func (h *handler) saveDoctorProfile(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	var body struct {
		Specialty string `json:"specialty"`
		Hospital  string `json:"hospital"`
		Years     int    `json:"years_experience"`
		Bio       string `json:"bio"`
	}
	if !decode(w, r, &body) {
		return
	}
	if err := clinical.Profile(body.Specialty, body.Hospital, body.Bio, body.Years); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	profile, err := h.store.SaveDoctorProfile(r.Context(), user.ID, strings.TrimSpace(body.Specialty), strings.TrimSpace(body.Hospital), strings.TrimSpace(body.Bio), body.Years)
	if err != nil {
		h.storeError(w, r, err, "profile failed")
		return
	}
	profile.LicenseData = ""
	writeJSON(w, http.StatusOK, map[string]any{"profile": profile})
}

func (h *handler) getDoctorProfile(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	profile, err := h.store.DoctorProfile(r.Context(), user.ID, false)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusOK, map[string]any{"profile": store.DoctorProfile{UserID: user.ID, DisplayName: user.DisplayName, Email: user.Email, Status: "unverified"}})
		return
	}
	if err != nil {
		h.storeError(w, r, err, "profile failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profile": profile})
}

func (h *handler) saveDoctorCredential(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	var body struct {
		Number string `json:"license_number"`
		Name   string `json:"license_file_name"`
		MIME   string `json:"license_mime_type"`
		Data   string `json:"license_data_base64"`
	}
	if !decodeN(w, r, &body, credentialBodyBytes) {
		return
	}
	if strings.TrimSpace(body.Number) == "" || strings.TrimSpace(body.Name) == "" {
		writeError(w, http.StatusBadRequest, clinical.ErrLicense.Error())
		return
	}
	if _, err := clinical.DecodeLicense(body.MIME, body.Data); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	profile, err := h.store.SaveDoctorCredential(r.Context(), user.ID, strings.TrimSpace(body.Number), strings.TrimSpace(body.Name), strings.ToLower(strings.TrimSpace(body.MIME)), strings.TrimSpace(body.Data))
	if err != nil {
		h.storeError(w, r, err, "credential failed")
		return
	}
	profile.LicenseData = ""
	writeJSON(w, http.StatusOK, map[string]any{"profile": profile})
}

func (h *handler) adminDoctors(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	list, err := h.store.SearchDoctors(r.Context(), q.Get("status"), strings.TrimSpace(q.Get("email")), "", "", false, limit, offset)
	if err != nil {
		h.storeError(w, r, err, "doctor search failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"doctors": list})
}

func (h *handler) adminDoctorCredential(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "user_id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "user_id is invalid")
		return
	}
	profile, err := h.store.DoctorProfile(r.Context(), id, true)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "doctor not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "credential failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"credential": profile})
}

func (h *handler) reviewDoctor(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(chi.URLParam(r, "user_id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "user_id is invalid")
		return
	}
	var body struct {
		Decision string `json:"decision"`
		Note     string `json:"review_note"`
	}
	if !decode(w, r, &body) {
		return
	}
	if body.Decision != "approved" && body.Decision != "rejected" {
		writeError(w, http.StatusBadRequest, "decision must be approved or rejected")
		return
	}
	reviewer, _ := h.store.UserByToken(r.Context(), bearer(r))
	profile, err := h.store.ReviewDoctor(r.Context(), id, reviewer.ID, body.Decision, strings.TrimSpace(body.Note))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "doctor not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "review failed")
		return
	}
	profile.LicenseData = ""
	writeJSON(w, http.StatusOK, map[string]any{"profile": profile})
}

func (h *handler) listApprovedDoctors(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAppRole(w, r, "patient"); !ok {
		return
	}
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	list, err := h.store.SearchDoctors(r.Context(), "approved", "", q.Get("specialty"), q.Get("q"), true, limit, offset)
	if err != nil {
		h.storeError(w, r, err, "doctor list failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"doctors": list})
}

func (h *handler) selectDoctor(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "patient")
	if !ok {
		return
	}
	var body struct {
		DoctorID int64 `json:"doctor_user_id"`
	}
	if !decode(w, r, &body) {
		return
	}
	err := h.store.SelectDoctor(r.Context(), user.ID, body.DoctorID)
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusForbidden, "doctor is not approved")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "select doctor failed")
		return
	}
	profile, err := h.store.SelectedDoctor(r.Context(), user.ID)
	if err != nil {
		h.storeError(w, r, err, "select doctor failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"doctor": profile})
}

func (h *handler) selectedDoctor(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "patient")
	if !ok {
		return
	}
	profile, err := h.store.SelectedDoctor(r.Context(), user.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusOK, map[string]any{"doctor": nil})
		return
	}
	if err != nil {
		h.storeError(w, r, err, "selected doctor failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"doctor": profile})
}

func (h *handler) doctorPatients(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	list, err := h.store.DoctorPatients(r.Context(), user.ID)
	if err != nil {
		h.storeError(w, r, err, "patients failed")
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, item := range list {
		out = append(out, publicAppUser(item))
	}
	writeJSON(w, http.StatusOK, map[string]any{"patients": out})
}

func (h *handler) createPrescription(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	var body struct {
		PatientID    int64  `json:"patient_user_id"`
		Medication   string `json:"medication_name"`
		Dosage       string `json:"dosage"`
		Frequency    string `json:"frequency"`
		DurationDays int    `json:"duration_days"`
		Instructions string `json:"instructions"`
		RefEvent     string `json:"reference_event_id"`
		RefNote      string `json:"reference_note"`
	}
	if !decode(w, r, &body) {
		return
	}
	if err := clinical.Prescription(body.Medication, body.Dosage, body.Frequency, body.Instructions, body.DurationDays); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	item, err := h.store.CreatePrescription(r.Context(), user.ID, body.PatientID, body.Medication, body.Dosage, body.Frequency, body.Instructions, body.RefEvent, body.RefNote, body.DurationDays)
	if errors.Is(err, store.ErrNotApproved) {
		writeError(w, http.StatusForbidden, "credential review is required before prescribing")
		return
	}
	if errors.Is(err, store.ErrNotLinked) {
		writeError(w, http.StatusForbidden, "patient has not selected this doctor")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "prescription failed")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"prescription": item})
}

func (h *handler) doctorPrescriptions(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "doctor")
	if !ok {
		return
	}
	patientID, _ := strconv.ParseInt(r.URL.Query().Get("patient_user_id"), 10, 64)
	list, err := h.store.DoctorPrescriptions(r.Context(), user.ID, patientID)
	if err != nil {
		h.storeError(w, r, err, "prescriptions failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"prescriptions": list})
}

func (h *handler) patientPrescriptions(w http.ResponseWriter, r *http.Request) {
	user, ok := h.requireAppRole(w, r, "patient")
	if !ok {
		return
	}
	since, ok := sinceQuery(w, r)
	if !ok {
		return
	}
	list, err := h.store.PatientPrescriptions(r.Context(), user.ID)
	if err != nil {
		h.storeError(w, r, err, "prescriptions failed")
		return
	}
	intakes, err := h.store.RecentIntakes(r.Context(), user.ID, since)
	if err != nil {
		h.storeError(w, r, err, "prescriptions failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"prescriptions": list, "intakes": intakes})
}

func (h *handler) adminPrescriptions(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	list, err := h.store.SearchPrescriptions(r.Context(), stringsTrim(q.Get("email")), limit, offset)
	if err != nil {
		h.storeError(w, r, err, "prescription audit failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"prescriptions": list})
}

func stringsTrim(value string) string { return strings.TrimSpace(value) }

func decodeN(w http.ResponseWriter, r *http.Request, dest any, max int64) bool {
	r.Body = http.MaxBytesReader(w, r.Body, max)
	if err := json.NewDecoder(r.Body).Decode(dest); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return false
	}
	return true
}
