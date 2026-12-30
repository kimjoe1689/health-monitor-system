package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"github.com/kimjoe1689/health-monitor-system/server/internal/google"
	"github.com/kimjoe1689/health-monitor-system/server/internal/store"
	"github.com/kimjoe1689/health-monitor-system/server/internal/web"
	"github.com/kimjoe1689/health-monitor-system/server/metrics"
	"github.com/kimjoe1689/health-monitor-system/server/schema"
)

// Option adjusts New.
type Option func(*options)

type options struct {
	logger      *slog.Logger
	maxInFlight int
	queueWait   time.Duration
	draining    func() bool
	demo        bool
}

// WithLogger sets the logger for panics and store failures.
func WithLogger(logger *slog.Logger) Option {
	return func(o *options) { o.logger = logger }
}

// WithMaxInFlight bounds concurrent API requests (default 256).
func WithMaxInFlight(n int, queueWait time.Duration) Option {
	return func(o *options) { o.maxInFlight, o.queueWait = n, queueWait }
}

// WithDraining makes /ready report 503 once draining returns true.
func WithDraining(draining func() bool) Option {
	return func(o *options) { o.draining = draining }
}

// WithDemoMode accepts the password this repository used to publish. Only for
// servers that seed the demo accounts.
func WithDemoMode(demo bool) Option {
	return func(o *options) { o.demo = demo }
}

// New builds the collector ingest API and caregiver dashboard.
// Missing credentials are rejected. Device tokens cannot read the dashboard,
// and caregiver tokens cannot ingest or administer devices.
func New(st *store.Store, staleAfter time.Duration, opts ...Option) http.Handler {
	if staleAfter <= 0 {
		staleAfter = 15 * time.Minute
	}
	o := options{logger: slog.Default(), maxInFlight: 256, queueWait: 2 * time.Second, draining: func() bool { return false }}
	for _, opt := range opts {
		opt(&o)
	}
	h := &handler{store: st, staleAfter: staleAfter, logger: o.logger, draining: o.draining, registerLimit: newRateWindow(), google: &google.Verifier{}, demo: o.demo}
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(recoverer(o.logger))
	r.Use(cors)
	r.Use(limitBody)
	r.Get("/health", h.health)
	r.Get("/ready", h.ready)

	r.Group(func(r chi.Router) {
		r.Use(limitInFlight(o.maxInFlight, o.queueWait))
		r.Use(middleware.Timeout(30 * time.Second))
		r.Get("/", web.Handler())
		r.Head("/", web.Handler())
		r.Post("/api/v1/auth/register", h.registerAccount)
		r.Post("/api/v1/auth/login", h.login)
		r.Post("/api/v1/auth/google", h.loginGoogle)
		r.Post("/api/v1/auth/google/bind", h.bindGoogle)
		r.Post("/api/v1/admin/login", h.adminLogin)
		r.Post("/api/v1/auth/logout", h.logout)
		r.Get("/api/v1/auth/me", h.accountMe)
		r.Put("/api/v1/doctor/profile", h.saveDoctorProfile)
		r.Get("/api/v1/doctor/profile", h.getDoctorProfile)
		r.Post("/api/v1/doctor/credentials", h.saveDoctorCredential)
		r.Get("/api/v1/doctor/patients", h.doctorPatients)
		r.Post("/api/v1/doctor/prescriptions", h.createPrescription)
		r.Get("/api/v1/doctor/prescriptions", h.doctorPrescriptions)
		r.Get("/api/v1/doctors", h.listApprovedDoctors)
		r.Post("/api/v1/patient/select-doctor", h.selectDoctor)
		r.Get("/api/v1/patient/doctor", h.selectedDoctor)
		r.Get("/api/v1/patient/prescriptions", h.patientPrescriptions)
		r.Post("/api/v1/patient/devices/{device_id}/bind", h.bindDevice)
		r.Delete("/api/v1/patient/devices/{device_id}/bind", h.unbindDevice)
		r.Post("/api/v1/patient/caregivers", h.linkCaregiver)
		r.Delete("/api/v1/patient/caregivers/{caregiver_user_id}", h.unlinkCaregiver)
		r.Get("/api/v1/patient/caregivers", h.patientCaregivers)
		r.Get("/api/v1/caregiver/patients", h.caregiverPatients)
		r.Get("/api/v1/caregiver/prescriptions", h.caregiverPrescriptions)
		r.Get("/api/v1/doctor/patients/{patient_user_id}/metrics", h.patientMetrics)
		r.Post("/api/v1/prescriptions/{id}/intake", h.recordIntake)
		r.Get("/api/v1/doctor/prescriptions/{id}/intakes", h.prescriptionIntakes)
		r.Get("/api/v1/auth/google/config", h.publicGoogleConfig)
		r.Get("/api/v1/devices/me", h.me)
		r.Post("/api/v1/devices/register", h.registerDevice)
		r.Post("/api/v1/devices/pair", h.pair)
		r.Post("/api/v1/devices/{device_id}/events", h.ingest)
		r.Get("/api/v1/devices/{device_id}/events/{event_id}", h.readBack)

		r.Group(func(r chi.Router) {
			r.Use(h.requireUser)
			r.Get("/api/v1/dashboard/events", h.events)
			r.Get("/api/v1/dashboard/devices", h.devices)
			r.Get("/api/v1/dashboard/conflicts", h.conflicts)
			r.Get("/api/v1/dashboard/series", h.series)
			r.Get("/api/v1/exports/events.json", h.exportJSON)
			r.Get("/api/v1/exports/events.csv", h.exportCSV)
			r.Get("/api/v1/exports/reconciliation.json", h.exportReconciliation)
			r.Get("/api/v1/exports/rq1.json", h.exportRQ1)
			r.Get("/api/v1/exports/rq2.json", h.exportRQ2)
			r.Get("/api/v1/exports/rq3.json", h.exportRQ3)
			r.Get("/api/v1/exports/rq4.json", h.exportRQ4)
			r.Get("/api/v1/ground-truth", h.listGroundTruth)
			r.Post("/api/v1/ground-truth", h.addGroundTruth)
			r.Post("/api/v1/ground-truth/import", h.importGroundTruth)
			r.With(h.requireAdmin).Get("/api/v1/admin/settings/google-oauth", h.getGoogleSettings)
			r.With(h.requireAdmin).Put("/api/v1/admin/settings/google-oauth", h.putGoogleSettings)
			r.With(h.requireAdmin).Get("/api/v1/admin/doctors", h.adminDoctors)
			r.With(h.requireAdmin).Get("/api/v1/admin/doctors/{user_id}/credential", h.adminDoctorCredential)
			r.With(h.requireAdmin).Post("/api/v1/admin/doctors/{user_id}/review", h.reviewDoctor)
			r.With(h.requireAdmin).Get("/api/v1/admin/prescriptions", h.adminPrescriptions)
			r.With(h.requireAdmin).Get("/api/v1/admin/users/by-email", h.adminUserByEmail)
			r.With(h.requireAdmin).Get("/api/v1/admin/users", h.adminListUsers)
			r.With(h.requireAdmin).Put("/api/v1/admin/accounts/{kind}/{id}", h.updateManagedAccount)
			r.With(h.requireAdmin).Post("/api/v1/admin/accounts/{kind}/{id}/status", h.setManagedAccountStatus)
			r.With(h.requireAdmin).Post("/api/v1/admin/accounts", h.createManagedAccount)
			r.With(h.requireAdmin).Post("/api/v1/admin/devices/{device_id}/owner", h.assignDeviceOwner)
			r.With(h.requireAdmin).Post("/api/v1/admin/users", h.createUser)
			r.With(h.requireAdmin).Post("/api/v1/admin/devices", h.createDevice)
			r.With(h.requireAdmin).Post("/api/v1/admin/devices/{device_id}/tokens", h.createToken)
			r.With(h.requireAdmin).Delete("/api/v1/admin/devices/{device_id}/tokens", h.revokeTokens)
			r.With(h.requireAdmin).Post("/api/v1/admin/devices/{device_id}/pairing-codes", h.createPairingCode)
		})
	})
	return r
}

type handler struct {
	store         *store.Store
	staleAfter    time.Duration
	logger        *slog.Logger
	draining      func() bool
	registerLimit *rateWindow
	google        *google.Verifier
	demo          bool
}

// storeError maps persistence failures. A database that stays locked is a
// retryable 503; anything else is logged and answered with msg.
func (h *handler) storeError(w http.ResponseWriter, r *http.Request, err error, msg string) {
	if errors.Is(err, context.Canceled) && r.Context().Err() != nil {
		return
	}
	if errors.Is(err, store.ErrBusy) {
		w.Header().Set("Retry-After", "1")
		writeError(w, http.StatusServiceUnavailable, "server busy")
		return
	}
	h.logger.Error(msg, "err", err, "path", r.URL.Path, "request_id", middleware.GetReqID(r.Context()))
	writeError(w, http.StatusInternalServerError, msg)
}

type principal struct {
	role  string
	actor store.Actor
}

func (h *handler) registerDevice(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DeviceID    string `json:"device_id"`
		Name        string `json:"name"`
		DeviceToken string `json:"device_token"`
	}
	if r.Body != nil {
		dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
		if err := dec.Decode(&body); err != nil && !errors.Is(err, io.EOF) {
			writeError(w, http.StatusBadRequest, "invalid JSON")
			return
		}
	}
	id := strings.TrimSpace(body.DeviceID)
	if id == "" {
		id = "phone-" + strings.ReplaceAll(newID(), "-", "")
	}
	if !pathToken(id) {
		writeError(w, http.StatusBadRequest, "device_id must be a path-safe token")
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		name = "bylwapp"
	}
	if len(name) > 80 {
		name = name[:80]
	}
	registrar, err := h.registrar(r)
	if err != nil {
		h.storeError(w, r, err, "register failed")
		return
	}
	token, err := h.store.RegisterCollector(r.Context(), id, name, registrar, strings.TrimSpace(body.DeviceToken))
	if errors.Is(err, store.ErrLoginRequired) {
		writeError(w, http.StatusUnauthorized, "sign-in or device token required")
		return
	}
	if errors.Is(err, store.ErrForbidden) {
		writeError(w, http.StatusForbidden, "device authorization required")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "register failed")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{
		"token":     token,
		"device_id": id,
		"note":      tokenNote,
	})
}

const tokenNote = "Store this token on the collector. It is not shown again."

func (h *handler) me(w http.ResponseWriter, r *http.Request) {
	deviceID, ok := h.devicePrincipal(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"device_id": deviceID})
}

func (h *handler) pair(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Code string `json:"code"`
	}
	if !decode(w, r, &body) {
		return
	}
	code := strings.TrimSpace(body.Code)
	if !sixDigits(code) {
		writeError(w, http.StatusBadRequest, "pairing code rejected")
		return
	}
	attempt, err := h.store.StartPairing(r.Context(), clientIP(r))
	if err != nil {
		h.storeError(w, r, err, "pairing failed")
		return
	}
	if attempt.RetryAfter > 0 {
		tooMany(w, attempt.RetryAfter)
		return
	}
	token, deviceID, err := h.store.RedeemPairingCode(r.Context(), code)
	if errors.Is(err, store.ErrPairingRejected) {
		writeError(w, http.StatusBadRequest, "pairing code rejected")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "pairing failed")
		return
	}
	if !h.finishAttempt(w, r, attempt, "pairing failed") {
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"token": token, "device_id": deviceID, "note": tokenNote})
}

func sixDigits(code string) bool {
	if len(code) != 6 {
		return false
	}
	for _, c := range code {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

func (h *handler) createPairingCode(w http.ResponseWriter, r *http.Request) {
	deviceID := chi.URLParam(r, "device_id")
	issued, err := h.store.IssuePairingCode(r.Context(), deviceID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "device not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "pairing code failed")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"code":        issued.Code,
		"device_id":   deviceID,
		"expires_at":  issued.ExpiresAt,
		"ttl_seconds": int(store.PairingTTL / time.Second),
	})
}

func pathToken(value string) bool {
	if len(value) < 1 || len(value) > 128 {
		return false
	}
	for _, r := range value {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '.' || r == '_' || r == '-':
		default:
			return false
		}
	}
	return true
}

func newID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return strings.ReplaceAll(time.Now().UTC().Format("20060102150405.000000000"), ".", "")
	}
	return hex.EncodeToString(buf)
}

func (h *handler) health(w http.ResponseWriter, r *http.Request) {
	if err := h.store.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "degraded"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "time": time.Now().UTC().Format(time.RFC3339)})
}

// ready is for load balancers: it fails while draining for shutdown and
// until the database answers with a migrated schema.
func (h *handler) ready(w http.ResponseWriter, r *http.Request) {
	if h.draining() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "draining"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := h.store.Ready(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "not_ready"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func (h *handler) login(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if !decode(w, r, &body) {
		return
	}
	username := strings.TrimSpace(body.Username)
	if username != "" && strings.TrimSpace(body.Email) == "" {
		attempt, ok := h.guardLogin(w, r, store.ActorClient, username, body.Password)
		if !ok {
			return
		}
		token, user, err := h.store.LoginAppUserByUsername(r.Context(), username, body.Password, 12*time.Hour)
		if err == nil {
			if !h.finishAttempt(w, r, attempt, "login failed") {
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{
				"token": token, "username": user.Username, "email": user.Email, "display_name": user.DisplayName,
				"role": user.Role, "roles": user.Roles, "audience": "client", "user": publicAppUser(user),
			})
			return
		}
		if !errors.Is(err, store.ErrNotFound) {
			h.storeError(w, r, err, "login failed")
			return
		}
		staff, err := h.store.HasConsoleUsername(r.Context(), username)
		if err != nil {
			h.storeError(w, r, err, "login failed")
			return
		}
		if staff {
			writeError(w, http.StatusBadRequest, "console sign-in is separate")
			return
		}
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	if username != "" {
		writeError(w, http.StatusBadRequest, "console sign-in is separate")
		return
	}
	if strings.TrimSpace(body.Email) == "" {
		writeError(w, http.StatusBadRequest, "email is required")
		return
	}
	h.loginAccount(w, r, body.Email, body.Password)
}

func (h *handler) adminLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if !decode(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.Email) != "" {
		writeError(w, http.StatusBadRequest, "client sign-in is separate")
		return
	}
	username := strings.TrimSpace(body.Username)
	attempt, ok := h.guardLogin(w, r, store.ActorConsole, username, body.Password)
	if !ok {
		return
	}
	token, user, err := h.store.Login(r.Context(), username, body.Password, 12*time.Hour)
	if err == nil {
		if !h.finishAttempt(w, r, attempt, "login failed") {
			return
		}
		if loaded, loadErr := h.store.UserByToken(r.Context(), token); loadErr == nil {
			user = loaded
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"token": token, "role": user.Role, "roles": user.Roles, "username": user.Username, "audience": "console",
		})
		return
	}
	if !errors.Is(err, store.ErrNotFound) {
		h.storeError(w, r, err, "login failed")
		return
	}
	email, emailErr := account.NormalizeGoogleEmail(username)
	if emailErr != nil {
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	token, appUser, err := h.store.LoginAppUser(r.Context(), email, body.Password, 12*time.Hour)
	if err != nil || !appUser.HasRole("admin") {
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}
	if !h.finishAttempt(w, r, attempt, "login failed") {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token, "role": "admin", "roles": appUser.Roles, "username": email, "audience": "console",
	})
}

func (h *handler) ingest(w http.ResponseWriter, r *http.Request) {
	deviceID, ok := h.devicePrincipal(w, r)
	if !ok {
		return
	}
	if chi.URLParam(r, "device_id") != deviceID {
		writeJSON(w, http.StatusForbidden, map[string]string{
			"error":     "device token does not match the path",
			"device_id": deviceID,
		})
		return
	}
	var body struct {
		Event       schema.Event `json:"event"`
		PayloadHash string       `json:"payload_hash"`
	}
	if !decode(w, r, &body) {
		return
	}
	event, err := schema.Prepare(body.Event)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if event.DeviceID != deviceID {
		writeError(w, http.StatusBadRequest, "event.device_id does not match the path")
		return
	}
	hash, canonical, err := schema.PayloadHash(event)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !strings.EqualFold(strings.TrimSpace(body.PayloadHash), hash) {
		writeError(w, http.StatusBadRequest, "payload_hash does not match the canonical event")
		return
	}
	outcome, err := h.store.Ingest(r.Context(), event, hash, string(canonical))
	if err != nil {
		h.storeError(w, r, err, "ingest failed")
		return
	}
	status := http.StatusCreated
	switch outcome.Result {
	case "duplicate":
		status = http.StatusOK
	case "conflict":
		status = http.StatusConflict
	}
	writeJSON(w, status, map[string]any{
		"result":             outcome.Result,
		"event_id":           event.EventID,
		"payload_hash":       outcome.PayloadHash,
		"server_received_at": outcome.ServerReceivedAt.UTC().Format(time.RFC3339Nano),
	})
}

func (h *handler) readBack(w http.ResponseWriter, r *http.Request) {
	deviceID := chi.URLParam(r, "device_id")
	if user, ok := h.userIfAny(r); ok {
		if user.role != "admin" && user.role != "caregiver" {
			writeError(w, http.StatusForbidden, "forbidden")
			return
		}
	} else {
		tokenDevice, ok := h.devicePrincipal(w, r)
		if !ok {
			return
		}
		if tokenDevice != deviceID {
			writeError(w, http.StatusForbidden, "device token does not match the path")
			return
		}
	}
	item, err := h.store.GetEvent(r.Context(), deviceID, chi.URLParam(r, "event_id"))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "read failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"result":             "stored",
		"event":              json.RawMessage(item.CanonicalJSON),
		"payload_hash":       item.PayloadHash,
		"server_received_at": item.ServerReceivedAt.UTC().Format(time.RFC3339Nano),
	})
}

func (h *handler) events(w http.ResponseWriter, r *http.Request) {
	items, err := h.store.ListEvents(r.Context(), 100, strings.TrimSpace(r.URL.Query().Get("owner")))
	if err != nil {
		h.storeError(w, r, err, "list failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"note":   "最近 100 条是可见性视图，不是丢失清单，也不是论文第四章的结果。",
		"events": items,
	})
}

func (h *handler) devices(w http.ResponseWriter, r *http.Request) {
	items, err := h.store.DeviceStatuses(r.Context(), h.staleAfter)
	if err != nil {
		h.storeError(w, r, err, "status failed")
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (h *handler) conflicts(w http.ResponseWriter, r *http.Request) {
	items, err := h.store.Conflicts(r.Context(), 100)
	if err != nil {
		h.storeError(w, r, err, "conflicts failed")
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (h *handler) series(w http.ResponseWriter, r *http.Request) {
	kind := r.URL.Query().Get("type")
	if kind == "" {
		writeError(w, http.StatusBadRequest, "type is required")
		return
	}
	points, err := h.store.Series(r.Context(), r.URL.Query().Get("device_id"), kind, 100)
	if err != nil {
		h.storeError(w, r, err, "series failed")
		return
	}
	writeJSON(w, http.StatusOK, points)
}

func (h *handler) exportJSON(w http.ResponseWriter, r *http.Request) {
	items, err := h.store.ListAllEvents(r.Context())
	if err != nil {
		h.storeError(w, r, err, "export failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="events.json"`)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"note":   "Raw server receipt log. Not a Chapter 4 result.",
		"events": items,
	})
}

func (h *handler) exportCSV(w http.ResponseWriter, r *http.Request) {
	items, err := h.store.ListAllEvents(r.Context())
	if err != nil {
		h.storeError(w, r, err, "export failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="events.csv"`)
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{"server_received_at", "device_id", "event_id", "payload_hash", "measurement_type", "unit", "sensor_address", "sensor_kind", "sensor_model", "monotonic_us", "wall_time_utc", "clock_state", "operating_state", "values_json"})
	for _, item := range items {
		wall := ""
		if item.Event.WallTimeUTC != nil {
			wall = *item.Event.WallTimeUTC
		}
		values, _ := json.Marshal(item.Event.Values)
		_ = cw.Write([]string{
			item.ServerReceivedAt.UTC().Format(time.RFC3339Nano),
			item.Event.DeviceID, item.Event.EventID, item.PayloadHash, item.Event.MeasurementType, item.Event.Unit,
			item.Event.SensorAddress, item.Event.SensorKind, item.Event.SensorModel,
			itoa(item.Event.MonotonicUS), wall, item.Event.ClockState, item.Event.OperatingState, string(values),
		})
	}
	cw.Flush()
}

func (h *handler) exportReconciliation(w http.ResponseWriter, r *http.Request) {
	stored, duplicates, conflicts, err := h.store.Counts(r.Context())
	if err != nil {
		h.storeError(w, r, err, "reconciliation failed")
		return
	}
	rows, err := h.store.Conflicts(r.Context(), 500)
	if err != nil {
		h.storeError(w, r, err, "reconciliation failed")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"note": "Server-side receipt reconciliation. Duplicate and conflict counts are ingest attempts. This file does not estimate data loss and is not a Chapter 4 result.",
		"counts": map[string]int{
			"stored_events":  stored,
			"duplicate_acks": duplicates,
			"conflicts":      conflicts,
		},
		"conflicts": rows,
	})
}

func (h *handler) reports(r *http.Request) (metrics.RQ1, metrics.RQ2, metrics.RQ3, metrics.RQ4, error) {
	events, ledger, err := h.store.Evidence(r.Context())
	if err != nil {
		return metrics.RQ1{}, metrics.RQ2{}, metrics.RQ3{}, metrics.RQ4{}, err
	}
	stored, duplicates, conflicts, err := h.store.Counts(r.Context())
	if err != nil {
		return metrics.RQ1{}, metrics.RQ2{}, metrics.RQ3{}, metrics.RQ4{}, err
	}
	return metrics.SummarizeRQ1(events, ledger), metrics.SummarizeRQ2(events, ledger), metrics.SummarizeRQ3(stored, duplicates, conflicts), metrics.SummarizeRQ4(events), nil
}

func (h *handler) exportRQ1(w http.ResponseWriter, r *http.Request) {
	rq1, _, _, _, err := h.reports(r)
	if err != nil {
		h.storeError(w, r, err, "rq1 failed")
		return
	}
	writeJSON(w, http.StatusOK, rq1)
}

func (h *handler) exportRQ2(w http.ResponseWriter, r *http.Request) {
	_, rq2, _, _, err := h.reports(r)
	if err != nil {
		h.storeError(w, r, err, "rq2 failed")
		return
	}
	writeJSON(w, http.StatusOK, rq2)
}

func (h *handler) exportRQ3(w http.ResponseWriter, r *http.Request) {
	_, _, rq3, _, err := h.reports(r)
	if err != nil {
		h.storeError(w, r, err, "rq3 failed")
		return
	}
	writeJSON(w, http.StatusOK, rq3)
}

func (h *handler) exportRQ4(w http.ResponseWriter, r *http.Request) {
	_, _, _, rq4, err := h.reports(r)
	if err != nil {
		h.storeError(w, r, err, "rq4 failed")
		return
	}
	writeJSON(w, http.StatusOK, rq4)
}

func (h *handler) listGroundTruth(w http.ResponseWriter, r *http.Request) {
	rows, err := h.store.ListGroundTruth(r.Context())
	if err != nil {
		h.storeError(w, r, err, "ledger failed")
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (h *handler) addGroundTruth(w http.ResponseWriter, r *http.Request) {
	var body store.GroundTruth
	if !decode(w, r, &body) {
		return
	}
	if body.ObservedAt.IsZero() {
		body.ObservedAt = time.Now().UTC()
	}
	if body.DeviceID == "" || body.MatchKey == "" || body.ReferenceType == "" || body.Observer == "" {
		writeError(w, http.StatusBadRequest, "device_id, match_key, reference_type, and observer are required")
		return
	}
	if err := h.store.AddGroundTruth(r.Context(), body); err != nil {
		writeError(w, http.StatusBadRequest, "could not save ground truth")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"status": "stored"})
}

func (h *handler) importGroundTruth(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	rows, err := csv.NewReader(r.Body).ReadAll()
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid CSV")
		return
	}
	batch := []store.GroundTruth{}
	for i, row := range rows {
		if i == 0 && len(row) > 0 && row[0] == "device_id" {
			continue
		}
		if len(row) < 6 {
			continue
		}
		observed, err := time.Parse(time.RFC3339, row[4])
		if err != nil {
			writeError(w, http.StatusBadRequest, "observed_at must be RFC3339")
			return
		}
		notes := ""
		if len(row) > 6 {
			notes = row[6]
		}
		batch = append(batch, store.GroundTruth{
			DeviceID: row[0], MatchKey: row[1], ReferenceType: row[2], ReferenceValue: row[3],
			ObservedAt: observed, Observer: row[5], Notes: notes,
		})
	}
	if err := h.store.AddGroundTruthRows(r.Context(), batch); err != nil {
		if errors.Is(err, store.ErrBusy) {
			h.storeError(w, r, err, "could not import a row")
			return
		}
		writeError(w, http.StatusBadRequest, "could not import a row")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]int{"imported": len(batch)})
}

func (h *handler) createUser(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Role     string `json:"role"`
	}
	if !decode(w, r, &body) {
		return
	}
	if len(body.Password) < 8 {
		writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	if err := h.store.CreateUser(r.Context(), strings.TrimSpace(body.Username), body.Password, body.Role, 0); err != nil {
		writeError(w, http.StatusBadRequest, "could not create user")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"username": body.Username, "role": body.Role})
}

func (h *handler) createDevice(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DeviceID string `json:"device_id"`
		Name     string `json:"name"`
	}
	if !decode(w, r, &body) {
		return
	}
	if err := h.store.UpsertDevice(r.Context(), strings.TrimSpace(body.DeviceID), strings.TrimSpace(body.Name)); err != nil {
		writeError(w, http.StatusBadRequest, "could not save device")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"device_id": body.DeviceID, "name": body.Name})
}

func (h *handler) createToken(w http.ResponseWriter, r *http.Request) {
	staff, _ := principalFrom(r.Context())
	token, err := h.store.IssueDeviceToken(r.Context(), staff.actor, chi.URLParam(r, "device_id"))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "device not found")
		return
	}
	if err != nil {
		h.storeError(w, r, err, "token failed")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{
		"token": token,
		"note":  tokenNote,
	})
}

func (h *handler) requireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, ok := h.userIfAny(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "login required")
			return
		}
		// These routes read every patient. A console account that is only a
		// doctor or a patient uses the per-patient routes instead.
		if user.role != "admin" && user.role != "caregiver" {
			writeError(w, http.StatusForbidden, "forbidden")
			return
		}
		next.ServeHTTP(w, r.WithContext(withPrincipal(r.Context(), user)))
	})
}

func (h *handler) requireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, _ := principalFrom(r.Context())
		if user.role != "admin" {
			writeError(w, http.StatusForbidden, "admin required")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (h *handler) devicePrincipal(w http.ResponseWriter, r *http.Request) (string, bool) {
	token := bearer(r)
	if token == "" {
		writeError(w, http.StatusUnauthorized, "device token required")
		return "", false
	}
	deviceID, err := h.store.DeviceByToken(r.Context(), token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "device token rejected")
		return "", false
	}
	return deviceID, true
}

func (h *handler) userIfAny(r *http.Request) (principal, bool) {
	token := bearer(r)
	if token == "" {
		return principal{}, false
	}
	user, err := h.store.UserByToken(r.Context(), token)
	if err == nil {
		return principal{role: user.Role, actor: store.Actor{Kind: store.ActorConsole, ID: user.ID}}, true
	}
	if !errors.Is(err, store.ErrNotFound) {
		return principal{}, false
	}
	account, err := h.store.AppUserByToken(r.Context(), token)
	if err != nil || !account.HasRole("admin") {
		return principal{}, false
	}
	return principal{role: "admin", actor: store.Actor{Kind: store.ActorClient, ID: account.ID}}, true
}

func bearer(r *http.Request) string {
	value := r.Header.Get("Authorization")
	const prefix = "Bearer "
	if !strings.HasPrefix(value, prefix) {
		return ""
	}
	return strings.TrimSpace(strings.TrimPrefix(value, prefix))
}

func decode(w http.ResponseWriter, r *http.Request, dest any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.NewDecoder(r.Body).Decode(dest); err != nil && !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "invalid JSON")
		return false
	}
	return true
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type ctxKey int

const principalKey ctxKey = 1

func withPrincipal(ctx context.Context, user principal) context.Context {
	return context.WithValue(ctx, principalKey, user)
}

func principalFrom(ctx context.Context) (principal, bool) {
	user, ok := ctx.Value(principalKey).(principal)
	return user, ok
}

func itoa(value int64) string {
	return strconvFormat(value)
}

func strconvFormat(value int64) string {
	if value == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	neg := value < 0
	if neg {
		value = -value
	}
	for value > 0 {
		i--
		buf[i] = byte('0' + value%10)
		value /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}
