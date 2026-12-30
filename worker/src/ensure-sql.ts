// Idempotent schema applied on first use so a D1 database that never
// received schema.sql still answers admin queries instead of "no such table".
export const ENSURE_SQL = `
-- 0001_init.sql
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'caregiver', 'patient', 'doctor')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    device_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_tokens (
    token_hash TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS events (
    device_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    canonical_json TEXT NOT NULL,
    server_received_at TEXT NOT NULL,
    measurement_type TEXT NOT NULL,
    unit TEXT NOT NULL,
    sensor_address TEXT NOT NULL,
    sensor_kind TEXT NOT NULL,
    sensor_model TEXT NOT NULL,
    monotonic_us INTEGER NOT NULL,
    wall_time_utc TEXT,
    clock_state TEXT NOT NULL,
    operating_state TEXT NOT NULL,
    values_json TEXT NOT NULL,
    PRIMARY KEY (device_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_events_received ON events(server_received_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(measurement_type, server_received_at DESC);

CREATE TABLE IF NOT EXISTS ingest_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    result TEXT NOT NULL CHECK (result IN ('stored', 'duplicate', 'conflict')),
    presented_hash TEXT NOT NULL,
    stored_hash TEXT NOT NULL,
    at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingest_result ON ingest_log(result, at DESC);

CREATE TABLE IF NOT EXISTS ground_truth (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL,
    match_key TEXT NOT NULL,
    reference_type TEXT NOT NULL,
    reference_value TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    observer TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

-- 0002_pairing.sql
CREATE TABLE IF NOT EXISTS pairing_codes (
    code TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pairing_device ON pairing_codes(device_id, created_at DESC);

-- 0003_ingest_index.sql
CREATE INDEX IF NOT EXISTS idx_ingest_device_result ON ingest_log(device_id, result);
CREATE INDEX IF NOT EXISTS idx_events_device_received ON events(device_id, server_received_at DESC);

-- 0004_app_users.sql
CREATE TABLE IF NOT EXISTS app_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL COLLATE NOCASE,
    auth_provider TEXT NOT NULL CHECK (auth_provider IN ('google_email', 'google_oauth')),
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'caregiver', 'patient', 'doctor')),
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'disabled')) DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_login_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_email ON app_users(email);

CREATE TABLE IF NOT EXISTS app_sessions (
    token_hash TEXT PRIMARY KEY,
    app_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
);

-- 0005_doctor_rx.sql
CREATE TABLE IF NOT EXISTS doctor_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
    specialty TEXT NOT NULL DEFAULT '',
    hospital TEXT NOT NULL DEFAULT '',
    years_experience INTEGER NOT NULL DEFAULT 0,
    bio TEXT NOT NULL DEFAULT '',
    license_number TEXT NOT NULL DEFAULT '',
    license_file_name TEXT NOT NULL DEFAULT '',
    license_mime_type TEXT NOT NULL DEFAULT '',
    license_data_base64 TEXT NOT NULL DEFAULT '',
    verification_status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (verification_status IN ('unverified', 'pending', 'approved', 'rejected')),
    review_note TEXT NOT NULL DEFAULT '',
    reviewed_by INTEGER,
    reviewed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patient_doctor_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_user_id INTEGER NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
    doctor_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_patient_doctor_doctor ON patient_doctor_links(doctor_user_id, status);

CREATE TABLE IF NOT EXISTS prescriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doctor_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    patient_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    medication_name TEXT NOT NULL,
    dosage TEXT NOT NULL,
    frequency TEXT NOT NULL,
    duration_days INTEGER NOT NULL,
    instructions TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rx_doctor ON prescriptions(doctor_user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_rx_patient ON prescriptions(patient_user_id, id DESC);

-- 0006_monitor_rx.sql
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
CREATE INDEX IF NOT EXISTS idx_events_owner_received ON events(owner_user_id, server_received_at DESC);
ALTER TABLE prescriptions ADD COLUMN reference_event_id TEXT NOT NULL DEFAULT '';
ALTER TABLE prescriptions ADD COLUMN reference_note TEXT NOT NULL DEFAULT '';

-- 0007_account_admin.sql
ALTER TABLE users ADD COLUMN email TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL AND email <> '';

CREATE TABLE IF NOT EXISTS account_roles (
    account_kind TEXT NOT NULL CHECK (account_kind IN ('console', 'client')),
    account_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'caregiver', 'patient', 'doctor')),
    PRIMARY KEY (account_kind, account_id, role)
);

INSERT OR IGNORE INTO account_roles(account_kind, account_id, role)
SELECT 'console', id, role FROM users;

INSERT OR IGNORE INTO account_roles(account_kind, account_id, role)
SELECT 'client', id, role FROM app_users;

-- 0008_account_status.sql
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';

CREATE TABLE IF NOT EXISTS account_links (
    console_user_id INTEGER PRIMARY KEY,
    app_user_id INTEGER NOT NULL UNIQUE
);

-- 0010_test_accounts.sql
ALTER TABLE app_users ADD COLUMN username TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_username ON app_users(username) WHERE username IS NOT NULL AND username <> '';

CREATE TABLE IF NOT EXISTS oauth_tickets (
    ticket TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
);

-- 0012_patient_profile.sql
CREATE TABLE IF NOT EXISTS patient_profiles (
    app_user_id INTEGER PRIMARY KEY,
    age_years INTEGER NOT NULL DEFAULT 0,
    sex TEXT NOT NULL DEFAULT ''
);

-- 0013_access_security.sql
CREATE TABLE IF NOT EXISTS login_attempts (
    bucket TEXT PRIMARY KEY,
    failures INTEGER NOT NULL,
    window_start INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS access_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    actor_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    subject_type TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    patient_user_id INTEGER,
    detail TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_access_audit_subject ON access_audit(subject_type, subject_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_device_tokens_device ON device_tokens(device_id);

-- 0014_h5_reminders.sql
CREATE TABLE IF NOT EXISTS medication_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prescription_id INTEGER NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    patient_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    time_local TEXT NOT NULL,
    -- IANA name of the patient's clock, so a caregiver elsewhere sees the same dose.
    time_zone TEXT NOT NULL,
    created_by_user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (prescription_id, time_local)
);

CREATE INDEX IF NOT EXISTS idx_reminder_patient ON medication_reminders(patient_user_id);
CREATE INDEX IF NOT EXISTS idx_devices_owner ON devices(owner_user_id);

-- H5 reads the newest readings of one patient. Partial, so other events cost nothing.
CREATE INDEX IF NOT EXISTS idx_events_vitals_type ON events(owner_user_id, measurement_type, MIN(COALESCE(wall_time_utc, server_received_at), server_received_at) DESC, device_id DESC, event_id DESC)
    WHERE measurement_type IN ('blood_pressure', 'heart_rate', 'spo2', 'temperature', 'steps');
CREATE INDEX IF NOT EXISTS idx_events_vitals_time ON events(owner_user_id, MIN(COALESCE(wall_time_utc, server_received_at), server_received_at) DESC, device_id DESC, event_id DESC)
    WHERE measurement_type IN ('blood_pressure', 'heart_rate', 'spo2', 'temperature', 'steps');

-- 0015_google_identity.sql
-- Additive only. Older servers ignore both tables and keep matching by address.
-- One row for each account that a verified Google identity signs in to.
CREATE TABLE IF NOT EXISTS google_identities (
    google_sub TEXT PRIMARY KEY,
    app_user_id INTEGER NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
    linked_at TEXT NOT NULL
);

-- A finished Google sign-in on its way back to healthApp. Holds the hash of the ticket only.
CREATE TABLE IF NOT EXISTS google_tickets (
    ticket_hash TEXT PRIMARY KEY,
    google_sub TEXT NOT NULL,
    email TEXT NOT NULL,
    -- SHA-256 of a secret only the phone knows. Empty when an older healthApp started the sign-in.
    challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
`;
