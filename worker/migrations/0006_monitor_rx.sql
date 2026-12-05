CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_owners (
    device_id TEXT PRIMARY KEY REFERENCES devices(device_id) ON DELETE CASCADE,
    patient_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patient_caregiver_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    caregiver_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (patient_user_id, caregiver_user_id)
);

CREATE INDEX IF NOT EXISTS idx_caregiver_patients ON patient_caregiver_links(caregiver_user_id, status);

CREATE TABLE IF NOT EXISTS prescription_intakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prescription_id INTEGER NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    patient_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    scheduled_time TEXT NOT NULL,
    taken_at TEXT,
    confirmed_by_user_id INTEGER,
    confirmed_by_role TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('taken', 'skipped', 'missed')),
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (prescription_id, scheduled_time)
);

CREATE INDEX IF NOT EXISTS idx_intake_patient ON prescription_intakes(patient_user_id, scheduled_time);

ALTER TABLE devices ADD COLUMN owner_user_id INTEGER;
ALTER TABLE events ADD COLUMN owner_user_id INTEGER;
ALTER TABLE prescriptions ADD COLUMN reference_event_id TEXT NOT NULL DEFAULT '';
ALTER TABLE prescriptions ADD COLUMN reference_note TEXT NOT NULL DEFAULT '';
