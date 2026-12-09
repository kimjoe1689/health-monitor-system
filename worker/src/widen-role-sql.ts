// Same rebuild as migration 0009. ensureSchema runs it once when an older
// database still has the narrow role checks. It is not repeated after the
// users table accepts patient.
export const WIDEN_ROLE_SQL = `
PRAGMA foreign_keys = OFF;

CREATE TABLE users_next (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'caregiver', 'patient', 'doctor')),
    created_at TEXT NOT NULL,
    email TEXT,
    status TEXT NOT NULL DEFAULT 'active'
);

INSERT INTO users_next (id, username, password_hash, role, created_at, email, status)
SELECT id, username, password_hash, role, created_at, email, COALESCE(status, 'active') FROM users;

DROP TABLE users;

ALTER TABLE users_next RENAME TO users;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL AND email <> '';

CREATE TABLE app_users_next (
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

INSERT INTO app_users_next (id, email, auth_provider, display_name, role, password_hash, status, created_at, updated_at, last_login_at)
SELECT id, email, auth_provider, display_name, role, password_hash, status, created_at, updated_at, last_login_at FROM app_users;

DROP TABLE app_users;

ALTER TABLE app_users_next RENAME TO app_users;

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_email ON app_users(email);

CREATE TABLE IF NOT EXISTS account_links (
    console_user_id INTEGER PRIMARY KEY,
    app_user_id INTEGER NOT NULL UNIQUE
);
`;
