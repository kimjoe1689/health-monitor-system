package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math/big"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/rules"
	"github.com/kimjoe1689/health-monitor-system/server/schema"
	"golang.org/x/crypto/bcrypt"
	"modernc.org/sqlite"
)

var ErrNotFound = errors.New("not found")
var ErrConflict = errors.New("conflict")

// ErrBusy means the database stayed locked after every retry.
var ErrBusy = errors.New("database busy")

const (
	sqliteBusy   = 5
	sqliteLocked = 6
	writeRetries = 5
)

// Store keeps one writer connection so this process never races itself for
// the SQLite write lock, and a separate pool of query-only readers that WAL
// lets run beside the writer.
type Store struct {
	db   *sql.DB
	read *sql.DB
}

type User struct {
	ID       int64    `json:"id"`
	Username string   `json:"username"`
	Role     string   `json:"role"`
	Roles    []string `json:"roles,omitempty"`
}

type Device struct {
	DeviceID  string    `json:"device_id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
}

type StoredEvent struct {
	Event            schema.Event `json:"event"`
	PayloadHash      string       `json:"payload_hash"`
	CanonicalJSON    string       `json:"canonical_json"`
	ServerReceivedAt time.Time    `json:"server_received_at"`
	OwnerUsername    string       `json:"owner_username,omitempty"`
	OwnerName        string       `json:"owner_name,omitempty"`
	// Set by ListEvents for the console. Exports keep the stored record without a judgement.
	OutOfDate  *bool             `json:"out_of_date,omitempty"`
	ClockAhead *bool             `json:"clock_ahead,omitempty"`
	Assessment *rules.Assessment `json:"assessment,omitempty"`
}

type IngestOutcome struct {
	Result           string    `json:"result"`
	PayloadHash      string    `json:"payload_hash"`
	ServerReceivedAt time.Time `json:"server_received_at"`
}

type DeviceStatus struct {
	DeviceID       string     `json:"device_id"`
	Name           string     `json:"name"`
	LastReceivedAt *time.Time `json:"last_received_at"`
	Stale          bool       `json:"stale"`
	OperatingState string     `json:"operating_state"`
	SensorAddress  string     `json:"sensor_address"`
	SensorKind     string     `json:"sensor_kind"`
	SensorModel    string     `json:"sensor_model"`
	OpenConflicts  int        `json:"open_conflicts"`
	DuplicateAcks  int        `json:"duplicate_acks"`
	EventCount     int        `json:"event_count"`
}

type ConflictRow struct {
	DeviceID      string    `json:"device_id"`
	EventID       string    `json:"event_id"`
	StoredHash    string    `json:"stored_hash"`
	PresentedHash string    `json:"presented_hash"`
	At            time.Time `json:"at"`
}

type SeriesPoint struct {
	At    time.Time `json:"at"`
	Value float64   `json:"value"`
	Label string    `json:"label"`
}

// Open applies the pragmas through the DSN so every pooled connection gets
// them, not only the first one.
func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	writer, err := sql.Open("sqlite", dsn(path, false))
	if err != nil {
		return nil, err
	}
	writer.SetMaxOpenConns(1)
	writer.SetMaxIdleConns(1)
	writer.SetConnMaxLifetime(0)
	var mode string
	if err := writer.QueryRow(`PRAGMA journal_mode`).Scan(&mode); err != nil {
		_ = writer.Close()
		return nil, err
	}
	if mode != "wal" {
		_ = writer.Close()
		return nil, errors.New("sqlite: journal_mode is " + mode + ", want wal")
	}
	reader, err := sql.Open("sqlite", dsn(path, true))
	if err != nil {
		_ = writer.Close()
		return nil, err
	}
	readers := max(4, runtime.NumCPU())
	reader.SetMaxOpenConns(readers)
	reader.SetMaxIdleConns(readers)
	reader.SetConnMaxIdleTime(5 * time.Minute)
	if err := reader.Ping(); err != nil {
		_ = reader.Close()
		_ = writer.Close()
		return nil, err
	}
	return &Store{db: writer, read: reader}, nil
}

func dsn(path string, readOnly bool) string {
	q := url.Values{}
	q.Add("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "journal_mode(WAL)")
	q.Add("_pragma", "synchronous(NORMAL)")
	q.Add("_pragma", "foreign_keys(ON)")
	if readOnly {
		q.Add("_pragma", "query_only(1)")
	} else {
		q.Set("_txlock", "immediate")
	}
	return path + "?" + q.Encode()
}

// Close checkpoints the WAL so the main file is complete on disk, then
// closes both pools. In-flight queries must have finished first.
func (s *Store) Close() error {
	_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	return errors.Join(s.read.Close(), s.db.Close())
}

// DB returns the writer pool, for migrations.
func (s *Store) DB() *sql.DB { return s.db }

func (s *Store) Ping(ctx context.Context) error {
	return errors.Join(s.db.PingContext(ctx), s.read.PingContext(ctx))
}

// Ready reports whether the migrated schema is present.
func (s *Store) Ready(ctx context.Context) error {
	var n int
	err := s.read.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM sqlite_master
		WHERE type = 'table' AND name IN ('events', 'ingest_log', 'device_tokens', 'pairing_codes', 'app_users', 'doctor_profiles', 'patient_doctor_links', 'prescriptions', 'system_settings', 'patient_caregiver_links', 'prescription_intakes', 'device_owners', 'account_roles', 'login_attempts', 'access_audit')`).Scan(&n)
	if err != nil {
		return err
	}
	if n != 15 {
		return errors.New("schema not migrated")
	}
	return nil
}

// writeTx runs fn in BEGIN IMMEDIATE on the writer and retries the whole
// transaction when another process holds the lock past busy_timeout.
func (s *Store) writeTx(ctx context.Context, fn func(*sql.Tx) error) error {
	var err error
	for attempt := 0; attempt < writeRetries; attempt++ {
		if attempt > 0 {
			if werr := sleepJitter(ctx, attempt); werr != nil {
				return werr
			}
		}
		err = s.tryWriteTx(ctx, fn)
		if !isBusy(err) {
			return err
		}
	}
	return errors.Join(ErrBusy, err)
}

func (s *Store) tryWriteTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// readTx gives multi-query reads one WAL snapshot.
func (s *Store) readTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.read.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	return fn(tx)
}

func isBusy(err error) bool {
	var se *sqlite.Error
	if !errors.As(err, &se) {
		return false
	}
	code := se.Code() & 0xff
	return code == sqliteBusy || code == sqliteLocked
}

func sleepJitter(ctx context.Context, attempt int) error {
	base := 10 * time.Millisecond << attempt
	n, err := rand.Int(rand.Reader, big.NewInt(int64(base)))
	if err != nil {
		n = big.NewInt(0)
	}
	timer := time.NewTimer(base/2 + time.Duration(n.Int64())/2)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func (s *Store) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := s.read.QueryRowContext(ctx, `SELECT COUNT(1) FROM users`).Scan(&n)
	return n, err
}

func (s *Store) CreateUser(ctx context.Context, username, password, role string, cost int) error {
	if role != "admin" && role != "caregiver" {
		return errors.New("invalid role")
	}
	if cost == 0 {
		cost = bcrypt.DefaultCost
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), cost)
	if err != nil {
		return err
	}
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, ?)`,
			username, string(hash), role, now())
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('console', ?, ?)`, id, role)
		return err
	})
}

func (s *Store) Login(ctx context.Context, username, password string, ttl time.Duration) (string, User, error) {
	var user User
	var hash string
	var status string
	err := s.read.QueryRowContext(ctx, `SELECT id, username, role, password_hash, COALESCE(status, 'active') FROM users WHERE username = ?`, username).
		Scan(&user.ID, &user.Username, &user.Role, &hash, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return "", User{}, ErrNotFound
	}
	if err != nil {
		return "", User{}, err
	}
	if status != "active" || bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		return "", User{}, ErrNotFound
	}
	token, tokenHash, err := newToken()
	if err != nil {
		return "", User{}, err
	}
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)`,
			tokenHash, user.ID, time.Now().UTC().Add(ttl).Format(time.RFC3339Nano))
		return err
	})
	if err != nil {
		return "", User{}, err
	}
	return token, user, nil
}

func (s *Store) UserByToken(ctx context.Context, token string) (User, error) {
	var user User
	var expires string
	var status string
	err := s.read.QueryRowContext(ctx, `
		SELECT u.id, u.username, u.role, s.expires_at, COALESCE(u.status, 'active')
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ?`, hashToken(token)).Scan(&user.ID, &user.Username, &user.Role, &expires, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, err
	}
	exp, err := time.Parse(time.RFC3339Nano, expires)
	if err != nil || time.Now().After(exp) || status != "active" {
		return User{}, ErrNotFound
	}
	roles, err := s.rolesOf(ctx, "console", user.ID)
	if err != nil {
		return User{}, err
	}
	user.Roles = rolesOr(roles, user.Role)
	user.Role = primaryRole("console", user.Roles)
	return user, nil
}

func (s *Store) UpsertDevice(ctx context.Context, id, name string) error {
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		return upsertDevice(ctx, tx, id, name)
	})
}

func upsertDevice(ctx context.Context, tx *sql.Tx, id, name string) error {
	_, err := tx.ExecContext(ctx, `
		INSERT INTO devices(device_id, name, created_at) VALUES (?, ?, ?)
		ON CONFLICT(device_id) DO UPDATE SET name = excluded.name`, id, name, now())
	return err
}

func (s *Store) IssueDeviceToken(ctx context.Context, actor Actor, deviceID string) (string, error) {
	token, tokenHash, err := newToken()
	if err != nil {
		return "", err
	}
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM devices WHERE device_id = ?`, deviceID).Scan(&n); err != nil {
			return err
		}
		if n == 0 {
			return ErrNotFound
		}
		if err := insertDeviceToken(ctx, tx, tokenHash, deviceID, now()); err != nil {
			return err
		}
		return audit(ctx, tx, actor, "device.token.issue", "device", deviceID, nil, "")
	})
	if err != nil {
		return "", err
	}
	return token, nil
}

func insertDeviceToken(ctx context.Context, tx *sql.Tx, tokenHash, deviceID, at string) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO device_tokens(token_hash, device_id, created_at) VALUES (?, ?, ?)`,
		tokenHash, deviceID, at)
	return err
}

func (s *Store) DeviceByToken(ctx context.Context, token string) (string, error) {
	var deviceID string
	var revoked sql.NullString
	err := s.read.QueryRowContext(ctx, `SELECT device_id, revoked_at FROM device_tokens WHERE token_hash = ?`, hashToken(token)).
		Scan(&deviceID, &revoked)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && revoked.Valid) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return deviceID, nil
}

func (s *Store) ListDevices(ctx context.Context) ([]Device, error) {
	return listDevices(ctx, s.read)
}

type queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func listDevices(ctx context.Context, q queryer) ([]Device, error) {
	rows, err := q.QueryContext(ctx, `SELECT device_id, name, created_at FROM devices ORDER BY device_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Device{}
	for rows.Next() {
		var d Device
		var created string
		if err := rows.Scan(&d.DeviceID, &d.Name, &created); err != nil {
			return nil, err
		}
		d.CreatedAt, _ = time.Parse(time.RFC3339Nano, created)
		out = append(out, d)
	}
	return out, rows.Err()
}

// Ingest inserts the first receipt or records a duplicate/conflict without
// replacing it. The insert and its ingest_log row commit together.
func (s *Store) Ingest(ctx context.Context, event schema.Event, hash, canonical string) (IngestOutcome, error) {
	var out IngestOutcome
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		received := now()
		res, err := tx.ExecContext(ctx, `
			INSERT INTO events(device_id, event_id, payload_hash, canonical_json, server_received_at,
				measurement_type, unit, sensor_address, sensor_kind, sensor_model, monotonic_us,
				wall_time_utc, clock_state, operating_state, values_json, owner_user_id)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT owner_user_id FROM devices WHERE device_id = ?))
			ON CONFLICT(device_id, event_id) DO NOTHING`,
			event.DeviceID, event.EventID, hash, canonical, received,
			event.MeasurementType, event.Unit, event.SensorAddress, event.SensorKind, event.SensorModel,
			event.MonotonicUS, nullable(event.WallTimeUTC), event.ClockState, event.OperatingState, mustValues(event.Values), event.DeviceID)
		if err != nil {
			return err
		}
		inserted, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if inserted == 1 {
			if err := logIngest(ctx, tx, event.DeviceID, event.EventID, "stored", hash, hash, received); err != nil {
				return err
			}
			at, _ := time.Parse(time.RFC3339Nano, received)
			out = IngestOutcome{Result: "stored", PayloadHash: hash, ServerReceivedAt: at}
			return nil
		}
		var storedHash, storedAt string
		if err := tx.QueryRowContext(ctx, `SELECT payload_hash, server_received_at FROM events WHERE device_id = ? AND event_id = ?`,
			event.DeviceID, event.EventID).Scan(&storedHash, &storedAt); err != nil {
			return err
		}
		result := "duplicate"
		if storedHash != hash {
			result = "conflict"
		}
		if err := logIngest(ctx, tx, event.DeviceID, event.EventID, result, hash, storedHash, now()); err != nil {
			return err
		}
		at, _ := time.Parse(time.RFC3339Nano, storedAt)
		out = IngestOutcome{Result: result, PayloadHash: storedHash, ServerReceivedAt: at}
		return nil
	})
	if err != nil {
		return IngestOutcome{}, err
	}
	return out, nil
}

func (s *Store) GetEvent(ctx context.Context, deviceID, eventID string) (StoredEvent, error) {
	row := s.read.QueryRowContext(ctx, `SELECT canonical_json, payload_hash, server_received_at FROM events WHERE device_id = ? AND event_id = ?`, deviceID, eventID)
	var body, hash, received string
	if err := row.Scan(&body, &hash, &received); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return StoredEvent{}, ErrNotFound
		}
		return StoredEvent{}, err
	}
	var event schema.Event
	if err := json.Unmarshal([]byte(body), &event); err != nil {
		return StoredEvent{}, err
	}
	at, _ := time.Parse(time.RFC3339Nano, received)
	return StoredEvent{Event: event, PayloadHash: hash, CanonicalJSON: body, ServerReceivedAt: at}, nil
}

func (s *Store) ListEvents(ctx context.Context, limit int, owner string) ([]StoredEvent, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	owner = strings.ToLower(strings.TrimSpace(owner))
	rows, err := s.read.QueryContext(ctx, `
		SELECT e.canonical_json, e.payload_hash, e.server_received_at,
		       COALESCE(u.username, ''), COALESCE(u.display_name, ''), COALESCE(p.age_years, 0)
		FROM events e
		LEFT JOIN app_users u ON u.id = e.owner_user_id
		LEFT JOIN patient_profiles p ON p.app_user_id = e.owner_user_id
		WHERE (? = '' OR lower(COALESCE(u.username, '')) = ?)
		ORDER BY e.server_received_at DESC, e.event_id DESC LIMIT ?`, owner, owner, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StoredEvent{}
	for rows.Next() {
		var body, hash, received, username, name string
		var age int
		if err := rows.Scan(&body, &hash, &received, &username, &name, &age); err != nil {
			return nil, err
		}
		var event schema.Event
		if err := json.Unmarshal([]byte(body), &event); err != nil {
			return nil, err
		}
		at, _ := time.Parse(time.RFC3339Nano, received)
		old, ahead := outOfDate(event.WallTimeUTC, at), clockAhead(event.WallTimeUTC, at)
		out = append(out, StoredEvent{
			Event: event, PayloadHash: hash, CanonicalJSON: body, ServerReceivedAt: at,
			OwnerUsername: username, OwnerName: name, OutOfDate: &old, ClockAhead: &ahead,
			Assessment: rules.Evaluate(event.MeasurementType, event.Unit, event.SensorKind, event.Values, age),
		})
	}
	return out, rows.Err()
}

func (s *Store) ListAllEvents(ctx context.Context) ([]StoredEvent, error) {
	rows, err := s.read.QueryContext(ctx, `
		SELECT canonical_json, payload_hash, server_received_at
		FROM events ORDER BY server_received_at ASC, event_id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanEvents(rows)
}

func (s *Store) DeviceStatuses(ctx context.Context, staleAfter time.Duration) ([]DeviceStatus, error) {
	var out []DeviceStatus
	err := s.readTx(ctx, func(tx *sql.Tx) error {
		devices, err := listDevices(ctx, tx)
		if err != nil {
			return err
		}
		out = make([]DeviceStatus, 0, len(devices))
		for _, device := range devices {
			status, err := deviceStatus(ctx, tx, device, staleAfter)
			if err != nil {
				return err
			}
			out = append(out, status)
		}
		return nil
	})
	return out, err
}

func deviceStatus(ctx context.Context, q queryer, device Device, staleAfter time.Duration) (DeviceStatus, error) {
	status := DeviceStatus{DeviceID: device.DeviceID, Name: device.Name, OperatingState: ""}
	var received, operating, address, kind, model sql.NullString
	err := q.QueryRowContext(ctx, `
		SELECT server_received_at, operating_state, sensor_address, sensor_kind, sensor_model
		FROM events WHERE device_id = ? ORDER BY server_received_at DESC LIMIT 1`, device.DeviceID).
		Scan(&received, &operating, &address, &kind, &model)
	switch {
	case err == nil:
		at, _ := time.Parse(time.RFC3339Nano, received.String)
		status.LastReceivedAt = &at
		status.Stale = time.Since(at) > staleAfter
		status.OperatingState = operating.String
		status.SensorAddress = address.String
		status.SensorKind = kind.String
		status.SensorModel = model.String
	case errors.Is(err, sql.ErrNoRows):
		status.Stale = true
	default:
		return DeviceStatus{}, err
	}
	err = q.QueryRowContext(ctx, `
		SELECT
			(SELECT COUNT(1) FROM events WHERE device_id = ?1),
			(SELECT COUNT(1) FROM ingest_log WHERE device_id = ?1 AND result = 'conflict'),
			(SELECT COUNT(1) FROM ingest_log WHERE device_id = ?1 AND result = 'duplicate')`, device.DeviceID).
		Scan(&status.EventCount, &status.OpenConflicts, &status.DuplicateAcks)
	return status, err
}

func (s *Store) Conflicts(ctx context.Context, limit int) ([]ConflictRow, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := s.read.QueryContext(ctx, `
		SELECT device_id, event_id, stored_hash, presented_hash, at
		FROM ingest_log WHERE result = 'conflict' ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ConflictRow{}
	for rows.Next() {
		var row ConflictRow
		var at string
		if err := rows.Scan(&row.DeviceID, &row.EventID, &row.StoredHash, &row.PresentedHash, &at); err != nil {
			return nil, err
		}
		row.At, _ = time.Parse(time.RFC3339Nano, at)
		out = append(out, row)
	}
	return out, rows.Err()
}

func (s *Store) Series(ctx context.Context, deviceID, measurementType string, limit int) ([]SeriesPoint, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	query := `
		SELECT server_received_at, values_json, measurement_type
		FROM events WHERE measurement_type = ?`
	args := []any{measurementType}
	if deviceID != "" {
		query += ` AND device_id = ?`
		args = append(args, deviceID)
	}
	query += ` ORDER BY server_received_at DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.read.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SeriesPoint{}
	for rows.Next() {
		var at, values string
		var kind string
		if err := rows.Scan(&at, &values, &kind); err != nil {
			return nil, err
		}
		parsed, _ := time.Parse(time.RFC3339Nano, at)
		var payload map[string]any
		_ = json.Unmarshal([]byte(values), &payload)
		value, label := seriesValue(kind, payload)
		out = append(out, SeriesPoint{At: parsed, Value: value, Label: label})
	}
	return out, rows.Err()
}

func (s *Store) Counts(ctx context.Context) (stored, duplicates, conflicts int, err error) {
	err = s.read.QueryRowContext(ctx, `
		SELECT
			(SELECT COUNT(1) FROM events),
			(SELECT COUNT(1) FROM ingest_log WHERE result = 'duplicate'),
			(SELECT COUNT(1) FROM ingest_log WHERE result = 'conflict')`).Scan(&stored, &duplicates, &conflicts)
	return
}

func seriesValue(kind string, values map[string]any) (float64, string) {
	switch kind {
	case schema.TypeBloodPressure:
		return asFloat(values["systolic"]), "systolic"
	case schema.TypeHeartRate:
		return asFloat(values["bpm"]), "bpm"
	case schema.TypeSpO2:
		return asFloat(values["spo2"]), "spo2"
	case schema.TypeTemperature:
		return asFloat(values["celsius"]), "celsius"
	case schema.TypeSteps:
		return asFloat(values["steps"]), "steps"
	case schema.TypeStress:
		return asFloat(values["stress"]), "stress"
	case schema.TypeHRV:
		return asFloat(values["hrv_ms"]), "hrv_ms"
	default:
		return 0, ""
	}
}

func asFloat(value any) float64 {
	switch typed := value.(type) {
	case float64:
		return typed
	case int:
		return float64(typed)
	case int64:
		return float64(typed)
	default:
		return 0
	}
}

func scanEvents(rows *sql.Rows) ([]StoredEvent, error) {
	out := []StoredEvent{}
	for rows.Next() {
		var body, hash, received string
		if err := rows.Scan(&body, &hash, &received); err != nil {
			return nil, err
		}
		var event schema.Event
		if err := json.Unmarshal([]byte(body), &event); err != nil {
			return nil, err
		}
		at, _ := time.Parse(time.RFC3339Nano, received)
		out = append(out, StoredEvent{Event: event, PayloadHash: hash, CanonicalJSON: body, ServerReceivedAt: at})
	}
	return out, rows.Err()
}

func logIngest(ctx context.Context, tx *sql.Tx, deviceID, eventID, result, presented, stored, at string) error {
	_, err := tx.ExecContext(ctx, `
		INSERT INTO ingest_log(device_id, event_id, result, presented_hash, stored_hash, at)
		VALUES (?, ?, ?, ?, ?, ?)`, deviceID, eventID, result, presented, stored, at)
	return err
}

func mustValues(values map[string]any) string {
	body, _ := json.Marshal(values)
	return string(body)
}

func nullable(value *string) any {
	if value == nil {
		return nil
	}
	return *value
}

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func newToken() (string, string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	token := hex.EncodeToString(buf)
	return token, hashToken(token), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
