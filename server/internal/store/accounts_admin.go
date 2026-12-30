package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
	"golang.org/x/crypto/bcrypt"
)

// ManagedAccount is one console administrator or one client account.
type ManagedAccount struct {
	Kind        string     `json:"kind"`
	ID          int64      `json:"id"`
	Username    string     `json:"username"`
	Email       string     `json:"email"`
	DisplayName string     `json:"display_name"`
	Role        string     `json:"role"`
	Roles       []string   `json:"roles"`
	Status      string     `json:"status"`
	CreatedAt   time.Time  `json:"created_at"`
	LastLoginAt *time.Time `json:"last_login_at"`
	AgeYears    int        `json:"age_years,omitempty"`
	Sex         string     `json:"sex,omitempty"`
}

// SearchManagedAccounts lists console and client accounts. role matches any bound role.
func (s *Store) SearchManagedAccounts(ctx context.Context, email, role, kind string, limit, offset int) ([]ManagedAccount, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	email = strings.ToLower(strings.TrimSpace(email))
	role = strings.TrimSpace(role)
	kind = strings.TrimSpace(kind)
	out := []ManagedAccount{}
	if kind == "" || kind == "console" {
		rows, err := s.consoleAccounts(ctx, email, role)
		if err != nil {
			return nil, err
		}
		out = append(out, rows...)
	}
	if kind == "" || kind == "client" {
		users, err := s.SearchAppUsers(ctx, email, role, 100, 0)
		if err != nil {
			return nil, err
		}
		for _, user := range users {
			out = append(out, clientManaged(user))
		}
	}
	if offset >= len(out) {
		return []ManagedAccount{}, nil
	}
	end := offset + limit
	if end > len(out) {
		end = len(out)
	}
	page := out[offset:end]
	if err := s.attachProfiles(ctx, page); err != nil {
		return nil, err
	}
	return page, nil
}

func (s *Store) consoleAccounts(ctx context.Context, email, role string) ([]ManagedAccount, error) {
	rows, err := s.read.QueryContext(ctx, `
		SELECT id, username, COALESCE(email, ''), role, created_at, COALESCE(status, 'active')
		FROM users
		WHERE (? = '' OR instr(lower(COALESCE(email, '')), ?) > 0 OR instr(lower(username), ?) > 0)
		  AND (? = '' OR role = ? OR id IN (SELECT account_id FROM account_roles WHERE account_kind = 'console' AND role = ?))
		ORDER BY id`, email, email, email, role, role, role)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ManagedAccount{}
	for rows.Next() {
		var item ManagedAccount
		var created string
		if err := rows.Scan(&item.ID, &item.Username, &item.Email, &item.Role, &created, &item.Status); err != nil {
			return nil, err
		}
		at, err := time.Parse(time.RFC3339Nano, created)
		if err != nil {
			return nil, err
		}
		item.Kind = "console"
		item.DisplayName = item.Username
		if item.Status == "" {
			item.Status = "active"
		}
		item.CreatedAt = at
		roles, err := s.rolesOf(ctx, "console", item.ID)
		if err != nil {
			return nil, err
		}
		item.Roles = rolesOr(roles, item.Role)
		out = append(out, item)
	}
	return out, rows.Err()
}

func clientManaged(user AppUser) ManagedAccount {
	return ManagedAccount{
		Kind: "client", ID: user.ID, Username: user.Username, Email: visibleEmail(user.Email), DisplayName: user.DisplayName,
		Role: user.Role, Roles: rolesOr(user.Roles, user.Role), Status: user.Status,
		CreatedAt: user.CreatedAt, LastLoginAt: user.LastLoginAt,
	}
}

// CreateManagedAccount inserts a console or client account with one or more roles.
func (s *Store) CreateManagedAccount(ctx context.Context, kind, username, email, displayName, password string, roles []string) (ManagedAccount, error) {
	if kind != "console" && kind != "client" {
		return ManagedAccount{}, ErrNotFound
	}
	clean, err := normalizeRoles(kind, roles)
	if err != nil {
		return ManagedAccount{}, err
	}
	if len(password) < 6 {
		return ManagedAccount{}, account.ErrManagedPassword
	}
	username = strings.TrimSpace(username)
	displayName = strings.TrimSpace(displayName)
	bound := strings.TrimSpace(email)
	if bound != "" {
		bound, err = account.NormalizeGoogleEmail(bound)
		if err != nil {
			return ManagedAccount{}, err
		}
	}
	if kind == "console" {
		if !validUsername(username) {
			return ManagedAccount{}, account.ErrUsername
		}
		if mustLink(clean) && bound == "" {
			return ManagedAccount{}, account.ErrEmailRequired
		}
	} else if bound == "" {
		return ManagedAccount{}, account.ErrEmailRequired
	} else if username != "" && !validUsername(username) {
		return ManagedAccount{}, account.ErrUsername
	}
	var id int64
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		primary := primaryRole(kind, clean)
		if kind == "console" {
			if err := usernameAvailable(ctx, tx, "console", 0, username); err != nil {
				return err
			}
			var stored any
			if bound == "" {
				stored = nil
			} else {
				stored = bound
			}
			hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
			if err != nil {
				return err
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO users(username, password_hash, role, created_at, email, status) VALUES (?, ?, ?, ?, ?, 'active')`,
				username, string(hash), primary, time.Now().UTC().Format(time.RFC3339Nano), stored)
			if err != nil {
				if isUnique(err) {
					return ErrConflict
				}
				return err
			}
			id, err = res.LastInsertId()
			if err != nil {
				return err
			}
			if err := replaceRoles(ctx, tx, "console", id, clean); err != nil {
				return err
			}
			return syncConsoleLink(ctx, tx, id, bound, displayName, password, clean)
		}
		if displayName == "" {
			displayName = strings.Split(bound, "@")[0]
		}
		if len(displayName) > 80 {
			displayName = displayName[:80]
		}
		hash, err := account.HashShortPassword(password)
		if err != nil {
			return err
		}
		now := time.Now().UTC().Format(time.RFC3339Nano)
		if err := usernameAvailable(ctx, tx, "client", 0, username); err != nil {
			return err
		}
		var storedName any
		if username != "" {
			storedName = username
		}
		res, err := tx.ExecContext(ctx, `
			INSERT INTO app_users(email, username, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
			VALUES (?, ?, 'google_email', ?, ?, ?, 'active', ?, ?)`, bound, storedName, displayName, primary, hash, now, now)
		if err != nil {
			if isUnique(err) {
				return ErrConflict
			}
			return err
		}
		id, err = res.LastInsertId()
		if err != nil {
			return err
		}
		return replaceRoles(ctx, tx, "client", id, clean)
	})
	if err != nil {
		return ManagedAccount{}, err
	}
	return s.managedByID(ctx, kind, id)
}

func assignUsername(ctx context.Context, tx *sql.Tx, kind string, id int64, username *string) error {
	if username == nil {
		return nil
	}
	name := strings.TrimSpace(*username)
	if err := usernameAvailable(ctx, tx, kind, id, name); err != nil {
		return err
	}
	if kind == "console" {
		_, err := tx.ExecContext(ctx, `UPDATE users SET username = ? WHERE id = ?`, name, id)
		return err
	}
	var stored any
	if name != "" {
		stored = name
	}
	_, err := tx.ExecContext(ctx, `UPDATE app_users SET username = ? WHERE id = ?`, stored, id)
	return err
}

func usernameAvailable(ctx context.Context, tx *sql.Tx, kind string, id int64, name string) error {
	if name == "" {
		if kind == "console" {
			return account.ErrUsername
		}
		return nil
	}
	if !validUsername(name) {
		return account.ErrUsername
	}
	var taken int
	err := tx.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM (
			SELECT id FROM users WHERE username = ? AND NOT (? = 'console' AND id = ?)
			UNION ALL
			SELECT id FROM app_users WHERE username = ? AND NOT (? = 'client' AND id = ?)
		)`, name, kind, id, name, kind, id).Scan(&taken)
	if err != nil {
		return err
	}
	if taken > 0 {
		return ErrConflict
	}
	return nil
}

func validUsername(value string) bool {
	if len(value) < 1 || len(value) > 80 {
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

// UpdateManagedAccount replaces roles, optionally binds or clears email, and optionally sets a password.
func (s *Store) UpdateManagedAccount(ctx context.Context, kind string, id int64, email *string, username *string, roles []string, password string) (ManagedAccount, error) {
	if kind != "console" && kind != "client" {
		return ManagedAccount{}, ErrNotFound
	}
	clean, err := normalizeRoles(kind, roles)
	if err != nil {
		return ManagedAccount{}, err
	}
	if password != "" && len(password) < 6 {
		return ManagedAccount{}, account.ErrManagedPassword
	}
	// The admin list hides the placeholder that stands for an unbound email.
	// A page that still sends it back means "leave the email as it is".
	if email != nil && isPlaceholderEmail(*email) {
		email = nil
	}
	var bound string
	if email != nil {
		bound = strings.TrimSpace(*email)
		if bound != "" {
			bound, err = account.NormalizeGoogleEmail(bound)
			if err != nil {
				return ManagedAccount{}, err
			}
		}
	}
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		update := s.updateClient
		if kind == "console" {
			update = s.updateConsole
		}
		if err := update(ctx, tx, id, email, username, bound, clean, password); err != nil {
			return err
		}
		if password == "" {
			return nil
		}
		return endAccountSessions(ctx, tx, kind, id)
	})
	if err != nil {
		return ManagedAccount{}, err
	}
	return s.managedByID(ctx, kind, id)
}

// SetManagedAccountStatus enables or disables one account. A new account is
// active. Disabling the last active console administrator is rejected, and the
// check shares the write transaction with the update.
func (s *Store) SetManagedAccountStatus(ctx context.Context, kind string, id int64, status string) (ManagedAccount, error) {
	if kind != "console" && kind != "client" {
		return ManagedAccount{}, ErrNotFound
	}
	if status != "active" && status != "disabled" {
		return ManagedAccount{}, ErrConflict
	}
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		if err := setAccountStatus(ctx, tx, kind, id, status); err != nil {
			return err
		}
		if status == "active" {
			return nil
		}
		return endAccountSessions(ctx, tx, kind, id)
	})
	if err != nil {
		return ManagedAccount{}, err
	}
	return s.managedByID(ctx, kind, id)
}

func setAccountStatus(ctx context.Context, tx *sql.Tx, kind string, id int64, status string) error {
	targetID := id
	if kind == "client" {
		var consoleID int64
		err := tx.QueryRowContext(ctx, `SELECT console_user_id FROM account_links WHERE app_user_id = ?`, id).Scan(&consoleID)
		if err == nil {
			targetID = consoleID
		} else if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		} else {
			res, err := tx.ExecContext(ctx, `
				UPDATE app_users SET status = ?, updated_at = ?
				WHERE id = ?
				  AND (
				    ? = 'active'
				    OR (
				      role <> 'admin'
				      AND NOT EXISTS (
				        SELECT 1 FROM account_roles
				        WHERE account_kind = 'client' AND account_id = app_users.id AND role = 'admin'
				      )
				    )
				    OR EXISTS (
				      SELECT 1 FROM users other
				      WHERE COALESCE(other.status, 'active') = 'active'
				        AND (
				          other.role = 'admin'
				          OR EXISTS (
				            SELECT 1 FROM account_roles
				            WHERE account_kind = 'console' AND account_id = other.id AND role = 'admin'
				          )
				        )
				    )
				  )`, status, time.Now().UTC().Format(time.RFC3339Nano), id, status)
			if err != nil {
				return err
			}
			n, err := res.RowsAffected()
			if err != nil {
				return err
			}
			if n == 1 {
				return nil
			}
			var exists int
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM app_users WHERE id = ?`, id).Scan(&exists); err != nil {
				return err
			}
			if exists == 0 {
				return ErrNotFound
			}
			return ErrConflict
		}
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE users SET status = ?
		WHERE id = ?
		  AND (
		    ? = 'active'
		    OR (
		      role <> 'admin'
		      AND NOT EXISTS (
		        SELECT 1 FROM account_roles
		        WHERE account_kind = 'console' AND account_id = users.id AND role = 'admin'
		      )
		    )
		    OR EXISTS (
		      SELECT 1 FROM users other
		      WHERE other.id <> users.id
		        AND COALESCE(other.status, 'active') = 'active'
		        AND (
		          other.role = 'admin'
		          OR EXISTS (
		            SELECT 1 FROM account_roles
		            WHERE account_kind = 'console' AND account_id = other.id AND role = 'admin'
		          )
		        )
		    )
		    OR EXISTS (
		      SELECT 1 FROM app_users other
		      WHERE other.id NOT IN (SELECT app_user_id FROM account_links)
		        AND COALESCE(other.status, 'active') = 'active'
		        AND (
		          other.role = 'admin'
		          OR EXISTS (
		            SELECT 1 FROM account_roles
		            WHERE account_kind = 'client' AND account_id = other.id AND role = 'admin'
		          )
		        )
		    )
		  )`, status, targetID, status)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 1 {
		_, err = tx.ExecContext(ctx, `UPDATE app_users SET status = ?, updated_at = ? WHERE id IN (SELECT app_user_id FROM account_links WHERE console_user_id = ?)`, status, time.Now().UTC().Format(time.RFC3339Nano), targetID)
		return err
	}
	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM users WHERE id = ?`, targetID).Scan(&exists); err != nil {
		return err
	}
	if exists == 0 {
		return ErrNotFound
	}
	return ErrConflict
}

func (s *Store) updateConsole(ctx context.Context, tx *sql.Tx, id int64, email, usernameIn *string, bound string, roles []string, password string) error {
	var username, currentEmail string
	if err := tx.QueryRowContext(ctx, `SELECT username, COALESCE(email, '') FROM users WHERE id = ?`, id).Scan(&username, &currentEmail); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if err := s.keepLastAdmin(ctx, tx, "console", id, roles); err != nil {
		return err
	}
	if err := assignUsername(ctx, tx, "console", id, usernameIn); err != nil {
		return err
	}
	if usernameIn != nil {
		username = strings.TrimSpace(*usernameIn)
	}
	effective := currentEmail
	if email != nil {
		effective = bound
	}
	if mustLink(roles) && effective == "" {
		return account.ErrEmailRequired
	}
	if email != nil && bound != "" {
		var owner int64
		err := tx.QueryRowContext(ctx, `SELECT id FROM users WHERE email = ? AND id <> ?`, bound, id).Scan(&owner)
		if err == nil {
			return ErrConflict
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		err = tx.QueryRowContext(ctx, `SELECT id FROM app_users WHERE email = ? AND id NOT IN (SELECT app_user_id FROM account_links WHERE console_user_id = ?)`, bound, id).Scan(&owner)
		if err == nil {
			return ErrConflict
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	primary := primaryRole("console", roles)
	if email != nil {
		var stored any
		if bound == "" {
			stored = nil
		} else {
			stored = bound
		}
		if _, err := tx.ExecContext(ctx, `UPDATE users SET email = ?, role = ? WHERE id = ?`, stored, primary, id); err != nil {
			return err
		}
	} else if _, err := tx.ExecContext(ctx, `UPDATE users SET role = ? WHERE id = ?`, primary, id); err != nil {
		return err
	}
	if password != "" {
		hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE users SET password_hash = ? WHERE id = ?`, string(hash), id); err != nil {
			return err
		}
	}
	if err := replaceRoles(ctx, tx, "console", id, roles); err != nil {
		return err
	}
	return syncConsoleLink(ctx, tx, id, effective, username, password, roles)
}

func (s *Store) updateClient(ctx context.Context, tx *sql.Tx, id int64, email, usernameIn *string, bound string, roles []string, password string) error {
	var current string
	if err := s.keepLastAdmin(ctx, tx, "client", id, roles); err != nil {
		return err
	}
	if err := assignUsername(ctx, tx, "client", id, usernameIn); err != nil {
		return err
	}
	if err := tx.QueryRowContext(ctx, `SELECT email FROM app_users WHERE id = ?`, id).Scan(&current); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	primary := primaryRole("client", roles)
	if email != nil && bound == "" {
		email = nil
	}
	if email != nil {
		if err := unlinkIfAddressChanges(ctx, tx, id, bound); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET email = ?, role = ?, updated_at = ? WHERE id = ?`, bound, primary, time.Now().UTC().Format(time.RFC3339Nano), id); err != nil {
			if isUnique(err) {
				return ErrConflict
			}
			return err
		}
	} else if _, err := tx.ExecContext(ctx, `UPDATE app_users SET role = ?, updated_at = ? WHERE id = ?`, primary, time.Now().UTC().Format(time.RFC3339Nano), id); err != nil {
		return err
	}
	if password != "" {
		hash, err := account.HashShortPassword(password)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET password_hash = ? WHERE id = ?`, hash, id); err != nil {
			return err
		}
	}
	if err := replaceRoles(ctx, tx, "client", id, roles); err != nil {
		return err
	}
	return syncLinkedConsole(ctx, tx, id, roles, password)
}

func (s *Store) keepLastAdmin(ctx context.Context, tx *sql.Tx, kind string, id int64, roles []string) error {
	for _, role := range roles {
		if role == "admin" {
			return nil
		}
	}
	consoleExclude, clientExclude := int64(0), int64(0)
	if kind == "console" {
		consoleExclude = id
		_ = tx.QueryRowContext(ctx, `SELECT app_user_id FROM account_links WHERE console_user_id = ?`, id).Scan(&clientExclude)
	} else {
		clientExclude = id
		_ = tx.QueryRowContext(ctx, `SELECT console_user_id FROM account_links WHERE app_user_id = ?`, id).Scan(&consoleExclude)
	}
	var others int
	err := tx.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM (
			SELECT account_id FROM account_roles
			WHERE account_kind = 'console' AND role = 'admin' AND account_id <> ?
			UNION
			SELECT account_id FROM account_roles
			WHERE account_kind = 'client' AND role = 'admin'
			  AND account_id NOT IN (SELECT app_user_id FROM account_links)
			  AND account_id <> ?
		)`, consoleExclude, clientExclude).Scan(&others)
	if err != nil {
		return err
	}
	if others > 0 {
		return nil
	}
	var self int
	selfKind := kind
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(1) FROM account_roles
		WHERE account_kind = ? AND role = 'admin' AND account_id = ?`, selfKind, id).Scan(&self); err != nil {
		return err
	}
	if self > 0 {
		return ErrConflict
	}
	table, column := "users", "role"
	if kind == "client" {
		table = "app_users"
	}
	var stored string
	if err := tx.QueryRowContext(ctx, `SELECT `+column+` FROM `+table+` WHERE id = ?`, id).Scan(&stored); err != nil {
		return err
	}
	if stored == "admin" {
		return ErrConflict
	}
	return nil
}

func mustLink(roles []string) bool {
	for _, role := range roles {
		if role == "patient" || role == "doctor" {
			return true
		}
	}
	return false
}

func legalAppRole(roles []string) (string, bool) {
	for _, role := range []string{"patient", "doctor", "caregiver"} {
		if hasRole(roles, role) {
			return role, true
		}
	}
	return "", false
}

func wantsLink(roles []string, email string) bool {
	if mustLink(roles) {
		return true
	}
	return email != "" && hasRole(roles, "caregiver")
}

func hasRole(roles []string, want string) bool {
	for _, role := range roles {
		if role == want {
			return true
		}
	}
	return false
}

func syncConsoleLink(ctx context.Context, tx *sql.Tx, consoleID int64, email, displayName, password string, roles []string) error {
	var appID int64
	err := tx.QueryRowContext(ctx, `SELECT app_user_id FROM account_links WHERE console_user_id = ?`, consoleID).Scan(&appID)
	linked := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if !wantsLink(roles, email) && !linked {
		return nil
	}
	if mustLink(roles) && strings.TrimSpace(email) == "" {
		return account.ErrEmailRequired
	}
	primary, appRoleOK := legalAppRole(roles)
	if !appRoleOK {
		if !linked {
			return nil
		}
		return replaceRoles(ctx, tx, "client", appID, roles)
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if !linked {
		hash := ""
		if password != "" {
			hash, err = account.HashShortPassword(password)
			if err != nil {
				return err
			}
		} else if err = tx.QueryRowContext(ctx, `SELECT password_hash FROM users WHERE id = ?`, consoleID).Scan(&hash); err != nil {
			return err
		}
		name := strings.TrimSpace(displayName)
		if name == "" {
			name = strings.Split(email, "@")[0]
		}
		if len(name) > 80 {
			name = name[:80]
		}
		res, err := tx.ExecContext(ctx, `
			INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
			VALUES (?, 'google_email', ?, ?, ?, 'active', ?, ?)`, email, name, primary, hash, now, now)
		if err != nil {
			if isUnique(err) {
				return ErrConflict
			}
			return err
		}
		appID, err = res.LastInsertId()
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO account_links(console_user_id, app_user_id) VALUES (?, ?)`, consoleID, appID); err != nil {
			return err
		}
	} else if email != "" {
		if err := unlinkIfAddressChanges(ctx, tx, appID, email); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET email = ?, role = ?, updated_at = ? WHERE id = ?`, email, primary, now, appID); err != nil {
			if isUnique(err) {
				return ErrConflict
			}
			return err
		}
	} else if _, err := tx.ExecContext(ctx, `UPDATE app_users SET role = ?, updated_at = ? WHERE id = ?`, primary, now, appID); err != nil {
		return err
	}
	if linked && password != "" {
		hash, err := account.HashShortPassword(password)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET password_hash = ? WHERE id = ?`, hash, appID); err != nil {
			return err
		}
	}
	if linked && strings.TrimSpace(displayName) != "" {
		name := strings.TrimSpace(displayName)
		if len(name) > 80 {
			name = name[:80]
		}
		if _, err := tx.ExecContext(ctx, `UPDATE app_users SET display_name = ? WHERE id = ?`, name, appID); err != nil {
			return err
		}
	}
	return replaceRoles(ctx, tx, "client", appID, roles)
}

func syncLinkedConsole(ctx context.Context, tx *sql.Tx, appID int64, roles []string, password string) error {
	var consoleID int64
	err := tx.QueryRowContext(ctx, `SELECT console_user_id FROM account_links WHERE app_user_id = ?`, appID).Scan(&consoleID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE users SET role = ? WHERE id = ?`, primaryRole("console", roles), consoleID); err != nil {
		return err
	}
	if password != "" {
		hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE users SET password_hash = ? WHERE id = ?`, string(hash), consoleID); err != nil {
			return err
		}
	}
	return replaceRoles(ctx, tx, "console", consoleID, roles)
}

func replaceRoles(ctx context.Context, tx *sql.Tx, kind string, id int64, roles []string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM account_roles WHERE account_kind = ? AND account_id = ?`, kind, id); err != nil {
		return err
	}
	for _, role := range roles {
		if _, err := tx.ExecContext(ctx, `INSERT INTO account_roles(account_kind, account_id, role) VALUES (?, ?, ?)`, kind, id, role); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) managedByID(ctx context.Context, kind string, id int64) (ManagedAccount, error) {
	if kind == "console" {
		rows, err := s.consoleAccounts(ctx, "", "")
		if err != nil {
			return ManagedAccount{}, err
		}
		for _, row := range rows {
			if row.ID == id {
				return row, nil
			}
		}
		return ManagedAccount{}, ErrNotFound
	}
	user, err := s.AppUserByID(ctx, id)
	if err != nil {
		return ManagedAccount{}, err
	}
	return clientManaged(user), nil
}

func (s *Store) rolesOf(ctx context.Context, kind string, id int64) ([]string, error) {
	rows, err := s.read.QueryContext(ctx, `SELECT role FROM account_roles WHERE account_kind = ? AND account_id = ? ORDER BY role`, kind, id)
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

func normalizeRoles(kind string, roles []string) ([]string, error) {
	if kind != "console" && kind != "client" {
		return nil, ErrNotFound
	}
	allowed := map[string]bool{"admin": true, "caregiver": true, "patient": true, "doctor": true}
	seen := map[string]bool{}
	out := []string{}
	for _, role := range roles {
		role = strings.TrimSpace(role)
		if role == "" || seen[role] {
			continue
		}
		if !allowed[role] {
			return nil, ErrConflict
		}
		seen[role] = true
		out = append(out, role)
	}
	if len(out) == 0 {
		return nil, ErrConflict
	}
	return out, nil
}

func primaryRole(kind string, roles []string) string {
	prefer := []string{"patient", "doctor", "caregiver", "admin"}
	if kind == "console" {
		prefer = []string{"admin", "caregiver", "doctor", "patient"}
	}
	for _, want := range prefer {
		for _, role := range roles {
			if role == want {
				return want
			}
		}
	}
	return roles[0]
}

func rolesOr(roles []string, fallback string) []string {
	if len(roles) > 0 {
		return roles
	}
	if fallback == "" {
		return []string{}
	}
	return []string{fallback}
}
