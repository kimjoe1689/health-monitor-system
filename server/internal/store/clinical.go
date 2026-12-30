package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"
)

// DoctorProfile is a doctor's public biography plus private credential fields.
// LicenseData is omitted from list JSON by the HTTP layer.
type DoctorProfile struct {
	UserID        int64      `json:"user_id"`
	Email         string     `json:"email,omitempty"`
	DisplayName   string     `json:"display_name"`
	Specialty     string     `json:"specialty"`
	Hospital      string     `json:"hospital"`
	Years         int        `json:"years_experience"`
	Bio           string     `json:"bio"`
	LicenseNumber string     `json:"license_number,omitempty"`
	LicenseName   string     `json:"license_file_name,omitempty"`
	LicenseMIME   string     `json:"license_mime_type,omitempty"`
	LicenseData   string     `json:"license_data_base64,omitempty"`
	Status        string     `json:"verification_status"`
	ReviewNote    string     `json:"review_note"`
	ReviewedBy    *int64     `json:"reviewed_by"`
	ReviewedAt    *time.Time `json:"reviewed_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
}

type Prescription struct {
	ID           int64     `json:"id"`
	DoctorID     int64     `json:"doctor_user_id"`
	PatientID    int64     `json:"patient_user_id"`
	DoctorName   string    `json:"doctor_name,omitempty"`
	Specialty    string    `json:"specialty,omitempty"`
	PatientName  string    `json:"patient_name,omitempty"`
	PatientEmail string    `json:"patient_email,omitempty"`
	Medication   string    `json:"medication_name"`
	Dosage       string    `json:"dosage"`
	Frequency    string    `json:"frequency"`
	DurationDays int       `json:"duration_days"`
	Instructions string    `json:"instructions"`
	Status       string    `json:"status"`
	CreatedAt    time.Time `json:"created_at"`
}

// SaveDoctorProfile upserts biography fields and leaves the review state alone.
func (s *Store) SaveDoctorProfile(ctx context.Context, userID int64, specialty, hospital, bio string, years int) (DoctorProfile, error) {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE doctor_profiles
			SET specialty = ?, hospital = ?, years_experience = ?, bio = ?, updated_at = ?
			WHERE user_id = ?`, specialty, hospital, years, bio, now, userID)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			_, err = tx.ExecContext(ctx, `
				INSERT INTO doctor_profiles(user_id, specialty, hospital, years_experience, bio, verification_status, created_at, updated_at)
				VALUES (?, ?, ?, ?, ?, 'unverified', ?, ?)`, userID, specialty, hospital, years, bio, now, now)
		}
		return err
	})
	if err != nil {
		return DoctorProfile{}, err
	}
	return s.DoctorProfile(ctx, userID, false)
}

// SaveDoctorCredential stores a license and moves the profile to pending.
func (s *Store) SaveDoctorCredential(ctx context.Context, userID int64, number, fileName, mime, data string) (DoctorProfile, error) {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE doctor_profiles
			SET license_number = ?, license_file_name = ?, license_mime_type = ?, license_data_base64 = ?,
			    verification_status = 'pending', review_note = '', reviewed_by = NULL, reviewed_at = NULL, updated_at = ?
			WHERE user_id = ?`, number, fileName, mime, data, now, userID)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n > 0 {
			return nil
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO doctor_profiles(user_id, license_number, license_file_name, license_mime_type, license_data_base64,
				verification_status, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`, userID, number, fileName, mime, data, now, now)
		return err
	})
	if err != nil {
		return DoctorProfile{}, err
	}
	return s.DoctorProfile(ctx, userID, true)
}

// ReviewDoctor records an approve or reject decision. Repeating it is safe.
func (s *Store) ReviewDoctor(ctx context.Context, userID, reviewer int64, decision, note string) (DoctorProfile, error) {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	var found bool
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE doctor_profiles
			SET verification_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
			WHERE user_id = ?`, decision, note, reviewer, now, now, userID)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		found = n > 0
		return err
	})
	if err != nil {
		return DoctorProfile{}, err
	}
	if !found {
		return DoctorProfile{}, ErrNotFound
	}
	return s.DoctorProfile(ctx, userID, true)
}

// DoctorProfile loads one profile. includeLicense keeps the file payload.
func (s *Store) DoctorProfile(ctx context.Context, userID int64, includeLicense bool) (DoctorProfile, error) {
	cols := profileCols(includeLicense)
	row := s.read.QueryRowContext(ctx, `
		SELECT `+cols+`
		FROM doctor_profiles p JOIN app_users u ON u.id = p.user_id
		WHERE p.user_id = ?`, userID)
	profile, err := scanProfile(row, includeLicense)
	if errors.Is(err, sql.ErrNoRows) {
		return DoctorProfile{}, ErrNotFound
	}
	return profile, err
}

// SearchDoctors lists profiles for admins, or only approved doctors when publicOnly.
func (s *Store) SearchDoctors(ctx context.Context, status, email, specialty, q string, publicOnly bool, limit, offset int) ([]DoctorProfile, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	statusQ := status
	if publicOnly {
		statusQ = "approved"
	}
	if statusQ == "all" {
		statusQ = ""
	}
	rows, err := s.read.QueryContext(ctx, `
		SELECT `+profileCols(false)+`
		FROM doctor_profiles p JOIN app_users u ON u.id = p.user_id
		WHERE (u.role = 'doctor' OR u.id IN (SELECT account_id FROM account_roles WHERE account_kind = 'client' AND role = 'doctor'))
		  AND (? = '' OR p.verification_status = ?)
		  AND (? = '' OR u.email LIKE ? ESCAPE '\')
		  AND (? = '' OR p.specialty LIKE ? ESCAPE '\')
		  AND (? = '' OR u.display_name LIKE ? ESCAPE '\' OR p.hospital LIKE ? ESCAPE '\')
		ORDER BY p.updated_at DESC
		LIMIT ? OFFSET ?`,
		statusQ, statusQ,
		email, like(email),
		specialty, like(specialty),
		q, like(q), like(q),
		limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DoctorProfile{}
	for rows.Next() {
		profile, err := scanProfile(rows, false)
		if err != nil {
			return nil, err
		}
		if publicOnly {
			profile.Email = ""
			profile.LicenseNumber = ""
			profile.ReviewNote = ""
		}
		out = append(out, profile)
	}
	return out, rows.Err()
}

// SelectDoctor binds a patient to an approved doctor. Repeating the same choice is idempotent.
func (s *Store) SelectDoctor(ctx context.Context, patientID, doctorID int64) error {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		var role, status string
		err := tx.QueryRowContext(ctx, `
			SELECT CASE WHEN u.role = 'doctor' OR EXISTS (
				SELECT 1 FROM account_roles r WHERE r.account_kind = 'client' AND r.account_id = u.id AND r.role = 'doctor'
			) THEN 'doctor' ELSE u.role END, COALESCE(p.verification_status, '')
			FROM app_users u LEFT JOIN doctor_profiles p ON p.user_id = u.id
			WHERE u.id = ?`, doctorID).Scan(&role, &status)
		if errors.Is(err, sql.ErrNoRows) || role != "doctor" || status != "approved" {
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			return ErrConflict
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO patient_doctor_links(patient_user_id, doctor_user_id, status, created_at, updated_at)
			VALUES (?, ?, 'active', ?, ?)
			ON CONFLICT(patient_user_id) DO UPDATE SET
				doctor_user_id = excluded.doctor_user_id,
				status = 'active',
				updated_at = excluded.updated_at`, patientID, doctorID, now, now); err != nil {
			return err
		}
		return audit(ctx, tx, Actor{Kind: ActorClient, ID: patientID}, "doctor.select", "user", strconv.FormatInt(doctorID, 10), &patientID, "")
	})
}

// SelectedDoctor returns the patient's active doctor, if any.
func (s *Store) SelectedDoctor(ctx context.Context, patientID int64) (DoctorProfile, error) {
	row := s.read.QueryRowContext(ctx, `
		SELECT `+profileCols(false)+`
		FROM patient_doctor_links l
		JOIN doctor_profiles p ON p.user_id = l.doctor_user_id
		JOIN app_users u ON u.id = p.user_id
		WHERE l.patient_user_id = ? AND l.status = 'active'`, patientID)
	profile, err := scanProfile(row, false)
	if errors.Is(err, sql.ErrNoRows) {
		return DoctorProfile{}, ErrNotFound
	}
	profile.LicenseNumber = ""
	return profile, err
}

// DoctorPatients lists patients who selected this doctor.
func (s *Store) DoctorPatients(ctx context.Context, doctorID int64) ([]AppUser, error) {
	rows, err := s.read.QueryContext(ctx, `
		SELECT `+appUserCols+` FROM app_users
		WHERE id IN (
			SELECT patient_user_id FROM patient_doctor_links
			WHERE doctor_user_id = ? AND status = 'active'
		)
		ORDER BY id`, doctorID)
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

// CreatePrescription writes a prescription after the approval and link checks.
func (s *Store) CreatePrescription(ctx context.Context, doctorID, patientID int64, name, dosage, frequency, instructions, refEvent, refNote string, days int) (Prescription, error) {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	var id int64
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		var status string
		err := tx.QueryRowContext(ctx, `SELECT verification_status FROM doctor_profiles WHERE user_id = ?`, doctorID).Scan(&status)
		if errors.Is(err, sql.ErrNoRows) || status != "approved" {
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			return errNotApproved
		}
		var link int
		err = tx.QueryRowContext(ctx, `
			SELECT COUNT(1) FROM patient_doctor_links
			WHERE doctor_user_id = ? AND patient_user_id = ? AND status = 'active'`, doctorID, patientID).Scan(&link)
		if err != nil {
			return err
		}
		if link == 0 {
			return errNotLinked
		}
		res, err := tx.ExecContext(ctx, `
			INSERT INTO prescriptions(doctor_user_id, patient_user_id, medication_name, dosage, frequency, duration_days, instructions, status, created_at, updated_at, reference_event_id, reference_note)
			VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
			doctorID, patientID, strings.TrimSpace(name), strings.TrimSpace(dosage), strings.TrimSpace(frequency), days, instructions, now, now, refEvent, refNote)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return Prescription{}, err
	}
	return s.prescriptionByID(ctx, id)
}

// DoctorPrescriptions lists prescriptions written by a doctor, optionally for one patient.
func (s *Store) DoctorPrescriptions(ctx context.Context, doctorID, patientID int64) ([]Prescription, error) {
	return s.listPrescriptions(ctx, `p.doctor_user_id = ? AND (? = 0 OR p.patient_user_id = ?)`, doctorID, patientID, patientID)
}

// PatientPrescriptions lists prescriptions written for a patient.
func (s *Store) PatientPrescriptions(ctx context.Context, patientID int64) ([]Prescription, error) {
	return s.listPrescriptions(ctx, `p.patient_user_id = ?`, patientID)
}

// SearchPrescriptions is the admin audit list. email matches either party.
func (s *Store) SearchPrescriptions(ctx context.Context, email string, limit, offset int) ([]Prescription, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := s.read.QueryContext(ctx, `
		SELECT `+rxCols+`
		FROM prescriptions p
		JOIN app_users d ON d.id = p.doctor_user_id
		JOIN app_users pat ON pat.id = p.patient_user_id
		LEFT JOIN doctor_profiles dp ON dp.user_id = d.id
		WHERE (? = '' OR d.email LIKE ? ESCAPE '\' OR pat.email LIKE ? ESCAPE '\')
		ORDER BY p.id DESC LIMIT ? OFFSET ?`, email, like(email), like(email), limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return collectRx(rows)
}

var errNotApproved = errors.New("doctor is not approved")
var errNotLinked = errors.New("patient is not linked to this doctor")

// ErrNotApproved means the doctor has not passed credential review.
var ErrNotApproved = errNotApproved

// ErrNotLinked means the patient has not selected this doctor.
var ErrNotLinked = errNotLinked

func (s *Store) prescriptionByID(ctx context.Context, id int64) (Prescription, error) {
	list, err := s.listPrescriptions(ctx, `p.id = ?`, id)
	if err != nil {
		return Prescription{}, err
	}
	if len(list) == 0 {
		return Prescription{}, ErrNotFound
	}
	return list[0], nil
}

func (s *Store) listPrescriptions(ctx context.Context, where string, args ...any) ([]Prescription, error) {
	rows, err := s.read.QueryContext(ctx, `
		SELECT `+rxCols+`
		FROM prescriptions p
		JOIN app_users d ON d.id = p.doctor_user_id
		JOIN app_users pat ON pat.id = p.patient_user_id
		LEFT JOIN doctor_profiles dp ON dp.user_id = d.id
		WHERE `+where+` ORDER BY p.id DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return collectRx(rows)
}

const rxCols = `p.id, p.doctor_user_id, p.patient_user_id, d.display_name, COALESCE(dp.specialty, ''), pat.display_name, pat.email,
	p.medication_name, p.dosage, p.frequency, p.duration_days, p.instructions, p.status, p.created_at`

func profileCols(withLicense bool) string {
	license := "''"
	if withLicense {
		license = "p.license_data_base64"
	}
	return `p.user_id, u.email, u.display_name, p.specialty, p.hospital, p.years_experience, p.bio,
		p.license_number, p.license_file_name, p.license_mime_type, ` + license + `,
		p.verification_status, p.review_note, p.reviewed_by, p.reviewed_at, p.updated_at`
}

func scanProfile(row rowScanner, withLicense bool) (DoctorProfile, error) {
	var p DoctorProfile
	var reviewedBy sql.NullInt64
	var reviewedAt, updated sql.NullString
	err := row.Scan(&p.UserID, &p.Email, &p.DisplayName, &p.Specialty, &p.Hospital, &p.Years, &p.Bio,
		&p.LicenseNumber, &p.LicenseName, &p.LicenseMIME, &p.LicenseData,
		&p.Status, &p.ReviewNote, &reviewedBy, &reviewedAt, &updated)
	if err != nil {
		return DoctorProfile{}, err
	}
	if !withLicense {
		p.LicenseData = ""
	}
	if reviewedBy.Valid {
		p.ReviewedBy = &reviewedBy.Int64
	}
	if reviewedAt.Valid && reviewedAt.String != "" {
		at, err := time.Parse(time.RFC3339Nano, reviewedAt.String)
		if err != nil {
			return DoctorProfile{}, err
		}
		p.ReviewedAt = &at
	}
	if updated.Valid {
		at, err := time.Parse(time.RFC3339Nano, updated.String)
		if err != nil {
			return DoctorProfile{}, err
		}
		p.UpdatedAt = at
	}
	return p, nil
}

func collectRx(rows *sql.Rows) ([]Prescription, error) {
	out := []Prescription{}
	for rows.Next() {
		var item Prescription
		var created string
		if err := rows.Scan(&item.ID, &item.DoctorID, &item.PatientID, &item.DoctorName, &item.Specialty, &item.PatientName, &item.PatientEmail,
			&item.Medication, &item.Dosage, &item.Frequency, &item.DurationDays, &item.Instructions, &item.Status, &created); err != nil {
			return nil, err
		}
		at, err := time.Parse(time.RFC3339Nano, created)
		if err != nil {
			return nil, err
		}
		item.CreatedAt = at
		out = append(out, item)
	}
	return out, rows.Err()
}

func like(value string) string {
	if strings.TrimSpace(value) == "" {
		return "%"
	}
	return "%" + escapeLike(strings.ToLower(value)) + "%"
}
