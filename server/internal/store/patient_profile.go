package store

import (
	"context"
	"strings"
)

// SavePatientProfile stores the end-user age and sex used to interpret readings.
func (s *Store) SavePatientProfile(ctx context.Context, appUserID int64, age int, sex string) error {
	sex = strings.TrimSpace(sex)
	if appUserID <= 0 || !ValidPatientProfile(age, sex) {
		return ErrConflict
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO patient_profiles(app_user_id, age_years, sex) VALUES (?, ?, ?)
		ON CONFLICT(app_user_id) DO UPDATE SET age_years = excluded.age_years, sex = excluded.sex`,
		appUserID, age, sex)
	return err
}

// ValidPatientProfile reports whether an age in years and a sex value can be stored.
func ValidPatientProfile(age int, sex string) bool {
	if age < 0 || age > 130 {
		return false
	}
	switch strings.TrimSpace(sex) {
	case "", "female", "male", "unspecified":
		return true
	}
	return false
}

func (s *Store) attachProfiles(ctx context.Context, accounts []ManagedAccount) error {
	ids := make([]any, 0)
	for i := range accounts {
		if accounts[i].Kind == "client" {
			ids = append(ids, accounts[i].ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	placeholders := strings.TrimRight(strings.Repeat("?,", len(ids)), ",")
	rows, err := s.read.QueryContext(ctx, `SELECT app_user_id, age_years, sex FROM patient_profiles WHERE app_user_id IN (`+placeholders+`)`, ids...)
	if err != nil {
		return err
	}
	defer rows.Close()
	type profile struct {
		age int
		sex string
	}
	found := map[int64]profile{}
	for rows.Next() {
		var id int64
		var item profile
		if err := rows.Scan(&id, &item.age, &item.sex); err != nil {
			return err
		}
		found[id] = item
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range accounts {
		item, ok := found[accounts[i].ID]
		if !ok || accounts[i].Kind != "client" {
			continue
		}
		accounts[i].AgeYears = item.age
		accounts[i].Sex = item.sex
	}
	return nil
}
