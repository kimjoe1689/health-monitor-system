-- Reminder times a patient entered. Never derived from the free-text frequency.
CREATE TABLE IF NOT EXISTS medication_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prescription_id INTEGER NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    patient_user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    time_local TEXT NOT NULL,
    created_by_user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (prescription_id, time_local)
);

CREATE INDEX IF NOT EXISTS idx_reminder_patient ON medication_reminders(patient_user_id);
CREATE INDEX IF NOT EXISTS idx_devices_owner ON devices(owner_user_id);
