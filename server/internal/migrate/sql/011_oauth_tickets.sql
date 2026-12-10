CREATE TABLE IF NOT EXISTS oauth_tickets (
    ticket TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
);
