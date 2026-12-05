package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

type GoogleSettings struct {
	Enabled       bool   `json:"google_login_enabled"`
	WebClientID   string `json:"google_web_client_id"`
	AndroidClient string `json:"google_android_client_id"`
	IOSClient     string `json:"google_ios_client_id"`
	RedirectURI   string `json:"google_redirect_uri"`
	HasSecret     bool   `json:"has_client_secret"`
	SecretMask    string `json:"client_secret_mask"`
	Secret        string `json:"-"`
}

type MetricPoint struct {
	DeviceID   string         `json:"device_id"`
	Type       string         `json:"measurement_type"`
	At         time.Time      `json:"server_received_at"`
	Values     map[string]any `json:"values"`
	OutOfRange bool           `json:"out_of_range"`
	EventID    string         `json:"event_id"`
}

type Intake struct {
	ID            int64   `json:"id"`
	Prescription  int64   `json:"prescription_id"`
	PatientID     int64   `json:"patient_user_id"`
	ScheduledTime string  `json:"scheduled_time"`
	TakenAt       *string `json:"taken_at"`
	ConfirmedBy   *int64  `json:"confirmed_by_user_id"`
	ConfirmedRole string  `json:"confirmed_by_role"`
	Status        string  `json:"status"`
	Note          string  `json:"note"`
}

func (s *Store) GoogleSettings(ctx context.Context) (GoogleSettings, error) {
	rows, err := s.read.QueryContext(ctx, `SELECT key, value FROM system_settings`)
	if err != nil {
		return GoogleSettings{}, err
	}
	defer rows.Close()
	values := map[string]string{}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			return GoogleSettings{}, err
		}
		values[key] = value
	}
	secret := values["google_client_secret"]
	return GoogleSettings{
		Enabled:       values["google_login_enabled"] == "true",
		WebClientID:   values["google_web_client_id"],
		AndroidClient: values["google_android_client_id"],
		IOSClient:     values["google_ios_client_id"],
		RedirectURI:   values["google_redirect_uri"],
		HasSecret:     secret != "",
		SecretMask:    maskSecret(secret),
		Secret:        secret,
	}, rows.Err()
}

func (s *Store) SaveGoogleSettings(ctx context.Context, next GoogleSettings, keepSecret bool) (GoogleSettings, error) {
	current, err := s.GoogleSettings(ctx)
	if err != nil {
		return GoogleSettings{}, err
	}
	secret := next.Secret
	if keepSecret {
		secret = current.Secret
	}
	enabled := "false"
	if next.Enabled {
		enabled = "true"
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	pairs := [][2]string{
		{"google_login_enabled", enabled},
		{"google_web_client_id", strings.TrimSpace(next.WebClientID)},
		{"google_android_client_id", strings.TrimSpace(next.AndroidClient)},
		{"google_ios_client_id", strings.TrimSpace(next.IOSClient)},
		{"google_redirect_uri", strings.TrimSpace(next.RedirectURI)},
		{"google_client_secret", secret},
	}
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		for _, pair := range pairs {
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO system_settings(key, value, updated_at) VALUES (?, ?, ?)
				ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
				pair[0], pair[1], now); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return GoogleSettings{}, err
	}
	return s.GoogleSettings(ctx)
}

func (s *Store) BindDevice(ctx context.Context, patientID int64, deviceID string) error {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM devices WHERE device_id = ?`, deviceID).Scan(&n); err != nil {
			return err
		}
		if n == 0 {
			return ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `UPDATE devices SET owner_user_id = ? WHERE device_id = ?`, patientID, deviceID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE events SET owner_user_id = ? WHERE device_id = ?`, patientID, deviceID); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO device_owners(device_id, patient_user_id, created_at) VALUES (?, ?, ?)
			ON CONFLICT(device_id) DO UPDATE SET patient_user_id = excluded.patient_user_id`,
			deviceID, patientID, now)
		return err
	})
}

func (s *Store) LinkCaregiver(ctx context.Context, patientID int64, email string) (AppUser, error) {
	care, err := s.AppUserByEmail(ctx, email)
	if errors.Is(err, ErrNotFound) || care.Role != "caregiver" {
		if err != nil && !errors.Is(err, ErrNotFound) {
			return AppUser{}, err
		}
		return AppUser{}, ErrNotFound
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO patient_caregiver_links(patient_user_id, caregiver_user_id, status, created_at, updated_at)
			VALUES (?, ?, 'active', ?, ?)
			ON CONFLICT(patient_user_id, caregiver_user_id) DO UPDATE SET status = 'active', updated_at = excluded.updated_at`,
			patientID, care.ID, now, now)
		return err
	})
	return care, err
}

func (s *Store) UnlinkCaregiver(ctx context.Context, patientID, caregiverID int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM patient_caregiver_links WHERE patient_user_id = ? AND caregiver_user_id = ?`, patientID, caregiverID)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) PatientCaregivers(ctx context.Context, patientID int64) ([]AppUser, error) {
	return s.linkedUsers(ctx, `
		SELECT `+appUserCols+` FROM app_users
		WHERE id IN (SELECT caregiver_user_id FROM patient_caregiver_links WHERE patient_user_id = ? AND status = 'active')
		ORDER BY id`, patientID)
}

func (s *Store) CaregiverPatients(ctx context.Context, caregiverID int64) ([]AppUser, error) {
	return s.linkedUsers(ctx, `
		SELECT `+appUserCols+` FROM app_users
		WHERE id IN (SELECT patient_user_id FROM patient_caregiver_links WHERE caregiver_user_id = ? AND status = 'active')
		ORDER BY id`, caregiverID)
}

func (s *Store) linkedUsers(ctx context.Context, query string, id int64) ([]AppUser, error) {
	rows, err := s.read.QueryContext(ctx, query, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AppUser{}
	for rows.Next() {
		user, err := scanAppUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, user)
	}
	return out, rows.Err()
}

func (s *Store) DoctorCanSee(ctx context.Context, doctorID, patientID int64) error {
	var status string
	err := s.read.QueryRowContext(ctx, `SELECT verification_status FROM doctor_profiles WHERE user_id = ?`, doctorID).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) || status != "approved" {
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		return ErrNotApproved
	}
	var n int
	if err := s.read.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM patient_doctor_links
		WHERE doctor_user_id = ? AND patient_user_id = ? AND status = 'active'`, doctorID, patientID).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return ErrNotLinked
	}
	return nil
}

func (s *Store) PatientMetrics(ctx context.Context, patientID int64, kind, from, to string, limit int) ([]MetricPoint, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.read.QueryContext(ctx, `
		SELECT e.device_id, e.event_id, e.measurement_type, e.values_json, e.server_received_at
		FROM events e
		JOIN device_owners o ON o.device_id = e.device_id
		WHERE o.patient_user_id = ?
		  AND (? = '' OR e.measurement_type = ?)
		  AND (? = '' OR e.server_received_at >= ?)
		  AND (? = '' OR e.server_received_at <= ?)
		ORDER BY e.server_received_at DESC
		LIMIT ?`, patientID, kind, kind, from, from, to, to, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MetricPoint{}
	for rows.Next() {
		var point MetricPoint
		var values, at string
		if err := rows.Scan(&point.DeviceID, &point.EventID, &point.Type, &values, &at); err != nil {
			return nil, err
		}
		parsed, err := time.Parse(time.RFC3339Nano, at)
		if err != nil {
			parsed, _ = time.Parse(time.RFC3339, at)
		}
		point.At = parsed
		_ = json.Unmarshal([]byte(values), &point.Values)
		point.OutOfRange = outOfRange(point.Type, point.Values)
		out = append(out, point)
	}
	return out, rows.Err()
}

func (s *Store) RecordIntake(ctx context.Context, prescriptionID, actorID int64, role, scheduled, status, note string) (Intake, error) {
	if status != "taken" && status != "skipped" && status != "missed" {
		return Intake{}, ErrConflict
	}
	var patientID, doctorID int64
	err := s.read.QueryRowContext(ctx, `SELECT patient_user_id, doctor_user_id FROM prescriptions WHERE id = ?`, prescriptionID).Scan(&patientID, &doctorID)
	if errors.Is(err, sql.ErrNoRows) {
		return Intake{}, ErrNotFound
	}
	if err != nil {
		return Intake{}, err
	}
	allowed := actorID == patientID
	if !allowed && role == "caregiver" {
		var n int
		if err := s.read.QueryRowContext(ctx, `
			SELECT COUNT(1) FROM patient_caregiver_links
			WHERE patient_user_id = ? AND caregiver_user_id = ? AND status = 'active'`, patientID, actorID).Scan(&n); err != nil {
			return Intake{}, err
		}
		allowed = n > 0
	}
	if !allowed {
		return Intake{}, ErrNotLinked
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	var id int64
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `SELECT id FROM prescription_intakes WHERE prescription_id = ? AND scheduled_time = ?`, prescriptionID, scheduled).Scan(&id)
		if err == nil {
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		res, err := tx.ExecContext(ctx, `
			INSERT INTO prescription_intakes(prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			prescriptionID, patientID, scheduled, now, actorID, role, status, note, now)
		if err != nil {
			if isUnique(err) {
				return tx.QueryRowContext(ctx, `SELECT id FROM prescription_intakes WHERE prescription_id = ? AND scheduled_time = ?`, prescriptionID, scheduled).Scan(&id)
			}
			return err
		}
		id, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return Intake{}, err
	}
	return s.intakeByID(ctx, id)
}

func (s *Store) PrescriptionIntakes(ctx context.Context, prescriptionID, doctorID int64) ([]Intake, error) {
	var owner int64
	err := s.read.QueryRowContext(ctx, `SELECT doctor_user_id FROM prescriptions WHERE id = ?`, prescriptionID).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if owner != doctorID {
		return nil, ErrNotLinked
	}
	rows, err := s.read.QueryContext(ctx, `
		SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
		FROM prescription_intakes WHERE prescription_id = ? ORDER BY scheduled_time`, prescriptionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return collectIntakes(rows)
}

func (s *Store) TodayIntakes(ctx context.Context, patientID int64, day string) ([]Intake, error) {
	rows, err := s.read.QueryContext(ctx, `
		SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
		FROM prescription_intakes
		WHERE patient_user_id = ? AND scheduled_time LIKE ?
		ORDER BY scheduled_time`, patientID, day+"%")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return collectIntakes(rows)
}

func (s *Store) CaregiverLinked(ctx context.Context, caregiverID, patientID int64) (bool, error) {
	var n int
	err := s.read.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM patient_caregiver_links
		WHERE caregiver_user_id = ? AND patient_user_id = ? AND status = 'active'`, caregiverID, patientID).Scan(&n)
	return n > 0, err
}

func (s *Store) intakeByID(ctx context.Context, id int64) (Intake, error) {
	row := s.read.QueryRowContext(ctx, `
		SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
		FROM prescription_intakes WHERE id = ?`, id)
	item, err := scanIntake(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Intake{}, ErrNotFound
	}
	return item, err
}

func collectIntakes(rows *sql.Rows) ([]Intake, error) {
	out := []Intake{}
	for rows.Next() {
		item, err := scanIntake(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func scanIntake(row rowScanner) (Intake, error) {
	var item Intake
	var taken sql.NullString
	var by sql.NullInt64
	err := row.Scan(&item.ID, &item.Prescription, &item.PatientID, &item.ScheduledTime, &taken, &by, &item.ConfirmedRole, &item.Status, &item.Note)
	if err != nil {
		return Intake{}, err
	}
	if taken.Valid {
		item.TakenAt = &taken.String
	}
	if by.Valid {
		item.ConfirmedBy = &by.Int64
	}
	return item, nil
}

func maskSecret(secret string) string {
	if secret == "" {
		return ""
	}
	if len(secret) <= 4 {
		return "****"
	}
	return "••••" + secret[len(secret)-4:]
}

func outOfRange(kind string, values map[string]any) bool {
	num := func(key string) (float64, bool) {
		value, ok := values[key]
		if !ok {
			return 0, false
		}
		switch n := value.(type) {
		case float64:
			return n, true
		case int:
			return float64(n), true
		default:
			return 0, false
		}
	}
	switch kind {
	case "heart_rate":
		if bpm, ok := num("bpm"); ok {
			return bpm < 50 || bpm > 100
		}
	case "blood_pressure":
		sys, okS := num("systolic")
		dia, okD := num("diastolic")
		return (okS && (sys < 90 || sys > 140)) || (okD && (dia < 60 || dia > 90))
	case "spo2":
		if spo2, ok := num("spo2"); ok {
			return spo2 < 95
		}
	case "temperature":
		if c, ok := num("celsius"); ok {
			return c < 36 || c > 37.5
		}
	}
	return false
}
