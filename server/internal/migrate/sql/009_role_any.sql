CREATE TABLE IF NOT EXISTS account_links (
    console_user_id INTEGER PRIMARY KEY,
    app_user_id INTEGER NOT NULL UNIQUE
);
