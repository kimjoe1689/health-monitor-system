package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"strings"
	"time"
)

const (
	attemptWindow = 15 * time.Minute
	attemptKeep   = 24 * time.Hour
	// An address that signed in to the account lately is not shut out by
	// strangers guessing at it.
	knownKeep = 30 * 24 * time.Hour

	// Wrong answers allowed per window. The pair limit is the tight one; the
	// other two only stop spraying.
	pairLimit    = 8
	accountLimit = 100
	addressLimit = 60
	codeLimit    = 20
	// Wrong pairing codes from everyone together. A code has a million values
	// and lives ten minutes.
	codeLimitAll = 200
)

// Actor is who changed access: a client account, console staff, or a collector.
type Actor struct {
	Kind string
	ID   int64
}

const (
	ActorClient  = "client"
	ActorConsole = "console"
	ActorDevice  = "device"
)

// Attempt is one counted sign-in or pairing try. RetryAfter is above zero when
// the caller has to wait, in seconds.
type Attempt struct {
	RetryAfter int
	reset      []string
	refund     []string
	known      string
}

// StartLogin counts a try before the password is checked, in one write
// transaction, so parallel guesses cannot slip past the limit. Buckets are
// hashed so the table holds neither account names nor addresses.
func (s *Store) StartLogin(ctx context.Context, kind, name, ip string) (Attempt, error) {
	if kind == ActorClient {
		name = LoginAccountName(name)
	}
	name = strings.ToLower(strings.TrimSpace(name))
	pair := bucketOf("pair|" + kind + "|" + name + "|" + ip)
	user := bucketOf("account|" + kind + "|" + name)
	address := bucketOf("ip|" + ip)
	attempt := Attempt{reset: []string{pair}, refund: []string{user, address}, known: bucketOf("known|" + kind + "|" + name + "|" + ip)}
	var err error
	attempt.RetryAfter, err = s.countAttempt(ctx, []bucketLimit{{pair, pairLimit, ""}, {user, accountLimit, attempt.known}, {address, addressLimit, ""}})
	return attempt, err
}

// StartPairing counts a try to redeem a pairing code.
func (s *Store) StartPairing(ctx context.Context, ip string) (Attempt, error) {
	bucket := bucketOf("code|" + ip)
	everyone := bucketOf("code")
	wait, err := s.countAttempt(ctx, []bucketLimit{{bucket, codeLimit, ""}, {everyone, codeLimitAll, ""}})
	return Attempt{RetryAfter: wait, reset: []string{bucket}, refund: []string{everyone}}, err
}

// FinishAttempt gives the try back after it turned out to be right.
func (s *Store) FinishAttempt(ctx context.Context, attempt Attempt) error {
	at := time.Now()
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM login_attempts WHERE window_start < ? OR (failures > 0 AND window_start < ?)`,
			at.Add(-knownKeep).UnixMilli(), at.Add(-attemptKeep).UnixMilli()); err != nil {
			return err
		}
		if attempt.known != "" {
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO login_attempts(bucket, failures, window_start) VALUES (?1, 0, ?2)
				ON CONFLICT(bucket) DO UPDATE SET window_start = ?2`, attempt.known, at.UnixMilli()); err != nil {
				return err
			}
		}
		for _, bucket := range attempt.reset {
			if _, err := tx.ExecContext(ctx, `DELETE FROM login_attempts WHERE bucket = ?`, bucket); err != nil {
				return err
			}
		}
		for _, bucket := range attempt.refund {
			if _, err := tx.ExecContext(ctx, `UPDATE login_attempts SET failures = failures - 1 WHERE bucket = ? AND failures > 0`, bucket); err != nil {
				return err
			}
		}
		return nil
	})
}

type bucketLimit struct {
	bucket string
	limit  int
	// except is a bucket that, when recent, lifts this limit.
	except string
}

// countAttempt counts the first bucket alone when it is already over its
// limit, so a blocked caller does not use up the wider limits.
func (s *Store) countAttempt(ctx context.Context, buckets []bucketLimit) (int, error) {
	var wait int
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		wait = 0
		at := time.Now().UnixMilli()
		for i, item := range buckets {
			var failures int
			var start int64
			err := tx.QueryRowContext(ctx, `
				INSERT INTO login_attempts(bucket, failures, window_start) VALUES (?1, 1, ?2)
				ON CONFLICT(bucket) DO UPDATE SET
					failures = CASE WHEN window_start <= ?3 THEN 1 ELSE failures + 1 END,
					window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
				RETURNING failures, window_start`, item.bucket, at, at-attemptWindow.Milliseconds()).Scan(&failures, &start)
			if err != nil {
				return err
			}
			if failures > item.limit && wait == 0 {
				if item.except != "" {
					var known int
					if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM login_attempts WHERE bucket = ? AND window_start > ?`,
						item.except, at-knownKeep.Milliseconds()).Scan(&known); err != nil {
						return err
					}
					if known > 0 {
						continue
					}
				}
				wait = int(max(1, (start+attemptWindow.Milliseconds()-at+999)/1000))
				if i == 0 {
					return nil
				}
			}
		}
		return nil
	})
	return wait, err
}

func bucketOf(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

// audit records an access change in the caller's transaction. Tokens and
// passwords never go into detail. A nil patientID means no owner.
func audit(ctx context.Context, tx *sql.Tx, actor Actor, action, subjectType, subjectID string, patientID *int64, detail string) error {
	var patient any
	if patientID != nil {
		patient = *patientID
	}
	_, err := tx.ExecContext(ctx, `
		INSERT INTO access_audit(at, actor_kind, actor_id, action, subject_type, subject_id, patient_user_id, detail)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, now(), actor.Kind, actor.ID, action, subjectType, subjectID, patient, detail)
	return err
}

// EndSession ends this session, or every session of the same account. An
// unknown token is not an error.
func (s *Store) EndSession(ctx context.Context, token string, all bool) error {
	if token == "" {
		return nil
	}
	hash := hashToken(token)
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		app := `DELETE FROM app_sessions WHERE token_hash = ?`
		console := `DELETE FROM sessions WHERE token_hash = ?`
		if all {
			app = `DELETE FROM app_sessions WHERE app_user_id = (SELECT app_user_id FROM app_sessions WHERE token_hash = ?)`
			console = `DELETE FROM sessions WHERE user_id = (SELECT user_id FROM sessions WHERE token_hash = ?)`
		}
		if _, err := tx.ExecContext(ctx, app, hash); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, console, hash)
		return err
	})
}

// endAccountSessions runs when a password changes or an account is disabled.
// Both change the linked record too, so its sessions end as well.
func endAccountSessions(ctx context.Context, tx *sql.Tx, kind string, id int64) error {
	app, console := `= ?`, `IN (SELECT console_user_id FROM account_links WHERE app_user_id = ?)`
	if kind == "console" {
		app, console = `IN (SELECT app_user_id FROM account_links WHERE console_user_id = ?)`, `= ?`
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM app_sessions WHERE app_user_id `+app, id); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id `+console, id)
	return err
}
