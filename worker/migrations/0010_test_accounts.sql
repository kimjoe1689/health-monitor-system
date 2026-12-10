ALTER TABLE app_users ADD COLUMN username TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_username ON app_users(username) WHERE username IS NOT NULL AND username <> '';
