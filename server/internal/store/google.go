package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"github.com/kimjoe1689/health-monitor-system/server/internal/google"
)

// noPassword is not a hash, so no password ever matches it.
const noPassword = "!"

// ErrGoogleNotLinked means that the address has an account, but nobody has shown
// that it belongs to this Google account.
var ErrGoogleNotLinked = errors.New("account is not linked")

// GoogleAccount finds the account of a Google identity by its subject, never
// by the address alone: anybody could once register somebody else's address
// with a password of their own.
func (s *Store) GoogleAccount(ctx context.Context, who google.Identity) (int64, error) {
	var id int64
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `SELECT app_user_id FROM google_identities WHERE google_sub = ?`, who.Sub).Scan(&id)
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		var provider, username string
		err = tx.QueryRowContext(ctx, `SELECT id, auth_provider, COALESCE(username, '') FROM app_users WHERE email = ?`, who.Email).Scan(&id, &provider, &username)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		// Only the bind step, which checked the password and Google, made username accounts google_oauth.
		if provider != account.ProviderOAuth || username == "" {
			return ErrGoogleNotLinked
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ?, ?)`, who.Sub, id, now())
		if isUnique(err) {
			return ErrGoogleNotLinked
		}
		return err
	})
	return id, err
}

// LinkGoogle connects an existing account. The password shows that the
// account is theirs, Google that the address is.
func (s *Store) LinkGoogle(ctx context.Context, name, password string, who google.Identity) (int64, error) {
	column := "username"
	if strings.Contains(name, "@") {
		column = "email"
	}
	var id int64
	var current, stored, status string
	err := s.read.QueryRowContext(ctx, `SELECT id, email, password_hash, status FROM app_users WHERE `+column+` = ?`, name).Scan(&id, &current, &stored, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	ok, err := account.VerifyPassword(password, stored)
	if err != nil {
		return 0, err
	}
	if !ok || status != "active" {
		return 0, ErrNotFound
	}
	if current != "" && !isPlaceholderEmail(current) && !strings.EqualFold(current, who.Email) {
		return 0, ErrConflict
	}
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		var same int
		err := tx.QueryRowContext(ctx, `SELECT 1 FROM google_identities WHERE google_sub = ? AND app_user_id = ?`, who.Sub, id).Scan(&same)
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET email = ?, auth_provider = 'google_oauth', updated_at = ? WHERE id = ?`, who.Email, now(), id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ?, ?)`, who.Sub, id, now()); err != nil {
			return err
		}
		return audit(ctx, tx, Actor{Kind: ActorClient, ID: id}, "google.link", "user", strconv.FormatInt(id, 10), nil, "")
	})
	if isUnique(err) {
		return 0, ErrConflict
	}
	return id, err
}

// RegisterGoogle creates an account. The caller has checked the role; admin is
// never one of them. An empty password means Google sign-in only.
func (s *Store) RegisterGoogle(ctx context.Context, who google.Identity, displayName, role, password string) (int64, error) {
	hash := noPassword
	if password != "" {
		var err error
		if hash, err = account.HashPassword(password); err != nil {
			return 0, err
		}
	}
	var id int64
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
			VALUES (?, 'google_oauth', ?, ?, ?, 'active', ?, ?)`, who.Email, displayName, role, hash, now(), now())
		if err != nil {
			return err
		}
		if id, err = res.LastInsertId(); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ?, ?)`, who.Sub, id, now()); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('client', ?, ?)`, id, role); err != nil {
			return err
		}
		return audit(ctx, tx, Actor{Kind: ActorClient, ID: id}, "google.register", "user", strconv.FormatInt(id, 10), nil, role)
	})
	if isUnique(err) {
		return 0, ErrConflict
	}
	return id, err
}

// OpenAppSession signs in an account for a caller that has already proved who
// is asking. A disabled account is ErrNotFound.
func (s *Store) OpenAppSession(ctx context.Context, id int64, ttl time.Duration) (string, AppUser, error) {
	user, err := s.AppUserByID(ctx, id)
	if err != nil {
		return "", AppUser{}, err
	}
	if user.Status != "active" {
		return "", AppUser{}, ErrNotFound
	}
	return s.openAppSession(ctx, id, ttl)
}

// unlinkIfAddressChanges runs before an administrator gives an account another
// address: the old Google account must not open it any more.
func unlinkIfAddressChanges(ctx context.Context, tx *sql.Tx, id int64, email string) error {
	var changed int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM app_users WHERE id = ? AND email <> ?`, id, email).Scan(&changed)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, query := range []string{
		`DELETE FROM app_sessions WHERE app_user_id = ?`,
		`DELETE FROM google_identities WHERE app_user_id = ?`,
		`UPDATE app_users SET auth_provider = 'google_email' WHERE id = ?`,
	} {
		if _, err := tx.ExecContext(ctx, query, id); err != nil {
			return err
		}
	}
	return nil
}
