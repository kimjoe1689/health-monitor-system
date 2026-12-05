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
	Status       string     `json:"status"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
	LastLoginAt  *time.Time `json:"last_login_at"`
	DeviceCount  int        `json:"device_count"`
	PasswordHash string     `json:"-"`
}

const appUserCols = `id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at`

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
	return s.AppUserByID(ctx, id)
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
	return user, err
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
		WHERE (? = '' OR instr(lower(email), lower(?)) > 0)
		  AND (? = '' OR role = ?)
		ORDER BY id
		LIMIT ? OFFSET ?`, strings.ToLower(strings.TrimSpace(email)), strings.ToLower(strings.TrimSpace(email)), role, role, limit, offset)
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
	if out == nil {
		out = []AppUser{}
	}
	return out, rows.Err()
}

func appUserByID(ctx context.Context, tx *sql.Tx, id int64) (AppUser, error) {
	row := tx.QueryRowContext(ctx, `SELECT `+appUserCols+` FROM app_users WHERE id = ?`, id)
	user, err := scanAppUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return AppUser{}, ErrNotFound
	}
	return user, err
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanAppUser(row rowScanner) (AppUser, error) {
	var user AppUser
	var created, updated string
	var last sql.NullString
	err := row.Scan(&user.ID, &user.Email, &user.AuthProvider, &user.DisplayName, &user.Role, &user.Status, &created, &updated, &last)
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
