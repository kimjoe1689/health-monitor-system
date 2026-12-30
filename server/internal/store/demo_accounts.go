package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/kimjoe1689/health-monitor-system/server/internal/account"
)

type demoAccount struct {
	username string
	name     string
	role     string
}

// Demo accounts sign in with a username. Email is left unbound.
var demoAccounts = []demoAccount{
	{"doctor1", "医生1", "doctor"},
	{"doctor2", "医生2", "doctor"},
	{"patient1", "病人1", "patient"},
	{"patient2", "病人2", "patient"},
	{"caregiver1", "看护者1", "caregiver"},
	{"caregiver2", "看护者2", "caregiver"},
}

var demoPairs = [][3]string{
	{"patient1", "doctor1", "caregiver1"},
	{"patient2", "doctor2", "caregiver2"},
}

// SeedDemoAccounts inserts the six role accounts and links each patient to one doctor and one caregiver.
// The operator chooses the password; accounts that already exist keep theirs.
func (s *Store) SeedDemoAccounts(ctx context.Context, password string) error {
	hash, err := account.HashShortPassword(password)
	if err != nil {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		for _, account := range demoAccounts {
			var id int64
			err := tx.QueryRowContext(ctx, `SELECT id FROM app_users WHERE username = ?`, account.username).Scan(&id)
			if err == sql.ErrNoRows {
				res, err := tx.ExecContext(ctx, `
					INSERT INTO app_users(email, username, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
					VALUES (?, ?, 'google_email', ?, ?, ?, 'active', ?, ?)`,
					account.username+"@local.invalid", account.username, account.name, account.role, hash, now, now)
				if err != nil {
					return err
				}
				id, err = res.LastInsertId()
				if err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('client', ?, ?)`, id, account.role); err != nil {
					return err
				}
				if account.role == "doctor" {
					if _, err := tx.ExecContext(ctx, `
						INSERT OR IGNORE INTO doctor_profiles(user_id, specialty, hospital, verification_status, created_at, updated_at)
						VALUES (?, '全科', '测试医院', 'approved', ?, ?)`, id, now, now); err != nil {
						return err
					}
				}
			} else if err != nil {
				return err
			}
		}
		for _, pair := range demoPairs {
			patient, err := demoID(ctx, tx, pair[0])
			if err != nil {
				return err
			}
			doctor, err := demoID(ctx, tx, pair[1])
			if err != nil {
				return err
			}
			caregiver, err := demoID(ctx, tx, pair[2])
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO patient_doctor_links(patient_user_id, doctor_user_id, status, created_at, updated_at)
				VALUES (?, ?, 'active', ?, ?)
				ON CONFLICT(patient_user_id) DO NOTHING`, patient, doctor, now, now); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT OR IGNORE INTO patient_caregiver_links(patient_user_id, caregiver_user_id, status, created_at, updated_at)
				VALUES (?, ?, 'active', ?, ?)`, patient, caregiver, now, now); err != nil {
				return err
			}
		}
		return nil
	})
}

func demoID(ctx context.Context, tx *sql.Tx, username string) (int64, error) {
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM app_users WHERE username = ?`, username).Scan(&id)
	return id, err
}
