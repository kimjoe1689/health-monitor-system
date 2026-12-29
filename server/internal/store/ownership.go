package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
)

// ErrLoginRequired means nobody with a session or a live device token asked.
var ErrLoginRequired = errors.New("sign-in or device token required")

// ErrForbidden means the caller is known but has no right to the device.
var ErrForbidden = errors.New("device authorization required")

// Registrar is the signed-in caller of a device registration.
type Registrar struct {
	Actor
	Role string
}

// deviceOwner returns ErrNotFound for an unknown device and nil for one
// without an owner.
func deviceOwner(ctx context.Context, tx *sql.Tx, deviceID string) (*int64, error) {
	var owner sql.NullInt64
	err := tx.QueryRowContext(ctx, `SELECT owner_user_id FROM devices WHERE device_id = ?`, deviceID).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil || !owner.Valid {
		return nil, err
	}
	return &owner.Int64, nil
}

// holdsDevice reports whether token is a live token of this very device.
func (s *Store) holdsDevice(ctx context.Context, deviceID, token string) (bool, error) {
	if token == "" {
		return false, nil
	}
	held, err := s.DeviceByToken(ctx, token)
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	return err == nil && held == deviceID, err
}

// RegisterCollector issues a device token. A device id is an identifier, not a
// credential: a new device needs a signed-in caller, an existing one needs its
// current token, its owner, or an administrator. registrar is nil for an
// anonymous caller.
func (s *Store) RegisterCollector(ctx context.Context, deviceID, name string, registrar *Registrar, deviceToken string) (string, error) {
	holds, err := s.holdsDevice(ctx, deviceID, deviceToken)
	if err != nil {
		return "", err
	}
	// Same answer whether or not the id exists, so ids cannot be probed anonymously.
	if registrar == nil && !holds {
		return "", ErrLoginRequired
	}
	token, tokenHash, err := newToken()
	if err != nil {
		return "", err
	}
	actor := Actor{Kind: ActorDevice}
	if registrar != nil {
		actor = registrar.Actor
	}
	err = s.writeTx(ctx, func(tx *sql.Tx) error {
		at := now()
		owner, err := deviceOwner(ctx, tx, deviceID)
		if errors.Is(err, ErrNotFound) {
			if registrar == nil {
				return ErrLoginRequired
			}
			return createCollector(ctx, tx, actor, deviceID, name, tokenHash, at)
		}
		if err != nil {
			return err
		}
		action := "device.token.issue"
		switch {
		case holds:
			// The old token must still be live here, so two rotations of one token cannot both win.
			action = "device.token.rotate"
			n, err := affected(tx.ExecContext(ctx, `UPDATE device_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`, at, hashToken(deviceToken)))
			if err != nil {
				return err
			}
			if n != 1 {
				return ErrLoginRequired
			}
		case registrar.Kind == ActorClient && owner != nil && *owner == registrar.ID:
			action = "device.token.renew"
			if _, err := revokeDeviceTokens(ctx, tx, deviceID, at); err != nil {
				return err
			}
		case registrar.Kind == ActorConsole && registrar.Role == "admin":
		default:
			return ErrForbidden
		}
		if err := insertDeviceToken(ctx, tx, tokenHash, deviceID, at); err != nil {
			return err
		}
		return audit(ctx, tx, actor, action, "device", deviceID, owner, "")
	})
	if err != nil {
		return "", err
	}
	return token, nil
}

func createCollector(ctx context.Context, tx *sql.Tx, actor Actor, deviceID, name, tokenHash, at string) error {
	var owner *int64
	var stored any
	if actor.Kind == ActorClient {
		owner, stored = &actor.ID, actor.ID
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO devices(device_id, name, created_at, owner_user_id) VALUES (?, ?, ?, ?)`, deviceID, name, at, stored); err != nil {
		return err
	}
	if err := insertDeviceToken(ctx, tx, tokenHash, deviceID, at); err != nil {
		return err
	}
	if owner != nil {
		if err := saveDeviceOwner(ctx, tx, deviceID, *owner, at); err != nil {
			return err
		}
	}
	return audit(ctx, tx, actor, "device.register", "device", deviceID, owner, "")
}

func saveDeviceOwner(ctx context.Context, tx *sql.Tx, deviceID string, ownerID int64, at string) error {
	_, err := tx.ExecContext(ctx, `
		INSERT INTO device_owners(device_id, patient_user_id, created_at) VALUES (?, ?, ?)
		ON CONFLICT(device_id) DO UPDATE SET patient_user_id = excluded.patient_user_id`, deviceID, ownerID, at)
	return err
}

func revokeDeviceTokens(ctx context.Context, tx *sql.Tx, deviceID, at string) (int64, error) {
	return affected(tx.ExecContext(ctx, `UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL`, at, deviceID))
}

func affected(res sql.Result, err error) (int64, error) {
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// AssignDevice changes who owns the device from now on.
func (s *Store) AssignDevice(ctx context.Context, actor Actor, deviceID string, ownerID int64) error {
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		return changeOwner(ctx, tx, actor, deviceID, ownerID, "")
	})
}

// BindDevice lets the owner confirm. Anyone else has to hold the collector itself.
func (s *Store) BindDevice(ctx context.Context, userID int64, deviceID, deviceToken string) error {
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		owner, err := deviceOwner(ctx, tx, deviceID)
		if err != nil {
			return err
		}
		if owner == nil || *owner != userID {
			var live int
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(1) FROM device_tokens WHERE token_hash = ? AND device_id = ? AND revoked_at IS NULL`,
				hashToken(deviceToken), deviceID).Scan(&live); err != nil {
				return err
			}
			if live == 0 {
				return ErrForbidden
			}
		}
		return changeOwner(ctx, tx, Actor{Kind: ActorClient, ID: userID}, deviceID, userID, deviceToken)
	})
}

// changeOwner leaves stored readings with the owner they were stored with. The
// one exception is the first owner a device ever gets: readings nobody owned
// yet become theirs. Every token but keepToken ends when the device leaves an
// owner or is bound by its holder, so an earlier holder cannot take it back.
func changeOwner(ctx context.Context, tx *sql.Tx, actor Actor, deviceID string, ownerID int64, keepToken string) error {
	owner, err := deviceOwner(ctx, tx, deviceID)
	if err != nil {
		return err
	}
	if owner != nil && *owner == ownerID {
		return nil
	}
	if owner != nil || keepToken != "" {
		at := now()
		if _, err := tx.ExecContext(ctx, `UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL AND token_hash <> ?`,
			at, deviceID, hashToken(keepToken)); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE pairing_codes SET used_at = ? WHERE device_id = ? AND used_at IS NULL`, at, deviceID); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE events SET owner_user_id = ?1
		WHERE device_id = ?2 AND owner_user_id IS NULL
		  AND NOT EXISTS (SELECT 1 FROM device_owners WHERE device_id = ?2)
		  AND NOT EXISTS (SELECT 1 FROM access_audit WHERE subject_type = 'device' AND subject_id = ?2
			AND action IN ('device.bind', 'device.transfer', 'device.unbind'))`, ownerID, deviceID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE devices SET owner_user_id = ? WHERE device_id = ?`, ownerID, deviceID); err != nil {
		return err
	}
	if err := saveDeviceOwner(ctx, tx, deviceID, ownerID, now()); err != nil {
		return err
	}
	action, detail := "device.bind", ""
	if owner != nil {
		action, detail = "device.transfer", "previous_owner="+strconv.FormatInt(*owner, 10)
	}
	return audit(ctx, tx, actor, action, "device", deviceID, &ownerID, detail)
}

// UnbindDevice stops uploads and ownership. Stored readings stay with the owner.
func (s *Store) UnbindDevice(ctx context.Context, userID int64, deviceID string) error {
	return s.writeTx(ctx, func(tx *sql.Tx) error {
		owner, err := deviceOwner(ctx, tx, deviceID)
		if errors.Is(err, ErrNotFound) || err == nil && (owner == nil || *owner != userID) {
			return ErrForbidden
		}
		if err != nil {
			return err
		}
		at := now()
		if _, err := tx.ExecContext(ctx, `UPDATE devices SET owner_user_id = NULL WHERE device_id = ?`, deviceID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM device_owners WHERE device_id = ?`, deviceID); err != nil {
			return err
		}
		if _, err := revokeDeviceTokens(ctx, tx, deviceID, at); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE pairing_codes SET used_at = ? WHERE device_id = ? AND used_at IS NULL`, at, deviceID); err != nil {
			return err
		}
		return audit(ctx, tx, Actor{Kind: ActorClient, ID: userID}, "device.unbind", "device", deviceID, &userID, "")
	})
}

// RevokeDeviceTokens ends every live token of a device and returns how many.
func (s *Store) RevokeDeviceTokens(ctx context.Context, actor Actor, deviceID string) (int64, error) {
	var revoked int64
	err := s.writeTx(ctx, func(tx *sql.Tx) error {
		owner, err := deviceOwner(ctx, tx, deviceID)
		if err != nil {
			return err
		}
		revoked, err = revokeDeviceTokens(ctx, tx, deviceID, now())
		if err != nil {
			return err
		}
		return audit(ctx, tx, actor, "device.token.revoke", "device", deviceID, owner, "")
	})
	return revoked, err
}
