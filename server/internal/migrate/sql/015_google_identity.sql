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
