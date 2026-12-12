CREATE TABLE IF NOT EXISTS patient_profiles (
    app_user_id INTEGER PRIMARY KEY,
    age_years INTEGER NOT NULL DEFAULT 0,
    sex TEXT NOT NULL DEFAULT ''
);
