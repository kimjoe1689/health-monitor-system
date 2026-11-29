package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"time"
)

// PairingTTL is how long a pairing code stays redeemable.
const PairingTTL = 10 * time.Minute

// ErrPairingRejected covers unknown, used, and expired codes alike so the
// response does not reveal which codes exist.
var ErrPairingRejected = errors.New("pairing code rejected")

type PairingCode struct {
	Code      string
	DeviceID  string
	ExpiresAt string
}

// IssuePairingCode stores a fresh 6-digit code for an existing device.
func (s *Store) IssuePairingCode(ctx context.Context, deviceID string) (PairingCode, error) {
	var out PairingCode
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM devices WHERE device_id = ?`, deviceID).Scan(&n); err != nil {
			return err
		}
		if n == 0 {
			return ErrNotFound
		}
		created := now()
		expires := time.Now().UTC().Add(PairingTTL).Format(time.RFC3339Nano)
		for attempt := 0; attempt < 5; attempt++ {
			code, err := randomPairingCode()
			if err != nil {
				return err
			}
			res, err := tx.ExecContext(ctx, `
				INSERT INTO pairing_codes(code, device_id, expires_at, created_at) VALUES (?, ?, ?, ?)
				ON CONFLICT(code) DO NOTHING`, code, deviceID, expires, created)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 1 {
				out = PairingCode{Code: code, DeviceID: deviceID, ExpiresAt: expires}
				return nil
			}
		}
		return errors.New("pairing code collision")
	})
	return out, err
}

// RedeemPairingCode marks the code used and issues a device token in one
// transaction. Two concurrent redeems of the same code cannot both succeed.
func (s *Store) RedeemPairingCode(ctx context.Context, code string) (token, deviceID string, err error) {
	token, tokenHash, err := newToken()
	if err != nil {
		return "", "", err
	}
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		var expires string
		var used sql.NullString
		err := tx.QueryRowContext(ctx, `SELECT device_id, expires_at, used_at FROM pairing_codes WHERE code = ?`, code).
			Scan(&deviceID, &expires, &used)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrPairingRejected
		}
		if err != nil {
			return err
		}
		exp, perr := time.Parse(time.RFC3339Nano, expires)
		if used.Valid || perr != nil || time.Now().After(exp) {
			return ErrPairingRejected
		}
		at := now()
		res, err := tx.ExecContext(ctx, `UPDATE pairing_codes SET used_at = ? WHERE code = ? AND used_at IS NULL`, at, code)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrPairingRejected
		}
		return insertDeviceToken(ctx, tx, tokenHash, deviceID, at)
	})
	if err != nil {
		return "", "", err
	}
	return token, deviceID, nil
}

func randomPairingCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}
