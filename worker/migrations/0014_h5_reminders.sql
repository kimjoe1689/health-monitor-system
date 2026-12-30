-- Reminder times a patient entered. Never derived from the free-text frequency.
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
