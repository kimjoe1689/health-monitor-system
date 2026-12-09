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
