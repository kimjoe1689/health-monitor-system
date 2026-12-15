package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"modernc.org/sqlite"
)

// AppUser is a self-registered Google-mail account. PasswordHash is never
// serialized to clients.
type AppUser struct {
	ID           int64      `json:"id"`
	Email        string     `json:"email"`
	AuthProvider string     `json:"auth_provider"`
	DisplayName  string     `json:"display_name"`
	Role         string     `json:"role"`
	Roles        []string   `json:"roles"`
	Status       string     `json:"status"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
	LastLoginAt  *time.Time `json:"last_login_at"`
	DeviceCount  int        `json:"device_count"`
	PasswordHash string     `json:"-"`
	Username     string     `json:"username,omitempty"`
}

const appUserCols = `id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at, COALESCE(username, '')`

// RegisterAppUser inserts one account. A duplicate email is ErrConflict.
func (s *Store) RegisterAppUser(ctx context.Context, email, displayName, role, password, provider string) (AppUser, error) {
	hash, err := account.HashPassword(password)
	if err != nil {
		return AppUser{}, err
	}
	now := time.Now().UTC()
	var user AppUser
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
			email, provider, displayName, role, hash, now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano))
		if err != nil {
			if isUnique(err) {
				return ErrConflict
			}
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('client', ?, ?)`, id, role); err != nil {
			return err
		}
		user, err = appUserByID(ctx, tx, id)
		return err
	})
	return user, err
}

// LoginAppUser checks the password of an active account and opens a session.
func (s *Store) LoginAppUser(ctx context.Context, email, password string, ttl time.Duration) (string, AppUser, error) {
	var stored, status string
	var id int64
	err := s.read.QueryRowContext(ctx, `SELECT id, password_hash, status FROM app_users WHERE email = ?`, email).Scan(&id, &stored, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return "", AppUser{}, ErrNotFound
	}
	if err != nil {
		return "", AppUser{}, err
	}
	ok, err := account.VerifyPassword(password, stored)
	if err != nil {
		return "", AppUser{}, err
	}
	if !ok || status != "active" {
		return "", AppUser{}, ErrNotFound
	}
	token, tokenHash, err := newToken()
	if err != nil {
		return "", AppUser{}, err
	}
	now := time.Now().UTC()
	expires := now.Add(ttl)
	var user AppUser
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?`,
			now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano), id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)`,
			tokenHash, id, expires.Format(time.RFC3339Nano)); err != nil {
			return err
		}
		user, err = appUserByID(ctx, tx, id)
		return err
	})
	return token, user, err
}

// LoginAppUserByUsername signs in an account that has no bound Gmail.
func (s *Store) LoginAppUserByUsername(ctx context.Context, username, password string, ttl time.Duration) (string, AppUser, error) {
	var stored, status, email string
	var id int64
	err := s.read.QueryRowContext(ctx, `SELECT id, email, password_hash, status FROM app_users WHERE username = ?`, loginAccountName(username)).Scan(&id, &email, &stored, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return "", AppUser{}, ErrNotFound
	}
	if err != nil {
		return "", AppUser{}, err
	}
	ok, err := account.VerifyPassword(password, stored)
	if err != nil {
		return "", AppUser{}, err
	}
	if !ok || status != "active" {
		return "", AppUser{}, ErrNotFound
	}
	token, tokenHash, err := newToken()
	if err != nil {
		return "", AppUser{}, err
	}
	now := time.Now().UTC()
	expires := now.Add(ttl)
	var user AppUser
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?`,
			now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano), id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)`,
			tokenHash, id, expires.Format(time.RFC3339Nano)); err != nil {
			return err
		}
		user, err = appUserByID(ctx, tx, id)
		return err
	})
	if err != nil {
		return "", AppUser{}, err
	}
	user.Email = visibleEmail(user.Email)
	return token, user, nil
}

func loginAccountName(raw string) string {
	compact := strings.ToLower(strings.Join(strings.Fields(raw), ""))
	switch compact {
	case "doctor1", "doctor2", "patient1", "patient2", "caregiver1", "caregiver2":
		return compact
	default:
		return strings.TrimSpace(raw)
	}
}

func visibleEmail(email string) string {
	if isPlaceholderEmail(email) {
		return ""
	}
	return email
}

// isPlaceholderEmail reports the stored stand-in for an account with no bound Gmail.
func isPlaceholderEmail(email string) bool {
	return strings.HasSuffix(strings.ToLower(strings.TrimSpace(email)), "@local.invalid")
}

// LoginVerifiedEmail opens a session after the caller has checked a Google identity.
func (s *Store) LoginVerifiedEmail(ctx context.Context, email string, ttl time.Duration) (string, AppUser, error) {
	var id int64
	var status string
	err := s.read.QueryRowContext(ctx, `SELECT id, status FROM app_users WHERE email = ?`, email).Scan(&id, &status)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && status != "active") {
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return "", AppUser{}, err
		}
		return "", AppUser{}, ErrNotFound
	}
	if err != nil {
		return "", AppUser{}, err
	}
	return s.openAppSession(ctx, id, ttl)
}

// BindGoogleToUsername attaches a verified Gmail address to an existing username account.
func (s *Store) BindGoogleToUsername(ctx context.Context, username, password, email string, ttl time.Duration) (string, AppUser, error) {
	var id int64
	var stored, status, current string
	err := s.read.QueryRowContext(ctx, `SELECT id, email, password_hash, status FROM app_users WHERE username = ?`, loginAccountName(username)).Scan(&id, &current, &stored, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return "", AppUser{}, ErrNotFound
	}
	if err != nil {
		return "", AppUser{}, err
	}
	ok, err := account.VerifyPassword(password, stored)
	if err != nil {
		return "", AppUser{}, err
	}
	if !ok || status != "active" {
		return "", AppUser{}, ErrNotFound
	}
	currentLower := strings.ToLower(current)
	if currentLower != "" && !strings.HasSuffix(currentLower, "@local.invalid") && currentLower != email {
		return "", AppUser{}, ErrConflict
	}
	var other int64
	err = s.read.QueryRowContext(ctx, `SELECT id FROM app_users WHERE email = ? AND id <> ?`, email, id).Scan(&other)
	if err == nil {
		return "", AppUser{}, ErrConflict
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", AppUser{}, err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if err := s.writeTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE app_users SET email = ?, auth_provider = 'google_oauth', updated_at = ? WHERE id = ?`, email, now, id)
		return err
	}); err != nil {
		if isUnique(err) {
			return "", AppUser{}, ErrConflict
		}
		return "", AppUser{}, err
	}
	token, user, err := s.openAppSession(ctx, id, ttl)
	if err != nil {
		return "", AppUser{}, err
	}
	user.Email = email
	return token, user, nil
}

func (s *Store) openAppSession(ctx context.Context, id int64, ttl time.Duration) (string, AppUser, error) {
	token, tokenHash, err := newToken()
	if err != nil {
		return "", AppUser{}, err
	}
	now := time.Now().UTC()
	expires := now.Add(ttl)
	var user AppUser
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?`,
			now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano), id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)`,
			tokenHash, id, expires.Format(time.RFC3339Nano)); err != nil {
			return err
		}
		user, err = appUserByID(ctx, tx, id)
		return err
	})
	if err != nil {
		return "", AppUser{}, err
	}
	user.Email = visibleEmail(user.Email)
	return token, user, nil
}

// HasConsoleUsername reports whether a staff username exists.
func (s *Store) HasConsoleUsername(ctx context.Context, username string) (bool, error) {
	var id int64
	err := s.read.QueryRowContext(ctx, `SELECT id FROM users WHERE username = ?`, strings.TrimSpace(username)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

// AppUserByToken loads the account behind a session token.
func (s *Store) AppUserByToken(ctx context.Context, token string) (AppUser, error) {
	var id int64
	var expires string
	err := s.read.QueryRowContext(ctx, `
		SELECT u.id, s.expires_at FROM app_sessions s
		JOIN app_users u ON u.id = s.app_user_id
		WHERE s.token_hash = ?`, hashToken(token)).Scan(&id, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return AppUser{}, ErrNotFound
	}
	if err != nil {
		return AppUser{}, err
	}
	at, err := time.Parse(time.RFC3339Nano, expires)
	if err != nil || !at.After(time.Now().UTC()) {
		return AppUser{}, ErrNotFound
	}
	user, err := s.AppUserByID(ctx, id)
	if err != nil {
		return AppUser{}, err
	}
	if user.Status != "active" {
		return AppUser{}, ErrNotFound
	}
	return user, nil
}

// LinkedAppUser loads the client record kept in sync with a console account.
func (s *Store) LinkedAppUser(ctx context.Context, consoleID int64) (AppUser, error) {
	var appID int64
	err := s.read.QueryRowContext(ctx, `SELECT app_user_id FROM account_links WHERE console_user_id = ?`, consoleID).Scan(&appID)
	if errors.Is(err, sql.ErrNoRows) {
		return AppUser{}, ErrNotFound
	}
	if err != nil {
		return AppUser{}, err
	}
	return s.AppUserByID(ctx, appID)
}

// AppUserByID loads one account. DeviceCount stays 0 until a device is linked.
func (s *Store) AppUserByID(ctx context.Context, id int64) (AppUser, error) {
	var user AppUser
	err := s.readTx(ctx, func(tx *sql.Tx) error {
		var err error
		user, err = appUserByID(ctx, tx, id)
		return err
	})
	return user, err
}

// AppUserByEmail loads one account by the full address.
func (s *Store) AppUserByEmail(ctx context.Context, email string) (AppUser, error) {
	row := s.read.QueryRowContext(ctx, `SELECT `+appUserCols+` FROM app_users WHERE email = ?`, email)
	user, err := scanAppUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return AppUser{}, ErrNotFound
	}
	if err != nil {
		return AppUser{}, err
	}
	loaded := []AppUser{user}
	if err := s.attachClientRolesMany(ctx, loaded); err != nil {
		return AppUser{}, err
	}
	return loaded[0], nil
}

// SearchAppUsers filters by a case-insensitive substring and an optional role.
func (s *Store) SearchAppUsers(ctx context.Context, email, role string, limit, offset int) ([]AppUser, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := s.read.QueryContext(ctx, `
		SELECT `+appUserCols+` FROM app_users
		WHERE (? = '' OR instr(lower(email), lower(?)) > 0 OR instr(lower(COALESCE(username, '')), lower(?)) > 0)
		  AND id NOT IN (SELECT app_user_id FROM account_links)
		  AND (? = '' OR role = ? OR id IN (SELECT account_id FROM account_roles WHERE account_kind = 'client' AND role = ?))
		ORDER BY id
		LIMIT ? OFFSET ?`, strings.ToLower(strings.TrimSpace(email)), strings.ToLower(strings.TrimSpace(email)), strings.ToLower(strings.TrimSpace(email)), role, role, role, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AppUser
	for rows.Next() {
		user, err := scanAppUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, user)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if out == nil {
		out = []AppUser{}
	}
	return out, s.attachClientRolesMany(ctx, out)
}

func appUserByID(ctx context.Context, tx *sql.Tx, id int64) (AppUser, error) {
	row := tx.QueryRowContext(ctx, `SELECT `+appUserCols+` FROM app_users WHERE id = ?`, id)
	user, err := scanAppUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return AppUser{}, ErrNotFound
	}
	if err != nil {
		return AppUser{}, err
	}
	roles, err := rolesFor(ctx, tx, "client", id)
	if err != nil {
		return AppUser{}, err
	}
	user.Roles = roles
	return user, nil
}

func (u AppUser) HasRole(role string) bool {
	if len(u.Roles) == 0 {
		return u.Role == role
	}
	for _, item := range u.Roles {
		if item == role {
			return true
		}
	}
	return false
}

func (s *Store) attachClientRolesMany(ctx context.Context, users []AppUser) error {
	if len(users) == 0 {
		return nil
	}
	args := make([]any, 0, len(users)+1)
	holders := make([]string, 0, len(users))
	for _, user := range users {
		holders = append(holders, "?")
		args = append(args, user.ID)
	}
	rows, err := s.read.QueryContext(ctx, `SELECT account_id, role FROM account_roles WHERE account_kind = 'client' AND account_id IN (`+strings.Join(holders, ",")+`) ORDER BY role`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	grouped := map[int64][]string{}
	for rows.Next() {
		var id int64
		var role string
		if err := rows.Scan(&id, &role); err != nil {
			return err
		}
		grouped[id] = append(grouped[id], role)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range users {
		if roles := grouped[users[i].ID]; len(roles) > 0 {
			users[i].Roles = roles
		}
	}
	return nil
}

func rolesFor(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, kind string, id int64) ([]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT role FROM account_roles WHERE account_kind = ? AND account_id = ? ORDER BY role`, kind, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	roles := []string{}
	for rows.Next() {
		var role string
		if err := rows.Scan(&role); err != nil {
			return nil, err
		}
		roles = append(roles, role)
	}
	return roles, rows.Err()
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanAppUser(row rowScanner) (AppUser, error) {
	var user AppUser
	var created, updated string
	var last sql.NullString
	err := row.Scan(&user.ID, &user.Email, &user.AuthProvider, &user.DisplayName, &user.Role, &user.Status, &created, &updated, &last, &user.Username)
	if err != nil {
		return AppUser{}, err
	}
	user.CreatedAt, err = time.Parse(time.RFC3339Nano, created)
	if err != nil {
		return AppUser{}, err
	}
	user.UpdatedAt, err = time.Parse(time.RFC3339Nano, updated)
	if err != nil {
		return AppUser{}, err
	}
	if last.Valid && last.String != "" {
		at, err := time.Parse(time.RFC3339Nano, last.String)
		if err != nil {
			return AppUser{}, err
		}
		user.LastLoginAt = &at
	}
	return user, nil
}

func escapeLike(value string) string {
	replacer := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return replacer.Replace(value)
}

func isUnique(err error) bool {
	var se *sqlite.Error
	if errors.As(err, &se) {
		// SQLITE_CONSTRAINT
		if se.Code()&0xff == 19 {
			return true
		}
	}
	return strings.Contains(strings.ToLower(err.Error()), "unique")
}
