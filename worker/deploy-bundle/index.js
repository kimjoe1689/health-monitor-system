var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/ensure-sql.ts
var ENSURE_SQL = `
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
CREATE INDEX IF NOT EXISTS idx_events_vitals_type ON events(owner_user_id, measurement_type, COALESCE(wall_time_utc, server_received_at) DESC, device_id DESC, event_id DESC)
    WHERE measurement_type IN ('blood_pressure', 'heart_rate', 'spo2', 'temperature', 'steps');
CREATE INDEX IF NOT EXISTS idx_events_vitals_time ON events(owner_user_id, COALESCE(wall_time_utc, server_received_at) DESC, device_id DESC, event_id DESC)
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

// src/crypto.ts
var PBKDF2_ITERATIONS = 1e4;
var MAX_ITERATIONS = 1e5;
function hex(bytes) {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}
__name(hex, "hex");
function fromHex(value) {
  if (value.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(value)) {
    return null;
  }
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
__name(fromHex, "fromHex");
function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return hex(bytes);
}
__name(randomToken, "randomToken");
function randomPairingCode() {
  const buf = new Uint32Array(1);
  const limit = 4294e6;
  let value = 0;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return String(value % 1e6).padStart(6, "0");
}
__name(randomPairingCode, "randomPairingCode");
async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return hex(new Uint8Array(digest));
}
__name(sha256Hex, "sha256Hex");
async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256
  );
  return new Uint8Array(bits);
}
__name(pbkdf2, "pbkdf2");
async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived2 = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${hex(salt)}$${hex(derived2)}`;
}
__name(hashPassword, "hashPassword");
function timingSafeEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
__name(timingSafeEqual, "timingSafeEqual");
async function verifyPassword(password, stored) {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) {
    return false;
  }
  const salt = fromHex(parts[2]);
  if (!salt || parts[3].length !== 64) {
    return false;
  }
  const derived2 = await pbkdf2(password, salt, iterations);
  return timingSafeEqual(hex(derived2), parts[3].toLowerCase());
}
__name(verifyPassword, "verifyPassword");

// src/time.ts
var RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$/;
function parseRFC3339(raw2) {
  const match2 = RFC3339.exec(raw2);
  if (!match2) {
    return null;
  }
  const year = Number(match2[1]);
  const month = Number(match2[2]);
  const day = Number(match2[3]);
  const hour = Number(match2[4]);
  const minute = Number(match2[5]);
  const second = Number(match2[6]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const frac = match2[7] ? Number(`0.${match2[7]}`) : 0;
  const millis = Math.round(frac * 1e3);
  let offsetMin = 0;
  if (match2[8] !== "Z") {
    const sign = match2[9] === "+" ? 1 : -1;
    offsetMin = sign * (Number(match2[10]) * 60 + Number(match2[11]));
  }
  if (Math.abs(offsetMin) > 14 * 60) {
    return null;
  }
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, millis) - offsetMin * 6e4;
  const wall = new Date(utc + offsetMin * 6e4);
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day || wall.getUTCHours() !== hour || wall.getUTCMinutes() !== minute || wall.getUTCSeconds() !== second) {
    return null;
  }
  return new Date(utc);
}
__name(parseRFC3339, "parseRFC3339");
function formatRFC3339(date) {
  return date.toISOString().slice(0, 19) + "Z";
}
__name(formatRFC3339, "formatRFC3339");
function formatRFC3339Nano(date) {
  const iso = date.toISOString();
  const frac = iso.slice(20, 23).replace(/0+$/, "");
  const head = iso.slice(0, 19);
  return frac ? `${head}.${frac}Z` : `${head}Z`;
}
__name(formatRFC3339Nano, "formatRFC3339Nano");
function nowNano(date = /* @__PURE__ */ new Date()) {
  return formatRFC3339Nano(date);
}
__name(nowNano, "nowNano");
function parseGoTime(raw2) {
  return parseRFC3339(raw2);
}
__name(parseGoTime, "parseGoTime");
var DURATION = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|µs|μs|ms|s|m|h)/g;
var UNIT_MS = {
  ns: 1e-6,
  us: 1e-3,
  \u00B5s: 1e-3,
  \u03BCs: 1e-3,
  ms: 1,
  s: 1e3,
  m: 6e4,
  h: 36e5
};
function parseDuration(raw2) {
  const text2 = raw2.trim();
  if (!text2) {
    return null;
  }
  const parts = text2.match(DURATION);
  if (!parts || parts.join("") !== text2) {
    return null;
  }
  let total = 0;
  for (const part of parts) {
    const split = /^(.*?)(ns|us|µs|μs|ms|s|m|h)$/.exec(part);
    if (!split) {
      return null;
    }
    const unit = UNIT_MS[split[2]];
    total += Number(split[1]) * unit;
  }
  if (!Number.isFinite(total) || total < 0) {
    return null;
  }
  return total;
}
__name(parseDuration, "parseDuration");
var DEFAULT_STALE_MS = 15 * 60 * 1e3;

// src/test-accounts.ts
var PUBLISHED_PASSWORD_SHA256 = "18138372fad4b94533cd4881f03dc6c69296dd897234e0cee83f727e2e6b1f63";
function demoPassword(env) {
  const password = env.DEMO_ACCOUNT_PASSWORD ?? "";
  return env.SEED_DEMO_ACCOUNTS === "true" && password.length >= 6 ? password : "";
}
__name(demoPassword, "demoPassword");
async function isPublishedPassword(env, password) {
  if (demoPassword(env) !== "") return false;
  return await sha256Hex(password) === PUBLISHED_PASSWORD_SHA256;
}
__name(isPublishedPassword, "isPublishedPassword");
var ACCOUNTS = [
  { username: "doctor1", name: "\u533B\u751F1", role: "doctor" },
  { username: "doctor2", name: "\u533B\u751F2", role: "doctor" },
  { username: "patient1", name: "\u75C5\u4EBA1", role: "patient" },
  { username: "patient2", name: "\u75C5\u4EBA2", role: "patient" },
  { username: "caregiver1", name: "\u770B\u62A4\u80051", role: "caregiver" },
  { username: "caregiver2", name: "\u770B\u62A4\u80052", role: "caregiver" }
];
var PAIRS = [
  ["patient1", "doctor1", "caregiver1"],
  ["patient2", "doctor2", "caregiver2"]
];
function visibleEmail(email) {
  return email.toLowerCase().endsWith("@local.invalid") ? "" : email;
}
__name(visibleEmail, "visibleEmail");
async function seedTestAccounts(db, password) {
  const hash = await hashPassword(password);
  for (const account of ACCOUNTS) {
    const existing = await db.prepare("SELECT id FROM app_users WHERE username = ?").bind(account.username).first();
    if (!existing) {
      const now2 = nowNano();
      await db.prepare(
        `INSERT INTO app_users(email, username, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
           VALUES (?, ?, 'google_email', ?, ?, ?, 'active', ?, ?)`
      ).bind(`${account.username}@local.invalid`, account.username, account.name, account.role, hash, now2, now2).run();
      const created = await db.prepare("SELECT id FROM app_users WHERE username = ?").bind(account.username).first();
      if (created) {
        await db.prepare("INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('client', ?, ?)").bind(created.id, account.role).run();
        if (account.role === "doctor") {
          await db.prepare(
            `INSERT OR IGNORE INTO doctor_profiles(user_id, specialty, hospital, verification_status, created_at, updated_at)
               VALUES (?, '\u5168\u79D1', '\u6D4B\u8BD5\u533B\u9662', 'approved', ?, ?)`
          ).bind(created.id, now2, now2).run();
        }
      }
    }
  }
  const now = nowNano();
  for (const [patient, doctor, caregiver] of PAIRS) {
    const patientID = await idOf(db, patient);
    const doctorID = await idOf(db, doctor);
    const caregiverID = await idOf(db, caregiver);
    if (!patientID || !doctorID || !caregiverID) continue;
    await db.prepare(
      `INSERT INTO patient_doctor_links(patient_user_id, doctor_user_id, status, created_at, updated_at)
         VALUES (?, ?, 'active', ?, ?)
         ON CONFLICT(patient_user_id) DO NOTHING`
    ).bind(patientID, doctorID, now, now).run();
    await db.prepare(
      `INSERT OR IGNORE INTO patient_caregiver_links(patient_user_id, caregiver_user_id, status, created_at, updated_at)
         VALUES (?, ?, 'active', ?, ?)`
    ).bind(patientID, caregiverID, now, now).run();
  }
}
__name(seedTestAccounts, "seedTestAccounts");
async function idOf(db, username) {
  const row = await db.prepare("SELECT id FROM app_users WHERE username = ?").bind(username).first();
  return row?.id ?? null;
}
__name(idOf, "idOf");

// src/ensure-schema.ts
var pending = /* @__PURE__ */ new WeakMap();
var readLimitUntil = /* @__PURE__ */ new WeakMap();
var D1ReadLimit = class extends Error {
  static {
    __name(this, "D1ReadLimit");
  }
  constructor(message = "d1 read limit") {
    super(message);
    this.name = "D1ReadLimit";
  }
};
function isReadLimit(err) {
  if (err instanceof D1ReadLimit) return true;
  const text2 = String(err).toLowerCase();
  return text2.includes("row read limit") || text2.includes("read quota") || text2.includes("exceeded d1");
}
__name(isReadLimit, "isReadLimit");
function statements(sql) {
  return sql.split(/;\s*(?:\n|$)/).map((part) => part.replace(/--[^\n]*/g, "").trim()).filter((part) => part.length > 0);
}
__name(statements, "statements");
function benign(err) {
  const text2 = String(err).toLowerCase();
  return text2.includes("duplicate column") || text2.includes("already exists") || text2.includes("duplicate index");
}
__name(benign, "benign");
async function coreTablesReady(db) {
  const row = await db.prepare("SELECT COUNT(1) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'events', 'app_users')").first();
  return Number(row?.n ?? 0) === 3;
}
__name(coreTablesReady, "coreTablesReady");
async function apply(db, demo) {
  let failed = null;
  for (const statement of statements(ENSURE_SQL)) {
    try {
      await db.prepare(statement).run();
    } catch (err) {
      if (isReadLimit(err)) throw new D1ReadLimit(String(err));
      if (benign(err)) continue;
      console.log(JSON.stringify({ level: "error", msg: "ensureSchema statement failed", statement: statement.slice(0, 120), err: String(err) }));
      failed = err;
    }
  }
  let ready2 = false;
  try {
    ready2 = await coreTablesReady(db);
  } catch (err) {
    if (isReadLimit(err)) throw new D1ReadLimit(String(err));
    throw err;
  }
  if (failed && !ready2) throw failed;
  if (ready2 && demo !== "") {
    try {
      await seedTestAccounts(db, demo);
    } catch (err) {
      if (isReadLimit(err)) throw new D1ReadLimit(String(err));
      console.log(JSON.stringify({ level: "error", msg: "test accounts were not seeded", err: String(err) }));
    }
  }
}
__name(apply, "apply");
function ensureSchema(db, demo = "") {
  const paused = readLimitUntil.get(db) ?? 0;
  if (paused > Date.now()) return Promise.reject(new D1ReadLimit());
  let job = pending.get(db);
  if (!job) {
    job = apply(db, demo).catch((err) => {
      pending.delete(db);
      if (isReadLimit(err)) readLimitUntil.set(db, Date.now() + 6e4);
      throw err;
    });
    pending.set(db, job);
  }
  return job;
}
__name(ensureSchema, "ensureSchema");

// src/accounts.ts
var COLS = "id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at, COALESCE(username, '') AS username";
var GOOGLE = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@(gmail\.com|googlemail\.com)$/;
function loginAccountName(raw2) {
  const compact = raw2.trim().replace(/\s+/g, "").toLowerCase();
  if (/^(doctor|patient|caregiver)[12]$/.test(compact)) return compact;
  return raw2.trim();
}
__name(loginAccountName, "loginAccountName");
function normalizeGoogleEmail(raw2) {
  const email = raw2.trim().toLowerCase();
  if (!email) return { error: "email is required" };
  if (email.includes("..") || !GOOGLE.test(email)) return { error: "email must be a Gmail address" };
  return { email };
}
__name(normalizeGoogleEmail, "normalizeGoogleEmail");
function appRole(role) {
  return role === "patient" || role === "doctor" || role === "caregiver" ? role : null;
}
__name(appRole, "appRole");
function displayName(name, email) {
  const trimmed = name.trim() || email.split("@")[0];
  return trimmed.slice(0, 80);
}
__name(displayName, "displayName");
function publicUser(row) {
  const email = row.email.toLowerCase().endsWith("@local.invalid") ? "" : row.email;
  return { ...row, email, device_count: row.device_count ?? 0 };
}
__name(publicUser, "publicUser");
function mapUser(row) {
  if (!row) return null;
  return { ...row, device_count: 0 };
}
__name(mapUser, "mapUser");
async function loginAppUser(db, email, password, ttlMs) {
  const row = await db.prepare("SELECT id, password_hash, status FROM app_users WHERE email = ?").bind(email).first();
  if (!row || row.status !== "active" || !await verifyPassword(password, row.password_hash)) {
    return null;
  }
  const token2 = randomToken();
  const now = nowNano();
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db.batch([
    db.prepare("UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(now, now, row.id),
    db.prepare("INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token2), row.id, expires)
  ]);
  const user = await appUserByEmail(db, email);
  return user ? { token: token2, user } : null;
}
__name(loginAppUser, "loginAppUser");
async function loginAppUserByUsername(db, username, password, ttlMs) {
  const name = loginAccountName(username);
  const row = await db.prepare("SELECT id, email, password_hash, status FROM app_users WHERE username = ?").bind(name).first();
  if (!row || row.status !== "active" || !await verifyPassword(password, row.password_hash)) {
    return null;
  }
  const token2 = randomToken();
  const now = nowNano();
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db.batch([
    db.prepare("UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(now, now, row.id),
    db.prepare("INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token2), row.id, expires)
  ]);
  const user = await appUserByEmail(db, row.email);
  return user ? { token: token2, user: { ...user, username: name } } : null;
}
__name(loginAppUserByUsername, "loginAppUserByUsername");
async function openAppSession(db, id, ttlMs) {
  const found = await appUserById(db, id);
  if (!found || found.status !== "active") return null;
  const token2 = randomToken();
  const now = nowNano();
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db.batch([
    db.prepare("UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(now, now, id),
    db.prepare("INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token2), id, expires)
  ]);
  const user = await appUserById(db, id);
  return user ? { token: token2, user } : null;
}
__name(openAppSession, "openAppSession");
async function appUserByToken(db, token2) {
  const row = await db.prepare(
    `SELECT u.id, u.email, u.auth_provider, u.display_name, u.role, u.status, u.created_at, u.updated_at, u.last_login_at, s.expires_at
       FROM app_sessions s JOIN app_users u ON u.id = s.app_user_id
       WHERE s.token_hash = ?`
  ).bind(await sha256Hex(token2)).first();
  if (!row || row.status !== "active") return null;
  const expires = parseGoTime(row.expires_at);
  if (!expires || expires.getTime() <= Date.now()) return null;
  const { expires_at: _drop, ...user } = row;
  return withRoles(db, mapUser(user));
}
__name(appUserByToken, "appUserByToken");
async function appUserById(db, id) {
  const row = await db.prepare(`SELECT ${COLS} FROM app_users WHERE id = ?`).bind(id).first();
  return withRoles(db, mapUser(row));
}
__name(appUserById, "appUserById");
async function appUserByEmail(db, email) {
  const row = await db.prepare(`SELECT ${COLS} FROM app_users WHERE email = ?`).bind(email).first();
  return withRoles(db, mapUser(row));
}
__name(appUserByEmail, "appUserByEmail");
async function searchAppUsers(db, email, role, limit, offset) {
  const rows = await db.prepare(
    `SELECT ${COLS} FROM app_users
       WHERE (?1 = '' OR instr(lower(email), lower(?1)) > 0 OR instr(lower(COALESCE(username, '')), lower(?1)) > 0)
         AND id NOT IN (SELECT app_user_id FROM account_links)
         AND (?2 = '' OR role = ?2 OR id IN (SELECT account_id FROM account_roles WHERE account_kind = 'client' AND role = ?2))
       ORDER BY id LIMIT ?3 OFFSET ?4`
  ).bind(email.trim().toLowerCase(), role, limit, offset).all();
  const users2 = rows.results.map((row) => mapUser(row));
  return Promise.all(users2.map((user) => withRoles(db, user)));
}
__name(searchAppUsers, "searchAppUsers");
async function withRoles(db, user) {
  if (!user) return null;
  const rows = await db.prepare("SELECT role FROM account_roles WHERE account_kind = 'client' AND account_id = ? ORDER BY role").bind(user.id).all();
  const roles = rows.results.map((row) => row.role);
  return { ...user, roles: roles.length ? roles : [user.role] };
}
__name(withRoles, "withRoles");
function isUniqueError(err) {
  return String(err).toLowerCase().includes("unique");
}
__name(isUniqueError, "isUniqueError");

// src/json.ts
var Ordered = class {
  constructor(entries) {
    this.entries = entries;
  }
  entries;
  static {
    __name(this, "Ordered");
  }
};
var Raw = class {
  constructor(text2) {
    this.text = text2;
  }
  text;
  static {
    __name(this, "Raw");
  }
};
function jsonString(value) {
  let out = '"';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    switch (ch) {
      case '"':
        out += '\\"';
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\b":
        out += "\\b";
        break;
      case "\f":
        out += "\\f";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "	":
        out += "\\t";
        break;
      case "&":
        out += "\\u0026";
        break;
      case "<":
        out += "\\u003c";
        break;
      case ">":
        out += "\\u003e";
        break;
      default:
        if (code < 32 || code === 8232 || code === 8233) {
          out += "\\u" + code.toString(16).padStart(4, "0");
        } else {
          out += ch;
        }
    }
  }
  out += '"';
  return out;
}
__name(jsonString, "jsonString");
function formatNumber(value, canonical) {
  if (!Number.isFinite(value)) {
    throw new Error("values cannot contain NaN or infinity");
  }
  if (Object.is(value, -0)) {
    return "0";
  }
  const whole = value === Math.trunc(value) && Math.abs(value) < 1e15;
  if (canonical) {
    if (whole) {
      return String(Math.trunc(value));
    }
    return value.toFixed(4);
  }
  return JSON.stringify(value);
}
__name(formatNumber, "formatNumber");
function encode(value, canonical = false) {
  if (value === null || value === void 0) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return formatNumber(value, canonical);
  }
  if (typeof value === "string") {
    return jsonString(value);
  }
  if (value instanceof Raw) {
    return value.text;
  }
  if (value instanceof Ordered) {
    const parts = value.entries.filter(([, item]) => item !== void 0).map(([key, item]) => jsonString(key) + ":" + encode(item, canonical));
    return "{" + parts.join(",") + "}";
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => encode(item, canonical)).join(",") + "]";
  }
  if (typeof value === "object") {
    const entries = Object.entries(value).filter(([, item]) => item !== void 0);
    entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    return "{" + entries.map(([key, item]) => jsonString(key) + ":" + encode(item, canonical)).join(",") + "}";
  }
  throw new Error("unsupported value type");
}
__name(encode, "encode");
function jsonBody(value) {
  return encode(value) + "\n";
}
__name(jsonBody, "jsonBody");
function csvField(value) {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}
__name(csvField, "csvField");
function csvLine(fields) {
  return fields.map(csvField).join(",") + "\n";
}
__name(csvLine, "csvLine");

// src/store.ts
function num(value) {
  return typeof value === "number" ? value : Number(value ?? 0);
}
__name(num, "num");
async function ping(db) {
  await db.prepare("SELECT 1 AS ok").first();
}
__name(ping, "ping");
async function countUsers(db) {
  const row = await db.prepare("SELECT COUNT(1) AS n FROM users").first();
  return num(row?.n);
}
__name(countUsers, "countUsers");
async function ensureAdmin(env) {
  const existing = await countUsers(env.DB);
  if (existing > 0) {
    return;
  }
  const username = env.BOOTSTRAP_ADMIN_USER ?? "";
  const password = env.BOOTSTRAP_ADMIN_PASSWORD ?? "";
  if (username === "" || password.length < 8) {
    return;
  }
  try {
    await createUser(env.DB, username, password, "admin");
    console.log(JSON.stringify({ level: "info", msg: "bootstrapped admin", username }));
  } catch (err) {
    const again = await countUsers(env.DB);
    if (again === 0) {
      throw err;
    }
  }
}
__name(ensureAdmin, "ensureAdmin");
async function createUser(db, username, password, role) {
  if (role !== "admin" && role !== "caregiver") {
    throw new Error("invalid role");
  }
  const passwordHash = await hashPassword(password);
  await db.prepare("INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, ?)").bind(username, passwordHash, role, nowNano()).run();
  const created = await db.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
  if (created) {
    await db.prepare("INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('console', ?, ?)").bind(created.id, role).run();
  }
}
__name(createUser, "createUser");
async function login(db, username, password, ttlMs) {
  const row = await db.prepare("SELECT id, username, role, password_hash, COALESCE(status, 'active') AS status FROM users WHERE username = ?").bind(username).first();
  if (!row || row.status !== "active" || !await verifyPassword(password, row.password_hash)) {
    return null;
  }
  const token2 = randomToken();
  const tokenHash = await sha256Hex(token2);
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db.prepare("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(tokenHash, row.id, expires).run();
  return { token: token2, user: { id: row.id, username: row.username, role: row.role } };
}
__name(login, "login");
async function userByToken(db, token2) {
  const row = await db.prepare(
    `SELECT u.id AS id, u.username AS username, u.role AS role, s.expires_at AS expires_at, COALESCE(u.status, 'active') AS status
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
  ).bind(await sha256Hex(token2)).first();
  if (!row || row.status !== "active") {
    return null;
  }
  const exp = parseGoTime(row.expires_at);
  if (!exp || Date.now() > exp.getTime()) {
    return null;
  }
  const roles = await db.prepare("SELECT role FROM account_roles WHERE account_kind = 'console' AND account_id = ?").bind(row.id).all();
  const names = roles.results.map((item) => item.role);
  const role = ["admin", "caregiver", "doctor", "patient"].find((item) => names.includes(item)) ?? row.role;
  return { id: row.id, username: row.username, role };
}
__name(userByToken, "userByToken");
async function upsertDevice(db, id, name) {
  await db.prepare(
    `INSERT INTO devices(device_id, name, created_at) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET name = excluded.name`
  ).bind(id, name, nowNano()).run();
}
__name(upsertDevice, "upsertDevice");
async function issueDeviceToken(db, deviceID) {
  const token2 = randomToken();
  const inserted = await db.prepare(
    `INSERT INTO device_tokens(token_hash, device_id, created_at)
       SELECT ?1, device_id, ?2 FROM devices WHERE device_id = ?3`
  ).bind(await sha256Hex(token2), nowNano(), deviceID).run();
  return num(inserted.meta?.changes) === 1 ? token2 : null;
}
__name(issueDeviceToken, "issueDeviceToken");
async function deviceByToken(db, token2) {
  const row = await db.prepare("SELECT device_id, revoked_at FROM device_tokens WHERE token_hash = ?").bind(await sha256Hex(token2)).first();
  if (!row || row.revoked_at) {
    return null;
  }
  return row.device_id;
}
__name(deviceByToken, "deviceByToken");
async function issuePairingCode(db, deviceID) {
  const created = nowNano();
  const expires = nowNano(new Date(Date.now() + 10 * 60 * 1e3));
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomPairingCode();
    const inserted = await db.prepare(
      `INSERT INTO pairing_codes(code, device_id, expires_at, created_at)
         SELECT ?1, device_id, ?2, ?3 FROM devices WHERE device_id = ?4
         ON CONFLICT(code) DO NOTHING`
    ).bind(code, expires, created, deviceID).run();
    if (num(inserted.meta?.changes) === 1) {
      return { code, expires_at: expires };
    }
    const device = await db.prepare("SELECT 1 AS ok FROM devices WHERE device_id = ?").bind(deviceID).first();
    if (!device) {
      return null;
    }
  }
  throw new Error("pairing code collision");
}
__name(issuePairingCode, "issuePairingCode");
async function redeemPairingCode(db, code) {
  const row = await db.prepare("SELECT device_id, expires_at, used_at FROM pairing_codes WHERE code = ?").bind(code).first();
  if (!row || row.used_at) {
    return null;
  }
  const exp = parseGoTime(row.expires_at);
  if (!exp || Date.now() > exp.getTime()) {
    return null;
  }
  const token2 = randomToken();
  const usedAt = nowNano();
  const [, inserted] = await db.batch([
    db.prepare("UPDATE pairing_codes SET used_at = ?1 WHERE code = ?2 AND used_at IS NULL").bind(usedAt, code),
    db.prepare(
      `INSERT INTO device_tokens(token_hash, device_id, created_at)
         SELECT ?1, device_id, ?2 FROM pairing_codes WHERE code = ?3 AND changes() = 1`
    ).bind(await sha256Hex(token2), usedAt, code)
  ]);
  if (num(inserted.meta?.changes) !== 1) {
    return null;
  }
  return { token: token2, device_id: row.device_id };
}
__name(redeemPairingCode, "redeemPairingCode");
async function ingest(db, event, hash, canonical) {
  const received = nowNano();
  const results = await db.batch([
    db.prepare(
      `INSERT INTO events(device_id, event_id, payload_hash, canonical_json, server_received_at,
          measurement_type, unit, sensor_address, sensor_kind, sensor_model, monotonic_us,
          wall_time_utc, clock_state, operating_state, values_json, owner_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT owner_user_id FROM devices WHERE device_id = ?))
         ON CONFLICT(device_id, event_id) DO NOTHING`
    ).bind(
      event.device_id,
      event.event_id,
      hash,
      canonical,
      received,
      event.measurement_type,
      event.unit,
      event.sensor_address,
      event.sensor_kind,
      event.sensor_model,
      event.monotonic_us,
      event.wall_time_utc,
      event.clock_state,
      event.operating_state,
      encode(event.values),
      event.device_id
    ),
    db.prepare(
      `INSERT INTO ingest_log(device_id, event_id, result, presented_hash, stored_hash, at)
         SELECT ?1, ?2, 'stored', ?3, ?3, ?4 WHERE changes() = 1`
    ).bind(event.device_id, event.event_id, hash, received),
    db.prepare(
      `INSERT INTO ingest_log(device_id, event_id, result, presented_hash, stored_hash, at)
         SELECT device_id, event_id, CASE WHEN payload_hash = ?3 THEN 'duplicate' ELSE 'conflict' END, ?3, payload_hash, ?4
         FROM events WHERE device_id = ?1 AND event_id = ?2 AND changes() = 0`
    ).bind(event.device_id, event.event_id, hash, received),
    db.prepare("SELECT payload_hash, server_received_at FROM events WHERE device_id = ? AND event_id = ?").bind(event.device_id, event.event_id)
  ]);
  const kept = results[3].results[0];
  if (!kept) {
    throw new Error("ingest: event missing after insert");
  }
  if (num(results[0].meta?.changes) === 1) {
    return { result: "stored", payload_hash: hash, server_received_at: kept.server_received_at };
  }
  return {
    result: kept.payload_hash === hash ? "duplicate" : "conflict",
    payload_hash: kept.payload_hash,
    server_received_at: kept.server_received_at
  };
}
__name(ingest, "ingest");
async function getEvent(db, deviceID, eventID) {
  return db.prepare("SELECT canonical_json, payload_hash, server_received_at FROM events WHERE device_id = ? AND event_id = ?").bind(deviceID, eventID).first();
}
__name(getEvent, "getEvent");
async function listEvents(db, limit, owner = "") {
  const capped = limit <= 0 || limit > 500 ? 100 : limit;
  const name = owner.trim().toLowerCase();
  const rows = name ? await db.prepare(
    `SELECT e.canonical_json, e.payload_hash, e.server_received_at, e.owner_user_id,
                  u.username AS owner_username, COALESCE(u.display_name, '') AS owner_name
           FROM app_users u
           CROSS JOIN events e ON e.owner_user_id = u.id
           WHERE lower(u.username) = ?
           ORDER BY e.server_received_at DESC, e.event_id DESC
           LIMIT ?`
  ).bind(name, capped).all() : await db.prepare(
    `SELECT e.canonical_json, e.payload_hash, e.server_received_at, e.owner_user_id,
                  COALESCE(u.username, '') AS owner_username, COALESCE(u.display_name, '') AS owner_name
           FROM (
             SELECT canonical_json, payload_hash, server_received_at, owner_user_id, event_id
             FROM events
             ORDER BY server_received_at DESC, event_id DESC
             LIMIT ?
           ) e
           LEFT JOIN app_users u ON u.id = e.owner_user_id
           ORDER BY e.server_received_at DESC, e.event_id DESC`
  ).bind(capped).all();
  return rows.results;
}
__name(listEvents, "listEvents");
async function ownerAges(db, rows) {
  const ids = [...new Set(rows.flatMap((row) => row.owner_user_id ? [row.owner_user_id] : []))];
  if (ids.length === 0) return /* @__PURE__ */ new Map();
  const found = await db.prepare(`SELECT app_user_id, age_years FROM patient_profiles WHERE app_user_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
  return new Map(found.results.map((row) => [row.app_user_id, num(row.age_years)]));
}
__name(ownerAges, "ownerAges");
async function listAllEvents(db) {
  const rows = await db.prepare(
    `SELECT canonical_json, payload_hash, server_received_at
       FROM events ORDER BY server_received_at ASC, event_id ASC`
  ).all();
  return rows.results;
}
__name(listAllEvents, "listAllEvents");
var counted = /* @__PURE__ */ new WeakMap();
async function eventCounts(db) {
  const newest = num((await db.prepare("SELECT MAX(rowid) AS n FROM events").first())?.n ?? 0);
  const known = counted.get(db);
  const from = known && known.upTo <= newest ? known : { upTo: 0, byDevice: /* @__PURE__ */ new Map() };
  if (from.upTo === newest) return from.byDevice;
  const added = await db.prepare("SELECT device_id, COUNT(1) AS n FROM events WHERE rowid > ? AND rowid <= ? GROUP BY +device_id").bind(from.upTo, newest).all();
  const byDevice = new Map(from.byDevice);
  for (const row of added.results) byDevice.set(row.device_id, (byDevice.get(row.device_id) ?? 0) + num(row.n));
  counted.set(db, { upTo: newest, byDevice });
  return byDevice;
}
__name(eventCounts, "eventCounts");
async function deviceStatuses(db, staleMs) {
  const devices = await db.prepare("SELECT device_id, name FROM devices ORDER BY device_id").all();
  const latest = await db.prepare(
    `SELECT e.device_id, e.server_received_at, e.operating_state, e.sensor_address, e.sensor_kind, e.sensor_model
       FROM devices d JOIN events e ON e.rowid = (
         SELECT rowid FROM events WHERE device_id = d.device_id ORDER BY server_received_at DESC, event_id DESC LIMIT 1
       )`
  ).all();
  const logs = await db.prepare(
    `SELECT l.device_id, l.result, COUNT(1) AS n
       FROM devices d JOIN ingest_log l ON l.device_id = d.device_id AND l.result IN ('conflict', 'duplicate')
       GROUP BY l.device_id, l.result`
  ).all();
  const stored = await eventCounts(db);
  const byDevice = new Map(latest.results.map((row) => [row.device_id, row]));
  const conflicts2 = /* @__PURE__ */ new Map();
  const duplicates = /* @__PURE__ */ new Map();
  for (const row of logs.results) {
    const bucket = row.result === "conflict" ? conflicts2 : duplicates;
    bucket.set(row.device_id, num(row.n));
  }
  return devices.results.map((device) => {
    const row = byDevice.get(device.device_id);
    const at = row ? parseGoTime(row.server_received_at) : null;
    return {
      device_id: device.device_id,
      name: device.name,
      last_received_at: row?.server_received_at ?? null,
      stale: !at || Date.now() - at.getTime() > staleMs,
      operating_state: row?.operating_state ?? "",
      sensor_address: row?.sensor_address ?? "",
      sensor_kind: row?.sensor_kind ?? "",
      sensor_model: row?.sensor_model ?? "",
      open_conflicts: conflicts2.get(device.device_id) ?? 0,
      duplicate_acks: duplicates.get(device.device_id) ?? 0,
      event_count: stored.get(device.device_id) ?? 0
    };
  });
}
__name(deviceStatuses, "deviceStatuses");
function deviceStatusJSON(status) {
  return new Ordered([
    ["device_id", status.device_id],
    ["name", status.name],
    ["last_received_at", status.last_received_at],
    ["stale", status.stale],
    ["operating_state", status.operating_state],
    ["sensor_address", status.sensor_address],
    ["sensor_kind", status.sensor_kind],
    ["sensor_model", status.sensor_model],
    ["open_conflicts", status.open_conflicts],
    ["duplicate_acks", status.duplicate_acks],
    ["event_count", status.event_count]
  ]);
}
__name(deviceStatusJSON, "deviceStatusJSON");
async function conflicts(db, limit) {
  const capped = limit <= 0 ? 100 : limit;
  const rows = await db.prepare(
    `SELECT device_id, event_id, stored_hash, presented_hash, at
       FROM ingest_log WHERE result = 'conflict' ORDER BY id DESC LIMIT ?`
  ).bind(capped).all();
  return rows.results;
}
__name(conflicts, "conflicts");
function conflictJSON(row) {
  return new Ordered([
    ["device_id", row.device_id],
    ["event_id", row.event_id],
    ["stored_hash", row.stored_hash],
    ["presented_hash", row.presented_hash],
    ["at", row.at]
  ]);
}
__name(conflictJSON, "conflictJSON");
function seriesValue(kind, values) {
  const asFloat2 = /* @__PURE__ */ __name((value) => typeof value === "number" && Number.isFinite(value) ? value : 0, "asFloat");
  switch (kind) {
    case "blood_pressure":
      return { value: asFloat2(values.systolic), label: "systolic" };
    case "heart_rate":
      return { value: asFloat2(values.bpm), label: "bpm" };
    case "spo2":
      return { value: asFloat2(values.spo2), label: "spo2" };
    case "temperature":
      return { value: asFloat2(values.celsius), label: "celsius" };
    case "steps":
      return { value: asFloat2(values.steps), label: "steps" };
    case "stress":
      return { value: asFloat2(values.stress), label: "stress" };
    case "hrv":
      return { value: asFloat2(values.hrv_ms), label: "hrv_ms" };
    default:
      return { value: 0, label: "" };
  }
}
__name(seriesValue, "seriesValue");
async function series(db, deviceID, measurementType, limit) {
  const capped = limit <= 0 || limit > 500 ? 100 : limit;
  const query = deviceID ? `SELECT server_received_at, values_json, measurement_type FROM events WHERE measurement_type = ? AND device_id = ? ORDER BY server_received_at DESC LIMIT ?` : `SELECT server_received_at, values_json, measurement_type FROM events WHERE measurement_type = ? ORDER BY server_received_at DESC LIMIT ?`;
  const stmt = deviceID ? db.prepare(query).bind(measurementType, deviceID, capped) : db.prepare(query).bind(measurementType, capped);
  const rows = await stmt.all();
  return rows.results.map((row) => {
    let payload = {};
    try {
      const parsed = JSON.parse(row.values_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed;
      }
    } catch {
      payload = {};
    }
    const point = seriesValue(row.measurement_type, payload);
    return { at: row.server_received_at, value: point.value, label: point.label };
  });
}
__name(series, "series");
function seriesJSON(point) {
  return new Ordered([
    ["at", point.at],
    ["value", point.value],
    ["label", point.label]
  ]);
}
__name(seriesJSON, "seriesJSON");
async function counts(db) {
  const stored = num((await db.prepare("SELECT COUNT(1) AS n FROM events").first())?.n);
  const duplicates = num(
    (await db.prepare("SELECT COUNT(1) AS n FROM ingest_log WHERE result = 'duplicate'").first())?.n
  );
  const conflictCount = num(
    (await db.prepare("SELECT COUNT(1) AS n FROM ingest_log WHERE result = 'conflict'").first())?.n
  );
  return { stored, duplicates, conflicts: conflictCount };
}
__name(counts, "counts");
async function addGroundTruth(db, row) {
  await addGroundTruthRows(db, [row]);
}
__name(addGroundTruth, "addGroundTruth");
async function addGroundTruthRows(db, rows) {
  if (rows.length === 0) {
    return;
  }
  const at = nowNano();
  await db.batch(
    rows.map(
      (row) => db.prepare(
        `INSERT INTO ground_truth(device_id, match_key, reference_type, reference_value, observed_at, observer, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(row.device_id, row.match_key, row.reference_type, row.reference_value, row.observed_at, row.observer, row.notes, at)
    )
  );
}
__name(addGroundTruthRows, "addGroundTruthRows");
async function ready(db) {
  const row = await db.prepare(
    `SELECT COUNT(1) AS n FROM sqlite_master
       WHERE type = 'table' AND name IN ('events', 'ingest_log', 'device_tokens', 'pairing_codes', 'app_users', 'doctor_profiles', 'patient_doctor_links', 'prescriptions', 'system_settings', 'patient_caregiver_links', 'prescription_intakes', 'device_owners', 'account_roles')`
  ).first();
  return num(row?.n) === 13;
}
__name(ready, "ready");
async function listGroundTruth(db) {
  const rows = await db.prepare(
    `SELECT id, device_id, match_key, reference_type, reference_value, observed_at, observer, notes
       FROM ground_truth ORDER BY id`
  ).all();
  return rows.results;
}
__name(listGroundTruth, "listGroundTruth");
function groundTruthJSON(row) {
  return new Ordered([
    ["id", row.id],
    ["device_id", row.device_id],
    ["match_key", row.match_key],
    ["reference_type", row.reference_type],
    ["reference_value", row.reference_value],
    ["observed_at", row.observed_at],
    ["observer", row.observer],
    ["notes", row.notes]
  ]);
}
__name(groundTruthJSON, "groundTruthJSON");
async function evidence(db) {
  const rows = await db.prepare("SELECT device_id, measurement_type, monotonic_us, values_json FROM events ORDER BY rowid").all();
  const events = rows.results.map((row) => {
    let values = {};
    try {
      const parsed = JSON.parse(row.values_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        values = parsed;
      }
    } catch {
      values = {};
    }
    return {
      device_id: row.device_id,
      measurement_type: row.measurement_type,
      monotonic_us: num(row.monotonic_us),
      values
    };
  });
  const ledgerRows = await listGroundTruth(db);
  const ledger = ledgerRows.map((row) => ({
    device_id: row.device_id,
    match_key: row.match_key,
    reference_type: row.reference_type,
    reference_value: row.reference_value
  }));
  return { events, ledger };
}
__name(evidence, "evidence");

// src/security.ts
var WINDOW_MS = 15 * 60 * 1e3;
var LIMITS = { pair: 8, account: 100, ip: 60 };
var CODE_LIMIT = 20;
var CODE_LIMIT_ALL = 200;
var KNOWN_MS = 30 * 24 * 60 * 60 * 1e3;
function network(address) {
  const ip = address.trim().toLowerCase();
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === void 0 ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array(zeros).fill("0"), ...right].slice(0, 4);
  return `${groups.map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
__name(network, "network");
function clientIP(request) {
  return network(request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local");
}
__name(clientIP, "clientIP");
async function hit(db, bucket, now) {
  const row = await db.prepare(
    `INSERT INTO login_attempts(bucket, failures, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT(bucket) DO UPDATE SET
         failures = CASE WHEN window_start <= ?3 THEN 1 ELSE failures + 1 END,
         window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
       RETURNING failures, window_start`
  ).bind(bucket, now, now - WINDOW_MS).first();
  return { failures: Number(row?.failures ?? 1), start: Number(row?.window_start ?? now) };
}
__name(hit, "hit");
function wait(start, now) {
  return Math.max(1, Math.ceil((start + WINDOW_MS - now) / 1e3));
}
__name(wait, "wait");
async function startLogin(db, kind, account, ip) {
  const now = Date.now();
  const name = account.trim().toLowerCase();
  const [pair, user, address, known] = await Promise.all([
    sha256Hex(`pair|${kind}|${name}|${ip}`),
    sha256Hex(`account|${kind}|${name}`),
    sha256Hex(`ip|${ip}`),
    sha256Hex(`known|${kind}|${name}|${ip}`)
  ]);
  const succeed = /* @__PURE__ */ __name(async () => {
    await db.batch([
      db.prepare("DELETE FROM login_attempts WHERE bucket = ?1 OR window_start < ?2 OR (failures > 0 AND window_start < ?3)").bind(pair, now - KNOWN_MS, now - 24 * 60 * 60 * 1e3),
      db.prepare("INSERT INTO login_attempts(bucket, failures, window_start) VALUES (?1, 0, ?2) ON CONFLICT(bucket) DO UPDATE SET window_start = ?2").bind(known, now),
      db.prepare("UPDATE login_attempts SET failures = failures - 1 WHERE bucket IN (?, ?) AND failures > 0").bind(user, address)
    ]);
  }, "succeed");
  const first = await hit(db, pair, now);
  if (first.failures > LIMITS.pair) return { retryAfter: wait(first.start, now), succeed };
  const [byUser, byAddress] = await Promise.all([hit(db, user, now), hit(db, address, now)]);
  if (byUser.failures > LIMITS.account) {
    const seen = await db.prepare("SELECT 1 FROM login_attempts WHERE bucket = ? AND window_start > ?").bind(known, now - KNOWN_MS).first();
    if (!seen) return { retryAfter: wait(byUser.start, now), succeed };
  }
  if (byAddress.failures > LIMITS.ip) return { retryAfter: wait(byAddress.start, now), succeed };
  return { retryAfter: 0, succeed };
}
__name(startLogin, "startLogin");
async function startPairing(db, ip) {
  const now = Date.now();
  const [bucket, everyone] = await Promise.all([sha256Hex(`code|${ip}`), sha256Hex("code")]);
  const succeed = /* @__PURE__ */ __name(async () => {
    await db.batch([
      db.prepare("DELETE FROM login_attempts WHERE bucket = ?").bind(bucket),
      db.prepare("UPDATE login_attempts SET failures = failures - 1 WHERE bucket = ? AND failures > 0").bind(everyone)
    ]);
  }, "succeed");
  const seen = await hit(db, bucket, now);
  if (seen.failures > CODE_LIMIT) return { retryAfter: wait(seen.start, now), succeed };
  const all = await hit(db, everyone, now);
  return { retryAfter: all.failures > CODE_LIMIT_ALL ? wait(all.start, now) : 0, succeed };
}
__name(startPairing, "startPairing");
function auditStatement(db, actor, action, subjectType, subjectID, patientID, detail = "") {
  return db.prepare(
    `INSERT INTO access_audit(at, actor_kind, actor_id, action, subject_type, subject_id, patient_user_id, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(nowNano(), actor.kind, actor.id, action, subjectType, subjectID, patientID, detail);
}
__name(auditStatement, "auditStatement");
async function endSession(db, token2, all) {
  if (!token2) return;
  const hash = await sha256Hex(token2);
  if (all) {
    await db.batch([
      db.prepare("DELETE FROM app_sessions WHERE app_user_id = (SELECT app_user_id FROM app_sessions WHERE token_hash = ?)").bind(hash),
      db.prepare("DELETE FROM sessions WHERE user_id = (SELECT user_id FROM sessions WHERE token_hash = ?)").bind(hash)
    ]);
    return;
  }
  await db.batch([
    db.prepare("DELETE FROM app_sessions WHERE token_hash = ?").bind(hash),
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash)
  ]);
}
__name(endSession, "endSession");
async function endAccountSessions(db, kind, id) {
  if (kind === "console") {
    await db.batch([
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM app_sessions WHERE app_user_id = (SELECT app_user_id FROM account_links WHERE console_user_id = ?)").bind(id)
    ]);
    return;
  }
  await db.batch([
    db.prepare("DELETE FROM app_sessions WHERE app_user_id = ?").bind(id),
    db.prepare("DELETE FROM sessions WHERE user_id = (SELECT console_user_id FROM account_links WHERE app_user_id = ?)").bind(id)
  ]);
}
__name(endAccountSessions, "endAccountSessions");

// src/clinical.ts
var MAX_LICENSE = 2 * 1024 * 1024;
var MIME = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
function checkLicense(mime, data) {
  if (!MIME.has(mime.toLowerCase())) return "license file type is not allowed";
  const raw2 = data.trim();
  if (!raw2 || raw2.length > Math.ceil(MAX_LICENSE / 3) * 4 + 4) return "license file is larger than 2MB";
  let bytes = 0;
  try {
    bytes = atob(raw2).length;
  } catch {
    return "license file type is not allowed";
  }
  if (bytes === 0 || bytes > MAX_LICENSE) return "license file is larger than 2MB";
  return null;
}
__name(checkLicense, "checkLicense");
function checkProfile(specialty, hospital, bio, years) {
  if (!specialty.trim() || specialty.length > 120 || hospital.length > 120 || bio.length > 2e3 || years < 0 || years > 80) {
    return "profile fields are invalid";
  }
  return null;
}
__name(checkProfile, "checkProfile");
function checkRx(name, dosage, frequency, instructions, days) {
  if (!name.trim() || name.length > 160 || !dosage.trim() || dosage.length > 80 || !frequency.trim() || frequency.length > 80 || instructions.length > 2e3 || days < 1 || days > 365) {
    return "prescription fields are invalid";
  }
  return null;
}
__name(checkRx, "checkRx");
var publicCols = `p.user_id, u.email, u.display_name, p.specialty, p.hospital, p.years_experience, p.bio,
  p.license_number, p.license_file_name, p.license_mime_type, '' AS license_data_base64,
  p.verification_status, p.review_note, p.reviewed_by, p.reviewed_at, p.updated_at`;
function mapProfile(row, license = "") {
  if (!row) return null;
  return {
    user_id: row.user_id,
    email: row.email,
    display_name: row.display_name,
    specialty: row.specialty,
    hospital: row.hospital,
    years_experience: row.years_experience,
    bio: row.bio,
    license_number: row.license_number,
    license_file_name: row.license_file_name,
    license_mime_type: row.license_mime_type,
    license_data_base64: license,
    verification_status: row.verification_status,
    review_note: row.review_note,
    reviewed_by: row.reviewed_by,
    reviewed_at: row.reviewed_at,
    updated_at: row.updated_at
  };
}
__name(mapProfile, "mapProfile");
async function requireClinical(db, token2) {
  if (!token2) return "401";
  let denied = "403";
  for (const role of ["patient", "doctor", "caregiver"]) {
    const actor = await requireRole(db, token2, role);
    if (actor !== "401" && actor !== "403") return actor;
    if (actor === "401") denied = "401";
  }
  return denied;
}
__name(requireClinical, "requireClinical");
async function requireRole(db, token2, role) {
  if (!token2) return "401";
  const user = await appUserByToken(db, token2);
  if (user) {
    const roles = user.roles?.length ? user.roles : [user.role];
    if (!roles.includes(role)) return "403";
    return { id: user.id, role: user.role };
  }
  const staff = await userByToken(db, token2);
  if (!staff) return "401";
  const names = await db.prepare("SELECT role FROM account_roles WHERE account_kind = 'console' AND account_id = ?").bind(staff.id).all();
  if (!names.results.some((item) => item.role === role)) return "401";
  const link = await db.prepare("SELECT app_user_id FROM account_links WHERE console_user_id = ?").bind(staff.id).first();
  if (!link) return "401";
  const row = await db.prepare("SELECT id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at FROM app_users WHERE id = ?").bind(link.app_user_id).first();
  const linked = await withRoles(db, row ? { ...row, device_count: 0 } : null);
  const linkedRoles = linked?.roles?.length ? linked.roles : linked ? [linked.role] : [];
  if (!linked || linked.status !== "active" || !linkedRoles.includes(role)) return "401";
  return { id: linked.id, role: linked.role };
}
__name(requireRole, "requireRole");
async function saveProfile(db, userID, specialty, hospital, bio, years) {
  const now = nowNano();
  const updated = await db.prepare("UPDATE doctor_profiles SET specialty = ?, hospital = ?, years_experience = ?, bio = ?, updated_at = ? WHERE user_id = ?").bind(specialty, hospital, years, bio, now, userID).run();
  if ((updated.meta.changes ?? 0) === 0) {
    await db.prepare("INSERT INTO doctor_profiles(user_id, specialty, hospital, years_experience, bio, verification_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'unverified', ?, ?)").bind(userID, specialty, hospital, years, bio, now, now).run();
  }
  return await loadProfile(db, userID, false);
}
__name(saveProfile, "saveProfile");
async function saveCredential(db, userID, number, fileName, mime, data) {
  const now = nowNano();
  const updated = await db.prepare(`UPDATE doctor_profiles SET license_number = ?, license_file_name = ?, license_mime_type = ?, license_data_base64 = ?,
      verification_status = 'pending', review_note = '', reviewed_by = NULL, reviewed_at = NULL, updated_at = ? WHERE user_id = ?`).bind(number, fileName, mime, data, now, userID).run();
  if ((updated.meta.changes ?? 0) === 0) {
    await db.prepare(`INSERT INTO doctor_profiles(user_id, license_number, license_file_name, license_mime_type, license_data_base64, verification_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`).bind(userID, number, fileName, mime, data, now, now).run();
  }
  return await loadProfile(db, userID, false);
}
__name(saveCredential, "saveCredential");
async function reviewDoctor(db, userID, reviewer, decision, note) {
  const now = nowNano();
  const updated = await db.prepare("UPDATE doctor_profiles SET verification_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE user_id = ?").bind(decision, note, reviewer, now, now, userID).run();
  if ((updated.meta.changes ?? 0) === 0) return null;
  return loadProfile(db, userID, false);
}
__name(reviewDoctor, "reviewDoctor");
async function loadProfile(db, userID, withLicense) {
  const row = await db.prepare(`SELECT ${publicCols.replace("'' AS license_data_base64", withLicense ? "p.license_data_base64" : "'' AS license_data_base64")}
      FROM doctor_profiles p JOIN app_users u ON u.id = p.user_id WHERE p.user_id = ?`).bind(userID).first();
  return mapProfile(row, withLicense ? String(row?.license_data_base64 ?? "") : "");
}
__name(loadProfile, "loadProfile");
async function searchDoctors(db, status, email, specialty, q, publicOnly, limit, offset) {
  const statusQ = publicOnly ? "approved" : status === "all" ? "" : status;
  const rows = await db.prepare(`SELECT ${publicCols} FROM doctor_profiles p JOIN app_users u ON u.id = p.user_id
      WHERE (u.role = 'doctor' OR u.id IN (SELECT account_id FROM account_roles WHERE account_kind = 'client' AND role = 'doctor'))
        AND (?1 = '' OR p.verification_status = ?1)
        AND (?2 = '' OR u.email LIKE ?3 ESCAPE '\\')
        AND (?4 = '' OR p.specialty LIKE ?5 ESCAPE '\\')
        AND (?6 = '' OR u.display_name LIKE ?7 ESCAPE '\\' OR p.hospital LIKE ?7 ESCAPE '\\')
      ORDER BY p.updated_at DESC LIMIT ?8 OFFSET ?9`).bind(statusQ, email, like(email), specialty, like(specialty), q, like(q), limit, offset).all();
  return rows.results.map((row) => {
    const profile = mapProfile(row);
    if (publicOnly) {
      profile.email = "";
      profile.license_number = "";
      profile.review_note = "";
    }
    return profile;
  });
}
__name(searchDoctors, "searchDoctors");
async function selectDoctor(db, patientID, doctorID) {
  const doctor = await db.prepare(`SELECT CASE WHEN u.role = 'doctor' OR EXISTS (
        SELECT 1 FROM account_roles r WHERE r.account_kind = 'client' AND r.account_id = u.id AND r.role = 'doctor'
      ) THEN 'doctor' ELSE u.role END AS role, COALESCE(p.verification_status, '') AS status
      FROM app_users u LEFT JOIN doctor_profiles p ON p.user_id = u.id WHERE u.id = ?`).bind(doctorID).first();
  if (!doctor || doctor.role !== "doctor" || doctor.status !== "approved") return false;
  const now = nowNano();
  await db.batch([
    db.prepare(`INSERT INTO patient_doctor_links(patient_user_id, doctor_user_id, status, created_at, updated_at)
        VALUES (?, ?, 'active', ?, ?)
        ON CONFLICT(patient_user_id) DO UPDATE SET doctor_user_id = excluded.doctor_user_id, status = 'active', updated_at = excluded.updated_at`).bind(patientID, doctorID, now, now),
    auditStatement(db, { kind: "client", id: patientID }, "doctor.select", "user", String(doctorID), patientID)
  ]);
  return true;
}
__name(selectDoctor, "selectDoctor");
async function selectedDoctor(db, patientID) {
  const row = await db.prepare(`SELECT ${publicCols} FROM patient_doctor_links l
      JOIN doctor_profiles p ON p.user_id = l.doctor_user_id
      JOIN app_users u ON u.id = p.user_id
      WHERE l.patient_user_id = ? AND l.status = 'active'`).bind(patientID).first();
  const profile = mapProfile(row);
  if (profile) profile.license_number = "";
  return profile;
}
__name(selectedDoctor, "selectedDoctor");
async function doctorPatients(db, doctorID) {
  const rows = await db.prepare(`SELECT u.id, u.email, u.display_name, u.role, u.auth_provider, u.status, u.created_at, u.last_login_at
      FROM patient_doctor_links l JOIN app_users u ON u.id = l.patient_user_id
      WHERE l.doctor_user_id = ? AND l.status = 'active' ORDER BY u.id`).bind(doctorID).all();
  return rows.results.map((row) => ({ ...row, device_count: 0 }));
}
__name(doctorPatients, "doctorPatients");
async function createPrescription(db, doctorID, patientID, name, dosage, frequency, instructions, days, refEvent = "", refNote = "") {
  const status = await db.prepare("SELECT verification_status FROM doctor_profiles WHERE user_id = ?").bind(doctorID).first();
  if (!status || status.verification_status !== "approved") return { error: "unapproved" };
  const link = await db.prepare("SELECT COUNT(1) AS n FROM patient_doctor_links WHERE doctor_user_id = ? AND patient_user_id = ? AND status = 'active'").bind(doctorID, patientID).first();
  if (!link || Number(link.n) === 0) return { error: "unlinked" };
  const now = nowNano();
  const inserted = await db.prepare(`INSERT INTO prescriptions(doctor_user_id, patient_user_id, medication_name, dosage, frequency, duration_days, instructions, status, created_at, updated_at, reference_event_id, reference_note)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`).bind(doctorID, patientID, name.trim(), dosage.trim(), frequency.trim(), days, instructions, now, now, refEvent, refNote).run();
  return { id: Number(inserted.meta.last_row_id) };
}
__name(createPrescription, "createPrescription");
var rxSelect = `p.id, p.doctor_user_id, p.patient_user_id, d.display_name AS doctor_name, COALESCE(dp.specialty, '') AS specialty,
  pat.display_name AS patient_name, pat.email AS patient_email, p.medication_name, p.dosage, p.frequency, p.duration_days, p.instructions, p.status, p.created_at`;
async function listPrescriptions(db, where, ...binds) {
  const rows = await db.prepare(`SELECT ${rxSelect} FROM prescriptions p
      JOIN app_users d ON d.id = p.doctor_user_id
      JOIN app_users pat ON pat.id = p.patient_user_id
      LEFT JOIN doctor_profiles dp ON dp.user_id = d.id
      WHERE ${where} ORDER BY p.id DESC`).bind(...binds).all();
  return rows.results;
}
__name(listPrescriptions, "listPrescriptions");
function like(value) {
  if (!value.trim()) return "%";
  return `%${value.toLowerCase().replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
}
__name(like, "like");

// src/google.ts
var AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
var TOKEN_URL = "https://oauth2.googleapis.com/token";
var CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
var ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
var LEEWAY_S = 60;
var TICKET_MS = 10 * 60 * 1e3;
var NO_PASSWORD = "!";
var utf8 = new TextEncoder();
function fromBase64url(value) {
  const raw2 = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw2.length);
  for (let i = 0; i < raw2.length; i += 1) out[i] = raw2.charCodeAt(i);
  return out;
}
__name(fromBase64url, "fromBase64url");
function jsonPart(value) {
  const parsed = JSON.parse(new TextDecoder().decode(fromBase64url(value)));
  if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
  return parsed;
}
__name(jsonPart, "jsonPart");
var certs = { keys: [], expires: 0, fetched: 0 };
async function publicKey(kid) {
  const now = Date.now();
  let found = now < certs.expires ? certs.keys.find((key) => key.kid === kid) : void 0;
  if (!found && (now >= certs.expires || now - certs.fetched > 6e4)) {
    const response = await fetch(CERTS_URL);
    if (!response.ok) return null;
    const age = Number(/max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1] ?? 300);
    certs = { keys: (await response.json()).keys ?? [], expires: now + age * 1e3, fetched: now };
    found = certs.keys.find((key) => key.kid === kid);
  }
  if (!found || found.kty !== "RSA") return null;
  return crypto.subtle.importKey("jwk", { kty: "RSA", n: found.n, e: found.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}
__name(publicKey, "publicKey");
async function verifyIDToken(token2, clients, nonce) {
  try {
    const parts = token2.trim().split(".");
    if (parts.length !== 3) return null;
    const header = jsonPart(parts[0]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;
    const key = await publicKey(header.kid);
    if (!key || !await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64url(parts[2]), utf8.encode(`${parts[0]}.${parts[1]}`))) return null;
    const claims = jsonPart(parts[1]);
    const now = Date.now() / 1e3;
    const allowed = [clients.google_web_client_id, clients.google_android_client_id, clients.google_ios_client_id].map((id) => id.trim()).filter((id) => id !== "");
    if (!ISSUERS.includes(String(claims.iss)) || typeof claims.aud !== "string" || !allowed.includes(claims.aud)) return null;
    if (typeof claims.exp !== "number" || claims.exp <= now - LEEWAY_S) return null;
    if (typeof claims.iat !== "number" || claims.iat > now + LEEWAY_S) return null;
    if (claims.email_verified !== true && claims.email_verified !== "true") return null;
    if (nonce !== void 0 && claims.nonce !== nonce) return null;
    const email = normalizeGoogleEmail(String(claims.email ?? "")).email;
    return email && typeof claims.sub === "string" && /^[\x21-\x7e]{1,255}$/.test(claims.sub) ? { sub: claims.sub, email } : null;
  } catch {
    return null;
  }
}
__name(verifyIDToken, "verifyIDToken");
async function derived(secret) {
  const [state, nonce, verifier] = await Promise.all(["state", "nonce", "pkce"].map((use) => sha256Hex(`${use}|${secret}`)));
  return { state, nonce, verifier };
}
__name(derived, "derived");
async function authorizeURL(clientID, redirect2, secret) {
  const { state, nonce, verifier } = await derived(secret);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(verifier)));
  const target = new URL(AUTH_URL);
  target.search = new URLSearchParams({
    client_id: clientID,
    redirect_uri: redirect2,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    state,
    nonce,
    code_challenge: btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    code_challenge_method: "S256"
  }).toString();
  return target.toString();
}
__name(authorizeURL, "authorizeURL");
async function stateMatches(secret, state) {
  return secret !== "" && state === (await derived(secret)).state;
}
__name(stateMatches, "stateMatches");
async function exchangeCode(client, redirect2, code, secret) {
  const own = secret ? await derived(secret) : void 0;
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: client.google_web_client_id,
      client_secret: client.secret,
      redirect_uri: redirect2,
      grant_type: "authorization_code",
      ...own ? { code_verifier: own.verifier } : {}
    })
  });
  if (!response.ok) return null;
  const { id_token: token2 } = await response.json();
  const web = { google_web_client_id: client.google_web_client_id, google_android_client_id: "", google_ios_client_id: "" };
  return token2 ? verifyIDToken(token2, web, own?.nonce) : null;
}
__name(exchangeCode, "exchangeCode");
async function createTicket(db, identity, challenge) {
  const ticket = randomToken();
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM google_tickets WHERE expires_at <= ?").bind(now),
    db.prepare("INSERT INTO google_tickets(ticket_hash, google_sub, email, challenge, expires_at) VALUES (?, ?, ?, ?, ?)").bind(await sha256Hex(ticket), identity.sub, identity.email, challenge, now + TICKET_MS)
  ]);
  return ticket;
}
__name(createTicket, "createTicket");
async function readTicket(db, ticket, verifier) {
  const row = await db.prepare("SELECT google_sub AS sub, email FROM google_tickets WHERE ticket_hash = ? AND challenge = ? AND expires_at > ?").bind(await sha256Hex(ticket), verifier === "" ? "" : await sha256Hex(verifier), Date.now()).first();
  return row ?? null;
}
__name(readTicket, "readTicket");
async function spendTicket(db, ticket) {
  const spent = await db.prepare("DELETE FROM google_tickets WHERE ticket_hash = ?").bind(await sha256Hex(ticket)).run();
  return Number(spent.meta.changes ?? 0) === 1;
}
__name(spendTicket, "spendTicket");
async function accountOf(db, identity) {
  const linked = await db.prepare("SELECT app_user_id AS id FROM google_identities WHERE google_sub = ?").bind(identity.sub).first();
  if (linked) return await appUserById(db, linked.id) ?? "new";
  const user = await appUserByEmail(db, identity.email);
  if (!user) return "new";
  if (user.auth_provider !== "google_oauth" || !user.username) return "unlinked";
  const added = await db.prepare("INSERT OR IGNORE INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ?, ?)").bind(identity.sub, user.id, nowNano()).run();
  if (Number(added.meta.changes ?? 0) === 1) return user;
  const raced = await db.prepare("SELECT 1 FROM google_identities WHERE google_sub = ? AND app_user_id = ?").bind(identity.sub, user.id).first();
  return raced ? user : "unlinked";
}
__name(accountOf, "accountOf");
async function linkGoogle(db, account, password, identity) {
  const column = account.includes("@") ? "email" : "username";
  const row = await db.prepare(`SELECT id, email, password_hash, status FROM app_users WHERE ${column} = ?`).bind(account).first();
  if (!row || row.status !== "active" || !await verifyPassword(password, row.password_hash)) return "missing";
  const current = row.email.toLowerCase();
  if (current !== "" && !current.endsWith("@local.invalid") && current !== identity.email) return "conflict";
  const known = await db.prepare("SELECT google_sub, app_user_id FROM google_identities WHERE google_sub = ? OR app_user_id = ?").bind(identity.sub, row.id).all();
  if (known.results.some((item) => item.google_sub !== identity.sub || item.app_user_id !== row.id)) return "conflict";
  if (known.results.length > 0) return row.id;
  try {
    await db.batch([
      db.prepare("UPDATE app_users SET email = ?, auth_provider = 'google_oauth', updated_at = ? WHERE id = ?").bind(identity.email, nowNano(), row.id),
      db.prepare("INSERT INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ?, ?)").bind(identity.sub, row.id, nowNano()),
      auditStatement(db, { kind: "client", id: row.id }, "google.link", "user", String(row.id), null)
    ]);
  } catch (err) {
    if (isUniqueError(err)) return "conflict";
    throw err;
  }
  return row.id;
}
__name(linkGoogle, "linkGoogle");
async function registerGoogle(db, identity, name, role, password) {
  const now = nowNano();
  const id = "(SELECT id FROM app_users WHERE email = ?)";
  try {
    await db.batch([
      db.prepare(
        `INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
           VALUES (?, 'google_oauth', ?, ?, ?, 'active', ?, ?)`
      ).bind(identity.email, name, role, password === "" ? NO_PASSWORD : await hashPassword(password), now, now),
      db.prepare(`INSERT INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ${id}, ?)`).bind(identity.sub, identity.email, now),
      db.prepare(`INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('client', ${id}, ?)`).bind(identity.email, role)
    ]);
  } catch (err) {
    if (isUniqueError(err)) return "conflict";
    throw err;
  }
  const user = await appUserByEmail(db, identity.email);
  if (!user) throw new Error("register failed");
  await auditStatement(db, { kind: "client", id: user.id }, "google.register", "user", String(user.id), null, role).run();
  return user.id;
}
__name(registerGoogle, "registerGoogle");
async function unlinkIfAddressChanges(db, id, email) {
  const changed = "EXISTS (SELECT 1 FROM app_users WHERE id = ?1 AND email <> ?2)";
  await db.batch([
    db.prepare(`DELETE FROM app_sessions WHERE app_user_id = ?1 AND ${changed}`).bind(id, email),
    db.prepare(`DELETE FROM google_identities WHERE app_user_id = ?1 AND ${changed}`).bind(id, email),
    db.prepare("UPDATE app_users SET auth_provider = 'google_email' WHERE id = ?1 AND email <> ?2").bind(id, email)
  ]);
}
__name(unlinkIfAddressChanges, "unlinkIfAddressChanges");

// ../server/internal/rules/health-rules.json
var health_rules_default = {
  rule_version: "1.1.0",
  review_status: "pending_medical_validation",
  scope: "general_adult_reference_range",
  measurement_context: "home",
  adult_min_age: 18,
  stale_after_hours: 24,
  statuses: {
    within_range: { severity: 0, color: "ok", icon: "check", label_key: "status.within_range", recommendation_key: "advice.within_range" },
    needs_attention: { severity: 1, color: "warn", icon: "alert", label_key: "status.needs_attention", recommendation_key: "advice.needs_attention" },
    prompt_assessment: { severity: 2, color: "bad", icon: "urgent", label_key: "status.prompt_assessment", recommendation_key: "advice.prompt_assessment" },
    not_rated: { severity: null, color: "neutral", icon: "info", label_key: "status.not_rated", recommendation_key: "advice.not_rated" },
    invalid_data: { severity: null, color: "neutral", icon: "invalid", label_key: "status.invalid_data", recommendation_key: "advice.invalid_data" },
    no_data: { severity: null, color: "neutral", icon: "empty", label_key: "status.no_data", recommendation_key: "advice.no_data" }
  },
  indicators: {
    blood_pressure: {
      unit: "mmHg",
      reference_range: "90\u2013134 / 60\u201384 mmHg",
      source: "ISH 2020 and ESC 2024 home threshold 135/85; AHA low 90/60; Philippine CPG 2024 acute severe 180/120",
      higher_first: ["systolic", "diastolic"],
      values: {
        systolic: {
          possible: [30, 300],
          bands: [
            { op: "ge", limit: 180, status: "prompt_assessment", basis: "source" },
            { op: "lt", limit: 80, status: "prompt_assessment", basis: "research_choice" },
            { op: "ge", limit: 135, status: "needs_attention", basis: "source" },
            { op: "lt", limit: 90, status: "needs_attention", basis: "source" }
          ]
        },
        diastolic: {
          possible: [10, 200],
          bands: [
            { op: "ge", limit: 120, status: "prompt_assessment", basis: "source" },
            { op: "ge", limit: 85, status: "needs_attention", basis: "source" },
            { op: "lt", limit: 60, status: "needs_attention", basis: "source" }
          ]
        }
      }
    },
    heart_rate: {
      unit: "bpm",
      reference_range: "60\u2013100 bpm",
      source: "AHA resting heart rate 60-100; RCP NEWS2 2017 single-parameter score 3 (at most 40, at least 131)",
      values: {
        bpm: {
          possible: [20, 300],
          bands: [
            { op: "ge", limit: 131, status: "prompt_assessment", basis: "source" },
            { op: "le", limit: 40, status: "prompt_assessment", basis: "source" },
            { op: "gt", limit: 100, status: "needs_attention", basis: "source" },
            { op: "lt", limit: 60, status: "needs_attention", basis: "source" }
          ]
        }
      }
    },
    spo2: {
      unit: "%",
      reference_range: "95\u2013100 %",
      source: "MedlinePlus pulse oximetry: normal 95-100, call a provider at 92 or lower",
      values: {
        spo2: {
          possible: [1, 100],
          bands: [
            { op: "le", limit: 92, status: "prompt_assessment", basis: "source" },
            { op: "lt", limit: 95, status: "needs_attention", basis: "source" }
          ]
        }
      }
    },
    temperature: {
      unit: "\xB0C",
      reference_range: "35.7\u201337.4 \xB0C",
      source: "Geneva et al. 2019, adult oral range; CDC below 35 \xB0C; MedlinePlus fever above 39.4 \xB0C",
      not_rated_sensors: { ring: "advice.skin_temperature" },
      values: {
        celsius: {
          possible: [25, 45],
          bands: [
            { op: "gt", limit: 39.4, status: "prompt_assessment", basis: "source" },
            { op: "lt", limit: 35, status: "prompt_assessment", basis: "source" },
            { op: "gt", limit: 37.4, status: "needs_attention", basis: "source" },
            { op: "lt", limit: 35.7, status: "needs_attention", basis: "source" }
          ]
        }
      }
    }
  }
};

// src/rules.ts
var indicators = new Map(Object.entries(health_rules_default.indicators));
function evaluate(kind, unit, values, ageYears, sensor = "") {
  const rule = indicators.get(kind);
  if (!rule) return null;
  const [status, reason] = judge(rule, unit, values, ageYears, sensor);
  const look = health_rules_default.statuses[status];
  return {
    indicator: kind,
    unit: rule.unit,
    reference_range: status === "not_rated" ? "" : rule.reference_range,
    status,
    reason,
    severity: look.severity,
    label_key: look.label_key,
    color: look.color,
    icon: look.icon,
    recommendation_key: reason === "site" && rule.not_rated_sensors?.[sensor] || look.recommendation_key,
    rule_version: health_rules_default.rule_version,
    review_status: health_rules_default.review_status,
    source: rule.source
  };
}
__name(evaluate, "evaluate");
function judge(rule, unit, values, ageYears, sensor) {
  const keys = Object.keys(rule.values);
  const missing = keys.filter((key) => values[key] === null || values[key] === void 0).length;
  if (missing === keys.length) return ["no_data", ""];
  if (unit !== rule.unit) return ["not_rated", "unit"];
  if (missing > 0) return ["invalid_data", "incomplete"];
  if (keys.some((key) => typeof values[key] !== "number")) return ["invalid_data", "type"];
  const numbers = values;
  if (keys.some((key) => numbers[key] < rule.values[key].possible[0] || numbers[key] > rule.values[key].possible[1])) return ["invalid_data", "impossible"];
  if (rule.higher_first && numbers[rule.higher_first[0]] <= numbers[rule.higher_first[1]]) return ["invalid_data", "impossible"];
  if (ageYears > 0 && ageYears < health_rules_default.adult_min_age) return ["not_rated", "age"];
  if (rule.not_rated_sensors && Object.hasOwn(rule.not_rated_sensors, sensor)) return ["not_rated", "site"];
  const found = keys.flatMap((key) => rule.values[key].bands.filter((band) => holds(band.op, numbers[key], band.limit)).map((band) => band.status));
  if (found.includes("prompt_assessment")) return ["prompt_assessment", ""];
  return [found.includes("needs_attention") ? "needs_attention" : "within_range", ""];
}
__name(judge, "judge");
function holds(op, n, limit) {
  if (op === "lt") return n < limit;
  if (op === "le") return n <= limit;
  if (op === "ge") return n >= limit;
  return n > limit;
}
__name(holds, "holds");
function outOfRange(a) {
  return a !== null && a.severity !== null && a.severity > 0;
}
__name(outOfRange, "outOfRange");
function outOfDate(at, now = Date.now()) {
  return now - Date.parse(at) > health_rules_default.stale_after_hours * 60 * 60 * 1e3;
}
__name(outOfDate, "outOfDate");

// src/monitor.ts
var KEYS = [
  "google_login_enabled",
  "google_web_client_id",
  "google_android_client_id",
  "google_ios_client_id",
  "google_redirect_uri",
  "google_client_secret"
];
function maskSecret(secret) {
  if (!secret) return "";
  if (secret.length <= 4) return "****";
  return `\u2022\u2022\u2022\u2022${secret.slice(-4)}`;
}
__name(maskSecret, "maskSecret");
async function readGoogle(db) {
  const rows = await db.prepare("SELECT key, value FROM system_settings").all();
  const values = {};
  for (const row of rows.results) values[row.key] = row.value;
  const secret = values.google_client_secret ?? "";
  return {
    google_login_enabled: values.google_login_enabled === "true",
    google_web_client_id: values.google_web_client_id ?? "",
    google_android_client_id: values.google_android_client_id ?? "",
    google_ios_client_id: values.google_ios_client_id ?? "",
    google_redirect_uri: values.google_redirect_uri ?? "",
    has_client_secret: secret !== "",
    client_secret_mask: maskSecret(secret),
    secret
  };
}
__name(readGoogle, "readGoogle");
function publicGoogle(settings) {
  return {
    google_login_enabled: settings.google_login_enabled,
    google_web_client_id: settings.google_web_client_id,
    google_android_client_id: settings.google_android_client_id,
    google_ios_client_id: settings.google_ios_client_id,
    google_redirect_uri: settings.google_redirect_uri,
    has_client_secret: settings.has_client_secret,
    client_secret_mask: settings.client_secret_mask
  };
}
__name(publicGoogle, "publicGoogle");
async function saveGoogle(db, next, keepSecret) {
  const current = await readGoogle(db);
  const secret = keepSecret ? current.secret : next.secret ?? "";
  const pairs = {
    google_login_enabled: next.google_login_enabled ? "true" : "false",
    google_web_client_id: next.google_web_client_id.trim(),
    google_android_client_id: next.google_android_client_id.trim(),
    google_ios_client_id: next.google_ios_client_id.trim(),
    google_redirect_uri: next.google_redirect_uri.trim(),
    google_client_secret: secret
  };
  const now = nowNano();
  for (const key of KEYS) {
    await db.prepare(`INSERT INTO system_settings(key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(key, pairs[key], now).run();
  }
  const saved = await readGoogle(db);
  return publicGoogle(saved);
}
__name(saveGoogle, "saveGoogle");
var USER_COLS = "id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at";
async function users(db, sql, id) {
  const rows = await db.prepare(sql).bind(id).all();
  return rows.results.map((row) => publicUser({ ...row, device_count: 0 }));
}
__name(users, "users");
async function linkCaregiver(db, patientID, email) {
  const care = await appUserByEmail(db, email);
  if (!care || care.role !== "caregiver") return null;
  const now = nowNano();
  await db.batch([
    db.prepare(`INSERT INTO patient_caregiver_links(patient_user_id, caregiver_user_id, status, created_at, updated_at)
        VALUES (?, ?, 'active', ?, ?)
        ON CONFLICT(patient_user_id, caregiver_user_id) DO UPDATE SET status = 'active', updated_at = excluded.updated_at`).bind(patientID, care.id, now, now),
    auditStatement(db, { kind: "client", id: patientID }, "caregiver.link", "user", String(care.id), patientID)
  ]);
  return publicUser(care);
}
__name(linkCaregiver, "linkCaregiver");
async function unlinkCaregiver(db, patientID, caregiverID) {
  const result = await db.prepare("DELETE FROM patient_caregiver_links WHERE patient_user_id = ? AND caregiver_user_id = ?").bind(patientID, caregiverID).run();
  if (Number(result.meta.changes ?? 0) === 0) return false;
  await auditStatement(db, { kind: "client", id: patientID }, "caregiver.unlink", "user", String(caregiverID), patientID).run();
  return true;
}
__name(unlinkCaregiver, "unlinkCaregiver");
function patientCaregivers(db, patientID) {
  return users(
    db,
    `SELECT ${USER_COLS} FROM app_users WHERE id IN (
      SELECT caregiver_user_id FROM patient_caregiver_links WHERE patient_user_id = ? AND status = 'active') ORDER BY id`,
    patientID
  );
}
__name(patientCaregivers, "patientCaregivers");
function caregiverPatients(db, caregiverID) {
  return users(
    db,
    `SELECT ${USER_COLS} FROM app_users WHERE id IN (
      SELECT patient_user_id FROM patient_caregiver_links WHERE caregiver_user_id = ? AND status = 'active') ORDER BY id`,
    caregiverID
  );
}
__name(caregiverPatients, "caregiverPatients");
async function caregiverLinked(db, caregiverID, patientID) {
  const row = await db.prepare("SELECT COUNT(1) AS n FROM patient_caregiver_links WHERE caregiver_user_id = ? AND patient_user_id = ? AND status = 'active'").bind(caregiverID, patientID).first();
  return Number(row?.n ?? 0) > 0;
}
__name(caregiverLinked, "caregiverLinked");
async function doctorCanSee(db, doctorID, patientID) {
  const status = await db.prepare("SELECT verification_status FROM doctor_profiles WHERE user_id = ?").bind(doctorID).first();
  if (!status || status.verification_status !== "approved") return "forbidden";
  const link = await db.prepare("SELECT COUNT(1) AS n FROM patient_doctor_links WHERE doctor_user_id = ? AND patient_user_id = ? AND status = 'active'").bind(doctorID, patientID).first();
  return Number(link?.n ?? 0) > 0 ? "ok" : "forbidden";
}
__name(doctorCanSee, "doctorCanSee");
async function patientMetrics(db, patientID, kind, from, to, limit) {
  const cap = limit > 0 && limit <= 200 ? limit : 50;
  const rows = await db.prepare(`SELECT e.device_id, e.event_id, e.measurement_type, e.values_json, e.server_received_at, e.unit, e.sensor_kind, e.wall_time_utc,
        (SELECT age_years FROM patient_profiles WHERE app_user_id = ?) AS age_years
      FROM events e
      WHERE e.owner_user_id = ?
        AND (? = '' OR e.measurement_type = ?)
        AND (? = '' OR e.server_received_at >= ?)
        AND (? = '' OR e.server_received_at <= ?)
      ORDER BY e.server_received_at DESC LIMIT ?`).bind(patientID, patientID, kind, kind, from, from, to, to, cap).all();
  return rows.results.map((row) => {
    let values = {};
    try {
      values = JSON.parse(row.values_json);
    } catch {
      values = {};
    }
    const assessment = evaluate(row.measurement_type, row.unit, values, row.age_years ?? 0, row.sensor_kind);
    return {
      device_id: row.device_id,
      event_id: row.event_id,
      measurement_type: row.measurement_type,
      server_received_at: row.server_received_at,
      values,
      out_of_range: outOfRange(assessment),
      out_of_date: outOfDate(row.wall_time_utc ?? row.server_received_at),
      assessment
    };
  });
}
__name(patientMetrics, "patientMetrics");
async function recordIntake(db, prescriptionID, actorID, role, scheduled, status, note) {
  if (status !== "taken" && status !== "skipped" && status !== "missed") return { error: "status" };
  const rx = await db.prepare("SELECT patient_user_id FROM prescriptions WHERE id = ?").bind(prescriptionID).first();
  if (!rx) return { error: "missing" };
  let allowed = actorID === rx.patient_user_id;
  if (!allowed && role === "caregiver") allowed = await caregiverLinked(db, actorID, rx.patient_user_id);
  if (!allowed) return { error: "forbidden" };
  const existing = await db.prepare("SELECT id FROM prescription_intakes WHERE prescription_id = ? AND scheduled_time = ?").bind(prescriptionID, scheduled).first();
  if (existing) {
    const intake = await intakeByID(db, existing.id);
    return intake ? { intake } : { error: "missing" };
  }
  const now = nowNano();
  try {
    const inserted = await db.prepare(`INSERT INTO prescription_intakes(prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(prescriptionID, rx.patient_user_id, scheduled, now, actorID, role, status, note, now).run();
    const intake = await intakeByID(db, Number(inserted.meta.last_row_id));
    return intake ? { intake } : { error: "missing" };
  } catch (err) {
    if (!String(err).toLowerCase().includes("unique")) throw err;
    const again = await db.prepare("SELECT id FROM prescription_intakes WHERE prescription_id = ? AND scheduled_time = ?").bind(prescriptionID, scheduled).first();
    if (!again) throw err;
    const intake = await intakeByID(db, again.id);
    return intake ? { intake } : { error: "missing" };
  }
}
__name(recordIntake, "recordIntake");
async function prescriptionIntakes(db, prescriptionID, doctorID) {
  const rx = await db.prepare("SELECT doctor_user_id FROM prescriptions WHERE id = ?").bind(prescriptionID).first();
  if (!rx) return { error: "missing" };
  if (rx.doctor_user_id !== doctorID) return { error: "forbidden" };
  const rows = await db.prepare(`SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
      FROM prescription_intakes WHERE prescription_id = ? ORDER BY scheduled_time`).bind(prescriptionID).all();
  return { intakes: rows.results };
}
__name(prescriptionIntakes, "prescriptionIntakes");
async function todayIntakes(db, patientID, day) {
  const rows = await db.prepare(`SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
      FROM prescription_intakes WHERE patient_user_id = ? AND scheduled_time LIKE ? ORDER BY scheduled_time`).bind(patientID, `${day}%`).all();
  return rows.results;
}
__name(todayIntakes, "todayIntakes");
async function intakeByID(db, id) {
  return db.prepare(`SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
      FROM prescription_intakes WHERE id = ?`).bind(id).first();
}
__name(intakeByID, "intakeByID");

// src/ownership.ts
async function deviceOwner(db, deviceID) {
  const row = await db.prepare("SELECT owner_user_id FROM devices WHERE device_id = ?").bind(deviceID).first();
  return row ? { owner: row.owner_user_id === null ? null : Number(row.owner_user_id) } : null;
}
__name(deviceOwner, "deviceOwner");
async function holdsDevice(db, deviceID, deviceToken) {
  return deviceToken !== "" && await deviceByToken(db, deviceToken) === deviceID;
}
__name(holdsDevice, "holdsDevice");
function insertToken(db, hash, deviceID, at) {
  return db.prepare("INSERT INTO device_tokens(token_hash, device_id, created_at) VALUES (?, ?, ?)").bind(hash, deviceID, at);
}
__name(insertToken, "insertToken");
async function registerCollector(db, deviceID, name, registrar2, deviceToken) {
  const holds2 = await holdsDevice(db, deviceID, deviceToken);
  if (!registrar2 && !holds2) return { error: "login" };
  const token2 = randomToken();
  const hash = await sha256Hex(token2);
  const at = nowNano();
  const actor = registrar2 ? { kind: registrar2.kind, id: registrar2.id } : { kind: "device", id: 0 };
  if (registrar2 && !await deviceOwner(db, deviceID)) {
    const owner = registrar2.kind === "client" ? registrar2.id : null;
    const results = await db.batch([
      db.prepare("INSERT INTO devices(device_id, name, created_at, owner_user_id) VALUES (?, ?, ?, ?) ON CONFLICT(device_id) DO NOTHING").bind(deviceID, name, at, owner),
      db.prepare("INSERT INTO device_tokens(token_hash, device_id, created_at) SELECT ?1, ?2, ?3 WHERE changes() = 1").bind(hash, deviceID, at)
    ]);
    if (Number(results[1].meta?.changes ?? 0) === 1) {
      const after = [auditStatement(db, actor, "device.register", "device", deviceID, owner)];
      if (owner !== null) {
        after.push(
          db.prepare("INSERT INTO device_owners(device_id, patient_user_id, created_at) VALUES (?, ?, ?) ON CONFLICT(device_id) DO NOTHING").bind(deviceID, owner, at)
        );
      }
      await db.batch(after);
      return { token: token2, device_id: deviceID };
    }
  }
  const known = await deviceOwner(db, deviceID);
  if (!known) return { error: registrar2 ? "forbidden" : "login" };
  if (holds2) {
    const old = await sha256Hex(deviceToken);
    const results = await db.batch([
      db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL").bind(at, old),
      db.prepare("INSERT INTO device_tokens(token_hash, device_id, created_at) SELECT ?1, ?2, ?3 WHERE changes() = 1").bind(hash, deviceID, at),
      auditStatement(db, actor, "device.token.rotate", "device", deviceID, known.owner)
    ]);
    return Number(results[1].meta?.changes ?? 0) === 1 ? { token: token2, device_id: deviceID } : { error: "login" };
  }
  if (registrar2?.kind === "client" && known.owner === registrar2.id) {
    await db.batch([
      db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").bind(at, deviceID),
      insertToken(db, hash, deviceID, at),
      auditStatement(db, actor, "device.token.renew", "device", deviceID, known.owner)
    ]);
    return { token: token2, device_id: deviceID };
  }
  if (registrar2?.kind === "console" && registrar2.role === "admin") {
    await db.batch([insertToken(db, hash, deviceID, at), auditStatement(db, actor, "device.token.issue", "device", deviceID, known.owner)]);
    return { token: token2, device_id: deviceID };
  }
  return { error: "forbidden" };
}
__name(registerCollector, "registerCollector");
async function changeOwner(db, actor, deviceID, ownerID, keepToken = "") {
  const known = await deviceOwner(db, deviceID);
  if (!known) return "missing";
  if (known.owner === ownerID) return "ok";
  const now = nowNano();
  const never = `NOT EXISTS (SELECT 1 FROM device_owners WHERE device_id = ?2)
    AND NOT EXISTS (SELECT 1 FROM access_audit WHERE subject_type = 'device' AND subject_id = ?2
      AND action IN ('device.bind', 'device.transfer', 'device.unbind'))`;
  const cut = known.owner === null && keepToken === "" ? [] : [
    db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL AND token_hash <> ?").bind(now, deviceID, keepToken === "" ? "" : await sha256Hex(keepToken)),
    db.prepare("UPDATE pairing_codes SET used_at = ? WHERE device_id = ? AND used_at IS NULL").bind(now, deviceID)
  ];
  await db.batch([
    ...cut,
    db.prepare(`UPDATE events SET owner_user_id = ?1 WHERE device_id = ?2 AND owner_user_id IS NULL AND ${never}`).bind(ownerID, deviceID),
    db.prepare("UPDATE devices SET owner_user_id = ? WHERE device_id = ?").bind(ownerID, deviceID),
    db.prepare(`INSERT INTO device_owners(device_id, patient_user_id, created_at) VALUES (?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET patient_user_id = excluded.patient_user_id`).bind(deviceID, ownerID, now),
    auditStatement(
      db,
      actor,
      known.owner === null ? "device.bind" : "device.transfer",
      "device",
      deviceID,
      ownerID,
      known.owner === null ? "" : `previous_owner=${known.owner}`
    )
  ]);
  return "ok";
}
__name(changeOwner, "changeOwner");
async function bindOwn(db, userID, deviceID, deviceToken) {
  const known = await deviceOwner(db, deviceID);
  if (!known) return "missing";
  if (known.owner !== userID && !await holdsDevice(db, deviceID, deviceToken)) return "forbidden";
  return changeOwner(db, { kind: "client", id: userID }, deviceID, userID, deviceToken);
}
__name(bindOwn, "bindOwn");
async function unbindOwn(db, userID, deviceID) {
  const known = await deviceOwner(db, deviceID);
  if (!known || known.owner !== userID) return "forbidden";
  await db.batch([
    db.prepare("UPDATE devices SET owner_user_id = NULL WHERE device_id = ? AND owner_user_id = ?").bind(deviceID, userID),
    db.prepare("DELETE FROM device_owners WHERE device_id = ? AND patient_user_id = ?").bind(deviceID, userID),
    db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").bind(nowNano(), deviceID),
    db.prepare("UPDATE pairing_codes SET used_at = ? WHERE device_id = ? AND used_at IS NULL").bind(nowNano(), deviceID),
    auditStatement(db, { kind: "client", id: userID }, "device.unbind", "device", deviceID, userID)
  ]);
  return "ok";
}
__name(unbindOwn, "unbindOwn");
async function revokeTokens(db, actor, deviceID) {
  const known = await deviceOwner(db, deviceID);
  if (!known) return null;
  const results = await db.batch([
    db.prepare("UPDATE device_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").bind(nowNano(), deviceID),
    auditStatement(db, actor, "device.token.revoke", "device", deviceID, known.owner)
  ]);
  return Number(results[0].meta?.changes ?? 0);
}
__name(revokeTokens, "revokeTokens");

// src/h5.ts
var COOKIE = "h5_session";
var STATE_COOKIE = "h5_oauth";
var API = "/api/v1/h5";
var SESSION_TTL_MS = 12 * 60 * 60 * 1e3;
var TYPES = ["blood_pressure", "heart_rate", "spo2", "temperature", "steps"];
var LATE_MS = 10 * 60 * 1e3;
var EXPORT_LIMIT = 5e3;
var MAX_REMINDERS = 6;
var PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};
function reply(status, value, extra) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra }
  });
}
__name(reply, "reply");
function cookie(request, name) {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return "";
}
__name(cookie, "cookie");
function setCookie(request, name, value, path, sameSite, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=${path}; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`;
}
__name(setCookie, "setCookie");
var sessionCookie = /* @__PURE__ */ __name((request, token2) => setCookie(request, COOKIE, token2, API, "Strict", SESSION_TTL_MS / 1e3), "sessionCookie");
var clearCookie = /* @__PURE__ */ __name((request) => setCookie(request, COOKIE, "", API, "Strict", 0), "clearCookie");
function rolesOf(user) {
  return user.roles?.length ? user.roles : [user.role];
}
__name(rolesOf, "rolesOf");
function allowedHere(user) {
  const roles = rolesOf(user);
  return roles.includes("patient") || roles.includes("caregiver");
}
__name(allowedHere, "allowedHere");
function person(user) {
  const shown = publicUser(user);
  return { id: shown.id, display_name: shown.display_name, email: shown.email, username: shown.username ?? "" };
}
__name(person, "person");
function validZone(zone) {
  try {
    return zone !== "" && zone.length <= 64 && Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }));
  } catch {
    return false;
  }
}
__name(validZone, "validZone");
function courseEnd(row) {
  return Date.parse(row.created_at) + Number(row.duration_days) * 24 * 60 * 60 * 1e3;
}
__name(courseEnd, "courseEnd");
var TIME = "COALESCE(e.wall_time_utc, e.server_received_at)";
var COLS2 = `e.device_id, e.event_id, e.measurement_type, e.unit, e.sensor_kind, e.sensor_model, e.wall_time_utc, e.server_received_at, e.values_json, ${TIME} AS at, (SELECT age_years FROM patient_profiles WHERE app_user_id = ?) AS age_years`;
function record(row) {
  let values = {};
  try {
    values = JSON.parse(row.values_json);
  } catch {
    values = {};
  }
  const measured = row.wall_time_utc ? Date.parse(row.wall_time_utc) : NaN;
  const received = Date.parse(row.server_received_at);
  const assessment = evaluate(row.measurement_type, row.unit, values, row.age_years ?? 0, row.sensor_kind);
  return {
    id: `${row.device_id}/${row.event_id}`,
    type: row.measurement_type,
    unit: row.unit,
    values,
    model: row.sensor_model,
    device_id: row.device_id,
    /** null when the collector clock was not trustworthy; the page then says so. */
    measured_at: row.wall_time_utc,
    received_at: row.server_received_at,
    uploaded_late: Number.isFinite(measured) && received - measured > LATE_MS,
    /** null when the reading was not compared with a range, for example steps or a cuff that reports kPa. */
    out_of_range: assessment === null || assessment.severity === null ? null : outOfRange(assessment),
    out_of_date: outOfDate(row.wall_time_utc ?? row.server_received_at),
    assessment
  };
}
__name(record, "record");
function csvCell(value) {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
__name(csvCell, "csvCell");
function range(c) {
  const type = c.req.query("type") ?? "";
  if (type !== "" && !TYPES.includes(type)) return { error: "type is not supported" };
  const bounds = [];
  for (const name of ["from", "to"]) {
    const raw2 = c.req.query(name) ?? "";
    const at = raw2 === "" ? null : parseRFC3339(raw2);
    if (raw2 !== "" && !at) return { error: `${name} must be RFC3339` };
    bounds.push(at ? formatRFC3339(at) : "");
  }
  return { type, from: bounds[0], to: bounds[1] };
}
__name(range, "range");
var VITALS = "e.measurement_type IN ('blood_pressure', 'heart_rate', 'spo2', 'temperature', 'steps')";
var NEWEST = "ORDER BY at DESC, e.device_id DESC, e.event_id DESC";
function readings(db, patientID, f, limit) {
  const where = ["e.owner_user_id = ?", VITALS];
  const args = [patientID];
  const add = /* @__PURE__ */ __name((sql, ...values) => {
    where.push(sql);
    args.push(...values);
  }, "add");
  if (f.type) add("e.measurement_type = ?", f.type);
  if (f.from) add(`${TIME} >= ?`, f.from);
  if (f.to) add(`${TIME} < ?`, f.to);
  if (f.before) add(`(${TIME}, e.device_id, e.event_id) < (?, ?, ?)`, ...f.before);
  return db.prepare(`SELECT ${COLS2} FROM events e WHERE ${where.join(" AND ")} ${NEWEST} LIMIT ?`).bind(patientID, ...args, limit);
}
__name(readings, "readings");
function mountH5(app2, deps) {
  async function me(c) {
    const token2 = cookie(c.req.raw, COOKIE);
    const user = token2 ? await appUserByToken(c.env.DB, token2) : null;
    if (!user || !allowedHere(user)) return reply(401, { error: "login required" }, token2 ? { "Set-Cookie": clearCookie(c.req.raw) } : void 0);
    return { user, roles: rolesOf(user), token: token2 };
  }
  __name(me, "me");
  async function subject(c, who, raw2 = c.req.query("patient_id") ?? "") {
    const id = raw2 === "" ? who.user.id : Number(raw2);
    if (!Number.isInteger(id) || id <= 0) return reply(400, { error: "patient_id is invalid" });
    if (id === who.user.id && who.roles.includes("patient")) return { id, role: "patient" };
    if (id !== who.user.id && who.roles.includes("caregiver") && await caregiverLinked(c.env.DB, who.user.id, id)) return { id, role: "caregiver" };
    return reply(403, { error: "patient is not linked" });
  }
  __name(subject, "subject");
  async function self(c) {
    const who = await me(c);
    if (who instanceof Response) return who;
    return who.roles.includes("patient") ? who : reply(403, { error: "role required" });
  }
  __name(self, "self");
  async function rx(c, who) {
    const id = Number(c.req.param("rx"));
    const row = await c.env.DB.prepare("SELECT patient_user_id, status, created_at, duration_days FROM prescriptions WHERE id = ?").bind(id).first();
    if (!row) return reply(404, { error: "prescription not found" });
    const about = await subject(c, who, String(row.patient_user_id));
    if (about instanceof Response) return reply(404, { error: "prescription not found" });
    if (row.status !== "active") return reply(409, { error: "prescription is not active" });
    return { id, subject: about, end: courseEnd(row) };
  }
  __name(rx, "rx");
  app2.use(`${API}/*`, async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      if (c.req.header("x-h5-client") !== "1" || origin && origin !== new URL(c.req.url).origin) {
        return reply(403, { error: "request was not sent by this site" });
      }
    }
    await next();
  });
  app2.post(`${API}/login`, async (c) => {
    const body = await deps.readJSON(c.req.raw);
    if (!body.ok) return reply(400, { error: "invalid JSON" });
    const account = typeof body.value.account === "string" ? body.value.account.trim() : "";
    const password = typeof body.value.password === "string" ? body.value.password : "";
    if (account === "" || password === "") return reply(400, { error: "account and password are required" });
    const mail = account.includes("@") ? normalizeGoogleEmail(account).email : void 0;
    if (account.includes("@") && !mail) return reply(401, { error: "invalid credentials" });
    const attempt = await deps.guardLogin(c, "client", mail ?? loginAccountName(account), password);
    if (attempt instanceof Response) return reply(attempt.status, await attempt.json(), attempt.headers.has("retry-after") ? { "Retry-After": attempt.headers.get("retry-after") } : void 0);
    const session = mail ? await loginAppUser(c.env.DB, mail, password, SESSION_TTL_MS) : await loginAppUserByUsername(c.env.DB, account, password, SESSION_TTL_MS);
    if (!session) return reply(401, { error: "invalid credentials" });
    await attempt.succeed();
    if (!allowedHere(session.user)) {
      await endSession(c.env.DB, session.token, false);
      return reply(403, { error: "patients and caregivers only" });
    }
    return reply(200, { user: person(session.user), roles: rolesOf(session.user) }, { "Set-Cookie": sessionCookie(c.req.raw, session.token) });
  });
  app2.post(`${API}/logout`, async (c) => {
    const body = await deps.readJSON(c.req.raw);
    await endSession(c.env.DB, cookie(c.req.raw, COOKIE), body.ok && body.value.all === true);
    return reply(200, { status: "signed out" }, { "Set-Cookie": clearCookie(c.req.raw) });
  });
  app2.get(`${API}/config`, async (c) => {
    const google = await readGoogle(c.env.DB);
    return reply(200, { google: google.google_login_enabled && google.google_web_client_id !== "" && google.has_client_secret });
  });
  app2.get(`${API}/me`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const patient = who.roles.includes("patient");
    const [cared, profile, doctor, login2] = await Promise.all([
      who.roles.includes("caregiver") ? caregiverPatients(c.env.DB, who.user.id) : Promise.resolve([]),
      patient ? c.env.DB.prepare("SELECT age_years, sex FROM patient_profiles WHERE app_user_id = ?").bind(who.user.id).first() : null,
      patient ? selectedDoctor(c.env.DB, who.user.id) : null,
      c.env.DB.prepare("SELECT COALESCE(username, '') AS username FROM app_users WHERE id = ?").bind(who.user.id).first()
    ]);
    return reply(200, {
      user: { ...person(who.user), username: login2?.username ?? "" },
      roles: who.roles,
      people: [
        ...patient ? [{ id: who.user.id, display_name: who.user.display_name, relation: "self" }] : [],
        ...cared.filter((p) => p.id !== who.user.id).map((p) => ({ id: p.id, display_name: p.display_name, relation: "caregiver" }))
      ],
      profile: { age_years: profile?.age_years || null, sex: profile?.sex || null },
      doctor: doctor ? { display_name: doctor.display_name, specialty: doctor.specialty, hospital: doctor.hospital } : null
    });
  });
  app2.get(`${API}/overview`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const db = c.env.DB;
    const latest = await db.batch(TYPES.map((type) => readings(db, about.id, { type }, 1)));
    const last = await db.prepare("SELECT server_received_at AS at FROM events WHERE owner_user_id = ? ORDER BY server_received_at DESC LIMIT 1").bind(about.id).first();
    return reply(200, {
      server_time: nowNano(),
      last_received_at: last?.at ?? null,
      latest: latest.flatMap((result) => result.results.map(record))
    });
  });
  app2.get(`${API}/records`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const f = range(c);
    if ("error" in f) return reply(400, f);
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? "20") || 20));
    const [at, device, event] = (c.req.query("cursor") ?? "||").split("|");
    if (at && !parseRFC3339(at)) return reply(400, { error: "cursor is invalid" });
    const before = at ? [at, device ?? "", event ?? ""] : void 0;
    const rows = await readings(c.env.DB, about.id, { ...f, before }, limit + 1).all();
    const page = rows.results.slice(0, limit);
    const end = page.at(-1);
    return reply(200, {
      records: page.map(record),
      next_cursor: rows.results.length > limit && end ? `${end.at}|${end.device_id}|${end.event_id}` : null
    });
  });
  app2.get(`${API}/trends`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const f = range(c);
    if ("error" in f) return reply(400, f);
    if (f.type === "") return reply(400, { error: "type is required" });
    const rows = await readings(c.env.DB, about.id, f, 301).all();
    const point = /* @__PURE__ */ __name((row) => ({ ...record(row), assessment: void 0 }), "point");
    return reply(200, { points: rows.results.slice(0, 300).reverse().map(point), truncated: rows.results.length > 300 });
  });
  app2.get(`${API}/export.csv`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const f = range(c);
    if ("error" in f) return reply(400, f);
    const found = (await readings(c.env.DB, about.id, f, EXPORT_LIMIT + 1).all()).results;
    const rows = found.slice(0, EXPORT_LIMIT);
    const name = found.length > EXPORT_LIMIT ? `health-records-newest-${EXPORT_LIMIT}-only.csv` : "health-records.csv";
    await auditStatement(c.env.DB, { kind: "client", id: who.user.id }, "record.export", "user", String(about.id), about.id, `rows=${rows.length}`).run();
    let out = csvLine(["measured_at_utc", "received_at_utc", "type", "values_json", "unit", "sensor_model", "collector_id"]);
    for (const row of rows) {
      out += csvLine([row.wall_time_utc ?? "", row.server_received_at, row.measurement_type, row.values_json, row.unit, row.sensor_model, row.device_id].map(csvCell));
    }
    return new Response(out, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
    });
  });
  app2.get(`${API}/medications`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const since = c.req.query("since") ?? "";
    const from = since === "" ? new Date(Date.now() - 24 * 60 * 60 * 1e3) : parseRFC3339(since);
    if (!from) return reply(400, { error: "since must be RFC3339" });
    const [list, reminders, intakes] = await Promise.all([
      listPrescriptions(c.env.DB, "p.patient_user_id = ?", about.id),
      c.env.DB.prepare("SELECT id, prescription_id, time_local, time_zone FROM medication_reminders WHERE patient_user_id = ? ORDER BY time_local").bind(about.id).all(),
      c.env.DB.prepare(
        `SELECT id, prescription_id, scheduled_time, taken_at, confirmed_by_role, status, note FROM prescription_intakes
         WHERE patient_user_id = ? AND scheduled_time >= ? ORDER BY scheduled_time DESC LIMIT 200`
      ).bind(about.id, formatRFC3339(from)).all()
    ]);
    return reply(200, {
      medications: list.map((row) => ({
        id: row.id,
        name: row.medication_name,
        dosage: row.dosage,
        frequency: row.frequency,
        duration_days: row.duration_days,
        instructions: row.instructions,
        status: row.status === "active" && courseEnd(row) <= Date.now() ? "ended" : row.status,
        ends_at: new Date(courseEnd(row)).toISOString(),
        doctor_name: row.doctor_name,
        created_at: row.created_at,
        reminders: reminders.results.filter((r) => r.prescription_id === row.id).map((r) => ({ id: r.id, time: r.time_local, zone: r.time_zone }))
      })),
      intakes: intakes.results
    });
  });
  app2.post(`${API}/medications/:rx/intakes`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const target = await rx(c, who);
    if (target instanceof Response) return target;
    const body = await deps.readJSON(c.req.raw);
    if (!body.ok) return reply(400, { error: "invalid JSON" });
    const status = body.value.status;
    if (status !== "taken" && status !== "skipped") return reply(400, { error: "status must be taken or skipped" });
    const at = parseRFC3339(String(body.value.scheduled_time ?? ""));
    if (!at || at.getTime() < Date.now() - 48 * 36e5 || at.getTime() > Date.now() + 24 * 36e5) return reply(400, { error: "scheduled_time is out of range" });
    if (at.getTime() > target.end) return reply(409, { error: "course has ended" });
    const note = String(body.value.note ?? "").trim().slice(0, 200);
    const saved = await recordIntake(c.env.DB, target.id, who.user.id, target.subject.role, formatRFC3339(at), status, note);
    if (saved.error) return reply(saved.error === "missing" ? 404 : 403, { error: "intake was not saved" });
    return reply(200, { intake: saved.intake });
  });
  app2.post(`${API}/medications/:rx/reminders`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const target = await rx(c, who);
    if (target instanceof Response) return target;
    const body = await deps.readJSON(c.req.raw);
    const time = body.ok ? String(body.value.time ?? "") : "";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return reply(400, { error: "time must be HH:MM" });
    const zone = body.ok ? String(body.value.zone ?? "") : "";
    if (!validZone(zone)) return reply(400, { error: "zone must be an IANA time zone" });
    if (target.end <= Date.now()) return reply(409, { error: "course has ended" });
    const made = await c.env.DB.prepare(
      `INSERT INTO medication_reminders(prescription_id, patient_user_id, time_local, time_zone, created_by_user_id, created_at)
       SELECT ?1, ?2, ?3, ?6, ?4, ?5 WHERE (SELECT COUNT(1) FROM medication_reminders WHERE prescription_id = ?1) < ${MAX_REMINDERS}
       ON CONFLICT(prescription_id, time_local) DO NOTHING`
    ).bind(target.id, target.subject.id, time, who.user.id, nowNano(), zone).run();
    const row = await c.env.DB.prepare("SELECT id, time_local AS time, time_zone AS zone FROM medication_reminders WHERE prescription_id = ? AND time_local = ?").bind(target.id, time).first();
    if (!row) return reply(409, { error: "too many reminder times" });
    return reply(Number(made.meta.changes ?? 0) === 1 ? 201 : 200, { reminder: row });
  });
  app2.delete(`${API}/reminders/:id`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const id = Number(c.req.param("id"));
    const row = await c.env.DB.prepare("SELECT patient_user_id FROM medication_reminders WHERE id = ?").bind(id).first();
    const about = row ? await subject(c, who, String(row.patient_user_id)) : null;
    if (!about || about instanceof Response) return reply(404, { error: "reminder not found" });
    await c.env.DB.prepare("DELETE FROM medication_reminders WHERE id = ?").bind(id).run();
    return reply(200, { status: "removed" });
  });
  app2.get(`${API}/devices`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const rows = await c.env.DB.prepare(
      `SELECT d.device_id, d.name, d.created_at,
         EXISTS (SELECT 1 FROM device_tokens t WHERE t.device_id = d.device_id AND t.revoked_at IS NULL) AS authorised,
         (SELECT MAX(e.server_received_at) FROM events e WHERE e.device_id = d.device_id AND e.owner_user_id = ?1) AS last_received_at
       FROM devices d WHERE d.owner_user_id = ?1 ORDER BY last_received_at IS NULL, last_received_at DESC, d.device_id`
    ).bind(about.id).all();
    const models = await c.env.DB.prepare(
      `SELECT device_id, sensor_model AS model, sensor_kind AS kind, MAX(server_received_at) AS last_received_at
       FROM (SELECT e.device_id, e.sensor_address, e.sensor_model, e.sensor_kind, e.server_received_at, ${TIME} AS at
             FROM events e WHERE e.owner_user_id = ? AND ${VITALS} ${NEWEST} LIMIT 2000)
       GROUP BY device_id, sensor_address, sensor_model, sensor_kind ORDER BY last_received_at DESC LIMIT 100`
    ).bind(about.id).all();
    return reply(200, {
      collectors: rows.results.map((row) => ({
        id: row.device_id,
        name: row.name,
        added_at: row.created_at,
        authorised: Number(row.authorised) === 1,
        last_received_at: row.last_received_at,
        sensors: models.results.filter((m) => m.device_id === row.device_id).map((m) => ({ model: m.model, kind: m.kind, last_received_at: m.last_received_at }))
      }))
    });
  });
  app2.post(`${API}/devices/:id/unbind`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    const done = await unbindOwn(c.env.DB, who.user.id, c.req.param("id"));
    return done === "ok" ? reply(200, { status: "unbound" }) : reply(404, { error: "device not found" });
  });
  app2.get(`${API}/caregivers`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    return reply(200, { caregivers: (await patientCaregivers(c.env.DB, who.user.id)).map(person) });
  });
  app2.post(`${API}/caregivers`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    const body = await deps.readJSON(c.req.raw);
    if (!body.ok) return reply(400, { error: "invalid JSON" });
    const account = String(body.value.account ?? "").trim();
    let email = account.toLowerCase();
    if (!account.includes("@")) {
      const row = await c.env.DB.prepare("SELECT email FROM app_users WHERE username = ? AND status = 'active'").bind(loginAccountName(account)).first();
      email = row?.email ?? "";
    }
    const care = email ? await linkCaregiver(c.env.DB, who.user.id, email) : null;
    if (!care) return reply(404, { error: "caregiver not found" });
    return reply(200, { caregiver: person(care) });
  });
  app2.delete(`${API}/caregivers/:id`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    const removed = await unlinkCaregiver(c.env.DB, who.user.id, Number(c.req.param("id")));
    return removed ? reply(200, { status: "removed" }) : reply(404, { error: "caregiver not found" });
  });
  app2.all(`${API}/*`, () => reply(404, { error: "not found" }));
  const redirectURI = /* @__PURE__ */ __name((request) => `${new URL(request.url).origin}/h5/google/callback`, "redirectURI");
  app2.get("/h5/google/start", async (c) => {
    const google = await readGoogle(c.env.DB);
    if (!google.google_login_enabled || google.google_web_client_id === "") return toLogin("google_off");
    const secret = randomToken();
    return redirect(await authorizeURL(google.google_web_client_id, redirectURI(c.req.raw), secret), [setCookie(c.req.raw, STATE_COOKIE, secret, "/h5/google", "Lax", 600)]);
  });
  app2.get("/h5/google/callback", async (c) => {
    const secret = cookie(c.req.raw, STATE_COOKIE);
    const spent = setCookie(c.req.raw, STATE_COOKIE, "", "/h5/google", "Lax", 0);
    if (!await stateMatches(secret, c.req.query("state") ?? "")) return toLogin("google", [spent]);
    const code = c.req.query("code") ?? "";
    if (code === "") return toLogin("google", [spent]);
    const google = await readGoogle(c.env.DB);
    if (!google.google_login_enabled) return toLogin("google_off", [spent]);
    const identity = await exchangeCode(google, redirectURI(c.req.raw), code, secret);
    if (!identity) return toLogin("google", [spent]);
    const user = await accountOf(c.env.DB, identity);
    if (typeof user === "string") return toLogin("google_unbound", [spent]);
    if (!allowedHere(user)) return toLogin("role", [spent]);
    const session = await openAppSession(c.env.DB, user.id, SESSION_TTL_MS);
    if (!session) return toLogin("google", [spent]);
    return redirect("/h5/home", [spent, sessionCookie(c.req.raw, session.token)]);
  });
}
__name(mountH5, "mountH5");
function toLogin(error, cookies = []) {
  return redirect(`/h5/login?error=${error}`, cookies);
}
__name(toLogin, "toLogin");
function redirect(location, cookies) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const item of cookies) headers.append("Set-Cookie", item);
  return new Response(null, { status: 302, headers });
}
__name(redirect, "redirect");
function isH5Page(method, pathname) {
  return (method === "GET" || method === "HEAD") && (pathname === "/h5" || pathname.startsWith("/h5/")) && !pathname.startsWith("/h5/google/");
}
__name(isH5Page, "isH5Page");
async function h5Page(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/h5") return redirect("/h5/", []);
  const wanted = /\.[a-z0-9]+$/i.test(url.pathname);
  const asset = env.ASSETS && !wanted ? await env.ASSETS.fetch(new Request("https://assets.local/h5/index.html")) : null;
  if (!asset || asset.status !== 200) return new Response("404 page not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(request.method === "HEAD" ? null : asset.body, { status: 200, headers: PAGE_HEADERS });
}
__name(h5Page, "h5Page");

// node_modules/hono/dist/http-exception.js
var HTTPException = class extends Error {
  static {
    __name(this, "HTTPException");
  }
  res;
  status;
  /**
  * Creates an instance of `HTTPException`.
  * @param status - HTTP status code for the exception. Defaults to 500.
  * @param options - Additional options for the exception.
  */
  constructor(status = 500, options) {
    super(options?.message, { cause: options?.cause });
    this.res = options?.res;
    this.status = status;
  }
  /**
  * Returns the response object associated with the exception.
  * If a response object is not provided, a new response is created with the error message and status code.
  * @returns The response object.
  */
  getResponse() {
    if (this.res) return new Response(this.res.body, {
      status: this.status,
      headers: this.res.headers
    });
    return new Response(this.message, { status: this.status });
  }
};

// node_modules/hono/dist/request/constants.js
var GET_MATCH_RESULT = /* @__PURE__ */ Symbol();

// node_modules/hono/dist/utils/buffer.js
var bufferToFormData = /* @__PURE__ */ __name((arrayBuffer, contentType) => {
  return new Response(arrayBuffer, { headers: { "Content-Type": contentType.replace(/^[^;]+/, (mediaType) => mediaType.toLowerCase()) } }).formData();
}, "bufferToFormData");

// node_modules/hono/dist/utils/body.js
var MAX_NESTED_OBJECTS = 1e4;
var isRawRequest = /* @__PURE__ */ __name((request) => "headers" in request, "isRawRequest");
var parseBody = /* @__PURE__ */ __name(async (request, options = /* @__PURE__ */ Object.create(null)) => {
  const { all = false, dot = false } = options;
  const mediaType = (isRawRequest(request) ? request.headers : request.raw.headers).get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (mediaType === "multipart/form-data" || mediaType === "application/x-www-form-urlencoded") return parseFormData(request, {
    all,
    dot
  });
  return {};
}, "parseBody");
async function parseFormData(request, options) {
  if (!isRawRequest(request) && request.bodyCache.formData) return convertFormDataToBodyData(await request.bodyCache.formData, options);
  const headers = isRawRequest(request) ? request.headers : request.raw.headers;
  const arrayBuffer = await request.arrayBuffer();
  const formDataPromise = bufferToFormData(arrayBuffer, headers.get("Content-Type") || "");
  if (!isRawRequest(request)) request.bodyCache.formData = formDataPromise;
  const formData = await formDataPromise;
  if (formData) return convertFormDataToBodyData(formData, options);
  return {};
}
__name(parseFormData, "parseFormData");
function convertFormDataToBodyData(formData, options) {
  const form = /* @__PURE__ */ Object.create(null);
  const nestingState = { count: 0 };
  formData.forEach((value, key) => {
    if (!(options.all || key.endsWith("[]"))) form[key] = value;
    else handleParsingAllValues(form, key, value);
  });
  if (options.dot) Object.entries(form).forEach(([key, value]) => {
    if (key.includes(".")) {
      handleParsingNestedValues(form, key, value, nestingState);
      delete form[key];
    }
  });
  return form;
}
__name(convertFormDataToBodyData, "convertFormDataToBodyData");
var handleParsingAllValues = /* @__PURE__ */ __name((form, key, value) => {
  if (form[key] !== void 0) {
    if (Array.isArray(form[key])) form[key].push(value);
    else form[key] = [form[key], value];
  } else if (!key.endsWith("[]")) form[key] = value;
  else form[key] = [value];
}, "handleParsingAllValues");
var handleParsingNestedValues = /* @__PURE__ */ __name((form, key, value, state) => {
  if (/(?:^|\.)(?:__proto__|constructor\.prototype)\./.test(key)) return;
  let nestedForm = form;
  const keys = key.split(".", 34);
  if (keys.length > 33) throwNestingLimitExceeded();
  keys.forEach((key2, index) => {
    if (index === keys.length - 1) nestedForm[key2] = value;
    else {
      if (!nestedForm[key2] || typeof nestedForm[key2] !== "object" || Array.isArray(nestedForm[key2]) || nestedForm[key2] instanceof File) {
        if (state.count++ >= MAX_NESTED_OBJECTS) throwNestingLimitExceeded();
        nestedForm[key2] = /* @__PURE__ */ Object.create(null);
      }
      nestedForm = nestedForm[key2];
    }
  });
}, "handleParsingNestedValues");
var throwNestingLimitExceeded = /* @__PURE__ */ __name(() => {
  throw new Error("Nesting limit exceeded");
}, "throwNestingLimitExceeded");

// node_modules/hono/dist/utils/url.js
var splitPath = /* @__PURE__ */ __name((path) => {
  const paths = path.split("/");
  if (paths[0] === "") paths.shift();
  return paths;
}, "splitPath");
var splitRoutingPath = /* @__PURE__ */ __name((routePath2) => {
  const { groups, path } = extractGroupsFromPath(routePath2);
  const paths = splitPath(path);
  return replaceGroupMarks(paths, groups);
}, "splitRoutingPath");
var extractGroupsFromPath = /* @__PURE__ */ __name((path) => {
  const groups = [];
  path = path.replace(/\{[^}]+\}/g, (match2, index) => {
    const mark = `@${index}`;
    groups.push([mark, match2]);
    return mark;
  });
  return {
    groups,
    path
  };
}, "extractGroupsFromPath");
var replaceGroupMarks = /* @__PURE__ */ __name((paths, groups) => {
  for (let i = groups.length - 1; i >= 0; i--) {
    const [mark] = groups[i];
    for (let j = paths.length - 1; j >= 0; j--) if (paths[j].includes(mark)) {
      paths[j] = paths[j].replace(mark, groups[i][1]);
      break;
    }
  }
  return paths;
}, "replaceGroupMarks");
var patternCache = {};
var getPattern = /* @__PURE__ */ __name((label, next) => {
  if (label === "*") return "*";
  const match2 = label.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
  if (match2) {
    const cacheKey = `${label}#${next}`;
    if (!patternCache[cacheKey]) {
      if (match2[2]) patternCache[cacheKey] = next === "" ? [
        cacheKey,
        match2[1],
        new RegExp(`^(?:${match2[2]})(?=/$)`)
      ] : next && next[0] !== ":" && next[0] !== "*" ? [
        cacheKey,
        match2[1],
        new RegExp(`^(?:${match2[2]})(?=/${next})`)
      ] : [
        label,
        match2[1],
        new RegExp(`^(?:${match2[2]})$`)
      ];
      else patternCache[cacheKey] = [
        label,
        match2[1],
        true
      ];
    }
    return patternCache[cacheKey];
  }
  return null;
}, "getPattern");
var tryDecode = /* @__PURE__ */ __name((str2, decoder) => {
  try {
    return decoder(str2);
  } catch {
    return str2.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match2) => {
      try {
        return decoder(match2);
      } catch {
        return match2;
      }
    });
  }
}, "tryDecode");
var decodeURIWithPreservedPercent = /* @__PURE__ */ __name((value) => decodeURI(value.includes("%25") ? value.replace(/%25/g, "%2525") : value), "decodeURIWithPreservedPercent");
var getPath = /* @__PURE__ */ __name((request) => {
  const url = request.url;
  const start = url.charCodeAt(0) === 47 ? 0 : url.indexOf("/", url.indexOf(":") + 4);
  let i = start;
  for (; i < url.length; i++) {
    const charCode = url.charCodeAt(i);
    if (charCode === 37) {
      const queryIndex = url.indexOf("?", i);
      const hashIndex = url.indexOf("#", i);
      const end = queryIndex === -1 ? hashIndex === -1 ? void 0 : hashIndex : hashIndex === -1 ? queryIndex : Math.min(queryIndex, hashIndex);
      const path = url.slice(start, end);
      const decoded = tryDecode(path, decodeURIWithPreservedPercent);
      if (/%(?![0-9A-Fa-f]{2})/.test(path)) {
        const rewritten = new URL("http://localhost");
        rewritten.pathname = decoded.replace(/[\\\t\n\r]/g, encodeURIComponent);
        if (tryDecode(rewritten.pathname, decodeURIWithPreservedPercent) !== decoded) return tryDecode(path.replace(/%(?![0-9A-Fa-f]{2})/g, "%25"), decodeURIWithPreservedPercent);
      }
      return decoded;
    } else if (charCode === 63 || charCode === 35) break;
  }
  return url.slice(start, i);
}, "getPath");
var getPathNoStrict = /* @__PURE__ */ __name((request) => {
  const result = getPath(request);
  return result.length > 1 && result.at(-1) === "/" ? result.slice(0, -1) : result;
}, "getPathNoStrict");
var mergePath = /* @__PURE__ */ __name((base, sub, ...rest) => {
  if (rest.length) sub = mergePath(sub, ...rest);
  return `${base?.[0] === "/" ? "" : "/"}${base}${sub === "/" ? "" : `${base?.at(-1) === "/" ? "" : "/"}${sub?.[0] === "/" ? sub.slice(1) : sub}`}`;
}, "mergePath");
var checkOptionalParameter = /* @__PURE__ */ __name((path) => {
  if (path.charCodeAt(path.length - 1) !== 63 || !path.includes(":")) return null;
  const segments = path.split("/");
  const results = [];
  let basePath = "";
  segments.forEach((segment) => {
    if (segment !== "" && !/\:/.test(segment)) basePath += "/" + segment;
    else if (/\:/.test(segment)) {
      if (segment.charCodeAt(segment.length - 1) === 63) {
        if (results.length === 0 && basePath === "") results.push("/");
        else results.push(basePath);
        const optionalSegment = segment.slice(0, -1);
        basePath += "/" + optionalSegment;
        results.push(basePath);
      } else basePath += "/" + segment;
    }
  });
  return results.filter((v, i, a) => a.indexOf(v) === i);
}, "checkOptionalParameter");
var tryDecodeURIComponent = /* @__PURE__ */ __name((str2) => str2.indexOf("%") !== -1 ? tryDecode(str2, decodeURIComponent_) : str2, "tryDecodeURIComponent");
var _decodeURI = /* @__PURE__ */ __name((value) => {
  if (value.indexOf("+") !== -1) value = value.replace(/\+/g, " ");
  return tryDecodeURIComponent(value);
}, "_decodeURI");
var _getQueryParam = /* @__PURE__ */ __name((url, key, multiple) => {
  const hashIndex = url.indexOf("#", 8);
  if (hashIndex !== -1) url = url.slice(0, hashIndex);
  let encoded;
  if (!multiple && key && !/[%+&=]/.test(key)) {
    const queryIndex = url.indexOf("?", 8);
    let keyIndex2 = queryIndex;
    if (keyIndex2 === -1) return;
    if (!url.startsWith(key, keyIndex2 + 1)) keyIndex2 = url.indexOf(`&${key}`, keyIndex2 + 1);
    while (keyIndex2 !== -1) {
      const trailingKeyCode = url.charCodeAt(keyIndex2 + key.length + 1);
      if (trailingKeyCode === 61 || trailingKeyCode === 38 || isNaN(trailingKeyCode)) {
        if (keyIndex2 > queryIndex && /(?:^|&)[^=&]*[%+]/.test(url.slice(queryIndex + 1, keyIndex2))) break;
        if (trailingKeyCode === 61) {
          const valueIndex = keyIndex2 + key.length + 2;
          const endIndex = url.indexOf("&", valueIndex);
          return _decodeURI(url.slice(valueIndex, endIndex === -1 ? void 0 : endIndex));
        }
        return "";
      }
      keyIndex2 = url.indexOf(`&${key}`, keyIndex2 + 1);
    }
    encoded = /[%+]/.test(url);
    if (!encoded) return;
  }
  const results = /* @__PURE__ */ Object.create(null);
  encoded ??= /[%+]/.test(url);
  let keyIndex = url.indexOf("?", 8);
  while (keyIndex !== -1) {
    const nextKeyIndex = url.indexOf("&", keyIndex + 1);
    let valueIndex = url.indexOf("=", keyIndex);
    if (valueIndex > nextKeyIndex && nextKeyIndex !== -1) valueIndex = -1;
    let name = url.slice(keyIndex + 1, valueIndex === -1 ? nextKeyIndex === -1 ? void 0 : nextKeyIndex : valueIndex);
    if (encoded) name = _decodeURI(name);
    keyIndex = nextKeyIndex;
    if (name === "") continue;
    let value;
    if (valueIndex === -1) value = "";
    else {
      value = url.slice(valueIndex + 1, nextKeyIndex === -1 ? void 0 : nextKeyIndex);
      if (encoded) value = _decodeURI(value);
    }
    if (multiple) {
      if (!(results[name] && Array.isArray(results[name]))) results[name] = [];
      results[name].push(value);
    } else results[name] ??= value;
  }
  return key ? results[key] : results;
}, "_getQueryParam");
var getQueryParam = _getQueryParam;
var getQueryParams = /* @__PURE__ */ __name((url, key) => {
  return _getQueryParam(url, key, true);
}, "getQueryParams");
var decodeURIComponent_ = decodeURIComponent;

// node_modules/hono/dist/request.js
var HonoRequest = class {
  static {
    __name(this, "HonoRequest");
  }
  /**
  * `.raw` can get the raw Request object.
  *
  * @see {@link https://hono.dev/docs/api/request#raw}
  *
  * @example
  * ```ts
  * // For Cloudflare Workers
  * app.post('/', async (c) => {
  *   const metadata = c.req.raw.cf?.hostMetadata?
  *   ...
  * })
  * ```
  */
  raw;
  #validatedData;
  #matchResult;
  routeIndex = 0;
  /**
  * `.path` can get the pathname of the request.
  *
  * @see {@link https://hono.dev/docs/api/request#path}
  *
  * @example
  * ```ts
  * app.get('/about/me', (c) => {
  *   const pathname = c.req.path // `/about/me`
  * })
  * ```
  */
  path;
  bodyCache = {};
  constructor(request, path = "/", matchResult = [[]]) {
    this.raw = request;
    this.path = path;
    this.#matchResult = matchResult;
  }
  param(key) {
    return key ? this.#getDecodedParam(key) : this.#getAllDecodedParams();
  }
  #getDecodedParam(key) {
    const paramKey = this.#matchResult[0][this.routeIndex]?.[1][key];
    const param = this.#getParamValue(paramKey);
    return param && tryDecodeURIComponent(param);
  }
  #getAllDecodedParams() {
    const decoded = {};
    const keys = Object.keys(this.#matchResult[0][this.routeIndex]?.[1] ?? {});
    for (const key of keys) {
      const value = this.#getParamValue(this.#matchResult[0][this.routeIndex][1][key]);
      if (value !== void 0) decoded[key] = tryDecodeURIComponent(value);
    }
    return decoded;
  }
  #getParamValue(paramKey) {
    return this.#matchResult[1] ? this.#matchResult[1][paramKey] : paramKey;
  }
  query(key) {
    return getQueryParam(this.url, key);
  }
  queries(key) {
    return getQueryParams(this.url, key);
  }
  header(name) {
    if (name) return this.raw.headers.get(name) ?? void 0;
    const headerData = /* @__PURE__ */ Object.create(null);
    this.raw.headers.forEach((value, key) => {
      headerData[key] = value;
    });
    return headerData;
  }
  async parseBody(options) {
    return parseBody(this, options);
  }
  #cachedBody = /* @__PURE__ */ __name((key) => {
    const { bodyCache, raw: raw2 } = this;
    const cachedBody = bodyCache[key];
    if (cachedBody) return cachedBody;
    for (const anyCachedKey in bodyCache) return bodyCache[anyCachedKey].then((body) => {
      if (anyCachedKey === "json") body = JSON.stringify(body);
      const contentType = anyCachedKey === "formData" ? void 0 : raw2.headers.get("content-type");
      return new Response(body, { headers: contentType ? { "Content-Type": contentType } : void 0 })[key]();
    });
    return bodyCache[key] = raw2[key]();
  }, "#cachedBody");
  /**
  * `.json()` can parse Request body of type `application/json`
  *
  * @see {@link https://hono.dev/docs/api/request#json}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.json()
  * })
  * ```
  */
  json() {
    return this.#cachedBody("text").then((text2) => JSON.parse(text2));
  }
  /**
  * `.text()` can parse Request body of type `text/plain`
  *
  * @see {@link https://hono.dev/docs/api/request#text}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.text()
  * })
  * ```
  */
  text() {
    return this.#cachedBody("text");
  }
  /**
  * `.arrayBuffer()` parse Request body as an `ArrayBuffer`
  *
  * @see {@link https://hono.dev/docs/api/request#arraybuffer}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.arrayBuffer()
  * })
  * ```
  */
  arrayBuffer() {
    return this.#cachedBody("arrayBuffer");
  }
  /**
  * `.bytes()` parses the request body as a `Uint8Array`.
  *
  * @see {@link https://hono.dev/docs/api/request#bytes}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.bytes()
  * })
  * ```
  */
  bytes() {
    return this.#cachedBody("arrayBuffer").then((buffer) => new Uint8Array(buffer));
  }
  /**
  * Parses the request body as a `Blob`.
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.blob();
  * });
  * ```
  * @see https://hono.dev/docs/api/request#blob
  */
  blob() {
    return this.#cachedBody("blob");
  }
  /**
  * Parses the request body as `FormData`.
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.formData();
  * });
  * ```
  * @see https://hono.dev/docs/api/request#formdata
  */
  formData() {
    return this.#cachedBody("formData");
  }
  /**
  * Adds validated data to the request.
  *
  * @param target - The target of the validation.
  * @param data - The validated data to add.
  */
  addValidatedData(target, data) {
    (this.#validatedData ??= {})[target] = data;
  }
  valid(target) {
    return this.#validatedData?.[target];
  }
  /**
  * `.url` can get the request url strings.
  *
  * @see {@link https://hono.dev/docs/api/request#url}
  *
  * @example
  * ```ts
  * app.get('/about/me', (c) => {
  *   const url = c.req.url // `http://localhost:8787/about/me`
  *   ...
  * })
  * ```
  */
  get url() {
    return this.raw.url;
  }
  /**
  * `.method` can get the method name of the request.
  *
  * @see {@link https://hono.dev/docs/api/request#method}
  *
  * @example
  * ```ts
  * app.get('/about/me', (c) => {
  *   const method = c.req.method // `GET`
  * })
  * ```
  */
  get method() {
    return this.raw.method;
  }
  get [GET_MATCH_RESULT]() {
    return this.#matchResult;
  }
  /**
  * `.matchedRoutes` can return a matched route in the handler
  *
  * @deprecated
  *
  * Use matchedRoutes helper defined in "hono/route" instead.
  *
  * @see {@link https://hono.dev/docs/api/request#matchedroutes}
  *
  * @example
  * ```ts
  * app.use('*', async function logger(c, next) {
  *   await next()
  *   c.req.matchedRoutes.forEach(({ handler, method, path }, i) => {
  *     const name = handler.name || (handler.length < 2 ? '[handler]' : '[middleware]')
  *     console.log(
  *       method,
  *       ' ',
  *       path,
  *       ' '.repeat(Math.max(10 - path.length, 0)),
  *       name,
  *       i === c.req.routeIndex ? '<- respond from here' : ''
  *     )
  *   })
  * })
  * ```
  */
  get matchedRoutes() {
    return this.#matchResult[0].map(([[, route]]) => route);
  }
  /**
  * `.routePath` can retrieve the path registered within the handler
  *
  * @deprecated
  *
  * Use routePath helper defined in "hono/route" instead.
  *
  * @see {@link https://hono.dev/docs/api/request#routepath}
  *
  * @example
  * ```ts
  * app.get('/posts/:id', (c) => {
  *   return c.json({ path: c.req.routePath })
  * })
  * ```
  */
  get routePath() {
    return this.#matchResult[0].map(([[, route]]) => route)[this.routeIndex].path;
  }
};

// node_modules/hono/dist/utils/html.js
var HtmlEscapedCallbackPhase = {
  Stringify: 1,
  BeforeStream: 2,
  Stream: 3
};
var raw = /* @__PURE__ */ __name((value, callbacks) => {
  const escapedString = new String(value);
  escapedString.isEscaped = true;
  escapedString.callbacks = callbacks;
  return escapedString;
}, "raw");
var resolveCallback = /* @__PURE__ */ __name(async (str2, phase, preserveCallbacks, context, buffer) => {
  if (typeof str2 === "object" && !(str2 instanceof String)) {
    if (!(str2 instanceof Promise)) str2 = str2.toString();
    if (str2 instanceof Promise) str2 = await str2;
  }
  const callbacks = str2.callbacks;
  if (!callbacks?.length) return Promise.resolve(str2);
  if (buffer) buffer[0] += str2;
  else buffer = [str2];
  const resStr = Promise.all(callbacks.map((c) => c({
    phase,
    buffer,
    context
  }))).then((res) => Promise.all(res.filter(Boolean).map((str3) => resolveCallback(str3, phase, false, context, buffer))).then(() => buffer[0]));
  if (preserveCallbacks) return raw(await resStr, callbacks);
  else return resStr;
}, "resolveCallback");

// node_modules/hono/dist/context.js
var TEXT_PLAIN = "text/plain; charset=UTF-8";
var setDefaultContentType = /* @__PURE__ */ __name((contentType, headers) => {
  return {
    "Content-Type": contentType,
    ...headers
  };
}, "setDefaultContentType");
var createResponseInstance = /* @__PURE__ */ __name((body, init) => new Response(body, init), "createResponseInstance");
var Context = class {
  static {
    __name(this, "Context");
  }
  #rawRequest;
  #req;
  /**
  * `.env` can get bindings (environment variables, secrets, KV namespaces, D1 database, R2 bucket etc.) in Cloudflare Workers.
  *
  * @see {@link https://hono.dev/docs/api/context#env}
  *
  * @example
  * ```ts
  * // Environment object for Cloudflare Workers
  * app.get('*', async c => {
  *   const counter = c.env.COUNTER
  * })
  * ```
  */
  env = {};
  #var;
  finalized = false;
  /**
  * `.error` can get the error object from the middleware if the Handler throws an error.
  *
  * @see {@link https://hono.dev/docs/api/context#error}
  *
  * @example
  * ```ts
  * app.use('*', async (c, next) => {
  *   await next()
  *   if (c.error) {
  *     // do something...
  *   }
  * })
  * ```
  */
  error;
  #status;
  #executionCtx;
  #res;
  #layout;
  #renderer;
  #notFoundHandler;
  #preparedHeaders;
  #matchResult;
  #path;
  /**
  * Creates an instance of the Context class.
  *
  * @param req - The Request object.
  * @param options - Optional configuration options for the context.
  */
  constructor(req, options) {
    this.#rawRequest = req;
    if (options) {
      this.#executionCtx = options.executionCtx;
      this.env = options.env;
      this.#notFoundHandler = options.notFoundHandler;
      this.#path = options.path;
      this.#matchResult = options.matchResult;
    }
  }
  /**
  * `.req` is the instance of {@link HonoRequest}.
  */
  get req() {
    this.#req ??= new HonoRequest(this.#rawRequest, this.#path, this.#matchResult);
    return this.#req;
  }
  /**
  * @see {@link https://hono.dev/docs/api/context#event}
  * The FetchEvent associated with the current request.
  *
  * @throws Will throw an error if the context does not have a FetchEvent.
  */
  get event() {
    if (this.#executionCtx && "respondWith" in this.#executionCtx) return this.#executionCtx;
    else throw Error("This context has no FetchEvent");
  }
  /**
  * @see {@link https://hono.dev/docs/api/context#executionctx}
  * The ExecutionContext associated with the current request.
  *
  * @throws Will throw an error if the context does not have an ExecutionContext.
  */
  get executionCtx() {
    if (this.#executionCtx) return this.#executionCtx;
    else throw Error("This context has no ExecutionContext");
  }
  /**
  * @see {@link https://hono.dev/docs/api/context#res}
  * The Response object for the current request.
  */
  get res() {
    return this.#res ||= createResponseInstance(null, { headers: this.#preparedHeaders ??= new Headers() });
  }
  /**
  * Sets the Response object for the current request.
  *
  * @param _res - The Response object to set.
  */
  set res(_res) {
    if (this.#res && _res) {
      _res = createResponseInstance(_res.body, _res);
      for (const [k, v] of this.#res.headers.entries()) {
        if (k === "content-type") continue;
        if (k === "set-cookie") {
          const cookies = this.#res.headers.getSetCookie();
          _res.headers.delete("set-cookie");
          for (const cookie2 of cookies) _res.headers.append("set-cookie", cookie2);
        } else _res.headers.set(k, v);
      }
    }
    this.#res = _res;
    this.finalized = true;
  }
  /**
  * `.render()` can create a response within a layout.
  *
  * @see {@link https://hono.dev/docs/api/context#render-setrenderer}
  *
  * @example
  * ```ts
  * app.get('/', (c) => {
  *   return c.render('Hello!')
  * })
  * ```
  */
  render = /* @__PURE__ */ __name((...args) => {
    this.#renderer ??= (content) => this.html(content);
    return this.#renderer(...args);
  }, "render");
  /**
  * Sets the layout for the response.
  *
  * @param layout - The layout to set.
  * @returns The layout function.
  */
  setLayout = /* @__PURE__ */ __name((layout) => this.#layout = layout, "setLayout");
  /**
  * Gets the current layout for the response.
  *
  * @returns The current layout function.
  */
  getLayout = /* @__PURE__ */ __name(() => this.#layout, "getLayout");
  /**
  * `.setRenderer()` can set the layout in the custom middleware.
  *
  * @see {@link https://hono.dev/docs/api/context#render-setrenderer}
  *
  * @example
  * ```tsx
  * app.use('*', async (c, next) => {
  *   c.setRenderer((content) => {
  *     return c.html(
  *       <html>
  *         <body>
  *           <p>{content}</p>
  *         </body>
  *       </html>
  *     )
  *   })
  *   await next()
  * })
  * ```
  */
  setRenderer = /* @__PURE__ */ __name((renderer) => {
    this.#renderer = renderer;
  }, "setRenderer");
  /**
  * `.header()` can set headers.
  *
  * @see {@link https://hono.dev/docs/api/context#header}
  *
  * @example
  * ```ts
  * app.get('/welcome', (c) => {
  *   // Set headers
  *   c.header('X-Message', 'Hello!')
  *   c.header('Content-Type', 'text/plain')
  *
  *   // Append multiple headers using the append option (e.g. Vary)
  *   c.header('Vary', 'Accept-Encoding', { append: true })
  *   c.header('Vary', 'User-Agent', { append: true })
  *
  *   return c.body('Thank you for coming')
  * })
  * ```
  */
  header = /* @__PURE__ */ __name((name, value, options) => {
    if (this.finalized && !this.#res.bodyUsed) this.#res = createResponseInstance(this.#res.body, this.#res);
    const headers = this.#res ? this.#res.headers : this.#preparedHeaders ??= new Headers();
    if (value === void 0) headers.delete(name);
    else if (options?.append) headers.append(name, value);
    else headers.set(name, value);
  }, "header");
  status = /* @__PURE__ */ __name((status) => {
    this.#status = status;
  }, "status");
  /**
  * `.set()` can set the value specified by the key.
  *
  * @see {@link https://hono.dev/docs/api/context#set-get}
  *
  * @example
  * ```ts
  * app.use('*', async (c, next) => {
  *   c.set('message', 'Hono is hot!!')
  *   await next()
  * })
  * ```
  */
  set = /* @__PURE__ */ __name((key, value) => {
    this.#var ??= /* @__PURE__ */ new Map();
    this.#var.set(key, value);
  }, "set");
  /**
  * `.get()` can use the value specified by the key.
  *
  * @see {@link https://hono.dev/docs/api/context#set-get}
  *
  * @example
  * ```ts
  * app.get('/', (c) => {
  *   const message = c.get('message')
  *   return c.text(`The message is "${message}"`)
  * })
  * ```
  */
  get = /* @__PURE__ */ __name((key) => {
    return this.#var ? this.#var.get(key) : void 0;
  }, "get");
  /**
  * `.var` can access the value of a variable.
  *
  * @see {@link https://hono.dev/docs/api/context#var}
  *
  * @example
  * ```ts
  * const result = c.var.client.oneMethod()
  * ```
  */
  get var() {
    if (!this.#var) return {};
    return Object.fromEntries(this.#var);
  }
  #newResponse(data, arg, headers) {
    let responseHeaders = this.#res ? new Headers(this.#res.headers) : this.#preparedHeaders;
    if (typeof arg === "object" && arg.headers) {
      responseHeaders ??= new Headers();
      for (const [key, value] of new Headers(arg.headers)) if (key === "set-cookie") responseHeaders.append(key, value);
      else responseHeaders.set(key, value);
    }
    if (headers) {
      if (!responseHeaders) {
        let count = 0;
        for (const k in headers) if (++count > 1 || typeof headers[k] !== "string") {
          responseHeaders = new Headers();
          break;
        }
      }
      if (responseHeaders) for (const k in headers) {
        const v = headers[k];
        if (typeof v === "string") responseHeaders.set(k, v);
        else {
          responseHeaders.delete(k);
          for (const v2 of v) responseHeaders.append(k, v2);
        }
      }
    }
    const status = typeof arg === "number" ? arg : arg?.status ?? this.#status;
    return createResponseInstance(data, {
      status,
      headers: responseHeaders ?? headers
    });
  }
  newResponse = /* @__PURE__ */ __name((...args) => this.#newResponse(...args), "newResponse");
  /**
  * `.body()` can return the HTTP response.
  * You can set headers with `.header()` and set HTTP status code with `.status`.
  * This can also be set in `.text()`, `.json()` and so on.
  *
  * @see {@link https://hono.dev/docs/api/context#body}
  *
  * @example
  * ```ts
  * app.get('/welcome', (c) => {
  *   // Set headers
  *   c.header('X-Message', 'Hello!')
  *   c.header('Content-Type', 'text/plain')
  *   // Set HTTP status code
  *   c.status(201)
  *
  *   // Return the response body
  *   return c.body('Thank you for coming')
  * })
  * ```
  */
  body = /* @__PURE__ */ __name((data, arg, headers) => this.#newResponse(data, arg, headers), "body");
  /**
  * `.text()` can render text as `Content-Type:text/plain`.
  *
  * @see {@link https://hono.dev/docs/api/context#text}
  *
  * @example
  * ```ts
  * app.get('/say', (c) => {
  *   return c.text('Hello!')
  * })
  * ```
  */
  text = /* @__PURE__ */ __name((text2, arg, headers) => {
    return !this.#preparedHeaders && !this.#status && !arg && !headers && !this.finalized ? new Response(text2) : this.#newResponse(text2, arg, setDefaultContentType(TEXT_PLAIN, headers));
  }, "text");
  /**
  * `.json()` can render JSON as `Content-Type:application/json`.
  *
  * @see {@link https://hono.dev/docs/api/context#json}
  *
  * @example
  * ```ts
  * app.get('/api', (c) => {
  *   return c.json({ message: 'Hello!' })
  * })
  * ```
  */
  json = /* @__PURE__ */ __name((object, arg, headers) => {
    return this.#newResponse(JSON.stringify(object), arg, setDefaultContentType("application/json", headers));
  }, "json");
  html = /* @__PURE__ */ __name((html, arg, headers) => {
    const res = /* @__PURE__ */ __name((html2) => this.#newResponse(html2, arg, setDefaultContentType("text/html; charset=UTF-8", headers)), "res");
    return typeof html === "object" ? resolveCallback(html, HtmlEscapedCallbackPhase.Stringify, false, {}).then(res) : res(html);
  }, "html");
  /**
  * `.redirect()` can Redirect, default status code is 302.
  *
  * @see {@link https://hono.dev/docs/api/context#redirect}
  *
  * @example
  * ```ts
  * app.get('/redirect', (c) => {
  *   return c.redirect('/')
  * })
  * app.get('/redirect-permanently', (c) => {
  *   return c.redirect('/', 301)
  * })
  * ```
  */
  redirect = /* @__PURE__ */ __name((location, status) => {
    const locationString = String(location);
    this.header("Location", !/[^\x00-\xFF]/.test(locationString) ? locationString : encodeURI(locationString));
    return this.newResponse(null, status ?? 302);
  }, "redirect");
  /**
  * `.notFound()` can return the Not Found Response.
  *
  * @see {@link https://hono.dev/docs/api/context#notfound}
  *
  * @example
  * ```ts
  * app.get('/notfound', (c) => {
  *   return c.notFound()
  * })
  * ```
  */
  notFound = /* @__PURE__ */ __name(() => {
    this.#notFoundHandler ??= () => createResponseInstance();
    return this.#notFoundHandler(this);
  }, "notFound");
};

// node_modules/hono/dist/compose.js
var compose = /* @__PURE__ */ __name((middleware, onError, onNotFound) => {
  return (context, next) => {
    let index = -1;
    return dispatch(0);
    async function dispatch(i) {
      if (i <= index) throw new Error("next() called multiple times");
      index = i;
      let res;
      let isError = false;
      let handler;
      if (middleware[i]) {
        handler = middleware[i][0][0];
        context.req.routeIndex = i;
      } else handler = i === middleware.length && next || void 0;
      if (handler) try {
        res = await handler(context, () => dispatch(i + 1));
      } catch (err) {
        if (err instanceof Error && onError) {
          context.error = err;
          res = await onError(err, context);
          isError = true;
        } else throw err;
      }
      else if (context.finalized === false && onNotFound) res = await onNotFound(context);
      if (res && (context.finalized === false || isError)) context.res = res;
      return context;
    }
    __name(dispatch, "dispatch");
  };
}, "compose");

// node_modules/hono/dist/helper/route/index.js
var matchedRoutes = /* @__PURE__ */ __name((c) => c.req[GET_MATCH_RESULT][0].map(([[, route]]) => route), "matchedRoutes");
var routePath = /* @__PURE__ */ __name((c, index) => matchedRoutes(c).at(index ?? c.req.routeIndex)?.path ?? "", "routePath");

// node_modules/hono/dist/router.js
var METHODS = [
  "get",
  "post",
  "put",
  "delete",
  "options",
  "patch",
  "query"
];
var MESSAGE_MATCHER_IS_ALREADY_BUILT = "Can not add a route since the matcher is already built.";
var UnsupportedPathError = class extends Error {
  static {
    __name(this, "UnsupportedPathError");
  }
};

// node_modules/hono/dist/utils/constants.js
var COMPOSED_HANDLER = "__COMPOSED_HANDLER";

// node_modules/hono/dist/utils/mount.js
var countTrailingSlashes = /* @__PURE__ */ __name((path) => {
  let index = path.length;
  while (index > 0 && path.charCodeAt(index - 1) === 47) index--;
  return path.length - index;
}, "countTrailingSlashes");
var getPathPrefixLength = /* @__PURE__ */ __name((c, pathPrefix, routePath2) => {
  if (!/[:*]/.test(pathPrefix)) return pathPrefix.length;
  const path = c.req.path;
  const matchResult = c.req[GET_MATCH_RESULT];
  const paramNames = /* @__PURE__ */ new Set();
  let length = 0;
  for (const part of splitRoutingPath(pathPrefix)) {
    if (part[0] === ":" && part.endsWith("}?")) throw new Error(`mount(): Optional regular expression parameters are not supported in "${routePath2}".`);
    const pattern = getPattern(part);
    if (pattern && pattern !== "*") {
      const name = pattern[1];
      if (paramNames.has(name)) throw new Error(`mount(): Duplicate path parameter "${name}" in "${routePath2}".`);
      paramNames.add(name);
    }
    if (pattern && pattern !== "*" && pattern[2] !== true) {
      const value = matchResult.length === 2 ? matchResult[1][matchResult[0][c.req.routeIndex][1][pattern[1]]] : matchResult[0][c.req.routeIndex][1][pattern[1]];
      length += value.length + 1;
    } else if (pattern || part.endsWith("*")) {
      const end = path.indexOf("/", length + 1);
      length = end === -1 ? path.length : end;
    } else length += part.length + 1;
  }
  return length;
}, "getPathPrefixLength");
var createMountedRequest = /* @__PURE__ */ __name((c, pathPrefix, routePath2) => {
  if (/[^/]\*$/.test(routePath2)) throw new Error(`mount(): Wildcard must follow "/" in "${routePath2}".`);
  const prefixLength = getPathPrefixLength(c, pathPrefix, routePath2);
  const path = c.req.path.slice(prefixLength) || "/";
  if (prefixLength > c.req.path.length || path[0] !== "/" || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) throw new HTTPException(400, { message: "Invalid mounted path" });
  const rawUrl = c.req.raw.url;
  if (/^[^/?#]*\/\/[^/?#\\]*[?#\\]/.test(rawUrl)) throw new HTTPException(400, { message: "Invalid mounted path" });
  const rawPathEnd = rawUrl.search(/[?#]/);
  const rawTrailingSlashes = countTrailingSlashes(rawPathEnd === -1 ? rawUrl : rawUrl.slice(0, rawPathEnd));
  if (rawTrailingSlashes > 1 && countTrailingSlashes(c.req.path) === rawTrailingSlashes - 1) throw new HTTPException(400, { message: "Invalid mounted path" });
  const url = new URL(rawUrl);
  url.pathname = path.replace(/[\\\t\n\r]/g, encodeURIComponent);
  if (path.includes("%")) {
    let decoded;
    try {
      decoded = decodeURI(path);
    } catch {
    }
    if (decoded === void 0) {
      if (tryDecode(url.pathname, (value) => decodeURI(value.replace(/%25/g, "%2525"))) !== path) throw new HTTPException(400, { message: "Invalid mounted path" });
    }
  }
  return new Request(url, c.req.raw);
}, "createMountedRequest");

// node_modules/hono/dist/hono-base.js
var notFoundHandler = /* @__PURE__ */ __name((c) => {
  return c.text("404 Not Found", 404);
}, "notFoundHandler");
var errorHandler = /* @__PURE__ */ __name((err, c) => {
  if ("getResponse" in err) {
    const res = err.getResponse();
    return c.newResponse(res.body, res);
  }
  console.error(err);
  return c.text("Internal Server Error", 500);
}, "errorHandler");
var Hono = class Hono2 {
  static {
    __name(this, "Hono");
  }
  get;
  post;
  put;
  delete;
  options;
  patch;
  query;
  all;
  on;
  use;
  router;
  getPath;
  _basePath = "/";
  #path = "/";
  routes = [];
  constructor(options = {}) {
    [...METHODS, "all"].forEach((method) => {
      this[method] = (args1, ...args) => {
        const methodName = method.toUpperCase();
        if (typeof args1 === "string") this.#path = args1;
        else this.#addRoute(methodName, this.#path, args1);
        args.forEach((handler) => {
          this.#addRoute(methodName, this.#path, handler);
        });
        return this;
      };
    });
    this.on = (method, path, ...handlers) => {
      for (const p of [path].flat()) {
        this.#path = p;
        for (const m of [method].flat()) {
          const methodName = m.toUpperCase();
          for (const handler of handlers) this.#addRoute(methodName, this.#path, handler);
        }
      }
      return this;
    };
    this.use = (arg1, ...handlers) => {
      if (typeof arg1 === "string") this.#path = arg1;
      else {
        this.#path = "*";
        handlers.unshift(arg1);
      }
      handlers.forEach((handler) => {
        this.#addRoute("ALL", this.#path, handler);
      });
      return this;
    };
    const { strict, ...optionsWithoutStrict } = options;
    Object.assign(this, optionsWithoutStrict);
    this.getPath = strict ?? true ? options.getPath ?? getPath : getPathNoStrict;
  }
  #clone() {
    const clone = new Hono2({
      router: this.router,
      getPath: this.getPath
    });
    clone.errorHandler = this.errorHandler;
    clone.#notFoundHandler = this.#notFoundHandler;
    clone.routes = this.routes;
    return clone;
  }
  #notFoundHandler = notFoundHandler;
  errorHandler = errorHandler;
  /**
  * `.route()` allows grouping other Hono instance in routes.
  *
  * @see {@link https://hono.dev/docs/api/routing#grouping}
  *
  * @param {string} path - base Path
  * @param {Hono} app - other Hono instance
  * @returns {Hono} routed Hono instance
  *
  * @example
  * ```ts
  * const app = new Hono()
  * const app2 = new Hono()
  *
  * app2.get("/user", (c) => c.text("user"))
  * app.route("/api", app2) // GET /api/user
  * ```
  */
  route(path, app2) {
    const subApp = this.basePath(path);
    app2.routes.map((r) => {
      let handler;
      if (app2.errorHandler === errorHandler) handler = r.handler;
      else {
        handler = /* @__PURE__ */ __name(async (c, next) => (await compose([], app2.errorHandler)(c, () => r.handler(c, next))).res, "handler");
        handler[COMPOSED_HANDLER] = r.handler;
      }
      subApp.#addRoute(r.method, r.path, handler, r.basePath);
    });
    return this;
  }
  /**
  * `.basePath()` allows base paths to be specified.
  *
  * @see {@link https://hono.dev/docs/api/routing#base-path}
  *
  * @param {string} path - base Path
  * @returns {Hono} changed Hono instance
  *
  * @example
  * ```ts
  * const api = new Hono().basePath('/api')
  * ```
  */
  basePath(path) {
    const subApp = this.#clone();
    subApp._basePath = mergePath(this._basePath, path);
    return subApp;
  }
  /**
  * `.onError()` handles an error and returns a customized Response.
  *
  * @see {@link https://hono.dev/docs/api/hono#error-handling}
  *
  * @param {ErrorHandler} handler - request Handler for error
  * @returns {Hono} changed Hono instance
  *
  * @example
  * ```ts
  * app.onError((err, c) => {
  *   console.error(`${err}`)
  *   return c.text('Custom Error Message', 500)
  * })
  * ```
  */
  onError = /* @__PURE__ */ __name((handler) => {
    this.errorHandler = handler;
    return this;
  }, "onError");
  /**
  * `.notFound()` allows you to customize a Not Found Response.
  *
  * @see {@link https://hono.dev/docs/api/hono#not-found}
  *
  * @param {NotFoundHandler} handler - request handler for not-found
  * @returns {Hono} changed Hono instance
  *
  * @example
  * ```ts
  * app.notFound((c) => {
  *   return c.text('Custom 404 Message', 404)
  * })
  * ```
  */
  notFound = /* @__PURE__ */ __name((handler) => {
    this.#notFoundHandler = handler;
    return this;
  }, "notFound");
  /**
  * `.mount()` allows you to mount applications built with other frameworks into your Hono application.
  *
  * @deprecated Use `mount()` from `hono/mount` instead. `.mount()` will be removed in v5.
  *
  * @see {@link https://hono.dev/docs/api/hono#mount}
  *
  * @param {string} path - base Path
  * @param {Function} applicationHandler - other Request Handler
  * @param {MountOptions} [options] - options of `.mount()`
  * @returns {Hono} mounted Hono instance
  * @throws {Error} If automatic request rewriting encounters duplicate path parameter names or an optional regular expression parameter.
  * @throws {HTTPException} With status 400 if automatic request rewriting cannot safely preserve the routed path.
  *
  * @example
  * ```ts
  * import { Router as IttyRouter } from 'itty-router'
  * import { Hono } from 'hono'
  * // Create itty-router application
  * const ittyRouter = IttyRouter()
  * // GET /itty-router/hello
  * ittyRouter.get('/hello', () => new Response('Hello from itty-router'))
  *
  * const app = new Hono()
  * app.mount('/itty-router', ittyRouter.handle)
  * ```
  *
  * @example
  * ```ts
  * const app = new Hono()
  * // Send the request to another application without modification.
  * app.mount('/app', anotherApp, {
  *   replaceRequest: (req) => req,
  * })
  * ```
  */
  mount(path, applicationHandler, options) {
    let replaceRequest;
    let optionHandler;
    if (options) {
      if (typeof options === "function") optionHandler = options;
      else {
        optionHandler = options.optionHandler;
        if (options.replaceRequest === false) replaceRequest = /* @__PURE__ */ __name((request) => request, "replaceRequest");
        else replaceRequest = options.replaceRequest;
      }
    }
    const getOptions = optionHandler ? (c) => {
      const options2 = optionHandler(c);
      return Array.isArray(options2) ? options2 : [options2];
    } : (c) => {
      let executionContext = void 0;
      try {
        executionContext = c.executionCtx;
      } catch {
      }
      return [c.env, executionContext];
    };
    const defaultReplaceRequest = /* @__PURE__ */ __name((c) => {
      const mountedRoutePath = routePath(c);
      return createMountedRequest(c, mountedRoutePath.replace(/\/?\*$/, ""), mountedRoutePath);
    }, "defaultReplaceRequest");
    const handler = /* @__PURE__ */ __name(async (c, next) => {
      const res = await applicationHandler(replaceRequest ? replaceRequest(c.req.raw) : defaultReplaceRequest(c), ...getOptions(c));
      if (res) return res;
      await next();
    }, "handler");
    this.#addRoute("ALL", /(?:^|\/)\*$/.test(path) ? path : mergePath(path, "*"), handler);
    return this;
  }
  #addRoute(method, path, handler, baseRoutePath) {
    path = mergePath(this._basePath, path);
    const r = {
      basePath: baseRoutePath !== void 0 ? mergePath(this._basePath, baseRoutePath) : this._basePath,
      path,
      method,
      handler
    };
    this.router.add(method, path, [handler, r]);
    this.routes.push(r);
  }
  #handleError(err, c) {
    if (err instanceof Error) return this.errorHandler(err, c);
    throw err;
  }
  #dispatch(request, executionCtx, env, method) {
    if (method === "HEAD") return (async () => {
      const res = await this.#dispatch(request, executionCtx, env, "GET");
      const headRes = new Response(null, res);
      res.body?.cancel().catch(() => {
      });
      return headRes;
    })();
    const path = this.getPath(request, { env });
    const matchResult = this.router.match(method, path);
    const c = new Context(request, {
      path,
      matchResult,
      env,
      executionCtx,
      notFoundHandler: this.#notFoundHandler
    });
    if (matchResult[0].length === 1) {
      let res;
      try {
        res = matchResult[0][0][0][0](c, async () => {
          c.res = await this.#notFoundHandler(c);
        });
      } catch (err) {
        return this.#handleError(err, c);
      }
      return res instanceof Promise ? res.then((resolved) => resolved || (c.finalized ? c.res : this.#notFoundHandler(c))).catch((err) => this.#handleError(err, c)) : res ?? this.#notFoundHandler(c);
    }
    const composed = compose(matchResult[0], this.errorHandler, this.#notFoundHandler);
    return (async () => {
      try {
        const context = await composed(c);
        if (!context.finalized) throw new Error("Context is not finalized. Did you forget to return a Response object or `await next()`?");
        return context.res;
      } catch (err) {
        return this.#handleError(err, c);
      }
    })();
  }
  /**
  * `.fetch()` will be entry point of your app.
  *
  * @see {@link https://hono.dev/docs/api/hono#fetch}
  *
  * @param {Request} request - request Object of request
  * @param {Env} env - env Object
  * @param {ExecutionContext} executionCtx - context of execution
  * @returns {Response | Promise<Response>} response of request
  *
  */
  fetch = /* @__PURE__ */ __name((request, ...rest) => {
    return this.#dispatch(request, rest[1], rest[0], request.method);
  }, "fetch");
  /**
  * `.request()` is a useful method for testing.
  * You can pass a URL or pathname to send a GET request.
  * app will return a Response object.
  * ```ts
  * test('GET /hello is ok', async () => {
  *   const res = await app.request('/hello')
  *   expect(res.status).toBe(200)
  * })
  * ```
  * @see https://hono.dev/docs/api/hono#request
  */
  request = /* @__PURE__ */ __name((input, requestInit, Env, executionCtx) => {
    if (input instanceof Request) return this.fetch(requestInit ? new Request(input, requestInit) : input, Env, executionCtx);
    input = input.toString();
    return this.fetch(new Request(/^https?:\/\//.test(input) ? input : `http://localhost${mergePath("/", input)}`, requestInit), Env, executionCtx);
  }, "request");
  /**
  * `.fire()` automatically adds a global fetch event listener.
  * This can be useful for environments that adhere to the Service Worker API, such as non-ES module Cloudflare Workers.
  * @deprecated
  * Use `fire` from `hono/service-worker` instead.
  * ```ts
  * import { Hono } from 'hono'
  * import { fire } from 'hono/service-worker'
  *
  * const app = new Hono()
  * // ...
  * fire(app)
  * ```
  * @see https://hono.dev/docs/api/hono#fire
  * @see https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
  * @see https://developers.cloudflare.com/workers/reference/migrate-to-module-workers/
  */
  fire = /* @__PURE__ */ __name(() => {
    addEventListener("fetch", (event) => {
      event.respondWith(this.#dispatch(event.request, event, void 0, event.request.method));
    });
  }, "fire");
};

// node_modules/hono/dist/router/utils.js
var createNullObject = /* @__PURE__ */ __name(() => /* @__PURE__ */ Object.create(null), "createNullObject");

// node_modules/hono/dist/router/reg-exp-router/matcher.js
var emptyParam = [];
function match(method, path) {
  const matchers = this.buildAllMatchers();
  const match2 = /* @__PURE__ */ __name(((method2, path2) => {
    const matcher = matchers[method2] || matchers["ALL"];
    const staticMatch = matcher[2][path2];
    if (staticMatch) return staticMatch;
    const match3 = path2.match(matcher[0]);
    if (!match3) return [[], emptyParam];
    const index = match3.indexOf("", 1);
    return [matcher[1][index], match3];
  }), "match");
  this.match = match2;
  return match2(method, path);
}
__name(match, "match");

// node_modules/hono/dist/router/reg-exp-router/node.js
var LABEL_REG_EXP_STR = "[^/]+";
var ONLY_WILDCARD_REG_EXP_STR = "[^]*";
var TAIL_WILDCARD_REG_EXP_STR = "(?:|/[^]*)";
var PATH_ERROR = /* @__PURE__ */ Symbol();
var regExpMetaChars = /* @__PURE__ */ new Set(".\\+*[^]$()");
function compareKey(a, b) {
  if (a.length === 1) return b.length === 1 ? a < b ? -1 : 1 : -1;
  if (b.length === 1) return 1;
  if (a === "[^]*" || a === "(?:|/[^]*)") return b === "[^]*" ? -1 : 1;
  else if (b === "[^]*" || b === "(?:|/[^]*)") return -1;
  if (a === "[^/]+") return 1;
  else if (b === "[^/]+") return -1;
  return a.length === b.length ? a < b ? -1 : 1 : b.length - a.length;
}
__name(compareKey, "compareKey");
var Node = class Node2 {
  static {
    __name(this, "Node");
  }
  #index;
  #varIndex;
  #children = createNullObject();
  insert(tokens, index, paramMap, context, keys) {
    let node = this;
    for (let i = 0, len = tokens.length; i < len; i++) {
      const token2 = tokens[i];
      const pattern = token2.length === 1 ? token2 === "*" ? i === len - 1 ? [
        "",
        "",
        ONLY_WILDCARD_REG_EXP_STR
      ] : [
        "",
        "",
        LABEL_REG_EXP_STR
      ] : null : token2 === "/*" ? [
        "",
        "",
        TAIL_WILDCARD_REG_EXP_STR
      ] : token2.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
      let nextNode;
      if (pattern) {
        const name = pattern[1];
        let regexpStr = pattern[2] || "[^/]+";
        if (name && pattern[2]) {
          if (new RegExp(regexpStr).test("")) throw PATH_ERROR;
          regexpStr = regexpStr.replace(/^\((?!\?:)(?=[^)]+\)$)/, "(?:");
          if (/\((?!\?:)/.test(regexpStr)) throw PATH_ERROR;
          if (regexpStr.length === 1 && regExpMetaChars.has(regexpStr)) throw PATH_ERROR;
        }
        keys.push(regexpStr);
        nextNode = node.#children[regexpStr];
        if (!nextNode) {
          if (regexpStr !== "[^]*" && regexpStr !== "(?:|/[^]*)") {
            for (const k in node.#children) if ((regexpStr.length > 1 || k.length > 1) && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
          }
          nextNode = node.#children[regexpStr] = new Node2();
        }
        if (name !== "") {
          nextNode.#varIndex ??= context.varIndex++;
          paramMap.push([name, nextNode.#varIndex]);
        }
      } else {
        keys.push(token2);
        nextNode = node.#children[token2];
        if (!nextNode) {
          for (const k in node.#children) if (k.length > 1 && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
          nextNode = node.#children[token2] = new Node2();
        }
      }
      node = nextNode;
    }
    if (node.#index !== void 0) throw PATH_ERROR;
    node.#index = index;
  }
  buildRegExpStr() {
    const strList = Object.keys(this.#children).sort(compareKey).map((k) => {
      const c = this.#children[k];
      const childStr = c.buildRegExpStr();
      return childStr === "" ? "" : (typeof c.#varIndex === "number" ? `(${k})@${c.#varIndex}` : regExpMetaChars.has(k) ? `\\${k}` : k) + childStr;
    }).filter(Boolean);
    if (typeof this.#index === "number" && this.#index !== -1) strList.unshift(`#${this.#index}`);
    if (strList.length === 0) return "";
    if (strList.length === 1) return strList[0];
    return "(?:" + strList.join("|") + ")";
  }
};

// node_modules/hono/dist/router/reg-exp-router/trie.js
var Trie = class {
  static {
    __name(this, "Trie");
  }
  #context = { varIndex: 0 };
  #root = new Node();
  #index = 0;
  paths = createNullObject();
  insert(path, isStatic) {
    const keys = [];
    if (isStatic) {
      this.#root.insert(path.split(""), -1, [], this.#context, keys);
      this.paths[path] = [
        -1,
        [],
        keys
      ];
      return;
    }
    const paramAssoc = [];
    const groups = [];
    let markedPath = path;
    for (let i = 0; ; ) {
      let replaced = false;
      markedPath = markedPath.replace(/\{(?:\{[\d,]+\}|[^}])+\}/g, (m) => {
        const mark = `@\\${i}`;
        groups[i] = [mark, m];
        i++;
        replaced = true;
        return mark;
      });
      if (!replaced) break;
    }
    const tokens = markedPath.match(/(?::[^\/]+)|(?:\/\*$)|./gs) || [];
    for (let i = groups.length - 1; i >= 0; i--) {
      const [mark] = groups[i];
      for (let j = tokens.length - 1; j >= 0; j--) if (tokens[j].indexOf(mark) !== -1) {
        tokens[j] = tokens[j].replace(mark, groups[i][1]);
        break;
      }
    }
    this.#root.insert(tokens, this.#index, paramAssoc, this.#context, keys);
    this.paths[path] = [
      this.#index++,
      paramAssoc,
      keys
    ];
  }
  buildRegExp() {
    let regexp = this.#root.buildRegExpStr();
    if (regexp === "") return [
      /^$/,
      [],
      []
    ];
    let captureIndex = 0;
    const indexReplacementMap = [];
    const paramReplacementMap = [];
    regexp = regexp.replace(/#(\d+)|@(\d+)|\.\*\$/g, (_, handlerIndex, paramIndex) => {
      if (handlerIndex !== void 0) {
        indexReplacementMap[++captureIndex] = Number(handlerIndex);
        return "$()";
      }
      if (paramIndex !== void 0) {
        paramReplacementMap[Number(paramIndex)] = ++captureIndex;
        return "";
      }
      return "";
    });
    return [
      new RegExp(`^${regexp}`),
      indexReplacementMap,
      paramReplacementMap
    ];
  }
};

// node_modules/hono/dist/router/reg-exp-router/router.js
function endsWithWildcard(keys) {
  const tail = keys[keys.length - 1];
  return tail === "[^]*" || tail === "(?:|/[^]*)";
}
__name(endsWithWildcard, "endsWithWildcard");
function covers(wildcard, target) {
  const last = wildcard.length - 1;
  for (let i = 0; i < last; i++) if (wildcard[i] !== target[i]) return false;
  return wildcard[last] === "[^]*" || target.length === last || target[last] === "/";
}
__name(covers, "covers");
var RegExpRouter = class {
  static {
    __name(this, "RegExpRouter");
  }
  name = "RegExpRouter";
  #handlers;
  #tries;
  constructor() {
    this.#handlers = { ["ALL"]: [] };
    this.#tries = { ["ALL"]: new Trie() };
  }
  #insertPath(method, path) {
    try {
      this.#tries[method].insert(path, !/\*|\/:/.test(path));
    } catch (e) {
      throw e === PATH_ERROR ? new UnsupportedPathError(path) : e;
    }
  }
  add(method, path, handler) {
    const handlers = this.#handlers;
    if (!handlers) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
    const tries = this.#tries;
    if (!handlers[method]) {
      tries[method] = new Trie();
      handlers[method] = [...handlers["ALL"]];
      for (const p in tries["ALL"].paths) this.#insertPath(method, p);
    }
    if (path === "/*") path = "*";
    const methods = method === "ALL" ? Object.keys(handlers) : [method];
    const paths = checkOptionalParameter(path) || [path];
    for (const path2 of paths) for (const m of methods) {
      if (!tries[m].paths[path2]) this.#insertPath(m, path2);
      handlers[m].push([handler, path2]);
    }
  }
  match = match;
  buildAllMatchers() {
    const matchers = createNullObject();
    for (const method of Object.keys(this.#handlers)) matchers[method] = this.#buildMatcher(method);
    this.#handlers = this.#tries = void 0;
    return matchers;
  }
  #buildMatcher(method) {
    const handlers = this.#handlers[method];
    const trie = this.#tries[method];
    const staticMap = createNullObject();
    const handlerData = [];
    const [regexp, indexReplacementMap, paramReplacementMap] = trie.buildRegExp();
    const own = createNullObject();
    const entries = handlers.map(([h, p], i) => {
      (own[p] ??= []).push(i);
      return [h, trie.paths[p][1].reduceRight((map, [key, varIndex]) => {
        map[key] = paramReplacementMap[varIndex];
        return map;
      }, createNullObject())];
    });
    const wildcards = Object.keys(own).filter((p) => endsWithWildcard(trie.paths[p][2]));
    for (const path in trie.paths) {
      const [index, , keys] = trie.paths[path];
      const indexes = [...own[path]];
      for (const p of wildcards) if (p !== path && covers(trie.paths[p][2], keys)) indexes.push(...own[p]);
      const data = indexes.sort((a, b) => a - b).map((i) => entries[i]);
      if (index === -1) {
        const last = Math.max(-1, ...data.flatMap(([, map]) => Object.values(map)));
        staticMap[path] = [data, last === -1 ? emptyParam : path.match(regexp).slice(0, last + 1)];
      } else handlerData[index] = data;
    }
    return [
      regexp,
      indexReplacementMap.map((i) => handlerData[i]),
      staticMap
    ];
  }
};

// node_modules/hono/dist/router/smart-router/router.js
var SmartRouter = class {
  static {
    __name(this, "SmartRouter");
  }
  name = "SmartRouter";
  #routers = [];
  #routes = [];
  constructor(init) {
    this.#routers = init.routers;
  }
  add(method, path, handler) {
    if (!this.#routes) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
    this.#routes.push([
      method,
      path,
      handler
    ]);
  }
  match(method, path) {
    if (!this.#routes) throw new Error("Fatal error");
    const routers = this.#routers;
    const routes = this.#routes;
    const len = routers.length;
    let i = 0;
    let res;
    for (; i < len; i++) {
      const router = routers[i];
      try {
        for (let i2 = 0, len2 = routes.length; i2 < len2; i2++) router.add(...routes[i2]);
        res = router.match(method, path);
      } catch (e) {
        if (e instanceof UnsupportedPathError) continue;
        throw e;
      }
      this.match = router.match.bind(router);
      this.#routers = [router];
      this.#routes = void 0;
      break;
    }
    if (i === len) throw new Error("Fatal error");
    this.name = `SmartRouter + ${this.activeRouter.name}`;
    return res;
  }
  get activeRouter() {
    if (this.#routes || this.#routers.length !== 1) throw new Error("No active router has been determined yet.");
    return this.#routers[0];
  }
};

// node_modules/hono/dist/router/trie-router/node.js
var emptyParams = createNullObject();
var order = 0;
var Node3 = class Node4 {
  static {
    __name(this, "Node");
  }
  #methods = [];
  #children = createNullObject();
  #patterns = [];
  #pattern;
  #params = emptyParams;
  insert(method, path, handler) {
    let curNode = this;
    const parts = splitRoutingPath(path);
    const possibleKeys = /* @__PURE__ */ new Set();
    let i = 0;
    for (const p of parts) {
      const nextP = parts[++i];
      const pattern = getPattern(p, nextP) || (nextP === void 0 && p && p.indexOf("*") === p.length - 1 ? p : null);
      const isParam = Array.isArray(pattern);
      const key = isParam ? pattern[0] : pattern || p;
      const child = curNode.#children[key] ||= new Node4();
      if (pattern && !child.#pattern) {
        child.#pattern = pattern;
        curNode.#patterns.push(child);
      }
      curNode = child;
      if (isParam) possibleKeys.add(pattern[1]);
    }
    const methodMap = createNullObject();
    methodMap[method] = {
      handler,
      possibleKeys: [...possibleKeys],
      score: ++order
    };
    curNode.#methods.push(methodMap);
  }
  #pushHandlerSets(handlerSets, node, method, nodeParams, params) {
    for (let i = 0, len = node.#methods.length; i < len; i++) {
      const m = node.#methods[i];
      const handlerSet = m[method] || m["ALL"];
      if (handlerSet) {
        handlerSet.params = createNullObject();
        handlerSets.push(handlerSet);
        for (let i2 = 0, len2 = handlerSet.possibleKeys.length; i2 < len2; i2++) {
          const key = handlerSet.possibleKeys[i2];
          handlerSet.params[key] = params?.[key] && !i2 ? params[key] : nodeParams[key] ?? params?.[key];
        }
      }
    }
  }
  search(method, path) {
    const handlerSets = [];
    this.#params = emptyParams;
    let curNodes = [this];
    const parts = splitPath(path);
    const curNodesQueue = [];
    const len = parts.length;
    let partOffsets = null;
    for (let i = 0; i < len; i++) {
      const part = parts[i];
      const isLast = i === len - 1;
      const tempNodes = [];
      for (let j = 0, len2 = curNodes.length; j < len2; j++) {
        const node = curNodes[j];
        const nextNode = node.#children[part];
        if (nextNode) {
          nextNode.#params = node.#params;
          if (isLast) {
            if (nextNode.#children["*"]) this.#pushHandlerSets(handlerSets, nextNode.#children["*"], method, node.#params);
            this.#pushHandlerSets(handlerSets, nextNode, method, node.#params);
          } else tempNodes.push(nextNode);
        }
        for (const child of node.#patterns) {
          const pattern = child.#pattern;
          const params = node.#params === emptyParams ? {} : { ...node.#params };
          if (typeof pattern === "string") {
            if (pattern === "*" || part.startsWith(pattern.slice(0, -1))) {
              this.#pushHandlerSets(handlerSets, child, method, node.#params);
              if (pattern === "*" && part !== "") {
                child.#params = params;
                tempNodes.push(child);
              }
            }
            continue;
          }
          const [, name, matcher] = pattern;
          if (!part && matcher === true) continue;
          if (matcher !== true) {
            if (!partOffsets) {
              partOffsets = [];
              let offset = path[0] === "/" ? 1 : 0;
              for (let p = 0; p < len; p++) {
                partOffsets[p] = offset;
                offset += parts[p].length + 1;
              }
            }
            const restPathString = path.slice(partOffsets[i]);
            const m = matcher.exec(restPathString);
            if (m) {
              if (!Object.hasOwn(params, name)) params[name] = m[0];
              this.#pushHandlerSets(handlerSets, child, method, node.#params, params);
              if (m[0].length === restPathString.length && child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, node.#params, params);
              for (const _ in child.#children) {
                child.#params = params;
                const componentCount = m[0].match(/\//g)?.length ?? 0;
                (curNodesQueue[componentCount] ||= []).push(child);
                break;
              }
              continue;
            }
          }
          if (matcher === true || matcher.test(part)) {
            if (!Object.hasOwn(params, name)) params[name] = part;
            if (isLast) {
              this.#pushHandlerSets(handlerSets, child, method, params, node.#params);
              if (child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, params, node.#params);
            } else {
              child.#params = params;
              tempNodes.push(child);
            }
          }
        }
      }
      const shifted = curNodesQueue.shift();
      curNodes = shifted ? tempNodes.concat(shifted) : tempNodes;
    }
    if (handlerSets[1]) handlerSets.sort((a, b) => {
      return a.score - b.score;
    });
    return [handlerSets.map(({ handler, params }) => [handler, params])];
  }
};

// node_modules/hono/dist/router/trie-router/router.js
var TrieRouter = class {
  static {
    __name(this, "TrieRouter");
  }
  name = "TrieRouter";
  #node = new Node3();
  add(method, path, handler) {
    for (const result of checkOptionalParameter(path) || [path]) this.#node.insert(method, result, handler);
  }
  match(method, path) {
    return this.#node.search(method, path);
  }
};

// node_modules/hono/dist/hono.js
var Hono3 = class extends Hono {
  static {
    __name(this, "Hono");
  }
  /**
  * Creates an instance of the Hono class.
  *
  * @param options - Optional configuration options for the Hono instance.
  */
  constructor(options = {}) {
    super(options);
    this.router = options.router ?? new SmartRouter({ routers: [new RegExpRouter(), new TrieRouter()] });
  }
};

// src/account-admin.ts
var ALLOWED = /* @__PURE__ */ new Set(["admin", "caregiver", "patient", "doctor"]);
function cleanRoles(kind, roles) {
  const allowed = kind === "console" || kind === "client" ? ALLOWED : null;
  if (!allowed) return null;
  const out = [];
  for (const role of roles) {
    const value = role.trim();
    if (!value || out.includes(value)) continue;
    if (!allowed.has(value)) return null;
    out.push(value);
  }
  return out.length ? out : null;
}
__name(cleanRoles, "cleanRoles");
function primary(kind, roles) {
  const prefer = kind === "console" ? ["admin", "caregiver", "doctor", "patient"] : ["patient", "doctor", "caregiver", "admin"];
  return prefer.find((role) => roles.includes(role)) ?? roles[0];
}
__name(primary, "primary");
function mustLink(roles) {
  return roles.some((role) => role === "patient" || role === "doctor");
}
__name(mustLink, "mustLink");
function wantsLink(roles, email) {
  return mustLink(roles) || email !== "" && roles.includes("caregiver");
}
__name(wantsLink, "wantsLink");
async function searchManaged(db, email, role, kind, limit, offset) {
  const needle = email.trim().toLowerCase();
  const out = [];
  if (kind === "" || kind === "console") {
    const rows = await db.prepare(
      `SELECT id, username, COALESCE(email, '') AS email, role, created_at, COALESCE(status, 'active') AS status FROM users
         WHERE (? = '' OR instr(lower(COALESCE(email, '')), ?) > 0 OR instr(lower(username), ?) > 0)
           AND (? = '' OR role = ? OR id IN (SELECT account_id FROM account_roles WHERE account_kind = 'console' AND role = ?))
         ORDER BY id`
    ).bind(needle, needle, needle, role, role, role).all();
    for (const row of rows.results) {
      const roles = await roleNames(db, "console", row.id);
      out.push({
        kind: "console",
        id: row.id,
        username: row.username,
        email: row.email,
        display_name: row.username,
        role: row.role,
        roles: roles.length ? roles : [row.role],
        status: row.status || "active",
        created_at: row.created_at,
        last_login_at: null
      });
    }
  }
  if (kind === "" || kind === "client") {
    const users2 = await searchAppUsers(db, needle, role, 100, 0);
    for (const user of users2) out.push(clientAccount(user));
  }
  const page = out.slice(offset, offset + limit);
  await attachProfiles(db, page);
  return page;
}
__name(searchManaged, "searchManaged");
async function savePatientProfile(db, id, age, sex) {
  if (!Number.isInteger(age) || age < 0 || age > 130) return "age";
  if (!["", "female", "male", "unspecified"].includes(sex)) return "sex";
  await db.prepare(
    `INSERT INTO patient_profiles(app_user_id, age_years, sex) VALUES (?, ?, ?)
       ON CONFLICT(app_user_id) DO UPDATE SET age_years = excluded.age_years, sex = excluded.sex`
  ).bind(id, age, sex).run();
  return void 0;
}
__name(savePatientProfile, "savePatientProfile");
async function attachProfiles(db, accounts) {
  const ids = accounts.filter((item) => item.kind === "client").map((item) => item.id);
  if (!ids.length) return;
  const rows = await db.prepare(`SELECT app_user_id, age_years, sex FROM patient_profiles WHERE app_user_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
  const found = new Map(rows.results.map((row) => [row.app_user_id, row]));
  for (const account of accounts) {
    const row = found.get(account.id);
    if (!row || account.kind !== "client") continue;
    account.age_years = Number(row.age_years) || 0;
    account.sex = row.sex || "";
  }
}
__name(attachProfiles, "attachProfiles");
function validAccountUsername(value) {
  return /^[A-Za-z0-9._-]{1,80}$/.test(value);
}
__name(validAccountUsername, "validAccountUsername");
async function managedClientById(db, id) {
  const user = await appUserById(db, id);
  if (!user) return void 0;
  const account = clientAccount(user);
  await attachProfiles(db, [account]);
  return account;
}
__name(managedClientById, "managedClientById");
function clientAccount(user) {
  return {
    kind: "client",
    id: user.id,
    username: user.username || "",
    email: visibleEmail(user.email ?? ""),
    display_name: user.display_name,
    role: user.role,
    roles: user.roles?.length ? user.roles : [user.role],
    status: user.status,
    created_at: user.created_at,
    last_login_at: user.last_login_at
  };
}
__name(clientAccount, "clientAccount");
async function createManaged(db, kind, username, email, displayName2, roles, password) {
  const clean = cleanRoles(kind, roles);
  if (!clean) return { error: "rejected" };
  if (password.length < 6) return { error: "password" };
  username = username.trim();
  let bound = email.trim();
  if (bound) {
    const normalized = normalizeGoogleEmail(bound);
    if (!normalized.email) return { error: "email" };
    bound = normalized.email;
  }
  if (kind === "console") {
    if (!validAccountUsername(username)) return { error: "username" };
    if (mustLink(clean) && !bound) return { error: "email" };
    const createdAt2 = nowNano();
    const roleSQL2 = clean.map(() => "SELECT ? AS role").join(" UNION ALL ");
    try {
      const inserted = await db.batch([
        db.prepare("INSERT INTO users(username, password_hash, role, created_at, email, status) VALUES (?, ?, ?, ?, ?, 'active')").bind(username, await hashPassword(password), primary(kind, clean), createdAt2, bound || null),
        db.prepare(
          `INSERT INTO account_roles(account_kind, account_id, role)
             SELECT 'console', users.id, picked.role FROM users JOIN (${roleSQL2}) picked WHERE users.username = ?`
        ).bind(...clean, username)
      ]);
      const id = Number(inserted[0]?.meta?.last_row_id ?? 0);
      if (!id || Number(inserted[1]?.meta?.changes ?? 0) !== clean.length) return { error: "missing" };
      const linkError = await ensureConsoleLink(db, id, bound, displayName2 || username, password, clean);
      if (linkError) return { error: linkError };
      return {
        account: {
          kind: "console",
          id,
          username,
          email: bound,
          display_name: username,
          role: primary(kind, clean),
          roles: [...clean].sort(),
          status: "active",
          created_at: createdAt2,
          last_login_at: null
        }
      };
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return { error: "rejected" };
      throw err;
    }
  }
  if (kind !== "client") return { error: "missing" };
  if (!bound) return { error: "email" };
  if (username && !validAccountUsername(username)) return { error: "username" };
  const name = (displayName2.trim() || bound.split("@")[0]).slice(0, 80);
  const createdAt = nowNano();
  const roleSQL = clean.map(() => "SELECT ? AS role").join(" UNION ALL ");
  try {
    const inserted = await db.batch([
      db.prepare(`INSERT INTO app_users(email, username, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
          VALUES (?, ?, 'google_email', ?, ?, ?, 'active', ?, ?)`).bind(bound, username || null, name, primary(kind, clean), await hashPassword(password), createdAt, createdAt),
      db.prepare(
        `INSERT INTO account_roles(account_kind, account_id, role)
           SELECT 'client', app_users.id, picked.role FROM app_users JOIN (${roleSQL}) picked WHERE app_users.email = ?`
      ).bind(...clean, bound)
    ]);
    const id = Number(inserted[0]?.meta?.last_row_id ?? 0);
    if (!id || Number(inserted[1]?.meta?.changes ?? 0) !== clean.length) return { error: "missing" };
    return {
      account: {
        kind: "client",
        id,
        username,
        email: bound,
        display_name: name,
        role: primary(kind, clean),
        roles: [...clean].sort(),
        status: "active",
        created_at: createdAt,
        last_login_at: null
      }
    };
  } catch (err) {
    if (String(err).toLowerCase().includes("unique")) return { error: "rejected" };
    throw err;
  }
}
__name(createManaged, "createManaged");
async function updateManaged(db, kind, id, email, username, roles, password) {
  const clean = cleanRoles(kind, roles);
  if (!clean) return { error: "rejected" };
  if (password && password.length < 6) return { error: "password" };
  if (email !== void 0 && email.trim() !== "" && visibleEmail(email.trim()) === "") email = void 0;
  let bound = "";
  if (email !== void 0) {
    bound = email.trim();
    if (bound) {
      const normalized = normalizeGoogleEmail(bound);
      if (!normalized.email) return { error: "email" };
      bound = normalized.email;
    } else if (kind === "client") {
      email = void 0;
      bound = "";
    }
  }
  if (kind === "console") {
    const row = await db.prepare("SELECT id, role FROM users WHERE id = ?").bind(id).first();
    if (!row) return { error: "missing" };
    if (!clean.includes("admin")) {
      const others = await db.prepare("SELECT COUNT(1) AS n FROM account_roles WHERE account_kind = 'console' AND role = 'admin' AND account_id <> ?").bind(id).first();
      const self = await db.prepare("SELECT COUNT(1) AS n FROM account_roles WHERE account_kind = 'console' AND role = 'admin' AND account_id = ?").bind(id).first();
      if ((Number(self?.n ?? 0) > 0 || row.role === "admin") && Number(others?.n ?? 0) === 0) return { error: "rejected" };
    }
    const current = await db.prepare("SELECT username, COALESCE(email, '') AS email FROM users WHERE id = ?").bind(id).first();
    if (!current) return { error: "missing" };
    let nextUsername = current.username;
    if (username !== void 0) {
      nextUsername = username.trim();
      if (!validAccountUsername(nextUsername)) return { error: "username" };
      const taken = await usernameTaken(db, nextUsername, id, 0);
      if (taken) return { error: "rejected" };
      await db.prepare("UPDATE users SET username = ? WHERE id = ?").bind(nextUsername, id).run();
    }
    const effective = email !== void 0 ? bound : current.email;
    if (mustLink(clean) && !effective) return { error: "email" };
    if (bound) {
      const takenConsole = await db.prepare("SELECT id FROM users WHERE email = ? AND id <> ?").bind(bound, id).first();
      const takenClient = await db.prepare("SELECT id FROM app_users WHERE email = ? AND id NOT IN (SELECT app_user_id FROM account_links WHERE console_user_id = ?)").bind(bound, id).first();
      if (takenConsole || takenClient) return { error: "rejected" };
    }
    const next2 = primary(kind, clean);
    if (email !== void 0) {
      await db.prepare("UPDATE users SET email = ?, role = ? WHERE id = ?").bind(bound || null, next2, id).run();
    } else {
      await db.prepare("UPDATE users SET role = ? WHERE id = ?").bind(next2, id).run();
    }
    if (password) {
      await db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(await hashPassword(password), id).run();
      await endAccountSessions(db, "console", id);
    }
    await replaceRoles(db, kind, id, clean);
    const linkError = await ensureConsoleLink(db, id, effective, nextUsername, password, clean);
    if (linkError) return { error: linkError };
    const accounts = await searchManaged(db, "", "", "console", 100, 0);
    return { account: accounts.find((item) => item.id === id) };
  }
  const client = await db.prepare("SELECT id FROM app_users WHERE id = ?").bind(id).first();
  if (!client) return { error: "missing" };
  if (username !== void 0) {
    const nextUsername = username.trim();
    if (nextUsername && !validAccountUsername(nextUsername)) return { error: "username" };
    if (nextUsername && await usernameTaken(db, nextUsername, 0, id)) return { error: "rejected" };
    try {
      await db.prepare("UPDATE app_users SET username = ? WHERE id = ?").bind(nextUsername || null, id).run();
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return { error: "rejected" };
      throw err;
    }
  }
  const next = primary(kind, clean);
  const now = nowNano();
  if (email !== void 0) {
    try {
      await unlinkIfAddressChanges(db, id, bound);
      await db.prepare("UPDATE app_users SET email = ?, role = ?, updated_at = ? WHERE id = ?").bind(bound, next, now, id).run();
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return { error: "rejected" };
      throw err;
    }
  } else {
    await db.prepare("UPDATE app_users SET role = ?, updated_at = ? WHERE id = ?").bind(next, now, id).run();
  }
  if (password) {
    const hash = await hashPassword(password);
    await db.batch([
      db.prepare("UPDATE app_users SET password_hash = ? WHERE id = ?").bind(hash, id),
      db.prepare("UPDATE users SET password_hash = ? WHERE id = (SELECT console_user_id FROM account_links WHERE app_user_id = ?)").bind(hash, id)
    ]);
    await endAccountSessions(db, "client", id);
  }
  await replaceRoles(db, kind, id, clean);
  return { account: await managedClientById(db, id) };
}
__name(updateManaged, "updateManaged");
async function ensureConsoleLink(db, consoleID, email, displayName2, password, roles) {
  const link = await db.prepare("SELECT app_user_id AS id FROM account_links WHERE console_user_id = ?").bind(consoleID).first();
  if (!wantsLink(roles, email) && !link) return void 0;
  if (mustLink(roles) && !email) return "email";
  const next = ["patient", "doctor", "caregiver"].find((role) => roles.includes(role));
  if (!next) {
    if (!link) return void 0;
    await replaceRoles(db, "client", link.id, roles);
    return void 0;
  }
  if (!link) {
    const existing = password ? await hashPassword(password) : (await db.prepare("SELECT password_hash AS hash FROM users WHERE id = ?").bind(consoleID).first())?.hash;
    if (!existing) return "rejected";
    const name = (displayName2.trim() || email.split("@")[0]).slice(0, 80);
    const now2 = nowNano();
    const roleSQL = roles.map(() => "SELECT ? AS role").join(" UNION ALL ");
    try {
      const inserted = await db.batch([
        db.prepare(`INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
            VALUES (?, 'google_email', ?, ?, ?, 'active', ?, ?)`).bind(email, name, next, existing, now2, now2),
        db.prepare(
          `INSERT INTO account_roles(account_kind, account_id, role)
             SELECT 'client', app_users.id, picked.role FROM app_users JOIN (${roleSQL}) picked WHERE app_users.email = ?`
        ).bind(...roles, email),
        db.prepare("INSERT INTO account_links(console_user_id, app_user_id) SELECT ?, id FROM app_users WHERE email = ?").bind(consoleID, email)
      ]);
      if (Number(inserted[1]?.meta?.changes ?? 0) !== roles.length || Number(inserted[2]?.meta?.changes ?? 0) !== 1) return "rejected";
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return "rejected";
      throw err;
    }
    return void 0;
  }
  const now = nowNano();
  if (email) {
    try {
      await unlinkIfAddressChanges(db, link.id, email);
      await db.prepare("UPDATE app_users SET email = ?, role = ?, updated_at = ? WHERE id = ?").bind(email, next, now, link.id).run();
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return "rejected";
      throw err;
    }
  } else {
    await db.prepare("UPDATE app_users SET role = ?, updated_at = ? WHERE id = ?").bind(next, now, link.id).run();
  }
  if (password) {
    await db.prepare("UPDATE app_users SET password_hash = ? WHERE id = ?").bind(await hashPassword(password), link.id).run();
  }
  await replaceRoles(db, "client", link.id, roles);
  return void 0;
}
__name(ensureConsoleLink, "ensureConsoleLink");
async function usernameTaken(db, name, consoleID, clientID) {
  const staff = await db.prepare("SELECT id FROM users WHERE username = ? AND id <> ?").bind(name, consoleID).first();
  if (staff) return true;
  const app2 = await db.prepare("SELECT id FROM app_users WHERE username = ? AND id <> ?").bind(name, clientID).first();
  return Boolean(app2);
}
__name(usernameTaken, "usernameTaken");
async function replaceRoles(db, kind, id, roles) {
  await db.prepare("DELETE FROM account_roles WHERE account_kind = ? AND account_id = ?").bind(kind, id).run();
  for (const role of roles) {
    await db.prepare("INSERT INTO account_roles(account_kind, account_id, role) VALUES (?, ?, ?)").bind(kind, id, role).run();
  }
}
__name(replaceRoles, "replaceRoles");
async function setStatus(db, kind, id, status) {
  if (kind !== "console" && kind !== "client") return { error: "missing" };
  if (status !== "active" && status !== "disabled") return { error: "rejected" };
  if (kind === "client") {
    const link = await db.prepare("SELECT console_user_id AS id FROM account_links WHERE app_user_id = ?").bind(id).first();
    if (link) {
      const linked = await setStatus(db, "console", link.id, status);
      return linked.error ? linked : { account: await managedClientById(db, id) };
    }
    const updated2 = await db.prepare("UPDATE app_users SET status = ?, updated_at = ? WHERE id = ?").bind(status, nowNano(), id).run();
    if (Number(updated2.meta?.changes ?? 0) !== 1) return { error: "missing" };
    return { account: await managedClientById(db, id) };
  }
  const updated = await db.prepare(
    `UPDATE users SET status = ?1
       WHERE id = ?2
         AND (
           ?1 = 'active'
           OR (
             role <> 'admin'
             AND NOT EXISTS (
               SELECT 1 FROM account_roles
               WHERE account_kind = 'console' AND account_id = users.id AND role = 'admin'
             )
           )
           OR EXISTS (
             SELECT 1 FROM users other
             WHERE other.id <> users.id
               AND COALESCE(other.status, 'active') = 'active'
               AND (
                 other.role = 'admin'
                 OR EXISTS (
                   SELECT 1 FROM account_roles
                   WHERE account_kind = 'console' AND account_id = other.id AND role = 'admin'
                 )
               )
           )
         )`
  ).bind(status, id).run();
  if (Number(updated.meta?.changes ?? 0) === 1) {
    await db.prepare("UPDATE app_users SET status = ?, updated_at = ? WHERE id IN (SELECT app_user_id FROM account_links WHERE console_user_id = ?)").bind(status, nowNano(), id).run();
    const accounts = await searchManaged(db, "", "", "console", 100, 0);
    return { account: accounts.find((item) => item.id === id) };
  }
  const exists = await db.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
  return { error: exists ? "rejected" : "missing" };
}
__name(setStatus, "setStatus");
async function roleNames(db, kind, id) {
  const rows = await db.prepare("SELECT role FROM account_roles WHERE account_kind = ? AND account_id = ? ORDER BY role").bind(kind, id).all();
  return rows.results.map((row) => row.role);
}
__name(roleNames, "roleNames");

// src/admin-page.ts
var ADMIN_LOCALES = ["zh-CN", "zh-TW", "en", "es", "fr", "de", "ja", "ko", "pt", "ru", "ar", "hi", "fil"];
var ADMIN_HTML = `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Health Data Collection Console</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230E7C73'/%3E%3C/svg%3E">
  <style>
    :root {
      --brand: #0e7c73;
      --brand-dark: #0b5f59;
      --brand-soft: #e7f5f3;
      --ink: #12211e;
      --muted: #5d6d69;
      --line: #e4eeeb;
      --bg: #f3f7f6;
      --card: #ffffff;
      --sidebar: #0c1c1a;
      --side-text: #d7e6e2;
      --ok: #067647;
      --ok-bg: #e7f6ee;
      --wait: #b54708;
      --wait-bg: #fef4e6;
      --bad: #b42318;
      --bad-bg: #fdeceb;
      --shadow: 0 1px 2px rgba(16, 33, 30, 0.05), 0 10px 28px rgba(16, 33, 30, 0.05);
      --radius: 16px;
      --font: "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Noto Sans", "Noto Sans Arabic", "Noto Sans Devanagari", "Microsoft YaHei", sans-serif;
      --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { margin: 0; min-height: 100%; }
    body { font: 14px/1.5 var(--font); color: var(--ink); background: var(--bg); overflow-wrap: break-word; hyphens: auto; }
    :lang(zh-CN) { --font: "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", "Segoe UI", sans-serif; }
    :lang(zh-TW) { --font: "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", "Segoe UI", sans-serif; }
    :lang(ja) { --font: "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", "Meiryo", "Segoe UI", sans-serif; }
    :lang(ko) { --font: "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", "Segoe UI", sans-serif; word-break: keep-all; }
    :lang(hi), :lang(hi) body { --font: "Noto Sans Devanagari", "Nirmala UI", "Segoe UI", sans-serif; line-height: 1.7; }
    :lang(ar) { --font: "Noto Sans Arabic", "Segoe UI", Tahoma, sans-serif; }
    :lang(zh-CN), :lang(zh-TW), :lang(ja) { text-transform: none; letter-spacing: normal; }
    :lang(zh-CN) .login-brand strong, :lang(zh-TW) .login-brand strong, :lang(ja) .login-brand strong,
    :lang(zh-CN) .topbar h1, :lang(zh-TW) .topbar h1, :lang(ja) .topbar h1,
    :lang(zh-CN) .kpi .value, :lang(zh-TW) .kpi .value, :lang(ja) .kpi .value { letter-spacing: normal; text-transform: none; }
    button, input, select { font: inherit; color: inherit; }
    button { cursor: pointer; }
    h1, h2, p { margin: 0; }
    .mark { width: 36px; height: 36px; display: block; flex: none; }
    .ltr, bdi { direction: ltr; unicode-bidi: isolate; hyphens: none; }
    [dir="rtl"] .rtl-flip { transform: scaleX(-1); }
    .login-screen { min-height: 100vh; display: grid; place-items: center; padding: 24px; background: radial-gradient(900px 480px at 50% -10%, #d7f3ef 0%, var(--bg) 55%); }
    .login-card { width: min(420px, 100%); background: var(--card); border: 1px solid var(--line); border-radius: 24px; box-shadow: var(--shadow); padding: 32px 28px 28px; }
    .login-top { display: flex; justify-content: flex-end; margin-block: -12px 8px; margin-inline: 0 -8px; }
    .login-brand { display: flex; gap: 12px; align-items: center; margin-bottom: 22px; }
    .login-brand strong { display: block; font-size: 18px; letter-spacing: -0.02em; }
    .login-brand span { color: var(--muted); font-size: 13px; }
    .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; font-size: 13px; color: var(--muted); }
    .secret { position: relative; }
    .secret input { padding-inline-end: 7.5rem; }
    .eye, .gen { position: absolute; top: 1.7rem; border: 0; background: transparent; color: var(--brand-dark); cursor: pointer; font: inherit; }
    .eye { inset-inline-end: 0.4rem; }
    .gen { inset-inline-end: 3.2rem; }
    .field input, .field select, .toolbar select, .toolbar input, .lang { border: 1px solid var(--line); background: #fff; border-radius: 12px; padding: 10px 12px; outline: none; }
    .lang { padding: 6px 10px; font-size: 13px; }
    .field input:focus, .field select:focus, .toolbar select:focus, .lang:focus { border-color: var(--brand); box-shadow: 0 0 0 3px rgba(14, 124, 115, 0.15); }
    .primary, .ghost, .seg button { border-radius: 12px; border: 1px solid transparent; padding: 10px 16px; }
    .primary { background: var(--brand); color: white; width: 100%; min-width: 96px; font-weight: 600; }
    .primary:hover { background: var(--brand-dark); }
    .ghost { background: white; border-color: var(--line); color: var(--ink); min-width: 84px; }
    .login-error { display: none; margin-top: 12px; padding: 10px 12px; border-radius: 12px; background: var(--bad-bg); color: var(--bad); }
    .login-foot { margin-top: 16px; color: var(--muted); font-size: 12px; }
    a.login-foot { display: inline-block; color: var(--brand); font-weight: 650; }
    .shell { min-height: 100vh; display: flex; }
    .sidebar { min-width: 240px; width: clamp(240px, 20vw, 290px); flex: none; background: var(--sidebar); color: var(--side-text); display: flex; flex-direction: column; padding: 18px 12px; position: sticky; top: 0; height: 100vh; overflow-y: auto; }
    .side-brand { display: flex; gap: 10px; align-items: center; padding: 4px 8px 18px; color: white; }
    .side-brand strong { display: block; font-size: 15px; }
    .side-brand span { display: block; font-size: 12px; color: #9fb8b3; }
    .nav { display: flex; flex-direction: column; gap: 4px; }
    .nav button { display: flex; align-items: center; gap: 10px; width: 100%; text-align: start; background: transparent; color: var(--side-text); border: 0; border-radius: 10px; padding: 9px 10px; overflow-wrap: break-word; }
    .nav button svg { width: 18px; height: 18px; flex: none; }
    .nav button.active { background: rgba(255,255,255,0.1); color: white; font-weight: 650; }
    .nav .split { height: 1px; background: rgba(255,255,255,0.08); margin: 8px 8px; }
    .side-download { margin-top: auto; padding: 12px 10px 0; color: #d7efe9; font-size: 13px; }
    .side-note { margin-top: 0; padding: 8px 10px 4px; font-size: 12px; color: #8eaaa4; }
    .workspace { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .topbar { min-height: 64px; display: flex; align-items: center; gap: 12px; padding: 8px 22px; background: rgba(255,255,255,0.92); border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 5; backdrop-filter: blur(10px); }
    .topbar h1 { font-size: 18px; letter-spacing: -0.02em; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .top-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
    .updated { color: var(--muted); font-size: 12px; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .icon-btn { display: none; width: 38px; height: 38px; border-radius: 10px; border: 1px solid var(--line); background: white; align-items: center; justify-content: center; }
    .user-wrap { position: relative; }
    .user-btn { display: flex; flex-direction: column; align-items: flex-end; background: white; border: 1px solid var(--line); border-radius: 12px; padding: 6px 14px; min-width: 112px; }
    .user-btn strong { font-size: 13px; }
    .user-btn span { font-size: 11px; color: var(--muted); }
    .user-menu { position: absolute; inset-inline-end: 0; top: calc(100% + 6px); background: white; border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow); padding: 6px; min-width: 140px; }
    .user-menu button { width: 100%; background: transparent; border: 0; text-align: start; border-radius: 8px; padding: 8px 10px; }
    .user-menu button:hover { background: var(--bg); }
    .content { padding: 22px; display: flex; flex-direction: column; gap: 16px; }
    .banner { display: none; margin: 16px 22px 0; padding: 10px 12px; border-radius: 12px; background: var(--bad-bg); color: var(--bad); }
    .kpi { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; }
    .card, .panel { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); }
    #record-summary { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
    .kpi .card { padding: 14px 14px 12px; }
    .kpi .label { color: var(--muted); font-size: 12px; }
    .kpi .value { margin-top: 6px; font-size: 26px; font-weight: 680; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
    .kpi .hint { margin-top: 4px; color: var(--muted); font-size: 12px; }
    .panel { padding: 16px; }
    .panel-head { display: flex; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 12px; flex-wrap: wrap; }
    .panel-head h2 { font-size: 16px; }
    .sub { color: var(--muted); font-size: 12px; margin-top: 2px; }
    .seg { display: flex; flex-wrap: wrap; background: var(--bg); border-radius: 12px; padding: 3px; gap: 2px; }
    .seg button { background: transparent; border: 0; color: var(--muted); padding: 6px 12px; min-width: 64px; border-radius: 9px; }
    .seg button.on { background: white; color: var(--ink); box-shadow: 0 1px 2px rgba(16,33,30,.08); }
    .chart-wrap { height: 240px; direction: ltr; }
    svg.chart { width: 100%; height: 240px; display: block; }
    .device-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 12px; }
    .device-card { padding: 14px; }
    .device-card header { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
    .device-card header .badge { flex: none; }
    .device-card h3 { font-size: 15px; font-weight: 650; margin: 0; overflow-wrap: break-word; }
    .badge { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 650; }
    .badge.ok { background: var(--ok-bg); color: var(--ok); }
    .badge.wait { background: var(--wait-bg); color: var(--wait); }
    .badge.bad { background: var(--bad-bg); color: var(--bad); }
    .ble-auto { display: flex; gap: 8px; align-items: center; margin: 8px 0; }
    .ble-auto input { width: auto; }
    .ble-known-title { font-size: 15px; margin: 16px 0 4px; }
    .ble-known { display: grid; gap: 8px; margin: 8px 0 16px; }
    .ble-known-row { display: flex; gap: 10px; align-items: center; justify-content: space-between; border: 1px solid var(--line, #e3e8e6); border-radius: 12px; padding: 8px 12px; }
    .ble-known-row .who { display: flex; gap: 8px; align-items: center; min-width: 0; }
    .ble-known-row button { width: auto; }
    .drawer-reading { display: grid; gap: 4px; margin: 0 0 12px; }
    .drawer-reading p { margin: 0; }
    .reading { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; border-radius: 999px; padding: 2px 10px 2px 7px; font-size: 12px; font-weight: 650; }
    .reading svg { width: 15px; height: 15px; flex: none; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
    .reading-ok { background: var(--ok-bg); color: var(--ok); }
    .reading-warn { background: var(--wait-bg); color: var(--wait); }
    .reading-bad { background: var(--bad-bg); color: var(--bad); }
    .reading-neutral { background: #eef2f1; color: #52615d; }
    .reading-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
    .badge.neutral { background: #eef2f1; color: #52615d; }
    .meta { margin-top: 8px; color: var(--muted); font-size: 13px; overflow-wrap: break-word; }
    .table-wrap { width: 100%; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: start; padding: 10px 8px; border-bottom: 1px solid var(--line); vertical-align: middle; font-size: 13px; }
    .row-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .row-actions .ghost { min-width: 0; padding: 6px 10px; }
    th { color: var(--muted); font-weight: 600; font-size: 12px; }
    #records tbody tr, #records tr { cursor: pointer; }
    #records tr:hover { background: #f7fbfa; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .pager { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 12px; color: var(--muted); font-size: 13px; }
    .rq-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .rq-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 12px 0; }
    .stat { background: var(--bg); border-radius: 12px; padding: 10px; }
    .stat b { display: block; font-size: 18px; font-variant-numeric: tabular-nums; }
    .stat span { display: block; color: var(--muted); font-size: 12px; }
    .export-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
    .export-grid button { text-align: start; background: white; }
    .export-grid button small { display: block; color: var(--muted); font-weight: 400; }
    .forms { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .pair-code { font: 700 36px/1 var(--mono); letter-spacing: 0.28em; margin: 8px 0 0; color: var(--brand-dark); direction: ltr; text-align: center; }
    .empty { border: 1px dashed #c9d8d4; border-radius: 14px; padding: 28px 16px; text-align: center; color: var(--muted); }
    .empty strong { display: block; color: var(--ink); margin-bottom: 4px; }
    .integrity { padding: 12px 14px; border-radius: 12px; background: var(--brand-soft); color: var(--brand-dark); font-size: 13px; }
    .sk { position: relative; overflow: hidden; color: transparent !important; background: #e7eeec; border-radius: 8px; }
    .sk::after { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255,255,255,.7), transparent); animation: shine 1.2s infinite; }
    @keyframes shine { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
    .backdrop { display: none; }
    .drawer { position: fixed; inset: 0; background: rgba(12, 28, 26, 0.38); z-index: 40; display: flex; justify-content: flex-end; }
    .drawer-panel { width: min(480px, 100%); height: 100%; background: white; padding: 18px; overflow: auto; box-shadow: var(--shadow); }
    .drawer-panel header { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
    .modal { position: fixed; inset: 0; background: rgba(12, 28, 26, 0.45); z-index: 50; display: grid; place-items: center; padding: 16px; }
    .modal-card { width: min(380px, 100%); background: white; border-radius: 20px; padding: 22px; box-shadow: var(--shadow); text-align: center; }
    .modal-card h2 { font-size: 17px; }
    .modal-actions { display: flex; gap: 8px; justify-content: center; margin-top: 18px; }
    pre { margin: 0; white-space: pre-wrap; word-break: break-word; font: 12px/1.55 var(--mono); background: #0c1c1a; color: #e7f5f3; border-radius: 12px; padding: 12px; direction: ltr; text-align: start; hyphens: none; }
    .hash { font-family: var(--mono); font-size: 12px; color: var(--muted); direction: ltr; unicode-bidi: isolate; word-break: break-all; hyphens: none; }
    @media (max-width: 1100px) {
      .kpi { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .rq-grid, .forms { grid-template-columns: 1fr; }
    }
    @media (max-width: 860px) {
      .icon-btn { display: inline-flex; }
      .sidebar { position: fixed; z-index: 30; inset-inline-start: 0; width: min(290px, 86vw); transform: translateX(-105%); transition: transform .18s ease; }
      [dir="rtl"] .sidebar { transform: translateX(105%); }
      .sidebar.open, [dir="rtl"] .sidebar.open { transform: none; }
      .backdrop.show { display: block; position: fixed; inset: 0; background: rgba(12,28,26,.35); z-index: 25; }
      .kpi { grid-template-columns: 1fr 1fr; }
      .content, .topbar { padding-inline: 14px; }
      .updated { display: none; }
      .user-btn { min-width: 0; }
      .top-actions { flex-wrap: wrap; justify-content: flex-end; }
    }
  </style>
</head>
<body>
  <script id="i18n-data" type="application/json">{"ar":{"advice.invalid_data":"\u0627\u0644\u0642\u064A\u0645\u0629 \u0646\u0627\u0642\u0635\u0629 \u0623\u0648 \u063A\u064A\u0631 \u0645\u0645\u0643\u0646\u0629. \u0627\u0641\u062D\u0635 \u0627\u0644\u062C\u0647\u0627\u0632 \u0648\u0623\u0639\u062F \u0627\u0644\u0642\u064A\u0627\u0633.","advice.needs_attention":"\u0627\u0633\u062A\u0631\u062D \u062B\u0645 \u0623\u0639\u062F \u0627\u0644\u0642\u064A\u0627\u0633. \u0625\u0630\u0627 \u0628\u0642\u064A \u062E\u0627\u0631\u062C \u0627\u0644\u0646\u0637\u0627\u0642 \u0641\u0623\u062E\u0628\u0631 \u0637\u0628\u064A\u0628\u064B\u0627 \u0623\u0648 \u0639\u0627\u0645\u0644\u064B\u0627 \u0635\u062D\u064A\u064B\u0627.","advice.no_data":"\u0644\u0645 \u062A\u0635\u0644 \u0623\u064A \u0642\u064A\u0645\u0629. \u0623\u0639\u062F \u0627\u0644\u0642\u064A\u0627\u0633.","advice.not_rated":"\u0644\u0645 \u064A\u064F\u0637\u0628\u064E\u0651\u0642 \u0646\u0637\u0627\u0642 \u0627\u0644\u0628\u0627\u0644\u063A\u064A\u0646 \u0627\u0644\u0639\u0627\u0645 \u0639\u0644\u0649 \u0647\u0630\u0647 \u0627\u0644\u0642\u0631\u0627\u0621\u0629. \u0627\u0633\u0623\u0644 \u0637\u0628\u064A\u0628\u064B\u0627 \u0639\u0646 \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u0645\u0646\u0627\u0633\u0628.","advice.prompt_assessment":"\u0627\u0633\u062A\u0631\u062D \u062F\u0642\u064A\u0642\u0629 \u062B\u0645 \u0623\u0639\u062F \u0627\u0644\u0642\u064A\u0627\u0633. \u0625\u0630\u0627 \u0643\u0627\u0646\u062A \u0627\u0644\u0646\u062A\u064A\u062C\u0629 \u0646\u0641\u0633\u0647\u0627 \u0641\u0627\u062A\u0635\u0644 \u0628\u0637\u0628\u064A\u0628 \u0623\u0648 \u0645\u0631\u0641\u0642 \u0635\u062D\u064A \u062F\u0648\u0646 \u062A\u0623\u062E\u064A\u0631. \u0639\u0646\u062F \u0648\u062C\u0648\u062F \u0623\u0644\u0645 \u0641\u064A \u0627\u0644\u0635\u062F\u0631 \u0623\u0648 \u0635\u0639\u0648\u0628\u0629 \u0641\u064A \u0627\u0644\u062A\u0646\u0641\u0633 \u0623\u0648 \u0636\u0639\u0641 \u0623\u0648 \u0635\u0639\u0648\u0628\u0629 \u0641\u064A \u0627\u0644\u0643\u0644\u0627\u0645 \u0623\u0648 \u0634\u0639\u0648\u0631 \u0628\u062A\u0648\u0639\u0643 \u0634\u062F\u064A\u062F\u060C \u0627\u062A\u0635\u0644 \u0628\u0631\u0642\u0645 \u0627\u0644\u0637\u0648\u0627\u0631\u0626 \u0627\u0644\u0645\u062D\u0644\u064A \u0627\u0644\u0622\u0646.","advice.skin_temperature":"\u064A\u0642\u064A\u0633 \u0627\u0644\u062E\u0627\u062A\u0645 \u0639\u0646\u062F \u0627\u0644\u0625\u0635\u0628\u0639. \u0647\u0630\u0647 \u062D\u0631\u0627\u0631\u0629 \u0627\u0644\u062C\u0644\u062F \u0648\u0644\u064A\u0633\u062A \u062D\u0631\u0627\u0631\u0629 \u0627\u0644\u062C\u0633\u0645\u060C \u0644\u0630\u0644\u0643 \u0644\u0627 \u064A\u0646\u0637\u0628\u0642 \u0623\u064A \u0646\u0637\u0627\u0642. \u0627\u0633\u062A\u062E\u062F\u0645 \u0645\u064A\u0632\u0627\u0646 \u062D\u0631\u0627\u0631\u0629 \u0644\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0627\u0644\u062D\u0645\u0649.","advice.within_range":"\u0648\u0627\u0635\u0644 \u0627\u0644\u0642\u064A\u0627\u0633\u0627\u062A \u0627\u0644\u0645\u0639\u062A\u0627\u062F\u0629.","app.brand":"\u0627\u0644\u0635\u062D\u0629","app.subtitle":"\u0648\u062D\u062F\u0629 \u0625\u062F\u0627\u0631\u0629 \u062C\u0645\u0639 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A","app.title":"\u0648\u062D\u062F\u0629 \u0625\u062F\u0627\u0631\u0629 \u062C\u0645\u0639 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0635\u062D\u0629","ble.auto":"\u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u062A\u0644\u0642\u0627\u0626\u064A\u064B\u0627 \u0628\u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062A\u064A \u0627\u062A\u0635\u0644\u062A \u0645\u0646 \u0642\u0628\u0644","ble.conflict":"\u062A\u0639\u0627\u0631\u0636","ble.connect":"\u062A\u0648\u0635\u064A\u0644 \u0627\u0644\u0645\u0633\u062A\u0634\u0639\u0631","ble.connected":"\u0627\u0644\u0645\u0633\u062A\u0634\u0639\u0631 \u0645\u062A\u0635\u0644. \u062A\u064F\u0631\u0641\u0639 \u0627\u0644\u0642\u0631\u0627\u0621\u0627\u062A \u0648\u0627\u062D\u062F\u0629 \u062A\u0644\u0648 \u0627\u0644\u0623\u062E\u0631\u0649.","ble.connecting":"\u062C\u0627\u0631\u064D \u0641\u062A\u062D \u0645\u0646\u062A\u0642\u064A \u0628\u0644\u0648\u062A\u0648\u062B.","ble.disconnect":"\u0642\u0637\u0639 \u0627\u0644\u0627\u062A\u0635\u0627\u0644","ble.disconnected":"\u0627\u0646\u0642\u0637\u0639 \u0627\u0644\u0645\u0633\u062A\u0634\u0639\u0631. \u062A\u0633\u062A\u0645\u0631 \u0627\u0644\u0642\u0631\u0627\u0621\u0627\u062A \u0641\u064A \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 \u0628\u0627\u0644\u0631\u0641\u0639.","ble.duplicate":"\u0645\u0643\u0631\u0631","ble.failed":"\u0641\u0634\u0644","ble.healthBadge":"\u062C\u0647\u0627\u0632 \u0635\u062D\u064A","ble.knownBadge":"\u0627\u062A\u0635\u0644 \u0645\u0646 \u0642\u0628\u0644","ble.knownLive":"\u0645\u062A\u0635\u0644","ble.knownNone":"\u0644\u0645 \u064A\u062A\u0635\u0644 \u0623\u064A \u062C\u0647\u0627\u0632 \u0645\u0646 \u0647\u0630\u0627 \u0627\u0644\u0645\u062A\u0635\u0641\u062D \u0628\u0639\u062F. \u0627\u0633\u062A\u062E\u062F\u0645 \xAB\u062A\u0648\u0635\u064A\u0644 \u0627\u0644\u0645\u0633\u062A\u0634\u0639\u0631\xBB \u0645\u0631\u0629 \u0648\u0627\u062D\u062F\u0629.","ble.knownNote":"\u062A\u0623\u062A\u064A \u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u0635\u062D\u064A\u0629 \u0627\u0644\u062A\u064A \u0627\u062A\u0635\u0644\u062A \u0645\u0646 \u0642\u0628\u0644 \u0623\u0648\u0644\u064B\u0627\u060C \u062B\u0645 \u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u0635\u062D\u064A\u0629 \u0627\u0644\u0623\u062E\u0631\u0649\u060C \u062B\u0645 \u0628\u0642\u064A\u0629 \u0627\u0644\u0623\u062C\u0647\u0632\u0629. \u062A\u0639\u064A\u062F \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u062F\u0648\u0646 \u0646\u0627\u0641\u0630\u0629 \u0627\u062E\u062A\u064A\u0627\u0631 Chrome\u060C \u0648\u0644\u0627 \u064A\u0645\u0643\u0646 \u0644\u0644\u0635\u0641\u062D\u0629 \u062A\u063A\u064A\u064A\u0631 \u062A\u0631\u062A\u064A\u0628 \u062A\u0644\u0643 \u0627\u0644\u0646\u0627\u0641\u0630\u0629.","ble.knownTitle":"\u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062A\u064A \u064A\u0645\u0643\u0646 \u0644\u0647\u0630\u0627 \u0627\u0644\u0645\u062A\u0635\u0641\u062D \u0627\u0633\u062A\u062E\u062F\u0627\u0645\u0647\u0627","ble.knownUnsupported":"\u0644\u0627 \u064A\u0633\u062A\u0637\u064A\u0639 \u0647\u0630\u0627 \u0627\u0644\u0645\u062A\u0635\u0641\u062D \u0639\u0631\u0636 \u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062A\u064A \u0627\u062A\u0635\u0644\u062A \u0645\u0646 \u0642\u0628\u0644. \u0627\u0633\u062A\u062E\u062F\u0645 \xAB\u062A\u0648\u0635\u064A\u0644 \u0627\u0644\u0645\u0633\u062A\u0634\u0639\u0631\xBB \u0644\u0627\u062E\u062A\u064A\u0627\u0631 \u062C\u0647\u0627\u0632.","ble.needHttps":"\u064A\u062D\u062A\u0627\u062C \u0628\u0644\u0648\u062A\u0648\u062B \u0625\u0644\u0649 HTTPS \u0623\u0648 localhost.","ble.otherBadge":"\u062C\u0647\u0627\u0632 \u0622\u062E\u0631","ble.overflow":"\u0623\u064F\u0633\u0642\u0637","ble.ownerEmpty":"\u0623\u0636\u0641 \u062D\u0633\u0627\u0628\u064B\u0627 \u0642\u0628\u0644 \u062C\u0645\u0639 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A.","ble.ownerText":"\u062A\u064F\u062D\u0641\u0638 \u0642\u0631\u0627\u0621\u0627\u062A \u062C\u0647\u0627\u0632 \u0636\u063A\u0637 \u0627\u0644\u062F\u0645 \u0623\u0648 \u062D\u0632\u0627\u0645 \u0627\u0644\u0642\u0644\u0628 \u0623\u0648 \u0627\u0644\u062E\u0627\u062A\u0645 \u0627\u0644\u0630\u0643\u064A \u0644\u0644\u062D\u0633\u0627\u0628 \u0627\u0644\u0645\u062D\u062F\u062F.","ble.ownerTitle":"\u0627\u062E\u062A\u0631 \u062D\u0633\u0627\u0628\u064B\u0627","ble.queued":"\u0628\u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631","ble.reconnect":"\u0627\u062A\u0635\u0627\u0644","ble.reconnecting":"\u062C\u0627\u0631\u064D \u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u0627\u0644\u0645\u0633\u062A\u0634\u0639\u0631\u2026","ble.stored":"\u0645\u062D\u0641\u0648\u0638","ble.sub":"\u064A\u0633\u062A\u062E\u062F\u0645 \u0628\u0644\u0648\u062A\u0648\u062B \u0647\u0630\u0627 \u0627\u0644\u062D\u0627\u0633\u0648\u0628 \u0645\u0642\u064A\u0627\u0633 \u0636\u063A\u0637 \u0623\u0648 \u062D\u0632\u0627\u0645 \u0646\u0628\u0636 \u0623\u0648 Smart Ring \u0648\u064A\u0631\u0641\u0639\u0647 \u0628\u0639\u0642\u062F \u0627\u0644\u0623\u062D\u062F\u0627\u062B \u0646\u0641\u0633\u0647 \u0627\u0644\u0630\u064A \u064A\u0633\u062A\u062E\u062F\u0645\u0647 \u0627\u0644\u0647\u0627\u062A\u0641.","ble.syncFailed":"\u062A\u0639\u0630\u0631 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u0645\u062C\u0645\u0651\u0639 \u0623\u0648 \u062D\u0633\u0627\u0628 \u0628\u0635\u0645\u0629 \u0627\u0644\u0642\u0631\u0627\u0621\u0629.","ble.unnamed":"\u062C\u0647\u0627\u0632 \u0628\u0644\u0627 \u0627\u0633\u0645","ble.unsupported":"\u0647\u0630\u0627 \u0627\u0644\u0645\u062A\u0635\u0641\u062D \u0628\u0644\u0627 Web Bluetooth. \u0627\u0633\u062A\u062E\u062F\u0645 Chrome \u0623\u0648 Edge \u0639\u0644\u0649 \u062D\u0627\u0633\u0648\u0628.","ble.waiting":"\u0644\u0627 \u064A\u0648\u062C\u062F \u0645\u0633\u062A\u0634\u0639\u0631 \u0645\u062A\u0635\u0644.","chart.aria":"\u0645\u062E\u0637\u0637 \u0627\u0644\u0627\u062A\u062C\u0627\u0647","chart.empty":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0628\u0639\u062F.","chart.metric":"\u0627\u0644\u0645\u0624\u0634\u0631","chart.needTwo":"\u064A\u0644\u0632\u0645 \u0646\u0642\u0637\u062A\u0627\u0646 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 \u0644\u0631\u0633\u0645 \u0627\u0644\u0627\u062A\u062C\u0627\u0647.","chart.noPoints":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0646\u0642\u0627\u0637 {label} \u0641\u064A \u0647\u0630\u0647 \u0627\u0644\u0641\u062A\u0631\u0629 \u0628\u0639\u062F","chart.points":"{label} \xB7 {n, plural, zero{\u0644\u0627 \u062A\u0648\u062C\u062F \u0646\u0642\u0627\u0637} one{\u0646\u0642\u0637\u0629 \u0648\u0627\u062D\u062F\u0629} two{\u0646\u0642\u0637\u062A\u0627\u0646} few{# \u0646\u0642\u0627\u0637} many{# \u0646\u0642\u0637\u0629} other{# \u0646\u0642\u0637\u0629}} \xB7 \u0648\u0642\u062A \u0627\u0633\u062A\u0644\u0627\u0645 \u0627\u0644\u062E\u0627\u062F\u0645 (\u0634\u0646\u063A\u0647\u0627\u064A)","chart.sub":"\u062D\u0633\u0628 \u0648\u0642\u062A \u0627\u0633\u062A\u0644\u0627\u0645 \u0627\u0644\u062E\u0627\u062F\u0645","chart.title":"\u0627\u0644\u0627\u062A\u062C\u0627\u0647","col.account":"\u0627\u0644\u062D\u0633\u0627\u0628","col.collector":"\u062C\u0647\u0627\u0632 \u0627\u0644\u062C\u0645\u0639","col.conflicts":"\u0627\u0644\u062A\u0639\u0627\u0631\u0636\u0627\u062A","col.content":"\u0627\u0644\u0645\u062D\u062A\u0648\u0649","col.device":"\u062C\u0647\u0627\u0632 \u0627\u0644\u062C\u0645\u0639","col.duplicates":"\u0627\u0644\u062A\u0623\u0643\u064A\u062F\u0627\u062A \u0627\u0644\u0645\u0643\u0631\u0631\u0629","col.events":"\u0627\u0644\u0623\u062D\u062F\u0627\u062B","col.keptHash":"\u0627\u0644\u0628\u0635\u0645\u0629 \u0627\u0644\u0645\u062D\u0641\u0648\u0638\u0629","col.lastReport":"\u0622\u062E\u0631 \u062A\u0642\u0631\u064A\u0631","col.lateHash":"\u0627\u0644\u0628\u0635\u0645\u0629 \u0627\u0644\u0644\u0627\u062D\u0642\u0629","col.name":"\u0627\u0644\u0627\u0633\u0645","col.opState":"\u062D\u0627\u0644\u0629 \u0627\u0644\u062A\u0634\u063A\u064A\u0644","col.sensor":"\u0627\u0644\u0645\u0633\u062A\u0634\u0639\u0631","col.status":"\u0627\u0644\u062D\u0627\u0644\u0629","col.time":"\u0627\u0644\u0648\u0642\u062A","collectors.all":"\u0643\u0644 \u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062C\u0645\u0639","collectors.sub":"\u064A\u064F\u0639\u0644\u064E\u0651\u0645 \u0643\u0645\u062A\u0623\u062E\u0631 \u0625\u0630\u0627 \u0644\u0645 \u064A\u0635\u0644 \u0625\u064A\u0635\u0627\u0644 \u062C\u062F\u064A\u062F \u062E\u0644\u0627\u0644 15 \u062F\u0642\u064A\u0642\u0629","collectors.title":"\u062D\u0627\u0644\u0629 \u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062C\u0645\u0639","common.close":"\u0625\u063A\u0644\u0627\u0642","common.loading":"\u062C\u0627\u0631\u064D \u0627\u0644\u062A\u062D\u0645\u064A\u0644","common.wait":"\u0644\u062D\u0638\u0629 \u0645\u0646 \u0641\u0636\u0644\u0643.","device.counts":"\u0627\u0644\u0623\u062D\u062F\u0627\u062B {events} \xB7 \u0627\u0644\u062A\u0639\u0627\u0631\u0636\u0627\u062A {conflicts} \xB7 \u0627\u0644\u0645\u0643\u0631\u0631\u0627\u062A {duplicates}","device.lastReport":"\u0622\u062E\u0631 \u062A\u0642\u0631\u064A\u0631 {when}","device.noReceipt":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0625\u064A\u0635\u0627\u0644\u0627\u062A \u0628\u0639\u062F","device.noSensor":"\u0644\u0627 \u064A\u0648\u062C\u062F \u0645\u0633\u062A\u0634\u0639\u0631 \u0628\u0639\u062F","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"\u064A\u0633\u062C\u0651\u0644 \u0627\u0644\u0647\u0627\u062A\u0641 \u0646\u0641\u0633\u0647 \u0639\u0646\u062F \u0641\u062A\u062D \u0627\u0644\u062A\u0637\u0628\u064A\u0642.","devices.emptyTable":"\u0633\u062A\u0638\u0647\u0631 \u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062C\u0645\u0639 \u0627\u0644\u0645\u0633\u062C\u0651\u0644\u0629 \u0641\u064A \u0647\u0630\u0627 \u0627\u0644\u062C\u062F\u0648\u0644.","devices.emptyTitle":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0623\u062C\u0647\u0632\u0629 \u062C\u0645\u0639 \u0628\u0639\u062F","devices.sub":"\u064A\u0633\u062C\u0651\u0644 \u062A\u0637\u0628\u064A\u0642 \u0627\u0644\u0647\u0627\u062A\u0641 \u0646\u0641\u0633\u0647 \u062A\u0644\u0642\u0627\u0626\u064A\u064B\u0627. \u0648\u064A\u0645\u0643\u0646 \u0644\u0644\u0645\u0633\u0624\u0648\u0644\u064A\u0646 \u0623\u064A\u0636\u064B\u0627 \u0625\u0636\u0627\u0641\u0629 \u0623\u062C\u0647\u0632\u0629 \u0645\u0646 \u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A.","doctors.all":"\u0627\u0644\u0643\u0644","doctors.approve":"\u0642\u0628\u0648\u0644","doctors.approved":"\u0645\u0642\u0628\u0648\u0644","doctors.credential":"\u0627\u0644\u062A\u0631\u062E\u064A\u0635","doctors.download":"\u0641\u062A\u062D \u0627\u0644\u0645\u0644\u0641","doctors.email":"\u0628\u0631\u064A\u062F Gmail","doctors.emailHint":"\u0627\u0644\u0639\u0646\u0648\u0627\u0646 \u0643\u0627\u0645\u0644\u0627\u064B \u0623\u0648 \u062C\u0632\u0621 \u0645\u0646\u0647","doctors.emptyText":"\u062C\u0631\u0651\u0628 \u062D\u0627\u0644\u0629 \u0623\u0648 \u0639\u0646\u0648\u0627\u0646\u0627\u064B \u0622\u062E\u0631.","doctors.emptyTitle":"\u0644\u0627 \u064A\u0648\u062C\u062F \u0623\u0637\u0628\u0627\u0621","doctors.hospital":"\u0627\u0644\u0645\u0646\u0634\u0623\u0629","doctors.license":"\u0631\u0642\u0645 \u0627\u0644\u062A\u0631\u062E\u064A\u0635","doctors.loading":"\u062C\u0627\u0631\u064D \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0623\u0637\u0628\u0627\u0621","doctors.network":"\u062A\u0639\u0630\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0623\u0637\u0628\u0627\u0621","doctors.note":"\u0645\u0644\u0627\u062D\u0638\u0629","doctors.pending":"\u0642\u064A\u062F \u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0629","doctors.reject":"\u0631\u0641\u0636","doctors.rejected":"\u0645\u0631\u0641\u0648\u0636","doctors.schemaHint":"\u064A\u0646\u0634\u0626\u0647\u0627 \u0627\u0644\u062E\u0627\u062F\u0645 \u0627\u0644\u0622\u0646. \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0628\u0639\u062F \u0644\u062D\u0638\u0629.","doctors.schemaMissing":"\u062C\u062F\u0627\u0648\u0644 \u0627\u0644\u0623\u0637\u0628\u0627\u0621 \u063A\u064A\u0631 \u062C\u0627\u0647\u0632\u0629","doctors.serverError":"\u062A\u0639\u0630\u0631 \u0639\u0631\u0636 \u0627\u0644\u0623\u0637\u0628\u0627\u0621","doctors.serverHint":"\u0633\u064F\u062C\u0651\u0644 \u0627\u0644\u0639\u0637\u0644 \u0639\u0644\u0649 \u0627\u0644\u062E\u0627\u062F\u0645.","doctors.specialty":"\u0627\u0644\u062A\u062E\u0635\u0635","doctors.status":"\u0627\u0644\u062D\u0627\u0644\u0629","doctors.sub":"\u0644\u0627 \u064A\u0645\u0643\u0646 \u0648\u0635\u0641 \u0627\u0644\u062F\u0648\u0627\u0621 \u0625\u0644\u0627 \u0628\u0639\u062F \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629.","doctors.unverified":"\u063A\u064A\u0631 \u0645\u064F\u0631\u0633\u0644","doctors.view":"\u0639\u0631\u0636 \u0627\u0644\u062A\u0631\u062E\u064A\u0635","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"\u064A\u0644\u0632\u0645 \u0625\u0630\u0646 \u0627\u0644\u0645\u0633\u0624\u0648\u0644","err.badRequest":"\u0627\u0644\u0637\u0644\u0628 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D","err.busy":"\u0627\u0644\u062E\u0627\u062F\u0645 \u0645\u0634\u063A\u0648\u0644. \u062D\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062E\u0631\u0649 \u0628\u0639\u062F \u0642\u0644\u064A\u0644.","err.conflict":"\u064A\u062A\u0639\u0627\u0631\u0636 \u0645\u0639 \u0633\u062C\u0644 \u0645\u0648\u062C\u0648\u062F","err.deviceNotFound":"\u062C\u0647\u0627\u0632 \u0627\u0644\u062C\u0645\u0639 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F","err.forbidden":"\u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D \u0644\u0643 \u0628\u0647\u0630\u0627 \u0627\u0644\u0625\u062C\u0631\u0627\u0621","err.generic":"\u0641\u0634\u0644\u062A \u0627\u0644\u0639\u0645\u0644\u064A\u0629 ({status})","err.gmailRequired":"\u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0627\u0644\u0628\u0631\u064A\u062F \u0627\u0644\u0645\u0631\u062A\u0628\u0637 \u0639\u0646\u0648\u0627\u0646 Gmail","err.invalidCredentials":"\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u0623\u0648 \u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629","err.network":"\u062A\u0639\u0630\u0651\u0631 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u0627\u0644\u062E\u0627\u062F\u0645","err.notFound":"\u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F","err.profileInvalid":"\u064A\u062C\u0628 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0627\u0644\u0639\u0645\u0631 \u0639\u062F\u062F\u064B\u0627 \u0635\u062D\u064A\u062D\u064B\u0627 \u0645\u0646 0 \u0625\u0644\u0649 130","err.relogin":"\u064A\u0631\u062C\u0649 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0645\u0631\u0629 \u0623\u062E\u0631\u0649","err.saveDevice":"\u062A\u0639\u0630\u0651\u0631 \u062D\u0641\u0638 \u062C\u0647\u0627\u0632 \u0627\u0644\u062C\u0645\u0639","err.server":"\u062E\u0637\u0623 \u0641\u064A \u0627\u0644\u062E\u0627\u062F\u0645. \u062D\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062E\u0631\u0649 \u0628\u0639\u062F \u0642\u0644\u064A\u0644.","err.tooLarge":"\u0627\u0644\u0637\u0644\u0628 \u0643\u0628\u064A\u0631 \u062C\u062F\u064B\u0627","export.csv":"\u0627\u0644\u0623\u062D\u062F\u0627\u062B CSV","export.csvHint":"\u0648\u0642\u062A \u0627\u0644\u0627\u0633\u062A\u0644\u0627\u0645 \u0648\u0627\u0644\u062C\u0647\u0627\u0632 \u0648\u0627\u0644\u0642\u064A\u0645","export.failed":"\u0641\u0634\u0644 \u0627\u0644\u062A\u0635\u062F\u064A\u0631","export.json":"\u0627\u0644\u0623\u062D\u062F\u0627\u062B JSON","export.jsonHint":"\u0633\u062C\u0644 \u0627\u0644\u0625\u064A\u0635\u0627\u0644\u0627\u062A \u0627\u0644\u0623\u0635\u0644\u064A","export.note":"\u0627\u0644\u062A\u0635\u062F\u064A\u0631 \u0647\u0648 \u0625\u064A\u0635\u0627\u0644\u0627\u062A \u0627\u0644\u062E\u0627\u062F\u0645 \u0627\u0644\u0623\u0635\u0644\u064A\u0629 \u0648\u0645\u0644\u062E\u0635\u0627\u062A\u0647. \u0645\u0646 \u062F\u0648\u0646 \u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0631\u062C\u0639\u064A\u0629 \u062A\u0643\u0648\u0646 \u0646\u0633\u0628 RQ \u0647\u064A not_evaluable \u0648\u0644\u0627 \u064A\u062C\u0648\u0632 \u062A\u0642\u062F\u064A\u0645\u0647\u0627 \u0643\u0646\u062A\u0627\u0626\u062C \u0644\u0644\u0623\u0637\u0631\u0648\u062D\u0629.","export.recon":"\u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629 JSON","export.reconHint":"\u0623\u0639\u062F\u0627\u062F \u0627\u0644\u0645\u062E\u0632\u0651\u0646 \u0648\u0627\u0644\u0645\u0643\u0631\u0631 \u0648\u0627\u0644\u0645\u062A\u0639\u0627\u0631\u0636","export.rq1":"RQ1 JSON","export.rq1Hint":"\u062A\u0623\u0643\u064A\u062F \u0627\u0644\u062A\u0630\u0643\u064A\u0631\u0627\u062A \u0648\u062A\u0633\u0644\u064A\u0645\u0647\u0627","export.rq2":"RQ2 JSON","export.rq2Hint":"\u0645\u0635\u0641\u0648\u0641\u0629 \u0627\u0644\u0627\u0644\u062A\u0628\u0627\u0633 \u0627\u0644\u0645\u0631\u062C\u0639\u064A\u0629","export.rq3":"RQ3 JSON","export.rq3Hint":"\u0625\u064A\u0635\u0627\u0644\u0627\u062A \u0627\u0644\u0631\u0641\u0639","export.rq4":"RQ4 JSON","export.rq4Hint":"\u0627\u0644\u0645\u0647\u0627\u0645 \u0648 SUS","filter.account":"\u0627\u0644\u062D\u0633\u0627\u0628","filter.allAccounts":"\u0643\u0644 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A","filter.allDevices":"\u0643\u0644 \u0627\u0644\u0623\u062C\u0647\u0632\u0629","filter.allTypes":"\u0643\u0644 \u0627\u0644\u0623\u0646\u0648\u0627\u0639","filter.device":"\u062C\u0647\u0627\u0632 \u0627\u0644\u062C\u0645\u0639","filter.time":"\u0627\u0644\u0641\u062A\u0631\u0629","filter.type":"\u0627\u0644\u0646\u0648\u0639","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"\u062C\u0647\u0627\u0632 \u0636\u063A\u0637 \u0627\u0644\u062F\u0645","kind.collector":"\u062C\u0647\u0627\u0632 \u062C\u0645\u0639","kind.heart_rate":"\u062D\u0632\u0627\u0645 \u0646\u0628\u0636 \u0627\u0644\u0642\u0644\u0628","kind.ring":"\u062E\u0627\u062A\u0645","kpi.conflictsHint":"\u064A\u064F\u062D\u0641\u0638 \u0627\u0644\u0625\u064A\u0635\u0627\u0644 \u0627\u0644\u0623\u0648\u0644","kpi.devices":"\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062C\u0645\u0639","kpi.devicesHint":"\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062C\u0645\u0639 \u0627\u0644\u0645\u0633\u062C\u0651\u0644\u0629","kpi.duplicatesHint":"\u0627\u0644\u0628\u0635\u0645\u0629 \u0646\u0641\u0633\u0647\u0627 \u0623\u064F\u0631\u0633\u0644\u062A \u0645\u0631\u0629 \u0623\u062E\u0631\u0649","kpi.events":"\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0623\u062D\u062F\u0627\u062B","kpi.eventsHint":"\u0643\u0644\u0647\u0627 \u0645\u062E\u0632\u0651\u0646\u0629","kpi.none":"\u0644\u0627 \u0634\u064A\u0621","kpi.today":"\u0623\u062D\u062F\u0627\u062B \u0627\u0644\u064A\u0648\u0645","kpi.todayHint":"\u062A\u0648\u0642\u064A\u062A \u0634\u0646\u063A\u0647\u0627\u064A \xB7 \u0636\u0645\u0646 \u0622\u062E\u0631 100","lang.label":"\u0627\u0644\u0644\u063A\u0629","lang.name":"\u0627\u0644\u0639\u0631\u0628\u064A\u0629","lang.system":"\u0644\u063A\u0629 \u0627\u0644\u0646\u0638\u0627\u0645","login.clientHint":"\u064A\u062F\u062E\u0644 \u0627\u0644\u0645\u0631\u0636\u0649 \u0648\u0627\u0644\u0623\u0637\u0628\u0627\u0621 \u0648\u0645\u0642\u062F\u0645\u0648 \u0627\u0644\u0631\u0639\u0627\u064A\u0629 \u0628\u062D\u0633\u0627\u0628 Gmail \u0641\u064A \u0627\u0644\u062A\u0637\u0628\u064A\u0642. \u0647\u0630\u0647 \u0627\u0644\u0635\u0641\u062D\u0629 \u0644\u0648\u062D\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0641\u0642\u0637.","login.download":"\u062A\u0646\u0632\u064A\u0644 \u062A\u0637\u0628\u064A\u0642 \u0623\u0646\u062F\u0631\u0648\u064A\u062F","login.downloadHint":"\u064A\u0645\u0643\u0646\u0643 \u062A\u062B\u0628\u064A\u062A \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0639\u0644\u0649 \u0647\u0627\u062A\u0641\u0643. \u0647\u0630\u0647 \u0627\u0644\u062D\u0632\u0645\u0629 \u0644\u0647\u0648\u0627\u062A\u0641 \u0623\u0646\u062F\u0631\u0648\u064A\u062F \u0628\u0645\u0639\u0645\u0627\u0631\u064A\u0629 64 \u0628\u062A.","login.failed":"\u062A\u0639\u0630\u0651\u0631 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644","login.foot":"\u062A\u0639\u0631\u0636 \u0647\u0630\u0647 \u0627\u0644\u0648\u062D\u062F\u0629 \u0627\u0644\u0646\u0633\u062E \u0627\u0644\u062A\u064A \u0627\u0633\u062A\u0644\u0645\u0647\u0627 \u0627\u0644\u062E\u0627\u062F\u0645 \u0641\u0642\u0637. \u0622\u062E\u0631 100 \u0635\u0641 \u0644\u064A\u0633\u062A \u062A\u0642\u0631\u064A\u0631\u064B\u0627 \u0639\u0646 \u0627\u0644\u0641\u0642\u062F \u0648\u0644\u064A\u0633\u062A \u0646\u062A\u0627\u0626\u062C \u0644\u0644\u0623\u0637\u0631\u0648\u062D\u0629.","login.hidePassword":"\u0625\u062E\u0641\u0627\u0621","login.password":"\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631","login.role":"\u062A\u0633\u062C\u064A\u0644 \u062F\u062E\u0648\u0644 \u0645\u0642\u062F\u0651\u0645 \u0627\u0644\u0631\u0639\u0627\u064A\u0629 / \u0627\u0644\u0645\u0633\u0624\u0648\u0644","login.showPassword":"\u0625\u0638\u0647\u0627\u0631","login.submit":"\u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644","login.username":"\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645","nav.collect":"\u062C\u0645\u0639 \u0639\u0628\u0631 \u0628\u0644\u0648\u062A\u0648\u062B","nav.devices":"\u0623\u062C\u0647\u0632\u0629 \u0627\u0644\u062C\u0645\u0639","nav.doctors":"\u0645\u0631\u0627\u062C\u0639\u0629 \u0627\u0644\u0623\u0637\u0628\u0627\u0621","nav.exports":"\u0627\u0644\u062A\u0635\u062F\u064A\u0631","nav.overview":"\u0646\u0638\u0631\u0629 \u0639\u0627\u0645\u0629","nav.reconcile":"\u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629 \u0648\u0627\u0644\u062A\u0639\u0627\u0631\u0636\u0627\u062A","nav.records":"\u0627\u0644\u0633\u062C\u0644\u0627\u062A","nav.research":"\u0645\u0624\u0634\u0631\u0627\u062A \u0627\u0644\u0628\u062D\u062B","nav.settings":"\u0627\u0644\u0625\u0639\u062F\u0627\u062F\u0627\u062A","nav.users":"\u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u0648\u0646 \u0627\u0644\u0645\u0633\u062C\u0651\u0644\u0648\u0646","op.AUTH_FAILURE":"\u0641\u0634\u0644 \u0627\u0644\u0645\u0635\u0627\u062F\u0642\u0629","op.BLE_DISCONNECTED":"\u0627\u0646\u0642\u0637\u0639 \u0627\u0644\u0628\u0644\u0648\u062A\u0648\u062B","op.CLOCK_DEGRADED":"\u0627\u0644\u0633\u0627\u0639\u0629 \u063A\u064A\u0631 \u0645\u0648\u062B\u0648\u0642\u0629","op.NETWORK_DEGRADED":"\u0627\u0644\u0634\u0628\u0643\u0629 \u0636\u0639\u064A\u0641\u0629","op.NOMINAL":"\u0637\u0628\u064A\u0639\u064A","pager.label":"\u0627\u0644\u0635\u0641\u062D\u0629 {page} \u0645\u0646 {pages} \xB7 {total, plural, zero{\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0641\u0648\u0641} one{\u0635\u0641 \u0648\u0627\u062D\u062F} two{\u0635\u0641\u0627\u0646} few{# \u0635\u0641\u0648\u0641} many{# \u0635\u0641\u0627\u064B} other{# \u0635\u0641}}","pager.next":"\u0627\u0644\u062A\u0627\u0644\u064A","pager.none":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0633\u062C\u0644\u0627\u062A \u0645\u0637\u0627\u0628\u0642\u0629","pager.prev":"\u0627\u0644\u0633\u0627\u0628\u0642","pair.copied":"\u062A\u0645 \u0627\u0644\u0646\u0633\u062E","pair.copy":"\u0646\u0633\u062E","pair.dialogTitle":"\u0631\u0645\u0632 \u0627\u0644\u0625\u0642\u0631\u0627\u0646","pair.generate":"\u0625\u0646\u0634\u0627\u0621 \u0631\u0645\u0632 \u0625\u0642\u0631\u0627\u0646","pair.note":"\u062C\u0647\u0627\u0632 \u0627\u0644\u062C\u0645\u0639 {device} \xB7 \u0635\u0627\u0644\u062D 10 \u062F\u0642\u0627\u0626\u0642 \xB7 \u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u0648\u0627\u062D\u062F","pair.sub":"\u0635\u0627\u0644\u062D \u0644\u0645\u062F\u0629 10 \u062F\u0642\u0627\u0626\u0642 \u0648\u064A\u0646\u062A\u0647\u064A \u0628\u0639\u062F \u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u0648\u0627\u062D\u062F.","pair.title":"\u0631\u0645\u0632 \u0625\u0642\u0631\u0627\u0646 \u0645\u0646 6 \u0623\u0631\u0642\u0627\u0645","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 \u0633\u0627\u0639\u0629","range.30d":"30 \u064A\u0648\u0645\u064B\u0627","range.7d":"7 \u0623\u064A\u0627\u0645","range.all":"\u0627\u0644\u0643\u0644","range.allTime":"\u0643\u0644 \u0627\u0644\u0623\u0648\u0642\u0627\u062A","reading.notDiagnosis":"\u0627\u0644\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0648\u0627\u062D\u062F\u0629 \u0644\u064A\u0633\u062A \u062A\u0634\u062E\u064A\u0635\u064B\u0627. \u0627\u0644\u0646\u0637\u0627\u0642 \u0639\u0627\u0645 \u0648\u0644\u064A\u0633 \u0647\u062F\u0641\u064B\u0627 \u0634\u062E\u0635\u064A\u064B\u0627.","reading.range":"\u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u0645\u0631\u062C\u0639\u064A \u0627\u0644\u0639\u0627\u0645 \u0644\u0644\u0628\u0627\u0644\u063A\u064A\u0646: {range}","reading.ruleSet":"\u0645\u062C\u0645\u0648\u0639\u0629 \u0627\u0644\u0642\u0648\u0627\u0639\u062F {version}. \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0637\u0628\u064A \u0644\u0645 \u064A\u0643\u062A\u0645\u0644 \u0628\u0639\u062F.","reason.missingItem":"\u064A\u0648\u062C\u062F \u0628\u0646\u062F \u0646\u0627\u0642\u0635","reason.noAttempts":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0627\u0633\u062A\u0644\u0627\u0645","reason.noFired":"\u0644\u0627 \u062A\u0648\u062C\u062F \u062A\u0630\u0643\u064A\u0631\u0627\u062A \u0645\u064F\u0637\u0644\u0642\u0629 \u0641\u064A \u0633\u062C\u0644 \u0627\u0644\u062C\u0647\u0627\u0632","reason.noNegative":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0641\u0648\u0641 \u0645\u0631\u062C\u0639\u064A\u0629 \u0633\u0644\u0628\u064A\u0629 \u0645\u0637\u0627\u0628\u0642\u0629","reason.noObserver":"\u0644\u0627 \u062A\u0648\u062C\u062F \u062A\u0630\u0643\u064A\u0631\u0627\u062A \u0645\u0624\u0647\u0644\u0629 \u0648\u0636\u0639 \u0627\u0644\u0645\u0631\u0627\u0642\u0628 \u0639\u0644\u0627\u0645\u0629 \u0639\u0644\u064A\u0647\u0627","reason.noPositive":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0635\u0641\u0648\u0641 \u0645\u0631\u062C\u0639\u064A\u0629 \u0625\u064A\u062C\u0627\u0628\u064A\u0629 \u0645\u0637\u0627\u0628\u0642\u0629","reason.outOfRange":"\u064A\u0648\u062C\u062F \u0628\u0646\u062F \u062E\u0627\u0631\u062C \u0627\u0644\u0646\u0637\u0627\u0642 1\u20135","recon.emptyText":"\u0644\u0627 \u062A\u0638\u0647\u0631 \u0647\u0646\u0627 \u0625\u0639\u0627\u062F\u0627\u062A \u0627\u0644\u0631\u0641\u0639 \u0630\u0627\u062A \u0627\u0644\u0645\u062D\u062A\u0648\u0649 \u0627\u0644\u0645\u0637\u0627\u0628\u0642.","recon.emptyTitle":"\u0644\u0627 \u062A\u0648\u062C\u062F \u062A\u0639\u0627\u0631\u0636\u0627\u062A","recon.hint":"\u0625\u064A\u0635\u0627\u0644\u0627\u062A \u0627\u0644\u062E\u0627\u062F\u0645\u060C \u0648\u0644\u064A\u0633\u062A \u062A\u0642\u062F\u064A\u0631\u064B\u0627 \u0644\u0644\u0641\u0642\u062F","recon.records":"\u0633\u062C\u0644\u0627\u062A \u0627\u0644\u062A\u0639\u0627\u0631\u0636","recon.sub":"\u0639\u0646\u062F\u0645\u0627 \u064A\u0635\u0644 event_id \u0646\u0641\u0633\u0647 \u0645\u0639 payload_hash \u0645\u062E\u062A\u0644\u0641\u060C \u064A\u064F\u062D\u0641\u0638 \u0627\u0644\u0625\u064A\u0635\u0627\u0644 \u0627\u0644\u0623\u0648\u0644.","records.emptyText":"\u062C\u0631\u0651\u0628 \u0646\u0648\u0639\u064B\u0627 \u0623\u0648 \u062C\u0647\u0627\u0632\u064B\u0627 \u0623\u0648 \u0641\u062A\u0631\u0629 \u0623\u062E\u0631\u0649.","records.emptyTitle":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0633\u062C\u0644\u0627\u062A","records.note":"\u0622\u062E\u0631 100 \u0625\u064A\u0635\u0627\u0644. \u0627\u0646\u0642\u0631 \u0639\u0644\u0649 \u0635\u0641 \u0644\u0639\u0631\u0636 JSON \u0627\u0644\u0623\u0635\u0644\u064A.","records.summary":"\u0623\u062D\u062F\u062B \u0642\u0631\u0627\u0621\u0629 \u0644\u0643\u0644 \u0642\u064A\u0627\u0633","role.admin":"\u0645\u0633\u0624\u0648\u0644","role.caregiver":"\u0645\u0642\u062F\u0651\u0645 \u0631\u0639\u0627\u064A\u0629","role.doctor":"\u0637\u0628\u064A\u0628","role.patient":"\u0645\u0631\u064A\u0636","role.user":"\u0645\u0633\u062A\u062E\u062F\u0645","rq.ack_rate":"\u0645\u0639\u062F\u0644 \u0627\u0644\u062A\u0623\u0643\u064A\u062F","rq.computed":"\u0645\u062D\u0633\u0648\u0628","rq.delivery_rate":"\u0645\u0639\u062F\u0644 \u0627\u0644\u062A\u0633\u0644\u064A\u0645 \u062D\u0633\u0628 \u0627\u0644\u0645\u0631\u0627\u0642\u0628","rq.duplicate_attempt_rate":"\u0645\u0639\u062F\u0644 \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0627\u0644\u0645\u0643\u0631\u0631\u0629","rq.fraction":"{num} / {den}","rq.integrity":"\u0645\u0646 \u062F\u0648\u0646 \u0633\u062C\u0644\u0627\u062A \u062D\u0642\u064A\u0642\u064A\u0629 \u062A\u0628\u0642\u0649 \u0643\u0644 \u0627\u0644\u0646\u0633\u0628 not_evaluable. \u0644\u0627 \u062A\u062E\u062A\u0644\u0642 \u0627\u0644\u0648\u062D\u062F\u0629 \u0623\u064A \u0646\u062A\u0627\u0626\u062C.","rq.loadingText":"\u062A\u0623\u062A\u064A RQ1 \u0625\u0644\u0649 RQ4 \u0645\u0646 \u0646\u0642\u0627\u0637 \u0627\u0644\u062A\u0635\u062F\u064A\u0631.","rq.loadingTitle":"\u062C\u0627\u0631\u064D \u062A\u062D\u0645\u064A\u0644 \u0645\u0624\u0634\u0631\u0627\u062A \u0627\u0644\u0628\u062D\u062B","rq.miss_rate":"\u0645\u0639\u062F\u0644 \u0627\u0644\u0625\u063A\u0641\u0627\u0644","rq.notEvaluable":"\u063A\u064A\u0631 \u0642\u0627\u0628\u0644 \u0644\u0644\u062A\u0642\u064A\u064A\u0645 \u0628\u0639\u062F","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"\u062A\u0633\u062A\u062E\u062F\u0645 \u0646\u0633\u0628 \u0633\u062C\u0644 \u0627\u0644\u062C\u0647\u0627\u0632 \u0623\u062D\u062F\u0627\u062B \u0627\u0644\u062A\u0630\u0643\u064A\u0631 \u0641\u0642\u0637. \u064A\u0628\u0642\u0649 \u0645\u0639\u062F\u0644 \u0627\u0644\u062A\u0633\u0644\u064A\u0645 \u062D\u0633\u0628 \u0627\u0644\u0645\u0631\u0627\u0642\u0628 not_evaluable \u062D\u062A\u0649 \u064A\u062D\u062A\u0648\u064A \u0633\u062C\u0644 \u0645\u0633\u062A\u0642\u0644 \u0639\u0644\u0649 \u0635\u0641\u0648\u0641 \u0645\u0624\u0647\u0644\u0629. \u0627\u0644\u0645\u062E\u0631\u062C \u0627\u0644\u0641\u0627\u0631\u063A \u0644\u064A\u0633 \u0635\u0641\u0631\u064B\u0627 \u0645\u0642\u0627\u0633\u064B\u0627.","rq.note2":"\u0644\u0627 \u062A\u062F\u062E\u0644 \u0645\u0635\u0641\u0648\u0641\u0629 \u0627\u0644\u0627\u0644\u062A\u0628\u0627\u0633 \u0625\u0644\u0627 \u0635\u0641\u0648\u0641 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u0631\u062C\u0639\u064A\u0629 \u0627\u0644\u062A\u064A \u062A\u0634\u062A\u0631\u0643 \u0645\u0639 \u062D\u062F\u062B \u0627\u0644\u062C\u0647\u0627\u0632 \u0641\u064A device_id \u0648 match_key. \u0644\u0627 \u062A\u064F\u0639\u0627\u0645\u0644 \u0627\u0644\u0635\u0641\u0648\u0641 \u063A\u064A\u0631 \u0627\u0644\u0645\u0637\u0627\u0628\u0642\u0629 \u0643\u0623\u062E\u0637\u0627\u0621.","rq.note3":"\u0627\u0644\u0623\u0639\u062F\u0627\u062F \u0647\u064A \u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0627\u0644\u0627\u0633\u062A\u0644\u0627\u0645 \u0639\u0644\u0649 \u0627\u0644\u062E\u0627\u062F\u0645. \u0627\u0644\u0623\u062D\u062F\u0627\u062B \u0627\u0644\u0645\u0639\u0644\u0651\u0642\u0629 \u0627\u0644\u062A\u064A \u0644\u0645 \u062A\u063A\u0627\u062F\u0631 \u0627\u0644\u0647\u0627\u062A\u0641 \u0644\u0627 \u062A\u0638\u0647\u0631 \u0647\u0646\u0627. \u0647\u0630\u0627 \u0644\u064A\u0633 \u062A\u0642\u062F\u064A\u0631\u064B\u0627 \u0644\u0641\u0642\u062F \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A.","rq.note4":"\u0644\u0627 \u064A\u064F\u062D\u0633\u0628 SUS \u0625\u0644\u0627 \u0639\u0646\u062F \u0648\u062C\u0648\u062F q1 \u0625\u0644\u0649 q10 \u0643\u0627\u0645\u0644\u0629. \u0627\u0644\u0628\u0646\u062F \u0627\u0644\u0646\u0627\u0642\u0635 \u0644\u0627 \u064A\u0646\u062A\u062C \u0645\u062C\u0645\u0648\u0639\u064B\u0627. \u0623\u0639\u062F\u0627\u062F \u0627\u0644\u0645\u0647\u0627\u0645 \u0647\u064A \u0646\u062A\u0627\u0626\u062C \u0645\u0633\u062C\u0651\u0644\u0629 \u0648\u0644\u064A\u0633\u062A \u062F\u0631\u0627\u0633\u0629 \u0623\u062E\u0644\u0627\u0642\u064A\u0629 \u0645\u0643\u062A\u0645\u0644\u0629.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"\u0627\u0644\u0627\u0633\u062A\u062F\u0639\u0627\u0621","rq.rq1":"RQ1 \u0627\u0644\u062A\u0630\u0643\u064A\u0631\u0627\u062A","rq.rq2":"RQ2 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u0631\u062C\u0639\u064A\u0629","rq.rq3":"RQ3 \u0627\u0644\u0625\u064A\u0635\u0627\u0644\u0627\u062A","rq.rq4":"RQ4 \u0642\u0627\u0628\u0644\u064A\u0629 \u0627\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645","rq.specificity":"\u0627\u0644\u0646\u0648\u0639\u064A\u0629","rq.stored":"\u0645\u062E\u0632\u0651\u0646","rq.summary":"\u0627\u0644\u0645\u0644\u062E\u0635","rq.sus":"SUS {status}","rq.unmatched":"\u0628\u064A\u0627\u0646\u0627\u062A \u0645\u0631\u062C\u0639\u064A\u0629 \u063A\u064A\u0631 \u0645\u0637\u0627\u0628\u0642\u0629\u060C \u0644\u0627 \u062A\u064F\u062D\u0633\u0628 \u0623\u062E\u0637\u0627\u0621","series.blood_pressure":"\u0627\u0644\u0636\u063A\u0637 \u0627\u0644\u0627\u0646\u0642\u0628\u0627\u0636\u064A","series.heart_rate":"\u0645\u0639\u062F\u0644 \u0636\u0631\u0628\u0627\u062A \u0627\u0644\u0642\u0644\u0628","series.hrv":"\u062A\u0642\u0644\u0628 \u0645\u0639\u062F\u0644 \u0636\u0631\u0628\u0627\u062A \u0627\u0644\u0642\u0644\u0628","series.spo2":"\u0623\u0643\u0633\u062C\u064A\u0646 \u0627\u0644\u062F\u0645","series.steps":"\u0627\u0644\u062E\u0637\u0648\u0627\u062A","series.stress":"\u0627\u0644\u0625\u062C\u0647\u0627\u062F","series.temperature":"\u062D\u0631\u0627\u0631\u0629 \u0627\u0644\u062C\u0633\u0645","settings.deviceId":"\u0645\u0639\u0631\u0651\u0641 \u062C\u0647\u0627\u0632 \u0627\u0644\u062C\u0645\u0639","settings.googleAndroid":"\u0645\u0639\u0631\u0651\u0641 \u0639\u0645\u064A\u0644 \u0623\u0646\u062F\u0631\u0648\u064A\u062F","settings.googleEnabled":"\u0645\u0641\u062A\u0627\u062D \u062A\u0633\u062C\u064A\u0644 \u063A\u0648\u063A\u0644","settings.googleIos":"\u0645\u0639\u0631\u0651\u0641 \u0639\u0645\u064A\u0644 iOS","settings.googleOff":"\u0625\u064A\u0642\u0627\u0641","settings.googleOn":"\u062A\u0634\u063A\u064A\u0644","settings.googleRedirect":"\u0639\u0646\u0648\u0627\u0646 \u0625\u0639\u0627\u062F\u0629 \u0627\u0644\u062A\u0648\u062C\u064A\u0647","settings.googleSave":"\u062D\u0641\u0638 \u062A\u0633\u062C\u064A\u0644 \u063A\u0648\u063A\u0644","settings.googleSaved":"\u062A\u0645 \u062D\u0641\u0638 \u062A\u0633\u062C\u064A\u0644 \u063A\u0648\u063A\u0644","settings.googleSecret":"\u0633\u0631 \u0627\u0644\u0639\u0645\u064A\u0644","settings.googleSecretHint":"\u0627\u062A\u0631\u0643 \u0627\u0644\u062D\u0642\u0644 \u0641\u0627\u0631\u063A\u0627\u064B \u0644\u0644\u0625\u0628\u0642\u0627\u0621 \u0639\u0644\u0649 \u0627\u0644\u0633\u0631 \u0627\u0644\u0645\u062D\u0641\u0648\u0638.","settings.googleSecretMissing":"\u0644\u0627 \u064A\u0648\u062C\u062F \u0633\u0631 \u0645\u062D\u0641\u0648\u0638","settings.googleSecretSet":"\u064A\u0648\u062C\u062F \u0633\u0631 \u0645\u062D\u0641\u0648\u0638","settings.googleSub":"\u064A\u0645\u0643\u0646 \u0644\u0644\u062A\u0637\u0628\u064A\u0642 \u0642\u0631\u0627\u0621\u0629 \u0645\u0639\u0631\u0651\u0641\u0627\u062A \u0627\u0644\u0639\u0645\u064A\u0644. \u064A\u0628\u0642\u0649 \u0633\u0631 \u0627\u0644\u0639\u0645\u064A\u0644 \u0639\u0644\u0649 \u0627\u0644\u062E\u0627\u062F\u0645 \u0648\u0644\u0627 \u064A\u064F\u0639\u0627\u062F \u0643\u0627\u0645\u0644\u0627\u064B.","settings.googleTitle":"\u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0639\u0628\u0631 \u063A\u0648\u063A\u0644","settings.googleWeb":"\u0645\u0639\u0631\u0651\u0641 \u0639\u0645\u064A\u0644 \u0627\u0644\u0648\u064A\u0628","settings.lockText":"\u064A\u0645\u0643\u0646 \u0644\u0645\u0642\u062F\u0651\u0645\u064A \u0627\u0644\u0631\u0639\u0627\u064A\u0629 \u0639\u0631\u0636 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A. \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u0623\u062C\u0647\u0632\u0629 \u0648\u0631\u0645\u0648\u0632 \u0627\u0644\u0625\u0642\u0631\u0627\u0646 \u0644\u0644\u0645\u0633\u0624\u0648\u0644\u064A\u0646 \u0641\u0642\u0637.","settings.lockTitle":"\u064A\u062A\u0637\u0644\u0628 \u0645\u0633\u0624\u0648\u0644\u064B\u0627","settings.register":"\u062A\u0633\u062C\u064A\u0644","settings.registerSub":"\u0644\u0644\u0647\u0648\u0627\u062A\u0641 \u0627\u0644\u062A\u064A \u0644\u0645 \u062A\u0633\u062C\u0651\u0644 \u0646\u0641\u0633\u0647\u0627.","settings.registerTitle":"\u062A\u0633\u062C\u064A\u0644 \u062C\u0647\u0627\u0632 \u062C\u0645\u0639","side.note":"\u0622\u062E\u0631 100 \u0635\u0641 \u0639\u0631\u0636\u064C \u0644\u0644\u0627\u0637\u0644\u0627\u0639 \u0641\u0642\u0637\u060C \u0648\u0644\u064A\u0633\u062A \u062A\u0642\u0631\u064A\u0631\u064B\u0627 \u0639\u0646 \u0627\u0644\u0641\u0642\u062F\u060C \u0648\u0644\u0627 \u064A\u062C\u0648\u0632 \u0627\u0633\u062A\u062E\u062F\u0627\u0645\u0647\u0627 \u0643\u0646\u062A\u0627\u0626\u062C \u0644\u0644\u0623\u0637\u0631\u0648\u062D\u0629.","status.invalid_data":"\u0628\u064A\u0627\u0646\u0627\u062A \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629","status.needs_attention":"\u064A\u062D\u062A\u0627\u062C \u0625\u0644\u0649 \u0627\u0646\u062A\u0628\u0627\u0647","status.no_data":"\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A","status.none":"\u0644\u0645 \u064A\u064F\u0628\u0644\u0650\u0651\u063A","status.not_rated":"\u063A\u064A\u0631 \u0645\u0635\u0646\u0651\u0641","status.online":"\u0645\u062A\u0635\u0644","status.out_of_date":"\u0623\u0642\u062F\u0645 \u0645\u0646 24 \u0633\u0627\u0639\u0629","status.prompt_assessment":"\u064A\u062D\u062A\u0627\u062C \u0625\u0644\u0649 \u062A\u0642\u064A\u064A\u0645 \u0639\u0627\u062C\u0644","status.stale":"\u0627\u0644\u0645\u0632\u0627\u0645\u0646\u0629 \u0645\u062A\u0623\u062E\u0631\u0629","status.within_range":"\u0636\u0645\u0646 \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u0645\u0631\u062C\u0639\u064A","task.abandoned":"\u0645\u062A\u0631\u0648\u0643\u0629","task.assisted":"\u0628\u0645\u0633\u0627\u0639\u062F\u0629","task.not_started":"\u0644\u0645 \u062A\u0628\u062F\u0623","task.unassisted":"\u062F\u0648\u0646 \u0645\u0633\u0627\u0639\u062F\u0629","time.noReport":"\u0644\u0627 \u062A\u0648\u062C\u062F \u062A\u0642\u0627\u0631\u064A\u0631 \u0628\u0639\u062F","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"\u0648\u0642\u062A \u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641","title.doctors":"\u0645\u0631\u0627\u062C\u0639\u0629 \u0627\u0644\u0623\u0637\u0628\u0627\u0621","title.research":"\u0645\u0624\u0634\u0631\u0627\u062A \u0627\u0644\u0628\u062D\u062B RQ1\u2013RQ4","title.users":"\u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u0648\u0646 \u0627\u0644\u0645\u0633\u062C\u0651\u0644\u0648\u0646","topbar.menu":"\u0641\u062A\u062D \u0627\u0644\u062A\u0646\u0642\u0644","topbar.never":"\u0644\u0645 \u064A\u062A\u0645 \u0627\u0644\u062A\u062D\u062F\u064A\u062B \u0628\u0639\u062F","topbar.refresh":"\u062A\u062D\u062F\u064A\u062B","topbar.updated":"\u062A\u0645 \u0627\u0644\u062A\u062D\u062F\u064A\u062B {time}","type.blood_pressure":"\u0636\u063A\u0637 \u0627\u0644\u062F\u0645","type.care_attention":"\u062A\u0646\u0628\u064A\u0647 \u0631\u0639\u0627\u064A\u0629","type.data_gap":"\u0641\u062C\u0648\u0629 \u0628\u064A\u0627\u0646\u0627\u062A","type.gesture":"\u0625\u064A\u0645\u0627\u0621\u0629","type.heart_rate":"\u0645\u0639\u062F\u0644 \u0636\u0631\u0628\u0627\u062A \u0627\u0644\u0642\u0644\u0628","type.hrv":"\u062A\u0642\u0644\u0628 \u0646\u0628\u0636 \u0627\u0644\u0642\u0644\u0628","type.operating_state":"\u062D\u0627\u0644\u0629 \u0627\u0644\u062A\u0634\u063A\u064A\u0644","type.raw_event":"\u062D\u0632\u0645\u0629 \u0627\u0644\u062E\u0627\u062A\u0645","type.record":"\u0633\u062C\u0644","type.reminder":"\u062A\u0630\u0643\u064A\u0631","type.sleep":"\u0627\u0644\u0646\u0648\u0645","type.sleep_session":"\u062C\u0644\u0633\u0629 \u0646\u0648\u0645","type.spo2":"\u0623\u0643\u0633\u062C\u064A\u0646 \u0627\u0644\u062F\u0645","type.steps":"\u0627\u0644\u062E\u0637\u0648\u0627\u062A","type.stress":"\u0627\u0644\u0625\u062C\u0647\u0627\u062F","type.sus":"\u0627\u0633\u062A\u0628\u064A\u0627\u0646 SUS","type.temperature":"\u062D\u0631\u0627\u0631\u0629 \u0627\u0644\u062C\u0633\u0645","type.usability_task":"\u0645\u0647\u0645\u0629 \u0642\u0627\u0628\u0644\u064A\u0629 \u0627\u0644\u0627\u0633\u062A\u062E\u062F\u0627\u0645","type.worn_state":"\u062D\u0627\u0644\u0629 \u0627\u0644\u0627\u0631\u062A\u062F\u0627\u0621","user.logout":"\u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062E\u0631\u0648\u062C","user.signedIn":"\u062A\u0645 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644","users.actions":"\u0625\u062C\u0631\u0627\u0621\u0627\u062A","users.add":"\u0625\u0636\u0627\u0641\u0629 \u062D\u0633\u0627\u0628","users.colCreated":"\u0627\u0644\u062A\u0633\u062C\u064A\u0644","users.colEmail":"\u0627\u0644\u0628\u0631\u064A\u062F","users.colKind":"\u0627\u0644\u062D\u0633\u0627\u0628","users.colLastLogin":"\u0622\u062E\u0631 \u062F\u062E\u0648\u0644","users.colName":"\u0627\u0644\u0627\u0633\u0645","users.colRole":"\u0627\u0644\u062F\u0648\u0631","users.colStatus":"\u0627\u0644\u062D\u0627\u0644\u0629","users.disable":"\u0625\u064A\u0642\u0627\u0641","users.displayName":"\u0627\u0644\u0627\u0633\u0645 \u0627\u0644\u0645\u0639\u0631\u0648\u0636","users.edit":"\u062A\u0639\u062F\u064A\u0644","users.emailBind":"Gmail \u0627\u0644\u0645\u0631\u062A\u0628\u0637","users.emptyText":"\u062C\u0631\u0651\u0628 \u0639\u0646\u0648\u0627\u0646\u0627\u064B \u0623\u0648 \u062F\u0648\u0631\u0627\u064B \u0622\u062E\u0631.","users.emptyTitle":"\u0644\u0627 \u064A\u0648\u062C\u062F \u0645\u0633\u062A\u062E\u062F\u0645\u0648\u0646","users.enable":"\u062A\u0641\u0639\u064A\u0644","users.forbidden":"\u0644\u0644\u0645\u0633\u0624\u0648\u0644\u064A\u0646 \u0641\u0642\u0637","users.generate":"\u062A\u0648\u0644\u064A\u062F","users.kindClient":"\u0627\u0644\u062A\u0637\u0628\u064A\u0642","users.kindConsole":"\u0627\u0644\u0644\u0648\u062D\u0629","users.loading":"\u062C\u0627\u0631\u064D \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646","users.manage":"\u0625\u062F\u0627\u0631\u0629","users.network":"\u062A\u0639\u0630\u0631 \u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646","users.neverLogin":"\u0644\u0627 \u062F\u062E\u0648\u0644 \u0628\u0639\u062F","users.password":"\u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u062C\u062F\u064A\u062F\u0629","users.passwordHint":"\u064A\u0645\u0643\u0646 \u062A\u0648\u0644\u064A\u062F \u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u0645\u0639\u0642\u062F\u0629 \u062B\u0645 \u062A\u0639\u062F\u064A\u0644\u0647\u0627 \u0642\u0628\u0644 \u0627\u0644\u062D\u0641\u0638. \u0627\u062A\u0631\u0643 \u0627\u0644\u062D\u0642\u0644 \u0641\u0627\u0631\u063A\u0627\u064B \u0644\u0644\u0625\u0628\u0642\u0627\u0621 \u0639\u0644\u0649 \u0627\u0644\u062D\u0627\u0644\u064A\u0629.","users.role":"\u0627\u0644\u062F\u0648\u0631","users.roleAll":"\u0643\u0644 \u0627\u0644\u0623\u062F\u0648\u0627\u0631","users.save":"\u062D\u0641\u0638 \u0627\u0644\u062D\u0633\u0627\u0628","users.schemaHint":"\u064A\u0646\u0634\u0626\u0647\u0627 \u0627\u0644\u062E\u0627\u062F\u0645 \u0627\u0644\u0622\u0646. \u0623\u0639\u062F \u0627\u0644\u0645\u062D\u0627\u0648\u0644\u0629 \u0628\u0639\u062F \u0644\u062D\u0638\u0629.","users.schemaMissing":"\u062C\u062F\u0627\u0648\u0644 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u063A\u064A\u0631 \u062C\u0627\u0647\u0632\u0629","users.search":"\u0628\u0631\u064A\u062F Gmail","users.searchAction":"\u0628\u062D\u062B","users.searchHint":"\u0627\u0644\u0639\u0646\u0648\u0627\u0646 \u0643\u0627\u0645\u0644\u0627\u064B \u0623\u0648 \u062C\u0632\u0621 \u0645\u0646\u0647","users.serverError":"\u062A\u0639\u0630\u0631 \u0639\u0631\u0636 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646 \u0627\u0644\u0645\u0633\u062C\u0644\u064A\u0646","users.serverHint":"\u0633\u064F\u062C\u0651\u0644 \u0627\u0644\u0639\u0637\u0644 \u0639\u0644\u0649 \u0627\u0644\u062E\u0627\u062F\u0645 \u0648\u0644\u0645 \u062A\u064F\u0639\u0631\u0636 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A.","users.statusActive":"\u0646\u0634\u0637","users.statusDisabled":"\u0645\u0648\u0642\u0648\u0641","users.sub":"\u0627\u0628\u062D\u062B \u0639\u0646 \u062D\u0633\u0627\u0628\u0627\u062A Gmail \u0648\u0645\u0633\u0624\u0648\u0644\u064A \u0644\u0648\u062D\u0629 \u0627\u0644\u0625\u062F\u0627\u0631\u0629.","users.unbind":"\u0641\u0643 \u0631\u0628\u0637 \u0627\u0644\u0628\u0631\u064A\u062F","users.username":"\u0627\u0633\u0645 \u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645","value.bp":"\u0636\u063A\u0637 \u0627\u0644\u062F\u0645 {sys}/{dia} \u0645\u0644\u0645 \u0632\u0626\u0628\u0642","value.bpPulse":"\u0636\u063A\u0637 \u0627\u0644\u062F\u0645 {sys}/{dia} \u0645\u0644\u0645 \u0632\u0626\u0628\u0642 \xB7 \u0627\u0644\u0646\u0628\u0636 {pulse}","value.gesture":"\u0625\u064A\u0645\u0627\u0621\u0629 \xB7 \u2066{hex}\u2069","value.heart_rate":"\u0645\u0639\u062F\u0644 \u0627\u0644\u0642\u0644\u0628 {bpm} \u0646\u0628\u0636\u0629/\u062F","value.hrv":"\u062A\u0642\u0644\u0628 \u0627\u0644\u0646\u0628\u0636 {v} ms","value.minutes":"{v} \u062F\u0642\u064A\u0642\u0629","value.notWorn":"\u063A\u064A\u0631 \u0645\u0631\u062A\u062F\u0649","value.opState":"\u0627\u0644\u062A\u0634\u063A\u064A\u0644 {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"\u062A\u0630\u0643\u064A\u0631 {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"\u0623\u0643\u0633\u062C\u064A\u0646 \u0627\u0644\u062F\u0645 {v}%","value.steps":"\u0627\u0644\u062E\u0637\u0648\u0627\u062A {v}","value.stress":"\u0627\u0644\u0625\u062C\u0647\u0627\u062F {v}","value.temperature":"\u0627\u0644\u062D\u0631\u0627\u0631\u0629 {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"\u0645\u0631\u062A\u062F\u0649"},"de":{"advice.invalid_data":"Der Wert ist unvollst\xE4ndig oder nicht m\xF6glich. Pr\xFCfen Sie das Ger\xE4t und messen Sie erneut.","advice.needs_attention":"Ruhen Sie sich aus und messen Sie erneut. Bleibt der Wert au\xDFerhalb des Bereichs, informieren Sie eine \xC4rztin, einen Arzt oder Pflegepersonal.","advice.no_data":"Es wurde kein Wert empfangen. Messen Sie erneut.","advice.not_rated":"Der allgemeine Erwachsenenbereich wurde auf diese Messung nicht angewendet. Fragen Sie \xE4rztlich nach, welcher Bereich gilt.","advice.prompt_assessment":"Ruhen Sie eine Minute und messen Sie erneut. Ist das Ergebnis gleich, wenden Sie sich umgehend an eine Arztpraxis oder Gesundheitseinrichtung. Bei Brustschmerzen, Atemnot, Schw\xE4che, Sprachst\xF6rungen oder starkem Unwohlsein rufen Sie sofort den \xF6rtlichen Notruf an.","advice.skin_temperature":"Der Ring misst am Finger. Das ist die Hauttemperatur, nicht die K\xF6rpertemperatur, daher gilt kein Bereich. Pr\xFCfen Sie Fieber mit einem Thermometer.","advice.within_range":"Messen Sie wie gewohnt weiter.","app.brand":"Gesundheit","app.subtitle":"Datenerfassungskonsole","app.title":"Gesundheits-Datenerfassungskonsole","ble.auto":"Fr\xFCher verbundene Ger\xE4te automatisch neu verbinden","ble.conflict":"Konflikt","ble.connect":"Sensor verbinden","ble.connected":"Sensor verbunden. Messwerte werden nacheinander hochgeladen.","ble.connecting":"Die Bluetooth-Auswahl wird ge\xF6ffnet.","ble.disconnect":"Trennen","ble.disconnected":"Sensor getrennt. Werte in der Warteschlange werden weiter hochgeladen.","ble.duplicate":"Doppelt","ble.failed":"Fehlgeschlagen","ble.healthBadge":"Gesundheitsger\xE4t","ble.knownBadge":"Fr\xFCher verbunden","ble.knownLive":"Verbunden","ble.knownNone":"Mit diesem Browser wurde noch kein Ger\xE4t verbunden. Nutzen Sie einmal \u201ESensor verbinden\u201C.","ble.knownNote":"Fr\xFCher verbundene Gesundheitsger\xE4te stehen zuerst, dann andere Gesundheitsger\xE4te, dann alle \xFCbrigen. Sie verbinden sich ohne Chromes Auswahlfenster neu; dessen Reihenfolge kann die Seite nicht \xE4ndern.","ble.knownTitle":"Ger\xE4te, die dieser Browser verwenden kann","ble.knownUnsupported":"Dieser Browser kann fr\xFCher verbundene Ger\xE4te nicht auflisten. W\xE4hlen Sie eines \xFCber \u201ESensor verbinden\u201C.","ble.needHttps":"Bluetooth braucht HTTPS oder localhost.","ble.otherBadge":"Anderes Ger\xE4t","ble.overflow":"Verworfen","ble.ownerEmpty":"Legen Sie zuerst ein Konto an.","ble.ownerText":"Messwerte dieses Blutdruckmessger\xE4ts, dieses Herzfrequenzgurts oder dieses Smart Rings werden dem gew\xE4hlten Konto zugeordnet.","ble.ownerTitle":"Konto w\xE4hlen","ble.queued":"Warteschlange","ble.reconnect":"Verbinden","ble.reconnecting":"Sensor wird neu verbunden \u2026","ble.stored":"Gespeichert","ble.sub":"Das Bluetooth dieses Computers liest ein Blutdruckmessger\xE4t, einen Herzfrequenzgurt oder einen Smart Ring und l\xE4dt ihn mit demselben Ereignisvertrag wie das Telefon hoch.","ble.syncFailed":"Der Kollektor konnte nicht registriert oder der Messwert nicht gehasht werden.","ble.unnamed":"Unbenanntes Ger\xE4t","ble.unsupported":"Dieser Browser hat kein Web Bluetooth. Nutzen Sie Chrome oder Edge am Computer.","ble.waiting":"Kein Sensor verbunden.","chart.aria":"Verlaufsdiagramm","chart.empty":"Noch nicht genug Daten.","chart.metric":"Kennzahl","chart.needTwo":"F\xFCr einen Verlauf werden mindestens zwei Punkte ben\xF6tigt.","chart.noPoints":"Noch keine {label}-Punkte in diesem Zeitraum","chart.points":"{label} \xB7 {n, plural, one{# Punkt} other{# Punkte}} \xB7 Serverempfangszeit (Shanghai)","chart.sub":"Nach Empfangszeit am Server","chart.title":"Verlauf","col.account":"Konto","col.collector":"Erfassungsger\xE4t","col.conflicts":"Konflikte","col.content":"Inhalt","col.device":"Ger\xE4t","col.duplicates":"Doppelte Best\xE4tigungen","col.events":"Ereignisse","col.keptHash":"Behaltener Hash","col.lastReport":"Letzte Meldung","col.lateHash":"Sp\xE4terer Hash","col.name":"Name","col.opState":"Betriebszustand","col.sensor":"Sensor","col.status":"Status","col.time":"Zeit","collectors.all":"Alle Erfassungsger\xE4te","collectors.sub":"Als veraltet markiert, wenn 15 Minuten lang kein neuer Beleg eintrifft","collectors.title":"Status der Erfassungsger\xE4te","common.close":"Schlie\xDFen","common.loading":"Wird geladen","common.wait":"Einen Moment.","device.counts":"Ereignisse {events} \xB7 Konflikte {conflicts} \xB7 Duplikate {duplicates}","device.lastReport":"Letzte Meldung {when}","device.noReceipt":"Noch keine Belege","device.noSensor":"Noch kein Sensor","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"Das Smartphone registriert sich beim \xD6ffnen der App.","devices.emptyTable":"Registrierte Erfassungsger\xE4te erscheinen in dieser Tabelle.","devices.emptyTitle":"Noch keine Erfassungsger\xE4te","devices.sub":"Die Smartphone-App registriert sich selbst. Administratoren k\xF6nnen Ger\xE4te auch in den Einstellungen hinzuf\xFCgen.","doctors.all":"Alle","doctors.approve":"Freigeben","doctors.approved":"Freigegeben","doctors.credential":"Lizenz","doctors.download":"Datei \xF6ffnen","doctors.email":"Gmail-Adresse","doctors.emailHint":"Vollst\xE4ndige oder teilweise Adresse","doctors.emptyText":"Anderen Status oder andere Adresse versuchen.","doctors.emptyTitle":"Keine \xC4rzte","doctors.hospital":"Einrichtung","doctors.license":"Lizenznummer","doctors.loading":"\xC4rzte werden geladen","doctors.network":"\xC4rztinnen und \xC4rzte konnten nicht geladen werden","doctors.note":"Hinweis","doctors.pending":"Offen","doctors.reject":"Ablehnen","doctors.rejected":"Abgelehnt","doctors.schemaHint":"Der Server legt sie an. Bitte kurz erneut versuchen.","doctors.schemaMissing":"\xC4rztetabellen sind noch nicht bereit","doctors.serverError":"\xC4rztinnen und \xC4rzte konnten nicht gelistet werden","doctors.serverHint":"Der Fehler steht im Serverprotokoll.","doctors.specialty":"Fachgebiet","doctors.status":"Status","doctors.sub":"Verschreiben ist erst nach Freigabe m\xF6glich.","doctors.unverified":"Nicht eingereicht","doctors.view":"Lizenz ansehen","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"Administratorrechte erforderlich","err.badRequest":"Die Anfrage ist ung\xFCltig","err.busy":"Der Server ist ausgelastet. Bitte gleich erneut versuchen.","err.conflict":"Konflikt mit einem vorhandenen Datensatz","err.deviceNotFound":"Dieses Erfassungsger\xE4t existiert nicht","err.forbidden":"Dazu sind Sie nicht berechtigt","err.generic":"Vorgang fehlgeschlagen ({status})","err.gmailRequired":"Die verkn\xFCpfte E-Mail muss eine Gmail-Adresse sein","err.invalidCredentials":"Benutzername oder Passwort falsch","err.network":"Server nicht erreichbar","err.notFound":"Nicht gefunden","err.profileInvalid":"Das Alter muss eine ganze Zahl von 0 bis 130 sein","err.relogin":"Bitte erneut anmelden","err.saveDevice":"Erfassungsger\xE4t konnte nicht gespeichert werden","err.server":"Serverfehler. Bitte gleich erneut versuchen.","err.tooLarge":"Die Anfrage ist zu gro\xDF","export.csv":"Ereignisse CSV","export.csvHint":"Empfangszeit, Ger\xE4t und Werte","export.failed":"Export fehlgeschlagen","export.json":"Ereignisse JSON","export.jsonHint":"Rohes Belegprotokoll","export.note":"Exporte sind Rohbelege und Zusammenfassungen des Servers. Ohne Referenzdaten sind RQ-Quoten not_evaluable und d\xFCrfen nicht als Ergebnisse der Abschlussarbeit berichtet werden.","export.recon":"Abgleich JSON","export.reconHint":"Anzahl gespeichert, doppelt und Konflikte","export.rq1":"RQ1 JSON","export.rq1Hint":"Best\xE4tigung und Zustellung von Erinnerungen","export.rq2":"RQ2 JSON","export.rq2Hint":"Konfusionsmatrix der Referenzdaten","export.rq3":"RQ3 JSON","export.rq3Hint":"Upload-Belege","export.rq4":"RQ4 JSON","export.rq4Hint":"Aufgaben und SUS","filter.account":"Konto","filter.allAccounts":"Alle Konten","filter.allDevices":"Alle Ger\xE4te","filter.allTypes":"Alle Typen","filter.device":"Ger\xE4t","filter.time":"Zeitraum","filter.type":"Typ","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"Blutdruckmessger\xE4t","kind.collector":"Erfassungsger\xE4t","kind.heart_rate":"Herzfrequenzgurt","kind.ring":"Ring","kpi.conflictsHint":"Erster Beleg wird behalten","kpi.devices":"Ger\xE4te","kpi.devicesHint":"Registrierte Erfassungsger\xE4te","kpi.duplicatesHint":"Gleicher Hash erneut hochgeladen","kpi.events":"Ereignisse gesamt","kpi.eventsHint":"Alle gespeichert","kpi.none":"Keine","kpi.today":"Ereignisse heute","kpi.todayHint":"Zeitzone Shanghai \xB7 innerhalb der letzten 100","lang.label":"Sprache","lang.name":"Deutsch","lang.system":"System","login.clientHint":"Patienten, \xC4rztinnen und Pflegepersonen melden sich in der App mit Gmail an. Diese Seite ist nur die Datenkonsole.","login.download":"Android-App herunterladen","login.downloadHint":"Sie k\xF6nnen die App selbst auf dem Telefon installieren. Dieses Paket ist f\xFCr 64-Bit-Android-Telefone.","login.failed":"Anmeldung fehlgeschlagen","login.foot":"Diese Konsole zeigt nur Kopien, die der Server erhalten hat. Die letzten 100 Zeilen sind weder ein Verlustbericht noch Ergebnisse der Abschlussarbeit.","login.hidePassword":"Verbergen","login.password":"Passwort","login.role":"Anmeldung f\xFCr Pflegende / Administratoren","login.showPassword":"Zeigen","login.submit":"Anmelden","login.username":"Benutzername","nav.collect":"Bluetooth-Erfassung","nav.devices":"Erfassungsger\xE4te","nav.doctors":"Arztpr\xFCfung","nav.exports":"Exporte","nav.overview":"\xDCbersicht","nav.reconcile":"Abgleich","nav.records":"Datens\xE4tze","nav.research":"Forschungskennzahlen","nav.settings":"Einstellungen","nav.users":"Registrierte Nutzer","op.AUTH_FAILURE":"Authentifizierung fehlgeschlagen","op.BLE_DISCONNECTED":"Bluetooth getrennt","op.CLOCK_DEGRADED":"Uhr unzuverl\xE4ssig","op.NETWORK_DEGRADED":"Netzwerk eingeschr\xE4nkt","op.NOMINAL":"Normal","pager.label":"Seite {page} von {pages} \xB7 {total, plural, one{# Zeile} other{# Zeilen}}","pager.next":"Weiter","pager.none":"Keine passenden Datens\xE4tze","pager.prev":"Zur\xFCck","pair.copied":"Kopiert","pair.copy":"Kopieren","pair.dialogTitle":"Kopplungscode","pair.generate":"Kopplungscode erzeugen","pair.note":"Ger\xE4t {device} \xB7 10 Minuten g\xFCltig \xB7 nur einmal verwendbar","pair.sub":"10 Minuten g\xFCltig, verf\xE4llt nach einmaliger Nutzung.","pair.title":"6-stelliger Kopplungscode","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 Stunden","range.30d":"30 Tage","range.7d":"7 Tage","range.all":"Alle","range.allTime":"Gesamter Zeitraum","reading.notDiagnosis":"Eine einzelne Messung ist keine Diagnose. Der Bereich ist allgemein und kein pers\xF6nlicher Zielwert.","reading.range":"Allgemeiner Referenzbereich f\xFCr Erwachsene: {range}","reading.ruleSet":"Regelsatz {version}. Medizinische Validierung steht aus.","reason.missingItem":"Ein Item fehlt","reason.noAttempts":"Keine Annahmeversuche","reason.noFired":"Keine ausgel\xF6sten Erinnerungen im Ger\xE4teprotokoll","reason.noNegative":"Keine zugeordneten negativen Referenzzeilen","reason.noObserver":"Keine vom Beobachter markierten g\xFCltigen Erinnerungen","reason.noPositive":"Keine zugeordneten positiven Referenzzeilen","reason.outOfRange":"Ein Item liegt au\xDFerhalb von 1\u20135","recon.emptyText":"Erneute Uploads mit identischem Inhalt erscheinen hier nicht.","recon.emptyTitle":"Keine Konflikte","recon.hint":"Serverbelege, keine Verlustsch\xE4tzung","recon.records":"Konfliktdatens\xE4tze","recon.sub":"Kommt eine event_id mit anderem payload_hash an, wird der erste Beleg behalten.","records.emptyText":"Versuchen Sie einen anderen Typ, ein anderes Ger\xE4t oder einen anderen Zeitraum.","records.emptyTitle":"Keine Datens\xE4tze","records.note":"Die letzten 100 Belege. Klicken Sie auf eine Zeile, um das Roh-JSON zu sehen.","records.summary":"Letzter Wert je Messung","role.admin":"Administrator","role.caregiver":"Pflegende Person","role.doctor":"Arzt","role.patient":"Patient","role.user":"Benutzer","rq.ack_rate":"Best\xE4tigungsquote","rq.computed":"Berechnet","rq.delivery_rate":"Beobachtete Zustellquote","rq.duplicate_attempt_rate":"Quote doppelter Versuche","rq.fraction":"{num} / {den}","rq.integrity":"Ohne echte Datens\xE4tze bleiben alle Quoten not_evaluable. Die Konsole erfindet keine Ergebnisse.","rq.loadingText":"RQ1 bis RQ4 stammen aus den Export-Endpunkten.","rq.loadingTitle":"Forschungskennzahlen werden geladen","rq.miss_rate":"Verpasst-Quote","rq.notEvaluable":"Noch nicht auswertbar","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"Quoten aus dem Ger\xE4teprotokoll verwenden nur Erinnerungsereignisse. Die beobachtete Zustellquote bleibt not_evaluable, bis ein unabh\xE4ngiges Protokoll g\xFCltige Zeilen enth\xE4lt. Eine leere Ausgabe ist keine gemessene Null.","rq.note2":"Nur Referenzzeilen mit gleicher device_id und match_key wie ein Ger\xE4teereignis flie\xDFen in die Konfusionsmatrix ein. Nicht zugeordnete Zeilen gelten nicht als Fehler.","rq.note3":"Gez\xE4hlt werden Annahmeversuche am Server. Ausstehende Ereignisse, die das Smartphone nie verlassen haben, sind hier nicht sichtbar. Dies ist keine Sch\xE4tzung von Datenverlust.","rq.note4":"SUS wird nur bewertet, wenn q1 bis q10 vollst\xE4ndig vorliegen. Ein fehlendes Item ergibt keine Gesamtpunktzahl. Aufgabenzahlen sind protokollierte Ergebnisse, keine abgeschlossene Ethikstudie.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"Sensitivit\xE4t","rq.rq1":"RQ1 Erinnerungen","rq.rq2":"RQ2 Referenzdaten","rq.rq3":"RQ3 Belege","rq.rq4":"RQ4 Usability","rq.specificity":"Spezifit\xE4t","rq.stored":"Gespeichert","rq.summary":"Zusammenfassung","rq.sus":"SUS {status}","rq.unmatched":"Nicht zugeordnete Referenzdaten, nicht als Fehler gez\xE4hlt","series.blood_pressure":"Systolischer Blutdruck","series.heart_rate":"Herzfrequenz","series.hrv":"Herzfrequenzvariabilit\xE4t","series.spo2":"Blutsauerstoff","series.steps":"Schritte","series.stress":"Stress","series.temperature":"K\xF6rpertemperatur","settings.deviceId":"Ger\xE4te-ID","settings.googleAndroid":"Android-Client-ID","settings.googleEnabled":"Schalter f\xFCr Google","settings.googleIos":"iOS-Client-ID","settings.googleOff":"Aus","settings.googleOn":"Ein","settings.googleRedirect":"Weiterleitungs-URI","settings.googleSave":"Google-Anmeldung speichern","settings.googleSaved":"Google-Anmeldung gespeichert","settings.googleSecret":"Client-Geheimnis","settings.googleSecretHint":"Leer lassen, um das gespeicherte Geheimnis zu behalten.","settings.googleSecretMissing":"Kein Geheimnis gespeichert","settings.googleSecretSet":"Ein Geheimnis ist gespeichert","settings.googleSub":"Die App darf die Client-IDs lesen. Das Client-Geheimnis bleibt auf dem Server und wird nie vollst\xE4ndig gezeigt.","settings.googleTitle":"Google-Anmeldung","settings.googleWeb":"Web-Client-ID","settings.lockText":"Pflegende k\xF6nnen Daten ansehen. Ger\xE4teregistrierung und Kopplungscodes sind Administratoren vorbehalten.","settings.lockTitle":"Administrator erforderlich","settings.register":"Registrieren","settings.registerSub":"F\xFCr Smartphones, die sich nicht selbst registriert haben.","settings.registerTitle":"Erfassungsger\xE4t registrieren","side.note":"Die letzten 100 Zeilen sind eine Sichtbarkeitsansicht, kein Verlustbericht, und d\xFCrfen nicht als Ergebnisse der Abschlussarbeit dienen.","status.invalid_data":"Ung\xFCltige Daten","status.needs_attention":"Beachten","status.no_data":"Keine Daten","status.none":"Nie gemeldet","status.not_rated":"Nicht bewertet","status.online":"Online","status.out_of_date":"\xC4lter als 24 Stunden","status.prompt_assessment":"Zeitnahe Abkl\xE4rung n\xF6tig","status.stale":"Synchronisierung veraltet","status.within_range":"Im Referenzbereich","task.abandoned":"Abgebrochen","task.assisted":"Mit Hilfe","task.not_started":"Nicht begonnen","task.unassisted":"Ohne Hilfe","time.noReport":"Noch keine Meldungen","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"Zeit unbekannt","title.doctors":"Arztpr\xFCfung","title.research":"Forschungskennzahlen RQ1\u2013RQ4","title.users":"Registrierte Nutzer","topbar.menu":"Navigation \xF6ffnen","topbar.never":"Noch nicht aktualisiert","topbar.refresh":"Aktualisieren","topbar.updated":"Aktualisiert {time}","type.blood_pressure":"Blutdruck","type.care_attention":"Pflegehinweis","type.data_gap":"Datenl\xFCcke","type.gesture":"Geste","type.heart_rate":"Herzfrequenz","type.hrv":"Herzfrequenzvariabilit\xE4t","type.operating_state":"Betriebszustand","type.raw_event":"Ringpaket","type.record":"Datensatz","type.reminder":"Erinnerung","type.sleep":"Schlaf","type.sleep_session":"Schlafphase","type.spo2":"Blutsauerstoff","type.steps":"Schritte","type.stress":"Stress","type.sus":"SUS-Fragebogen","type.temperature":"K\xF6rpertemperatur","type.usability_task":"Usability-Aufgabe","type.worn_state":"Tragestatus","user.logout":"Abmelden","user.signedIn":"Angemeldet","users.actions":"Aktionen","users.add":"Konto hinzuf\xFCgen","users.colCreated":"Registriert","users.colEmail":"E-Mail","users.colKind":"Konto","users.colLastLogin":"Letzte Anmeldung","users.colName":"Name","users.colRole":"Rolle","users.colStatus":"Status","users.disable":"Deaktivieren","users.displayName":"Anzeigename","users.edit":"Bearbeiten","users.emailBind":"Gebundene Gmail","users.emptyText":"Andere Adresse oder Rolle versuchen.","users.emptyTitle":"Keine Nutzer","users.enable":"Aktivieren","users.forbidden":"Nur f\xFCr Administratoren","users.generate":"Erzeugen","users.kindClient":"App","users.kindConsole":"Konsole","users.loading":"Nutzer werden geladen","users.manage":"Verwalten","users.network":"Nutzer konnten nicht geladen werden","users.neverLogin":"Noch keine Anmeldung","users.password":"Neues Passwort","users.passwordHint":"Erzeugen Sie ein komplexes Passwort und bearbeiten Sie es vor dem Speichern. Leer lassen beh\xE4lt das aktuelle Passwort.","users.role":"Rolle","users.roleAll":"Alle Rollen","users.save":"Konto speichern","users.schemaHint":"Der Server legt sie an. Bitte kurz erneut versuchen.","users.schemaMissing":"Kontotabellen sind noch nicht bereit","users.search":"Gmail-Adresse","users.searchAction":"Suchen","users.searchHint":"Vollst\xE4ndige oder teilweise Adresse","users.serverError":"Registrierte Konten konnten nicht geladen werden","users.serverHint":"Der Fehler steht im Serverprotokoll. Kontodaten wurden nicht angezeigt.","users.statusActive":"Aktiv","users.statusDisabled":"Deaktiviert","users.sub":"Gmail-Konten und Konsolenadministratoren suchen.","users.unbind":"E-Mail l\xF6sen","users.username":"Benutzername","value.bp":"Blutdruck {sys}/{dia} mmHg","value.bpPulse":"Blutdruck {sys}/{dia} mmHg \xB7 Puls {pulse}","value.gesture":"Geste \xB7 \u2066{hex}\u2069","value.heart_rate":"Herzfrequenz {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v} Min.","value.notWorn":"Nicht getragen","value.opState":"Betrieb {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"Erinnerung {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"Blutsauerstoff {v} %","value.steps":"Schritte {v}","value.stress":"Stress {v}","value.temperature":"Temperatur {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"Getragen"},"en":{"advice.invalid_data":"The value is incomplete or not possible. Check the device and measure again.","advice.needs_attention":"Rest, then measure again. If it stays outside the range, tell a doctor or health worker.","advice.no_data":"No value was received. Measure again.","advice.not_rated":"The general adult range was not applied to this reading. Ask a doctor which range applies.","advice.prompt_assessment":"Rest for a minute and measure again. If the result is the same, contact a doctor or health facility without delay. If the person has chest pain, trouble breathing, weakness, trouble speaking or feels very unwell, call the local emergency number now.","advice.skin_temperature":"The ring measures at the finger. This is skin temperature, not body temperature, so no range applies. Use a thermometer to check for fever.","advice.within_range":"Continue your usual measurements.","app.brand":"Health","app.subtitle":"Data Collection Console","app.title":"Health Data Collection Console","ble.auto":"Reconnect devices connected before automatically","ble.conflict":"Conflict","ble.connect":"Connect sensor","ble.connected":"Sensor connected. Readings upload one at a time.","ble.connecting":"Opening the Bluetooth picker.","ble.disconnect":"Disconnect","ble.disconnected":"Sensor disconnected. Queued readings keep uploading.","ble.duplicate":"Duplicate","ble.failed":"Failed","ble.healthBadge":"Health device","ble.knownBadge":"Connected before","ble.knownLive":"Connected","ble.knownNone":"No device has been connected from this browser yet. Use Connect sensor once.","ble.knownNote":"Health devices connected before come first, then other health devices, then everything else. They reconnect without Chrome's picker, whose own order the page cannot change.","ble.knownTitle":"Devices this browser can use","ble.knownUnsupported":"This browser cannot list devices connected before. Use Connect sensor to pick one.","ble.needHttps":"Bluetooth needs HTTPS or localhost.","ble.otherBadge":"Other device","ble.overflow":"Dropped","ble.ownerEmpty":"Add an account before collecting.","ble.ownerText":"Readings from this blood-pressure monitor, heart-rate strap, or Smart Ring are stored for the selected account.","ble.ownerTitle":"Choose an account","ble.queued":"Queued","ble.reconnect":"Connect","ble.reconnecting":"Reconnecting to the sensor\u2026","ble.stored":"Stored","ble.sub":"Use this computer's Bluetooth to read a blood-pressure monitor, heart-rate strap, or Smart Ring, and upload it with the same event contract as the phone.","ble.syncFailed":"Could not register the collector or hash the reading.","ble.unnamed":"Unnamed device","ble.unsupported":"This browser has no Web Bluetooth. Use Chrome or Edge on a computer.","ble.waiting":"No sensor connected.","chart.aria":"Trend chart","chart.empty":"Not enough data yet.","chart.metric":"Metric","chart.needTwo":"At least two points are needed to draw a trend.","chart.noPoints":"No {label} points in this time range yet","chart.points":"{label} \xB7 {n, plural, one{# point} other{# points}} \xB7 server receipt time (Shanghai)","chart.sub":"By server receipt time","chart.title":"Trend","col.account":"Account","col.collector":"Collector","col.conflicts":"Conflicts","col.content":"Content","col.device":"Collector","col.duplicates":"Duplicate acks","col.events":"Events","col.keptHash":"Kept hash","col.lastReport":"Last report","col.lateHash":"Later hash","col.name":"Name","col.opState":"Operating state","col.sensor":"Sensor","col.status":"Status","col.time":"Time","collectors.all":"All collectors","collectors.sub":"Marked as stale when no new receipt arrives for 15 minutes","collectors.title":"Collector status","common.close":"Close","common.loading":"Loading","common.wait":"One moment.","device.counts":"Events {events} \xB7 Conflicts {conflicts} \xB7 Duplicates {duplicates}","device.lastReport":"Last report {when}","device.noReceipt":"No receipts yet","device.noSensor":"No sensor yet","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"The phone registers itself when the app opens.","devices.emptyTable":"Registered collectors will appear in this table.","devices.emptyTitle":"No collectors yet","devices.sub":"The phone app registers itself. Administrators can also add collectors in Settings.","doctors.all":"All","doctors.approve":"Approve","doctors.approved":"Approved","doctors.credential":"License","doctors.download":"Open file","doctors.email":"Gmail address","doctors.emailHint":"Full or partial address","doctors.emptyText":"Try another status or address.","doctors.emptyTitle":"No doctors","doctors.hospital":"Hospital","doctors.license":"License number","doctors.loading":"Loading doctors","doctors.network":"Could not load doctors","doctors.note":"Review note","doctors.pending":"Pending","doctors.reject":"Reject","doctors.rejected":"Rejected","doctors.schemaHint":"The server is creating them. Try again in a moment.","doctors.schemaMissing":"Doctor tables are not ready","doctors.serverError":"Could not list doctors","doctors.serverHint":"The failure was logged on the server.","doctors.specialty":"Specialty","doctors.status":"Status","doctors.sub":"Review licenses before a doctor can prescribe.","doctors.unverified":"Not submitted","doctors.view":"View license","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"Administrator permission required","err.badRequest":"The request was not valid","err.busy":"The server is busy. Try again shortly.","err.conflict":"Conflicts with an existing record","err.deviceNotFound":"No such collector","err.forbidden":"You are not allowed to do this","err.generic":"The operation failed ({status})","err.gmailRequired":"The bound email must be a Gmail address","err.invalidCredentials":"Wrong username or password","err.network":"Cannot reach the server","err.notFound":"Not found","err.profileInvalid":"Age must be a whole number from 0 to 130","err.relogin":"Please sign in again","err.saveDevice":"Could not save the collector","err.server":"Server error. Try again shortly.","err.tooLarge":"The request is too large","export.csv":"Events CSV","export.csvHint":"Receipt time, collector, and values","export.failed":"Export failed","export.json":"Events JSON","export.jsonHint":"Raw receipt log","export.note":"Exports are raw server receipts and summaries. Without ground truth, RQ ratios are not_evaluable and must not be reported as thesis results.","export.recon":"Reconciliation JSON","export.reconHint":"Stored, duplicate, and conflict counts","export.rq1":"RQ1 JSON","export.rq1Hint":"Reminder acknowledgement and delivery","export.rq2":"RQ2 JSON","export.rq2Hint":"Ground-truth confusion matrix","export.rq3":"RQ3 JSON","export.rq3Hint":"Upload receipts","export.rq4":"RQ4 JSON","export.rq4Hint":"Tasks and SUS","filter.account":"Account","filter.allAccounts":"All accounts","filter.allDevices":"All collectors","filter.allTypes":"All types","filter.device":"Collector","filter.time":"Time","filter.type":"Type","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"Blood pressure monitor","kind.collector":"Collector","kind.heart_rate":"Heart rate strap","kind.ring":"Ring","kpi.conflictsHint":"First receipt kept","kpi.devices":"Collectors","kpi.devicesHint":"Registered collectors","kpi.duplicatesHint":"Same hash uploaded again","kpi.events":"Total events","kpi.eventsHint":"All stored","kpi.none":"None","kpi.today":"Events today","kpi.todayHint":"Shanghai time \xB7 within the latest 100","lang.label":"Language","lang.name":"English","lang.system":"System","login.clientHint":"Patients, doctors, and caregivers sign in with Gmail in the app. This page is only the data console.","login.download":"Download the Android app","login.downloadHint":"You can install the app on your own phone. This package is for 64-bit Android phones.","login.failed":"Sign-in failed","login.foot":"This console only shows copies the server has received. The latest 100 rows are not a loss report and are not thesis results.","login.hidePassword":"Hide","login.password":"Password","login.role":"Caregiver / administrator sign-in","login.showPassword":"Show","login.submit":"Sign in","login.username":"Username","nav.collect":"Bluetooth collect","nav.devices":"Collectors","nav.doctors":"Doctor reviews","nav.exports":"Exports","nav.overview":"Overview","nav.reconcile":"Reconciliation","nav.records":"Records","nav.research":"Research metrics","nav.settings":"Settings","nav.users":"Registered users","op.AUTH_FAILURE":"Authentication failed","op.BLE_DISCONNECTED":"Bluetooth disconnected","op.CLOCK_DEGRADED":"Clock unreliable","op.NETWORK_DEGRADED":"Network degraded","op.NOMINAL":"Normal","pager.label":"Page {page} of {pages} \xB7 {total, plural, one{# row} other{# rows}}","pager.next":"Next","pager.none":"No matching records","pager.prev":"Previous","pair.copied":"Copied","pair.copy":"Copy","pair.dialogTitle":"Pairing code","pair.generate":"Generate pairing code","pair.note":"Collector {device} \xB7 valid for 10 minutes \xB7 single use","pair.sub":"Valid for 10 minutes and expires after one use.","pair.title":"6-digit pairing code","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 hours","range.30d":"30 days","range.7d":"7 days","range.all":"All","range.allTime":"All time","reading.notDiagnosis":"One reading is not a diagnosis. The range is general and is not a personal target.","reading.range":"General adult reference range: {range}","reading.ruleSet":"Rule set {version}. Medical validation is pending.","reason.missingItem":"An item is missing","reason.noAttempts":"No ingest attempts","reason.noFired":"No fired reminders in the device journal","reason.noNegative":"No negative matched ground-truth rows","reason.noObserver":"No observer-marked eligible reminders","reason.noPositive":"No positive matched ground-truth rows","reason.outOfRange":"An item is outside 1\u20135","recon.emptyText":"Re-uploads with identical content do not appear here.","recon.emptyTitle":"No conflicts","recon.hint":"Server receipts, not a loss estimate","recon.records":"Conflict records","recon.sub":"When one event_id arrives with a different payload_hash, the first receipt is kept.","records.emptyText":"Try another type, collector, or time range.","records.emptyTitle":"No records","records.note":"Latest 100 receipts. Click a row to see the raw JSON.","records.summary":"Latest reading of each measurement","role.admin":"Administrator","role.caregiver":"Caregiver","role.doctor":"Doctor","role.patient":"Patient","role.user":"User","rq.ack_rate":"Acknowledgement rate","rq.computed":"Computed","rq.delivery_rate":"Observer delivery rate","rq.duplicate_attempt_rate":"Duplicate attempt rate","rq.fraction":"{num} / {den}","rq.integrity":"Without real records every ratio stays not_evaluable. The console never fills in results.","rq.loadingText":"RQ1 to RQ4 come from the export endpoints.","rq.loadingTitle":"Loading research metrics","rq.miss_rate":"Miss rate","rq.notEvaluable":"Not evaluable yet","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"Device-journal rates use reminder events only. Observer delivery rate stays not_evaluable until an independent ledger has eligible rows. Empty output is not a measured zero.","rq.note2":"Confusion counts exist only for ground-truth rows that share device_id and match_key with a device event. Unmatched rows are not treated as errors.","rq.note3":"Counts are server ingest attempts. Pending events that never left the phone are not visible here. This is not a data-loss estimate.","rq.note4":"SUS is scored only when q1 through q10 are all present. A missing item does not become a total. Task counts are logged dispositions, not a completed ethics study.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"Recall","rq.rq1":"RQ1 Reminders","rq.rq2":"RQ2 Ground truth","rq.rq3":"RQ3 Receipts","rq.rq4":"RQ4 Usability","rq.specificity":"Specificity","rq.stored":"Stored","rq.summary":"Summary","rq.sus":"SUS {status}","rq.unmatched":"Unmatched ground truth, not counted as errors","series.blood_pressure":"Systolic blood pressure","series.heart_rate":"Heart rate","series.hrv":"Heart rate variability","series.spo2":"Blood oxygen","series.steps":"Steps","series.stress":"Stress","series.temperature":"Body temperature","settings.deviceId":"Collector ID","settings.googleAndroid":"Android client ID","settings.googleEnabled":"Google sign-in switch","settings.googleIos":"iOS client ID","settings.googleOff":"Off","settings.googleOn":"On","settings.googleRedirect":"Redirect URI","settings.googleSave":"Save Google sign-in","settings.googleSaved":"Google sign-in saved","settings.googleSecret":"Client secret","settings.googleSecretHint":"Leave this blank to keep the saved secret.","settings.googleSecretMissing":"No secret saved","settings.googleSecretSet":"A secret is saved","settings.googleSub":"Client IDs can be read by the app. The client secret stays on the server and is never shown in full.","settings.googleTitle":"Google sign-in","settings.googleWeb":"Web client ID","settings.lockText":"Caregivers can view data. Registering collectors and pairing codes are for administrators only.","settings.lockTitle":"Administrator required","settings.register":"Register","settings.registerSub":"For phones that have not registered themselves.","settings.registerTitle":"Register a collector","side.note":"The latest 100 rows are a visibility view, not a loss report, and cannot be used as thesis results.","status.invalid_data":"Invalid data","status.needs_attention":"Needs attention","status.no_data":"No data","status.none":"Never reported","status.not_rated":"Not rated","status.online":"Online","status.out_of_date":"Older than 24 hours","status.prompt_assessment":"Needs prompt assessment","status.stale":"Sync stale","status.within_range":"Within reference range","task.abandoned":"Abandoned","task.assisted":"Assisted","task.not_started":"Not started","task.unassisted":"Unassisted","time.noReport":"No reports yet","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"Unknown time","title.doctors":"Doctor reviews","title.research":"Research metrics RQ1\u2013RQ4","title.users":"Registered users","topbar.menu":"Open navigation","topbar.never":"Not refreshed yet","topbar.refresh":"Refresh","topbar.updated":"Updated {time}","type.blood_pressure":"Blood pressure","type.care_attention":"Care attention","type.data_gap":"Data gap","type.gesture":"Gesture","type.heart_rate":"Heart rate","type.hrv":"Heart rate variability","type.operating_state":"Operating state","type.raw_event":"Ring packet","type.record":"Record","type.reminder":"Reminder","type.sleep":"Sleep","type.sleep_session":"Sleep session","type.spo2":"Blood oxygen","type.steps":"Steps","type.stress":"Stress","type.sus":"SUS questionnaire","type.temperature":"Body temperature","type.usability_task":"Usability task","type.worn_state":"Wear state","user.logout":"Sign out","user.signedIn":"Signed in","users.actions":"Actions","users.add":"Add account","users.colCreated":"Registered","users.colEmail":"Email","users.colKind":"Account","users.colLastLogin":"Last sign-in","users.colName":"Name","users.colRole":"Role","users.colStatus":"Status","users.disable":"Disable","users.displayName":"Display name","users.edit":"Edit","users.emailBind":"Bound Gmail","users.emptyText":"Try another address or role.","users.emptyTitle":"No registered users","users.enable":"Enable","users.forbidden":"Administrators only","users.generate":"Generate","users.kindClient":"App","users.kindConsole":"Console","users.loading":"Loading registered users","users.manage":"Manage","users.network":"Could not load registered users","users.neverLogin":"No sign-in yet","users.password":"New password","users.passwordHint":"Generate a complex password, then edit it before saving. Leave it blank to keep the current password.","users.role":"Role","users.roleAll":"All roles","users.save":"Save account","users.schemaHint":"The server is creating them. Try again in a moment.","users.schemaMissing":"Account tables are not ready","users.search":"Gmail address","users.searchAction":"Search","users.searchHint":"Full or partial address","users.serverError":"Could not list registered users","users.serverHint":"The failure was logged on the server. No account data was shown.","users.statusActive":"Active","users.statusDisabled":"Disabled","users.sub":"Search Gmail accounts and console administrators.","users.unbind":"Unbind email","users.username":"Username","value.bp":"Blood pressure {sys}/{dia} mmHg","value.bpPulse":"Blood pressure {sys}/{dia} mmHg \xB7 pulse {pulse}","value.gesture":"Gesture \xB7 \u2066{hex}\u2069","value.heart_rate":"Heart rate {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v} min","value.notWorn":"Not worn","value.opState":"Operating {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"Reminder {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"Blood oxygen {v}%","value.steps":"Steps {v}","value.stress":"Stress {v}","value.temperature":"Temperature {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"Worn"},"es":{"advice.invalid_data":"El valor est\xE1 incompleto o no es posible. Revise el dispositivo y mida de nuevo.","advice.needs_attention":"Descanse y mida de nuevo. Si sigue fuera del rango, avise a un m\xE9dico o profesional de salud.","advice.no_data":"No se recibi\xF3 ning\xFAn valor. Mida de nuevo.","advice.not_rated":"No se aplic\xF3 el rango general de adultos a esta lectura. Pregunte a un m\xE9dico qu\xE9 rango corresponde.","advice.prompt_assessment":"Descanse un minuto y mida de nuevo. Si el resultado es el mismo, contacte sin demora con un m\xE9dico o centro de salud. Si la persona tiene dolor en el pecho, dificultad para respirar, debilidad, dificultad para hablar o se siente muy mal, llame ahora al n\xFAmero de emergencias local.","advice.skin_temperature":"El anillo mide en el dedo. Es la temperatura de la piel, no la del cuerpo, por eso no se aplica ning\xFAn rango. Use un term\xF3metro para comprobar si hay fiebre.","advice.within_range":"Contin\xFAe con sus mediciones habituales.","app.brand":"Salud","app.subtitle":"Consola de recogida de datos","app.title":"Consola de recogida de datos de salud","ble.auto":"Volver a conectar autom\xE1ticamente los dispositivos ya conectados","ble.conflict":"Conflictos","ble.connect":"Conectar sensor","ble.connected":"Sensor conectado. Las lecturas se suben de una en una.","ble.connecting":"Abriendo el selector Bluetooth.","ble.disconnect":"Desconectar","ble.disconnected":"Sensor desconectado. Las lecturas en cola siguen subiendo.","ble.duplicate":"Duplicadas","ble.failed":"Fallidas","ble.healthBadge":"Dispositivo de salud","ble.knownBadge":"Conectado antes","ble.knownLive":"Conectado","ble.knownNone":"A\xFAn no se ha conectado ning\xFAn dispositivo desde este navegador. Use \xABConectar sensor\xBB una vez.","ble.knownNote":"Primero los dispositivos de salud ya conectados, luego otros dispositivos de salud y al final el resto. Se reconectan sin el selector de Chrome, cuyo orden la p\xE1gina no puede cambiar.","ble.knownTitle":"Dispositivos que este navegador puede usar","ble.knownUnsupported":"Este navegador no puede listar los dispositivos ya conectados. Use \xABConectar sensor\xBB para elegir uno.","ble.needHttps":"Bluetooth necesita HTTPS o localhost.","ble.otherBadge":"Otro dispositivo","ble.overflow":"Descartadas","ble.ownerEmpty":"A\xF1ade una cuenta antes de recoger datos.","ble.ownerText":"Las lecturas de este tensi\xF3metro, banda de frecuencia card\xEDaca o Smart Ring se guardan en la cuenta elegida.","ble.ownerTitle":"Elige una cuenta","ble.queued":"En cola","ble.reconnect":"Conectar","ble.reconnecting":"Reconectando el sensor\u2026","ble.stored":"Guardadas","ble.sub":"Use el Bluetooth de este ordenador para leer un tensi\xF3metro, una banda de pulso o un Smart Ring, y s\xFAbalo con el mismo contrato de eventos que el tel\xE9fono.","ble.syncFailed":"No se pudo registrar el colector ni calcular la lectura.","ble.unnamed":"Dispositivo sin nombre","ble.unsupported":"Este navegador no tiene Web Bluetooth. Use Chrome o Edge en un ordenador.","ble.waiting":"Ning\xFAn sensor conectado.","chart.aria":"Gr\xE1fico de tendencia","chart.empty":"Todav\xEDa no hay datos suficientes.","chart.metric":"M\xE9trica","chart.needTwo":"Se necesitan al menos dos puntos para dibujar una tendencia.","chart.noPoints":"A\xFAn no hay puntos de {label} en este intervalo","chart.points":"{label} \xB7 {n, plural, one{# punto} other{# puntos}} \xB7 hora de recepci\xF3n del servidor (Shangh\xE1i)","chart.sub":"Seg\xFAn la hora de recepci\xF3n en el servidor","chart.title":"Tendencia","col.account":"Cuenta","col.collector":"Recolector","col.conflicts":"Conflictos","col.content":"Contenido","col.device":"Recolector","col.duplicates":"Confirmaciones duplicadas","col.events":"Eventos","col.keptHash":"Hash conservado","col.lastReport":"\xDAltimo informe","col.lateHash":"Hash posterior","col.name":"Nombre","col.opState":"Estado operativo","col.sensor":"Sensor","col.status":"Estado","col.time":"Hora","collectors.all":"Todos los recolectores","collectors.sub":"Se marca como desactualizado si no llega ning\xFAn recibo en 15 minutos","collectors.title":"Estado de los recolectores","common.close":"Cerrar","common.loading":"Cargando","common.wait":"Un momento.","device.counts":"Eventos {events} \xB7 Conflictos {conflicts} \xB7 Duplicados {duplicates}","device.lastReport":"\xDAltimo informe {when}","device.noReceipt":"A\xFAn sin recibos","device.noSensor":"A\xFAn sin sensor","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"El tel\xE9fono se registra al abrir la app.","devices.emptyTable":"Los recolectores registrados aparecer\xE1n en esta tabla.","devices.emptyTitle":"A\xFAn no hay recolectores","devices.sub":"La app del tel\xE9fono se registra sola. Los administradores tambi\xE9n pueden a\xF1adir recolectores en Ajustes.","doctors.all":"Todos","doctors.approve":"Aprobar","doctors.approved":"Aprobado","doctors.credential":"Licencia","doctors.download":"Abrir archivo","doctors.email":"Correo de Gmail","doctors.emailHint":"Direcci\xF3n completa o parcial","doctors.emptyText":"Pruebe otro estado o correo.","doctors.emptyTitle":"No hay m\xE9dicos","doctors.hospital":"Centro","doctors.license":"N\xFAmero de licencia","doctors.loading":"Cargando m\xE9dicos","doctors.network":"No se pudieron cargar los m\xE9dicos","doctors.note":"Nota","doctors.pending":"Pendiente","doctors.reject":"Rechazar","doctors.rejected":"Rechazado","doctors.schemaHint":"El servidor las est\xE1 creando. Int\xE9ntelo de nuevo en un momento.","doctors.schemaMissing":"Las tablas de m\xE9dicos no est\xE1n listas","doctors.serverError":"No se pudieron listar los m\xE9dicos","doctors.serverHint":"El fallo qued\xF3 en el registro del servidor.","doctors.specialty":"Especialidad","doctors.status":"Estado","doctors.sub":"Un m\xE9dico solo puede recetar tras la aprobaci\xF3n.","doctors.unverified":"Sin env\xEDo","doctors.view":"Ver licencia","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"Se requiere permiso de administrador","err.badRequest":"La solicitud no es v\xE1lida","err.busy":"El servidor est\xE1 ocupado. Int\xE9ntalo de nuevo en breve.","err.conflict":"Entra en conflicto con un registro existente","err.deviceNotFound":"No existe ese recolector","err.forbidden":"No tienes permiso para hacer esto","err.generic":"La operaci\xF3n fall\xF3 ({status})","err.gmailRequired":"El correo vinculado debe ser una direcci\xF3n de Gmail","err.invalidCredentials":"Usuario o contrase\xF1a incorrectos","err.network":"No se puede conectar con el servidor","err.notFound":"No encontrado","err.profileInvalid":"La edad debe ser un n\xFAmero entero de 0 a 130","err.relogin":"Vuelve a iniciar sesi\xF3n","err.saveDevice":"No se pudo guardar el recolector","err.server":"Error del servidor. Int\xE9ntalo de nuevo en breve.","err.tooLarge":"La solicitud es demasiado grande","export.csv":"Eventos CSV","export.csvHint":"Hora de recepci\xF3n, recolector y valores","export.failed":"Error al exportar","export.json":"Eventos JSON","export.jsonHint":"Registro de recibos original","export.note":"Las exportaciones son recibos y res\xFAmenes originales del servidor. Sin verdad de referencia, las proporciones RQ son not_evaluable y no deben presentarse como resultados de la tesis.","export.recon":"Conciliaci\xF3n JSON","export.reconHint":"Recuentos de almacenados, duplicados y conflictos","export.rq1":"RQ1 JSON","export.rq1Hint":"Confirmaci\xF3n y entrega de recordatorios","export.rq2":"RQ2 JSON","export.rq2Hint":"Matriz de confusi\xF3n de referencia","export.rq3":"RQ3 JSON","export.rq3Hint":"Recibos de subida","export.rq4":"RQ4 JSON","export.rq4Hint":"Tareas y SUS","filter.account":"Cuenta","filter.allAccounts":"Todas las cuentas","filter.allDevices":"Todos los recolectores","filter.allTypes":"Todos los tipos","filter.device":"Recolector","filter.time":"Hora","filter.type":"Tipo","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"Tensi\xF3metro","kind.collector":"Recolector","kind.heart_rate":"Banda de frecuencia card\xEDaca","kind.ring":"Anillo","kpi.conflictsHint":"Se conserva el primer recibo","kpi.devices":"Recolectores","kpi.devicesHint":"Recolectores registrados","kpi.duplicatesHint":"Mismo hash subido de nuevo","kpi.events":"Eventos totales","kpi.eventsHint":"Todos almacenados","kpi.none":"Ninguno","kpi.today":"Eventos de hoy","kpi.todayHint":"Hora de Shangh\xE1i \xB7 entre los \xFAltimos 100","lang.label":"Idioma","lang.name":"Espa\xF1ol","lang.system":"Sistema","login.clientHint":"Pacientes, m\xE9dicos y cuidadores entran con Gmail en la aplicaci\xF3n. Esta p\xE1gina es solo la consola de datos.","login.download":"Descargar la aplicaci\xF3n Android","login.downloadHint":"Puedes instalar la aplicaci\xF3n en tu tel\xE9fono. Este paquete es para tel\xE9fonos Android de 64 bits.","login.failed":"No se pudo iniciar sesi\xF3n","login.foot":"Esta consola solo muestra las copias que el servidor ha recibido. Las \xFAltimas 100 filas no son un informe de p\xE9rdidas ni resultados de la tesis.","login.hidePassword":"Ocultar","login.password":"Contrase\xF1a","login.role":"Acceso de cuidador / administrador","login.showPassword":"Mostrar","login.submit":"Iniciar sesi\xF3n","login.username":"Usuario","nav.collect":"Recogida Bluetooth","nav.devices":"Recolectores","nav.doctors":"Revisi\xF3n de m\xE9dicos","nav.exports":"Exportaciones","nav.overview":"Resumen","nav.reconcile":"Conciliaci\xF3n","nav.records":"Registros","nav.research":"M\xE9tricas de investigaci\xF3n","nav.settings":"Ajustes","nav.users":"Usuarios registrados","op.AUTH_FAILURE":"Fallo de autenticaci\xF3n","op.BLE_DISCONNECTED":"Bluetooth desconectado","op.CLOCK_DEGRADED":"Reloj poco fiable","op.NETWORK_DEGRADED":"Red degradada","op.NOMINAL":"Normal","pager.label":"P\xE1gina {page} de {pages} \xB7 {total, plural, one{# fila} other{# filas}}","pager.next":"Siguiente","pager.none":"No hay registros coincidentes","pager.prev":"Anterior","pair.copied":"Copiado","pair.copy":"Copiar","pair.dialogTitle":"C\xF3digo de emparejamiento","pair.generate":"Generar c\xF3digo","pair.note":"Recolector {device} \xB7 v\xE1lido 10 minutos \xB7 un solo uso","pair.sub":"V\xE1lido 10 minutos y caduca tras un uso.","pair.title":"C\xF3digo de emparejamiento de 6 d\xEDgitos","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 horas","range.30d":"30 d\xEDas","range.7d":"7 d\xEDas","range.all":"Todo","range.allTime":"Todo el tiempo","reading.notDiagnosis":"Una sola lectura no es un diagn\xF3stico. El rango es general y no es un objetivo personal.","reading.range":"Rango general de referencia para adultos: {range}","reading.ruleSet":"Reglas {version}. Validaci\xF3n m\xE9dica pendiente.","reason.missingItem":"Falta un \xEDtem","reason.noAttempts":"No hay intentos de ingesta","reason.noFired":"No hay recordatorios disparados en el diario del dispositivo","reason.noNegative":"No hay filas de referencia negativas emparejadas","reason.noObserver":"No hay recordatorios v\xE1lidos marcados por un observador","reason.noPositive":"No hay filas de referencia positivas emparejadas","reason.outOfRange":"Un \xEDtem est\xE1 fuera de 1\u20135","recon.emptyText":"Las resubidas con contenido id\xE9ntico no aparecen aqu\xED.","recon.emptyTitle":"Sin conflictos","recon.hint":"Recibos del servidor, no una estimaci\xF3n de p\xE9rdidas","recon.records":"Registros de conflicto","recon.sub":"Cuando un event_id llega con otro payload_hash, se conserva el primer recibo.","records.emptyText":"Prueba otro tipo, recolector o intervalo.","records.emptyTitle":"Sin registros","records.note":"\xDAltimos 100 recibos. Haz clic en una fila para ver el JSON original.","records.summary":"La m\xE1s reciente de cada medici\xF3n","role.admin":"Administrador","role.caregiver":"Cuidador","role.doctor":"M\xE9dico","role.patient":"Paciente","role.user":"Usuario","rq.ack_rate":"Tasa de confirmaci\xF3n","rq.computed":"Calculado","rq.delivery_rate":"Tasa de entrega observada","rq.duplicate_attempt_rate":"Tasa de intentos duplicados","rq.fraction":"{num} / {den}","rq.integrity":"Sin registros reales, todas las proporciones siguen como not_evaluable. La consola nunca inventa resultados.","rq.loadingText":"RQ1 a RQ4 provienen de los endpoints de exportaci\xF3n.","rq.loadingTitle":"Cargando m\xE9tricas de investigaci\xF3n","rq.miss_rate":"Tasa de omisi\xF3n","rq.notEvaluable":"A\xFAn no evaluable","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"Las tasas del diario del dispositivo solo usan eventos de recordatorio. La tasa de entrega observada sigue not_evaluable hasta que un registro independiente tenga filas v\xE1lidas. Una salida vac\xEDa no es un cero medido.","rq.note2":"Solo cuentan en la matriz de confusi\xF3n las filas de referencia que comparten device_id y match_key con un evento del dispositivo. Las filas sin emparejar no se tratan como errores.","rq.note3":"Los recuentos son intentos de ingesta en el servidor. Los eventos pendientes que nunca salieron del tel\xE9fono no se ven aqu\xED. No es una estimaci\xF3n de p\xE9rdida de datos.","rq.note4":"El SUS solo se punt\xFAa cuando est\xE1n presentes q1 a q10. Un \xEDtem ausente no produce un total. Los recuentos de tareas son disposiciones registradas, no un estudio \xE9tico completado.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"Sensibilidad","rq.rq1":"RQ1 Recordatorios","rq.rq2":"RQ2 Verdad de referencia","rq.rq3":"RQ3 Recibos","rq.rq4":"RQ4 Usabilidad","rq.specificity":"Especificidad","rq.stored":"Almacenados","rq.summary":"Resumen","rq.sus":"SUS {status}","rq.unmatched":"Referencias sin emparejar, no cuentan como errores","series.blood_pressure":"Presi\xF3n sist\xF3lica","series.heart_rate":"Frecuencia card\xEDaca","series.hrv":"Variabilidad de la frecuencia card\xEDaca","series.spo2":"Ox\xEDgeno en sangre","series.steps":"Pasos","series.stress":"Estr\xE9s","series.temperature":"Temperatura corporal","settings.deviceId":"ID del recolector","settings.googleAndroid":"ID de cliente Android","settings.googleEnabled":"Interruptor de Google","settings.googleIos":"ID de cliente iOS","settings.googleOff":"Desactivado","settings.googleOn":"Activado","settings.googleRedirect":"URI de redirecci\xF3n","settings.googleSave":"Guardar inicio de Google","settings.googleSaved":"Inicio de Google guardado","settings.googleSecret":"Secreto de cliente","settings.googleSecretHint":"D\xE9jelo en blanco para conservar el secreto guardado.","settings.googleSecretMissing":"No hay secreto guardado","settings.googleSecretSet":"Hay un secreto guardado","settings.googleSub":"La aplicaci\xF3n puede leer los ID de cliente. El secreto permanece en el servidor y nunca se muestra completo.","settings.googleTitle":"Inicio de sesi\xF3n de Google","settings.googleWeb":"ID de cliente web","settings.lockText":"Los cuidadores pueden ver los datos. Registrar recolectores y los c\xF3digos de emparejamiento son solo para administradores.","settings.lockTitle":"Se requiere administrador","settings.register":"Registrar","settings.registerSub":"Para tel\xE9fonos que no se han registrado solos.","settings.registerTitle":"Registrar un recolector","side.note":"Las \xFAltimas 100 filas son una vista de visibilidad, no un informe de p\xE9rdidas, y no sirven como resultados de la tesis.","status.invalid_data":"Datos no v\xE1lidos","status.needs_attention":"Requiere atenci\xF3n","status.no_data":"Sin datos","status.none":"Sin informes","status.not_rated":"Sin valorar","status.online":"En l\xEDnea","status.out_of_date":"M\xE1s de 24 horas","status.prompt_assessment":"Requiere evaluaci\xF3n pronta","status.stale":"Sincronizaci\xF3n desactualizada","status.within_range":"Dentro del rango de referencia","task.abandoned":"Abandonada","task.assisted":"Con ayuda","task.not_started":"Sin empezar","task.unassisted":"Sin ayuda","time.noReport":"A\xFAn sin informes","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"Hora desconocida","title.doctors":"Revisi\xF3n de m\xE9dicos","title.research":"M\xE9tricas de investigaci\xF3n RQ1\u2013RQ4","title.users":"Usuarios registrados","topbar.menu":"Abrir navegaci\xF3n","topbar.never":"A\xFAn sin actualizar","topbar.refresh":"Actualizar","topbar.updated":"Actualizado {time}","type.blood_pressure":"Presi\xF3n arterial","type.care_attention":"Atenci\xF3n de cuidado","type.data_gap":"Hueco de datos","type.gesture":"Gesto","type.heart_rate":"Frecuencia card\xEDaca","type.hrv":"Variabilidad card\xEDaca","type.operating_state":"Estado operativo","type.raw_event":"Paquete del anillo","type.record":"Registro","type.reminder":"Recordatorio","type.sleep":"Sue\xF1o","type.sleep_session":"Sesi\xF3n de sue\xF1o","type.spo2":"Ox\xEDgeno en sangre","type.steps":"Pasos","type.stress":"Estr\xE9s","type.sus":"Cuestionario SUS","type.temperature":"Temperatura corporal","type.usability_task":"Tarea de usabilidad","type.worn_state":"Estado de uso","user.logout":"Cerrar sesi\xF3n","user.signedIn":"Sesi\xF3n iniciada","users.actions":"Acciones","users.add":"A\xF1adir cuenta","users.colCreated":"Registro","users.colEmail":"Correo","users.colKind":"Cuenta","users.colLastLogin":"\xDAltimo acceso","users.colName":"Nombre","users.colRole":"Rol","users.colStatus":"Estado","users.disable":"Desactivar","users.displayName":"Nombre visible","users.edit":"Editar","users.emailBind":"Gmail vinculado","users.emptyText":"Pruebe con otra direcci\xF3n o rol.","users.emptyTitle":"No hay usuarios","users.enable":"Activar","users.forbidden":"Solo administradores","users.generate":"Generar","users.kindClient":"Aplicaci\xF3n","users.kindConsole":"Consola","users.loading":"Cargando usuarios","users.manage":"Gestionar","users.network":"No se pudieron cargar los usuarios","users.neverLogin":"Sin acceso","users.password":"Nueva contrase\xF1a","users.passwordHint":"Genere una contrase\xF1a compleja y ed\xEDtela antes de guardar. D\xE9jela en blanco para no cambiarla.","users.role":"Rol","users.roleAll":"Todos los roles","users.save":"Guardar cuenta","users.schemaHint":"El servidor las est\xE1 creando. Int\xE9ntelo de nuevo en un momento.","users.schemaMissing":"Las tablas de cuentas no est\xE1n listas","users.search":"Correo de Gmail","users.searchAction":"Buscar","users.searchHint":"Direcci\xF3n completa o parcial","users.serverError":"No se pudieron listar las cuentas","users.serverHint":"El fallo qued\xF3 en el registro del servidor. No se mostraron datos de cuentas.","users.statusActive":"Activo","users.statusDisabled":"Desactivado","users.sub":"Busque cuentas de Gmail y administradores de la consola.","users.unbind":"Desvincular correo","users.username":"Usuario","value.bp":"Presi\xF3n arterial {sys}/{dia} mmHg","value.bpPulse":"Presi\xF3n arterial {sys}/{dia} mmHg \xB7 pulso {pulse}","value.gesture":"Gesto \xB7 \u2066{hex}\u2069","value.heart_rate":"Frecuencia card\xEDaca {bpm} lpm","value.hrv":"VFC {v} ms","value.minutes":"{v} min","value.notWorn":"No puesto","value.opState":"Funcionamiento {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"Recordatorio {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"Ox\xEDgeno en sangre {v} %","value.steps":"Pasos {v}","value.stress":"Estr\xE9s {v}","value.temperature":"Temperatura {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"Puesto"},"fil":{"advice.invalid_data":"Kulang o imposible ang halaga. Suriin ang device at sumukat muli.","advice.needs_attention":"Magpahinga, saka sumukat muli. Kung nasa labas pa rin ng saklaw, sabihin sa doktor o health worker.","advice.no_data":"Walang natanggap na halaga. Sumukat muli.","advice.not_rated":"Hindi ginamit ang pangkalahatang saklaw ng adulto sa sukat na ito. Itanong sa doktor kung aling saklaw ang angkop.","advice.prompt_assessment":"Magpahinga ng isang minuto at sumukat muli. Kung pareho ang resulta, makipag-ugnayan agad sa doktor o pasilidad ng kalusugan. Kung may pananakit ng dibdib, hirap sa paghinga, panghihina, hirap magsalita o napakasama ng pakiramdam, tumawag na sa lokal na emergency number.","advice.skin_temperature":"Sa daliri sumusukat ang singsing. Temperatura ito ng balat, hindi ng katawan, kaya walang saklaw na ginagamit. Gumamit ng thermometer para malaman kung may lagnat.","advice.within_range":"Ituloy ang karaniwang pagsukat.","app.brand":"Kalusugan","app.subtitle":"Console sa Pangongolekta ng Datos","app.title":"Console sa Pangongolekta ng Datos ng Kalusugan","ble.auto":"Awtomatikong ikonekta muli ang mga device na nakonekta na dati","ble.conflict":"Salungat","ble.connect":"Ikonekta ang sensor","ble.connected":"Nakakonekta ang sensor. Isa-isa ang ina-upload na sukat.","ble.connecting":"Binubuksan ang pili ng Bluetooth.","ble.disconnect":"Idiskonekta","ble.disconnected":"Nadiskonekta ang sensor. Tuloy ang upload ng mga naka-pila.","ble.duplicate":"Doble","ble.failed":"Nabigo","ble.healthBadge":"Health device","ble.knownBadge":"Nakonekta na dati","ble.knownLive":"Nakakonekta","ble.knownNone":"Wala pang device na nakonekta mula sa browser na ito. Gamitin minsan ang \\"Ikonekta ang sensor\\".","ble.knownNote":"Nauuna ang mga health device na nakonekta na dati, sunod ang ibang health device, at huli ang iba pa. Muli silang kumokonekta nang hindi binubuksan ang picker ng Chrome, na hindi mababago ng page ang pagkakasunod-sunod.","ble.knownTitle":"Mga device na magagamit ng browser na ito","ble.knownUnsupported":"Hindi mailista ng browser na ito ang mga device na nakonekta na dati. Gamitin ang \\"Ikonekta ang sensor\\" para pumili.","ble.needHttps":"Kailangan ng Bluetooth ang HTTPS o localhost.","ble.otherBadge":"Ibang device","ble.overflow":"Binitawan","ble.ownerEmpty":"Magdagdag muna ng account bago mangolekta.","ble.ownerText":"Ang mga reading mula sa blood-pressure monitor, heart-rate strap, o Smart Ring na ito ay naitatala sa napiling account.","ble.ownerTitle":"Pumili ng account","ble.queued":"Naka-pila","ble.reconnect":"Ikonekta","ble.reconnecting":"Muling kumokonekta sa sensor\u2026","ble.stored":"Naka-save","ble.sub":"Ginagamit ng Bluetooth ng computer na ito ang blood pressure monitor, heart-rate strap, o Smart Ring at ina-upload ito sa parehong event contract ng telepono.","ble.syncFailed":"Hindi mairehistro ang collector o makalkula ang hash ng sukat.","ble.unnamed":"Device na walang pangalan","ble.unsupported":"Walang Web Bluetooth ang browser na ito. Gamitin ang Chrome o Edge sa computer.","ble.waiting":"Walang nakakonektang sensor.","chart.aria":"Tsart ng takbo","chart.empty":"Kulang pa ang datos.","chart.metric":"Sukatan","chart.needTwo":"Kailangan ng hindi bababa sa dalawang punto para iguhit ang takbo.","chart.noPoints":"Wala pang punto ng {label} sa saklaw na ito","chart.points":"{label} \xB7 {n, plural, one{# punto} other{# punto}} \xB7 oras ng pagtanggap ng server (Shanghai)","chart.sub":"Ayon sa oras ng pagtanggap ng server","chart.title":"Takbo","col.account":"Account","col.collector":"Collector","col.conflicts":"Mga salungatan","col.content":"Nilalaman","col.device":"Collector","col.duplicates":"Dobleng kumpirmasyon","col.events":"Mga event","col.keptHash":"Itinagong hash","col.lastReport":"Huling ulat","col.lateHash":"Huling dumating na hash","col.name":"Pangalan","col.opState":"Katayuan ng operasyon","col.sensor":"Sensor","col.status":"Katayuan","col.time":"Oras","collectors.all":"Lahat ng collector","collectors.sub":"Minamarkahang luma kapag walang bagong resibo sa loob ng 15 minuto","collectors.title":"Katayuan ng collector","common.close":"Isara","common.loading":"Naglo-load","common.wait":"Sandali lang.","device.counts":"Mga event {events} \xB7 Salungatan {conflicts} \xB7 Duplicate {duplicates}","device.lastReport":"Huling ulat {when}","device.noReceipt":"Wala pang resibo","device.noSensor":"Wala pang sensor","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"Nagrerehistro ang phone kapag binuksan ang app.","devices.emptyTable":"Lalabas sa talahanayang ito ang mga nakarehistrong collector.","devices.emptyTitle":"Wala pang collector","devices.sub":"Kusang nagrerehistro ang phone app. Maaari ring magdagdag ang mga administrador sa Mga setting.","doctors.all":"Lahat","doctors.approve":"Aprubahan","doctors.approved":"Aprubado","doctors.credential":"Lisensya","doctors.download":"Buksan ang file","doctors.email":"Gmail address","doctors.emailHint":"Buong address o bahagi nito","doctors.emptyText":"Subukan ang ibang katayuan o address.","doctors.emptyTitle":"Walang doktor","doctors.hospital":"Pasilidad","doctors.license":"Numero ng lisensya","doctors.loading":"Naglo-load ng mga doktor","doctors.network":"Hindi ma-load ang mga doktor","doctors.note":"Tala","doctors.pending":"Nakabinbin","doctors.reject":"Tanggihan","doctors.rejected":"Tinanggihan","doctors.schemaHint":"Ginagawa ng server ang mga ito. Subukan muli pagkalipas ng sandali.","doctors.schemaMissing":"Hindi pa handa ang mga talahanayan ng doktor","doctors.serverError":"Hindi mailista ang mga doktor","doctors.serverHint":"Naka-log ang pagkabigo sa server.","doctors.specialty":"Espesyalidad","doctors.status":"Katayuan","doctors.sub":"Makakapagreseta lang pagkatapos maaprubahan.","doctors.unverified":"Hindi naisumite","doctors.view":"Tingnan ang lisensya","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"Kailangan ng pahintulot ng administrador","err.badRequest":"Hindi wasto ang request","err.busy":"Abala ang server. Subukan muli mamaya.","err.conflict":"Sumasalungat sa umiiral na tala","err.deviceNotFound":"Walang ganoong collector","err.forbidden":"Hindi ka pinapayagang gawin ito","err.generic":"Nabigo ang operasyon ({status})","err.gmailRequired":"Dapat Gmail address ang naka-link na email","err.invalidCredentials":"Mali ang username o password","err.network":"Hindi maabot ang server","err.notFound":"Hindi nahanap","err.profileInvalid":"Dapat buong numero mula 0 hanggang 130 ang edad","err.relogin":"Mangyaring mag-sign in muli","err.saveDevice":"Hindi ma-save ang collector","err.server":"Error sa server. Subukan muli mamaya.","err.tooLarge":"Masyadong malaki ang request","export.csv":"Mga event CSV","export.csvHint":"Oras ng pagtanggap, collector, at mga halaga","export.failed":"Nabigo ang export","export.json":"Mga event JSON","export.jsonHint":"Orihinal na log ng resibo","export.note":"Ang mga export ay orihinal na resibo at buod ng server. Kung walang ground truth, not_evaluable ang mga ratio ng RQ at hindi dapat iulat bilang resulta ng tesis.","export.recon":"Pagtutugma JSON","export.reconHint":"Bilang ng nakaimbak, duplicate, at salungatan","export.rq1":"RQ1 JSON","export.rq1Hint":"Pagkilala at paghahatid ng paalala","export.rq2":"RQ2 JSON","export.rq2Hint":"Confusion matrix ng ground truth","export.rq3":"RQ3 JSON","export.rq3Hint":"Mga resibo ng upload","export.rq4":"RQ4 JSON","export.rq4Hint":"Mga gawain at SUS","filter.account":"Account","filter.allAccounts":"Lahat ng account","filter.allDevices":"Lahat ng collector","filter.allTypes":"Lahat ng uri","filter.device":"Collector","filter.time":"Oras","filter.type":"Uri","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"Monitor ng presyon","kind.collector":"Collector","kind.heart_rate":"Strap ng tibok ng puso","kind.ring":"Singsing","kpi.conflictsHint":"Itinatago ang unang resibo","kpi.devices":"Mga collector","kpi.devicesHint":"Mga nakarehistrong collector","kpi.duplicatesHint":"Parehong hash na in-upload muli","kpi.events":"Kabuuang event","kpi.eventsHint":"Lahat ay nakaimbak","kpi.none":"Wala","kpi.today":"Mga event ngayon","kpi.todayHint":"Oras sa Shanghai \xB7 sa pinakabagong 100","lang.label":"Wika","lang.name":"Filipino","lang.system":"Sistema","login.clientHint":"Ang mga pasyente, doktor at tagapag-alaga ay nagsa-sign in gamit ang Gmail sa app. Ang pahinang ito ay console ng datos lamang.","login.download":"I-download ang Android app","login.downloadHint":"Maaari mong i-install ang app sa sarili mong telepono. Ang paketeng ito ay para sa 64-bit na Android.","login.failed":"Hindi nakapag-sign in","login.foot":"Ipinapakita lamang ng console na ito ang mga kopyang natanggap ng server. Ang pinakabagong 100 hilera ay hindi ulat ng nawala at hindi resulta ng tesis.","login.hidePassword":"Itago","login.password":"Password","login.role":"Pag-sign in ng tagapag-alaga / administrador","login.showPassword":"Ipakita","login.submit":"Mag-sign in","login.username":"Username","nav.collect":"Koleksyon sa Bluetooth","nav.devices":"Mga collector","nav.doctors":"Pagsusuri ng doktor","nav.exports":"Mga export","nav.overview":"Pangkalahatang-tanaw","nav.reconcile":"Pagtutugma","nav.records":"Mga tala","nav.research":"Mga sukatan ng pananaliksik","nav.settings":"Mga setting","nav.users":"Mga rehistradong user","op.AUTH_FAILURE":"Nabigo ang pagpapatunay","op.BLE_DISCONNECTED":"Naputol ang Bluetooth","op.CLOCK_DEGRADED":"Hindi maaasahan ang orasan","op.NETWORK_DEGRADED":"Mahina ang network","op.NOMINAL":"Normal","pager.label":"Pahina {page} ng {pages} \xB7 {total, plural, one{# hanay} other{# hanay}}","pager.next":"Susunod","pager.none":"Walang tumugmang tala","pager.prev":"Nakaraan","pair.copied":"Nakopya","pair.copy":"Kopyahin","pair.dialogTitle":"Pairing code","pair.generate":"Gumawa ng pairing code","pair.note":"Collector {device} \xB7 may bisa nang 10 minuto \xB7 isang beses lang gamitin","pair.sub":"May bisa nang 10 minuto at mawawalan ng bisa pagkatapos gamitin nang isang beses.","pair.title":"6-digit na pairing code","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 oras","range.30d":"30 araw","range.7d":"7 araw","range.all":"Lahat","range.allTime":"Buong panahon","reading.notDiagnosis":"Hindi diagnosis ang isang sukat. Pangkalahatan ang saklaw at hindi ito personal na target.","reading.range":"Pangkalahatang reference range ng adulto: {range}","reading.ruleSet":"Rule set {version}. Hinihintay pa ang medical validation.","reason.missingItem":"May kulang na item","reason.noAttempts":"Walang pagtatangkang tanggapin","reason.noFired":"Walang na-trigger na paalala sa journal ng device","reason.noNegative":"Walang tumugmang negatibong hilera ng ground truth","reason.noObserver":"Walang kwalipikadong paalala na minarkahan ng tagamasid","reason.noPositive":"Walang tumugmang positibong hilera ng ground truth","reason.outOfRange":"May item na labas sa 1\u20135","recon.emptyText":"Hindi lumalabas dito ang muling pag-upload na may parehong nilalaman.","recon.emptyTitle":"Walang salungatan","recon.hint":"Mga resibo ng server, hindi tantiya ng nawala","recon.records":"Mga tala ng salungatan","recon.sub":"Kapag dumating ang isang event_id na may ibang payload_hash, itinatago ang unang resibo.","records.emptyText":"Subukan ang ibang uri, collector, o saklaw ng oras.","records.emptyTitle":"Walang tala","records.note":"Pinakabagong 100 resibo. I-click ang isang hilera para makita ang orihinal na JSON.","records.summary":"Pinakabago sa bawat sukat","role.admin":"Administrador","role.caregiver":"Tagapag-alaga","role.doctor":"Doktor","role.patient":"Pasyente","role.user":"User","rq.ack_rate":"Rate ng pagkilala","rq.computed":"Nakalkula","rq.delivery_rate":"Rate ng paghahatid ayon sa tagamasid","rq.duplicate_attempt_rate":"Rate ng dobleng pagtatangka","rq.fraction":"{num} / {den}","rq.integrity":"Kung walang totoong tala, mananatiling not_evaluable ang lahat ng ratio. Hindi kailanman gumagawa ng resulta ang console.","rq.loadingText":"Galing sa mga export endpoint ang RQ1 hanggang RQ4.","rq.loadingTitle":"Nilo-load ang mga sukatan ng pananaliksik","rq.miss_rate":"Rate ng hindi napansin","rq.notEvaluable":"Hindi pa masusuri","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"Mga event ng paalala lamang ang ginagamit ng mga rate mula sa journal ng device. Mananatiling not_evaluable ang rate ng paghahatid ayon sa tagamasid hangga't walang kwalipikadong hilera ang isang hiwalay na ledger. Ang walang laman na output ay hindi nasukat na zero.","rq.note2":"Ang mga hilera ng ground truth lamang na kapareho ng device_id at match_key ng isang event ng device ang pumapasok sa confusion matrix. Hindi itinuturing na mali ang mga hindi tumugmang hilera.","rq.note3":"Ang bilang ay mga pagtatangkang tanggapin sa server. Hindi makikita rito ang mga nakabinbing event na hindi kailanman umalis sa phone. Hindi ito tantiya ng nawalang datos.","rq.note4":"Binibilang lamang ang SUS kapag kumpleto ang q1 hanggang q10. Walang kabuuan kapag may kulang na item. Ang bilang ng gawain ay mga naitalang resulta, hindi tapos na pag-aaral na may etikal na pag-apruba.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"Recall","rq.rq1":"RQ1 Mga paalala","rq.rq2":"RQ2 Ground truth","rq.rq3":"RQ3 Mga resibo","rq.rq4":"RQ4 Usability","rq.specificity":"Specificity","rq.stored":"Nakaimbak","rq.summary":"Buod","rq.sus":"SUS {status}","rq.unmatched":"Hindi tumugmang ground truth, hindi binibilang na mali","series.blood_pressure":"Systolic na presyon","series.heart_rate":"Tibok ng puso","series.hrv":"Pagbabago ng tibok ng puso","series.spo2":"Oxygen sa dugo","series.steps":"Mga hakbang","series.stress":"Stress","series.temperature":"Temperatura ng katawan","settings.deviceId":"ID ng collector","settings.googleAndroid":"Android client ID","settings.googleEnabled":"Switch ng Google","settings.googleIos":"iOS client ID","settings.googleOff":"Sarado","settings.googleOn":"Bukas","settings.googleRedirect":"Redirect URI","settings.googleSave":"I-save ang Google sign-in","settings.googleSaved":"Na-save ang Google sign-in","settings.googleSecret":"Client secret","settings.googleSecretHint":"Iwanang blangko para mapanatili ang naka-save na secret.","settings.googleSecretMissing":"Walang naka-save na secret","settings.googleSecretSet":"May naka-save na secret","settings.googleSub":"Mababasa ng app ang mga client ID. Ang client secret ay nasa server lamang at hindi ibinabalik nang buo.","settings.googleTitle":"Pag-sign in sa Google","settings.googleWeb":"Web client ID","settings.lockText":"Makakakita ng datos ang mga tagapag-alaga. Para lamang sa administrador ang pagrehistro ng collector at mga pairing code.","settings.lockTitle":"Kailangan ng administrador","settings.register":"Irehistro","settings.registerSub":"Para sa mga phone na hindi pa kusang nagrehistro.","settings.registerTitle":"Magrehistro ng collector","side.note":"Ang pinakabagong 100 hilera ay pantingin lamang, hindi ulat ng nawala, at hindi magagamit bilang resulta ng tesis.","status.invalid_data":"Hindi wastong datos","status.needs_attention":"Kailangang bantayan","status.no_data":"Walang datos","status.none":"Hindi pa nag-ulat","status.not_rated":"Walang rating","status.online":"Online","status.out_of_date":"Mahigit 24 oras na","status.prompt_assessment":"Kailangan ng agarang pagsusuri","status.stale":"Luma ang sync","status.within_range":"Nasa loob ng reference range","task.abandoned":"Iniwan","task.assisted":"May tulong","task.not_started":"Hindi nasimulan","task.unassisted":"Walang tulong","time.noReport":"Wala pang ulat","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"Hindi alam ang oras","title.doctors":"Pagsusuri ng doktor","title.research":"Mga sukatan ng pananaliksik RQ1\u2013RQ4","title.users":"Mga rehistradong user","topbar.menu":"Buksan ang nabigasyon","topbar.never":"Hindi pa na-refresh","topbar.refresh":"I-refresh","topbar.updated":"Na-update {time}","type.blood_pressure":"Presyon ng dugo","type.care_attention":"Pansin sa pag-aalaga","type.data_gap":"Puwang sa datos","type.gesture":"Kumpas","type.heart_rate":"Tibok ng puso","type.hrv":"Pagbabago ng tibok","type.operating_state":"Katayuan ng operasyon","type.raw_event":"Packet ng singsing","type.record":"Tala","type.reminder":"Paalala","type.sleep":"Tulog","type.sleep_session":"Sesyon ng tulog","type.spo2":"Oxygen sa dugo","type.steps":"Mga hakbang","type.stress":"Stress","type.sus":"SUS na talatanungan","type.temperature":"Temperatura ng katawan","type.usability_task":"Gawain sa usability","type.worn_state":"Pagsuot","user.logout":"Mag-sign out","user.signedIn":"Naka-sign in","users.actions":"Mga aksyon","users.add":"Magdagdag ng account","users.colCreated":"Rehistrado","users.colEmail":"Email","users.colKind":"Account","users.colLastLogin":"Huling pag-login","users.colName":"Pangalan","users.colRole":"Tungkulin","users.colStatus":"Katayuan","users.disable":"I-disable","users.displayName":"Pangalang ipinapakita","users.edit":"I-edit","users.emailBind":"Naka-bind na Gmail","users.emptyText":"Subukan ang ibang address o tungkulin.","users.emptyTitle":"Walang user","users.enable":"I-enable","users.forbidden":"Mga admin lang","users.generate":"Gumawa","users.kindClient":"App","users.kindConsole":"Console","users.loading":"Naglo-load ng mga user","users.manage":"Pamahalaan","users.network":"Hindi ma-load ang mga user","users.neverLogin":"Wala pang login","users.password":"Bagong password","users.passwordHint":"Gumawa ng masalimuot na password, tapos i-edit bago i-save. Iwanang blangko para manatili ang kasalukuyan.","users.role":"Tungkulin","users.roleAll":"Lahat ng tungkulin","users.save":"I-save ang account","users.schemaHint":"Ginagawa ng server ang mga ito. Subukan muli pagkalipas ng sandali.","users.schemaMissing":"Hindi pa handa ang mga talahanayan ng account","users.search":"Gmail address","users.searchAction":"Hanapin","users.searchHint":"Buong address o bahagi nito","users.serverError":"Hindi mailista ang mga rehistradong user","users.serverHint":"Naka-log ang pagkabigo sa server. Walang datos ng account na ipinakita.","users.statusActive":"Aktibo","users.statusDisabled":"Hindi aktibo","users.sub":"Hanapin ang mga Gmail account at administrator ng console.","users.unbind":"I-unbind ang email","users.username":"Username","value.bp":"Presyon {sys}/{dia} mmHg","value.bpPulse":"Presyon {sys}/{dia} mmHg \xB7 pulso {pulse}","value.gesture":"Kumpas \xB7 \u2066{hex}\u2069","value.heart_rate":"Tibok ng puso {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v} min","value.notWorn":"Hindi suot","value.opState":"Operasyon {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"Paalala {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"Oxygen sa dugo {v}%","value.steps":"Mga hakbang {v}","value.stress":"Stress {v}","value.temperature":"Temperatura {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"Suot"},"fr":{"advice.invalid_data":"La valeur est incompl\xE8te ou impossible. V\xE9rifiez l\u2019appareil et mesurez \xE0 nouveau.","advice.needs_attention":"Reposez-vous, puis mesurez \xE0 nouveau. Si la valeur reste hors de la plage, parlez-en \xE0 un m\xE9decin ou \xE0 un soignant.","advice.no_data":"Aucune valeur re\xE7ue. Mesurez \xE0 nouveau.","advice.not_rated":"La plage g\xE9n\xE9rale pour adultes n\u2019a pas \xE9t\xE9 appliqu\xE9e \xE0 cette mesure. Demandez \xE0 un m\xE9decin quelle plage convient.","advice.prompt_assessment":"Reposez-vous une minute et mesurez \xE0 nouveau. Si le r\xE9sultat est le m\xEAme, contactez sans tarder un m\xE9decin ou un \xE9tablissement de sant\xE9. En cas de douleur \xE0 la poitrine, difficult\xE9 \xE0 respirer, faiblesse, difficult\xE9 \xE0 parler ou grand malaise, appelez tout de suite le num\xE9ro d\u2019urgence local.","advice.skin_temperature":"La bague mesure au doigt. C\u2019est la temp\xE9rature de la peau, pas celle du corps, donc aucune plage ne s\u2019applique. Utilisez un thermom\xE8tre pour v\xE9rifier la fi\xE8vre.","advice.within_range":"Continuez vos mesures habituelles.","app.brand":"Sant\xE9","app.subtitle":"Console de collecte de donn\xE9es","app.title":"Console de collecte de donn\xE9es de sant\xE9","ble.auto":"Reconnecter automatiquement les appareils d\xE9j\xE0 connect\xE9s","ble.conflict":"Conflits","ble.connect":"Connecter le capteur","ble.connected":"Capteur connect\xE9. Les mesures partent une par une.","ble.connecting":"Ouverture du s\xE9lecteur Bluetooth.","ble.disconnect":"D\xE9connecter","ble.disconnected":"Capteur d\xE9connect\xE9. Les mesures en file continuent de partir.","ble.duplicate":"Doublons","ble.failed":"\xC9checs","ble.healthBadge":"Appareil de sant\xE9","ble.knownBadge":"D\xE9j\xE0 connect\xE9","ble.knownLive":"Connect\xE9","ble.knownNone":"Aucun appareil n\u2019a encore \xE9t\xE9 connect\xE9 depuis ce navigateur. Utilisez une fois \xAB\xA0Connecter le capteur\xA0\xBB.","ble.knownNote":"Les appareils de sant\xE9 d\xE9j\xE0 connect\xE9s viennent d\u2019abord, puis les autres appareils de sant\xE9, puis tout le reste. Ils se reconnectent sans le s\xE9lecteur de Chrome, dont la page ne peut pas changer l\u2019ordre.","ble.knownTitle":"Appareils utilisables par ce navigateur","ble.knownUnsupported":"Ce navigateur ne peut pas lister les appareils d\xE9j\xE0 connect\xE9s. Utilisez \xAB\xA0Connecter le capteur\xA0\xBB pour en choisir un.","ble.needHttps":"Le Bluetooth exige HTTPS ou localhost.","ble.otherBadge":"Autre appareil","ble.overflow":"Abandonn\xE9es","ble.ownerEmpty":"Ajoutez un compte avant la collecte.","ble.ownerText":"Les mesures de ce tensiom\xE8tre, de ce cardiofr\xE9quencem\xE8tre ou de cette Smart Ring sont enregistr\xE9es pour le compte choisi.","ble.ownerTitle":"Choisir un compte","ble.queued":"En file","ble.reconnect":"Connecter","ble.reconnecting":"Reconnexion au capteur\u2026","ble.stored":"Enregistr\xE9es","ble.sub":"Le Bluetooth de cet ordinateur lit un tensiom\xE8tre, une ceinture cardiaque ou une Smart Ring, puis envoie le m\xEAme contrat d\u2019\xE9v\xE9nement que le t\xE9l\xE9phone.","ble.syncFailed":"Impossible d\u2019enregistrer le collecteur ou de hacher la mesure.","ble.unnamed":"Appareil sans nom","ble.unsupported":"Ce navigateur n\u2019a pas Web Bluetooth. Utilisez Chrome ou Edge sur un ordinateur.","ble.waiting":"Aucun capteur connect\xE9.","chart.aria":"Graphique de tendance","chart.empty":"Pas encore assez de donn\xE9es.","chart.metric":"Indicateur","chart.needTwo":"Il faut au moins deux points pour tracer une tendance.","chart.noPoints":"Aucun point {label} sur cette p\xE9riode pour l\u2019instant","chart.points":"{label} \xB7 {n, plural, one{# point} other{# points}} \xB7 heure de r\xE9ception serveur (Shanghai)","chart.sub":"Selon l\u2019heure de r\xE9ception par le serveur","chart.title":"Tendance","col.account":"Compte","col.collector":"Collecteur","col.conflicts":"Conflits","col.content":"Contenu","col.device":"Collecteur","col.duplicates":"Accus\xE9s en double","col.events":"\xC9v\xE9nements","col.keptHash":"Empreinte conserv\xE9e","col.lastReport":"Dernier rapport","col.lateHash":"Empreinte ult\xE9rieure","col.name":"Nom","col.opState":"\xC9tat de fonctionnement","col.sensor":"Capteur","col.status":"\xC9tat","col.time":"Heure","collectors.all":"Tous les collecteurs","collectors.sub":"Signal\xE9 comme obsol\xE8te sans nouveau re\xE7u pendant 15 minutes","collectors.title":"\xC9tat des collecteurs","common.close":"Fermer","common.loading":"Chargement","common.wait":"Un instant.","device.counts":"\xC9v\xE9nements {events} \xB7 Conflits {conflicts} \xB7 Doublons {duplicates}","device.lastReport":"Dernier rapport {when}","device.noReceipt":"Aucun re\xE7u pour l\u2019instant","device.noSensor":"Pas encore de capteur","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"Le t\xE9l\xE9phone s\u2019enregistre \xE0 l\u2019ouverture de l\u2019application.","devices.emptyTable":"Les collecteurs enregistr\xE9s appara\xEEtront dans ce tableau.","devices.emptyTitle":"Aucun collecteur pour l\u2019instant","devices.sub":"L\u2019application mobile s\u2019enregistre seule. Les administrateurs peuvent aussi ajouter des collecteurs dans Param\xE8tres.","doctors.all":"Tous","doctors.approve":"Approuver","doctors.approved":"Approuv\xE9","doctors.credential":"Licence","doctors.download":"Ouvrir le fichier","doctors.email":"Adresse Gmail","doctors.emailHint":"Adresse compl\xE8te ou partielle","doctors.emptyText":"Essayez un autre \xE9tat ou une autre adresse.","doctors.emptyTitle":"Aucun m\xE9decin","doctors.hospital":"\xC9tablissement","doctors.license":"Num\xE9ro de licence","doctors.loading":"Chargement des m\xE9decins","doctors.network":"Impossible de charger les m\xE9decins","doctors.note":"Avis","doctors.pending":"En attente","doctors.reject":"Refuser","doctors.rejected":"Refus\xE9","doctors.schemaHint":"Le serveur les cr\xE9e. R\xE9essayez dans un instant.","doctors.schemaMissing":"Les tables des m\xE9decins ne sont pas pr\xEAtes","doctors.serverError":"Impossible de lister les m\xE9decins","doctors.serverHint":"L\u2019\xE9chec est consign\xE9 sur le serveur.","doctors.specialty":"Sp\xE9cialit\xE9","doctors.status":"\xC9tat","doctors.sub":"Un m\xE9decin ne peut prescrire qu'apr\xE8s approbation.","doctors.unverified":"Non envoy\xE9","doctors.view":"Voir la licence","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"Autorisation administrateur requise","err.badRequest":"La requ\xEAte n\u2019est pas valide","err.busy":"Le serveur est occup\xE9. R\xE9essayez bient\xF4t.","err.conflict":"Conflit avec un enregistrement existant","err.deviceNotFound":"Collecteur introuvable","err.forbidden":"Vous n\u2019\xEAtes pas autoris\xE9 \xE0 faire cela","err.generic":"L\u2019op\xE9ration a \xE9chou\xE9 ({status})","err.gmailRequired":"L\u2019adresse associ\xE9e doit \xEAtre une adresse Gmail","err.invalidCredentials":"Nom d\u2019utilisateur ou mot de passe incorrect","err.network":"Impossible de joindre le serveur","err.notFound":"Introuvable","err.profileInvalid":"L\u2019\xE2ge doit \xEAtre un nombre entier de 0 \xE0 130","err.relogin":"Veuillez vous reconnecter","err.saveDevice":"Impossible d\u2019enregistrer le collecteur","err.server":"Erreur du serveur. R\xE9essayez bient\xF4t.","err.tooLarge":"La requ\xEAte est trop volumineuse","export.csv":"\xC9v\xE9nements CSV","export.csvHint":"Heure de r\xE9ception, collecteur et valeurs","export.failed":"\xC9chec de l\u2019export","export.json":"\xC9v\xE9nements JSON","export.jsonHint":"Journal brut des re\xE7us","export.note":"Les exports sont les re\xE7us et synth\xE8ses bruts du serveur. Sans v\xE9rit\xE9 terrain, les ratios RQ sont not_evaluable et ne doivent pas \xEAtre pr\xE9sent\xE9s comme r\xE9sultats de th\xE8se.","export.recon":"Rapprochement JSON","export.reconHint":"Comptes stock\xE9s, doublons et conflits","export.rq1":"RQ1 JSON","export.rq1Hint":"Accus\xE9 et livraison des rappels","export.rq2":"RQ2 JSON","export.rq2Hint":"Matrice de confusion de v\xE9rit\xE9 terrain","export.rq3":"RQ3 JSON","export.rq3Hint":"Re\xE7us d\u2019envoi","export.rq4":"RQ4 JSON","export.rq4Hint":"T\xE2ches et SUS","filter.account":"Compte","filter.allAccounts":"Tous les comptes","filter.allDevices":"Tous les collecteurs","filter.allTypes":"Tous les types","filter.device":"Collecteur","filter.time":"P\xE9riode","filter.type":"Type","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"Tensiom\xE8tre","kind.collector":"Collecteur","kind.heart_rate":"Ceinture cardiaque","kind.ring":"Bague","kpi.conflictsHint":"Premier re\xE7u conserv\xE9","kpi.devices":"Collecteurs","kpi.devicesHint":"Collecteurs enregistr\xE9s","kpi.duplicatesHint":"M\xEAme empreinte renvoy\xE9e","kpi.events":"Total des \xE9v\xE9nements","kpi.eventsHint":"Tous stock\xE9s","kpi.none":"Aucun","kpi.today":"\xC9v\xE9nements du jour","kpi.todayHint":"Heure de Shanghai \xB7 parmi les 100 derniers","lang.label":"Langue","lang.name":"Fran\xE7ais","lang.system":"Syst\xE8me","login.clientHint":"Les patients, m\xE9decins et aidants se connectent avec Gmail dans l\u2019application. Cette page est seulement la console de donn\xE9es.","login.download":"T\xE9l\xE9charger l\u2019application Android","login.downloadHint":"Vous pouvez installer l\u2019application sur votre t\xE9l\xE9phone. Ce paquet convient aux t\xE9l\xE9phones Android 64 bits.","login.failed":"\xC9chec de la connexion","login.foot":"Cette console affiche uniquement les copies re\xE7ues par le serveur. Les 100 derni\xE8res lignes ne sont ni un rapport de pertes ni des r\xE9sultats de th\xE8se.","login.hidePassword":"Masquer","login.password":"Mot de passe","login.role":"Connexion aidant / administrateur","login.showPassword":"Afficher","login.submit":"Se connecter","login.username":"Nom d\u2019utilisateur","nav.collect":"Collecte Bluetooth","nav.devices":"Collecteurs","nav.doctors":"Avis sur les m\xE9decins","nav.exports":"Exports","nav.overview":"Vue d\u2019ensemble","nav.reconcile":"Rapprochement","nav.records":"Enregistrements","nav.research":"Indicateurs de recherche","nav.settings":"Param\xE8tres","nav.users":"Utilisateurs inscrits","op.AUTH_FAILURE":"\xC9chec d\u2019authentification","op.BLE_DISCONNECTED":"Bluetooth d\xE9connect\xE9","op.CLOCK_DEGRADED":"Horloge peu fiable","op.NETWORK_DEGRADED":"R\xE9seau d\xE9grad\xE9","op.NOMINAL":"Normal","pager.label":"Page {page} sur {pages} \xB7 {total, plural, one{# ligne} other{# lignes}}","pager.next":"Suivant","pager.none":"Aucun enregistrement correspondant","pager.prev":"Pr\xE9c\xE9dent","pair.copied":"Copi\xE9","pair.copy":"Copier","pair.dialogTitle":"Code d\u2019appairage","pair.generate":"G\xE9n\xE9rer un code","pair.note":"Collecteur {device} \xB7 valable 10 minutes \xB7 usage unique","pair.sub":"Valable 10 minutes et expire apr\xE8s une utilisation.","pair.title":"Code d\u2019appairage \xE0 6 chiffres","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 heures","range.30d":"30 jours","range.7d":"7 jours","range.all":"Tout","range.allTime":"Toute la p\xE9riode","reading.notDiagnosis":"Une seule mesure n\u2019est pas un diagnostic. La plage est g\xE9n\xE9rale et n\u2019est pas un objectif personnel.","reading.range":"Plage de r\xE9f\xE9rence g\xE9n\xE9rale pour adultes\xA0: {range}","reading.ruleSet":"R\xE8gles {version}. Validation m\xE9dicale en attente.","reason.missingItem":"Un item manque","reason.noAttempts":"Aucune tentative d\u2019ingestion","reason.noFired":"Aucun rappel d\xE9clench\xE9 dans le journal de l\u2019appareil","reason.noNegative":"Aucune ligne de v\xE9rit\xE9 terrain n\xE9gative appari\xE9e","reason.noObserver":"Aucun rappel \xE9ligible marqu\xE9 par un observateur","reason.noPositive":"Aucune ligne de v\xE9rit\xE9 terrain positive appari\xE9e","reason.outOfRange":"Un item est hors de 1\u20135","recon.emptyText":"Les renvois au contenu identique n\u2019apparaissent pas ici.","recon.emptyTitle":"Aucun conflit","recon.hint":"Re\xE7us du serveur, pas une estimation de pertes","recon.records":"Enregistrements en conflit","recon.sub":"Quand un event_id arrive avec un autre payload_hash, le premier re\xE7u est conserv\xE9.","records.emptyText":"Essayez un autre type, collecteur ou p\xE9riode.","records.emptyTitle":"Aucun enregistrement","records.note":"100 derniers re\xE7us. Cliquez sur une ligne pour voir le JSON brut.","records.summary":"Derni\xE8re valeur de chaque mesure","role.admin":"Administrateur","role.caregiver":"Aidant","role.doctor":"M\xE9decin","role.patient":"Patient","role.user":"Utilisateur","rq.ack_rate":"Taux d\u2019accus\xE9","rq.computed":"Calcul\xE9","rq.delivery_rate":"Taux de livraison observ\xE9","rq.duplicate_attempt_rate":"Taux de tentatives en double","rq.fraction":"{num} / {den}","rq.integrity":"Sans enregistrements r\xE9els, tous les ratios restent not_evaluable. La console n\u2019invente jamais de r\xE9sultats.","rq.loadingText":"RQ1 \xE0 RQ4 proviennent des points d\u2019export.","rq.loadingTitle":"Chargement des indicateurs de recherche","rq.miss_rate":"Taux d\u2019omission","rq.notEvaluable":"Pas encore \xE9valuable","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"Les taux du journal de l\u2019appareil n\u2019utilisent que les \xE9v\xE9nements de rappel. Le taux de livraison observ\xE9 reste not_evaluable tant qu\u2019un registre ind\xE9pendant n\u2019a pas de lignes \xE9ligibles. Une sortie vide n\u2019est pas un z\xE9ro mesur\xE9.","rq.note2":"Seules les lignes de v\xE9rit\xE9 terrain partageant device_id et match_key avec un \xE9v\xE9nement de l\u2019appareil entrent dans la matrice de confusion. Les lignes non appari\xE9es ne sont pas des erreurs.","rq.note3":"Les comptes sont des tentatives d\u2019ingestion c\xF4t\xE9 serveur. Les \xE9v\xE9nements en attente jamais sortis du t\xE9l\xE9phone n\u2019apparaissent pas ici. Ce n\u2019est pas une estimation de perte de donn\xE9es.","rq.note4":"Le SUS n\u2019est calcul\xE9 que si q1 \xE0 q10 sont tous pr\xE9sents. Un item manquant ne donne pas de total. Les comptes de t\xE2ches sont des dispositions consign\xE9es, pas une \xE9tude \xE9thique achev\xE9e.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"Rappel (sensibilit\xE9)","rq.rq1":"RQ1 Rappels","rq.rq2":"RQ2 V\xE9rit\xE9 terrain","rq.rq3":"RQ3 Re\xE7us","rq.rq4":"RQ4 Utilisabilit\xE9","rq.specificity":"Sp\xE9cificit\xE9","rq.stored":"Stock\xE9s","rq.summary":"Synth\xE8se","rq.sus":"SUS {status}","rq.unmatched":"V\xE9rit\xE9 terrain non appari\xE9e, non compt\xE9e comme erreur","series.blood_pressure":"Pression systolique","series.heart_rate":"Fr\xE9quence cardiaque","series.hrv":"Variabilit\xE9 de la fr\xE9quence cardiaque","series.spo2":"Oxyg\xE8ne sanguin","series.steps":"Pas","series.stress":"Stress","series.temperature":"Temp\xE9rature corporelle","settings.deviceId":"ID du collecteur","settings.googleAndroid":"ID client Android","settings.googleEnabled":"Interrupteur Google","settings.googleIos":"ID client iOS","settings.googleOff":"D\xE9sactiv\xE9","settings.googleOn":"Activ\xE9","settings.googleRedirect":"URI de redirection","settings.googleSave":"Enregistrer la connexion Google","settings.googleSaved":"Connexion Google enregistr\xE9e","settings.googleSecret":"Secret client","settings.googleSecretHint":"Laissez vide pour conserver le secret enregistr\xE9.","settings.googleSecretMissing":"Aucun secret enregistr\xE9","settings.googleSecretSet":"Un secret est enregistr\xE9","settings.googleSub":"L\u2019application peut lire les ID client. Le secret reste sur le serveur et n\u2019est jamais affich\xE9 en entier.","settings.googleTitle":"Connexion Google","settings.googleWeb":"ID client Web","settings.lockText":"Les aidants peuvent consulter les donn\xE9es. L\u2019enregistrement des collecteurs et les codes d\u2019appairage sont r\xE9serv\xE9s aux administrateurs.","settings.lockTitle":"Administrateur requis","settings.register":"Enregistrer","settings.registerSub":"Pour les t\xE9l\xE9phones qui ne se sont pas enregistr\xE9s seuls.","settings.registerTitle":"Enregistrer un collecteur","side.note":"Les 100 derni\xE8res lignes sont une vue de visibilit\xE9, pas un rapport de pertes, et ne peuvent pas servir de r\xE9sultats de th\xE8se.","status.invalid_data":"Donn\xE9es non valides","status.needs_attention":"\xC0 surveiller","status.no_data":"Aucune donn\xE9e","status.none":"Jamais signal\xE9","status.not_rated":"Non \xE9valu\xE9","status.online":"En ligne","status.out_of_date":"Plus de 24 heures","status.prompt_assessment":"\xC9valuation rapide n\xE9cessaire","status.stale":"Synchronisation obsol\xE8te","status.within_range":"Dans la plage de r\xE9f\xE9rence","task.abandoned":"Abandonn\xE9e","task.assisted":"Avec aide","task.not_started":"Non commenc\xE9e","task.unassisted":"Sans aide","time.noReport":"Aucun rapport pour l\u2019instant","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"Heure inconnue","title.doctors":"Avis sur les m\xE9decins","title.research":"Indicateurs de recherche RQ1\u2013RQ4","title.users":"Utilisateurs inscrits","topbar.menu":"Ouvrir la navigation","topbar.never":"Pas encore actualis\xE9","topbar.refresh":"Actualiser","topbar.updated":"Mis \xE0 jour {time}","type.blood_pressure":"Tension art\xE9rielle","type.care_attention":"Attention de soin","type.data_gap":"Lacune de donn\xE9es","type.gesture":"Geste","type.heart_rate":"Fr\xE9quence cardiaque","type.hrv":"Variabilit\xE9 cardiaque","type.operating_state":"\xC9tat de fonctionnement","type.raw_event":"Paquet de la bague","type.record":"Enregistrement","type.reminder":"Rappel","type.sleep":"Sommeil","type.sleep_session":"S\xE9ance de sommeil","type.spo2":"Oxyg\xE8ne sanguin","type.steps":"Pas","type.stress":"Stress","type.sus":"Questionnaire SUS","type.temperature":"Temp\xE9rature corporelle","type.usability_task":"T\xE2che d\u2019utilisabilit\xE9","type.worn_state":"Port","user.logout":"Se d\xE9connecter","user.signedIn":"Connect\xE9","users.actions":"Actions","users.add":"Ajouter un compte","users.colCreated":"Inscription","users.colEmail":"Adresse","users.colKind":"Compte","users.colLastLogin":"Derni\xE8re connexion","users.colName":"Nom","users.colRole":"R\xF4le","users.colStatus":"\xC9tat","users.disable":"D\xE9sactiver","users.displayName":"Nom affich\xE9","users.edit":"Modifier","users.emailBind":"Gmail li\xE9","users.emptyText":"Essayez une autre adresse ou un autre r\xF4le.","users.emptyTitle":"Aucun inscrit","users.enable":"Activer","users.forbidden":"R\xE9serv\xE9 aux administrateurs","users.generate":"G\xE9n\xE9rer","users.kindClient":"Application","users.kindConsole":"Console","users.loading":"Chargement des inscrits","users.manage":"G\xE9rer","users.network":"Impossible de charger les inscrits","users.neverLogin":"Aucune connexion","users.password":"Nouveau mot de passe","users.passwordHint":"G\xE9n\xE9rez un mot de passe complexe, puis modifiez-le avant d\u2019enregistrer. Laissez vide pour conserver l\u2019actuel.","users.role":"R\xF4le","users.roleAll":"Tous les r\xF4les","users.save":"Enregistrer le compte","users.schemaHint":"Le serveur les cr\xE9e. R\xE9essayez dans un instant.","users.schemaMissing":"Les tables de comptes ne sont pas pr\xEAtes","users.search":"Adresse Gmail","users.searchAction":"Rechercher","users.searchHint":"Adresse compl\xE8te ou partielle","users.serverError":"Impossible de lister les comptes","users.serverHint":"L\u2019\xE9chec est consign\xE9 sur le serveur. Aucune donn\xE9e de compte n\u2019est affich\xE9e.","users.statusActive":"Actif","users.statusDisabled":"D\xE9sactiv\xE9","users.sub":"Recherchez les comptes Gmail et les administrateurs de la console.","users.unbind":"D\xE9lier l\u2019adresse","users.username":"Nom d\u2019utilisateur","value.bp":"Tension {sys}/{dia} mmHg","value.bpPulse":"Tension {sys}/{dia} mmHg \xB7 pouls {pulse}","value.gesture":"Geste \xB7 \u2066{hex}\u2069","value.heart_rate":"Fr\xE9quence cardiaque {bpm} bpm","value.hrv":"VFC {v} ms","value.minutes":"{v} min","value.notWorn":"Non port\xE9","value.opState":"Fonctionnement {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"Rappel {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"Oxyg\xE8ne sanguin {v} %","value.steps":"Pas {v}","value.stress":"Stress {v}","value.temperature":"Temp\xE9rature {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"Port\xE9"},"hi":{"advice.invalid_data":"\u092E\u093E\u0928 \u0905\u0927\u0942\u0930\u093E \u0939\u0948 \u092F\u093E \u0938\u0902\u092D\u0935 \u0928\u0939\u0940\u0902 \u0939\u0948\u0964 \u0909\u092A\u0915\u0930\u0923 \u091C\u093E\u0901\u091A\u0947\u0902 \u0914\u0930 \u0926\u094B\u092C\u093E\u0930\u093E \u092E\u093E\u092A\u0947\u0902\u0964","advice.needs_attention":"\u0906\u0930\u093E\u092E \u0915\u0930\u0947\u0902, \u092B\u093F\u0930 \u0926\u094B\u092C\u093E\u0930\u093E \u092E\u093E\u092A\u0947\u0902\u0964 \u092F\u0926\u093F \u092E\u093E\u0928 \u0938\u0940\u092E\u093E \u0938\u0947 \u092C\u093E\u0939\u0930 \u0930\u0939\u0947, \u0924\u094B \u0921\u0949\u0915\u094D\u091F\u0930 \u092F\u093E \u0938\u094D\u0935\u093E\u0938\u094D\u0925\u094D\u092F\u0915\u0930\u094D\u092E\u0940 \u0915\u094B \u092C\u0924\u093E\u090F\u0901\u0964","advice.no_data":"\u0915\u094B\u0908 \u092E\u093E\u0928 \u0928\u0939\u0940\u0902 \u092E\u093F\u0932\u093E\u0964 \u0926\u094B\u092C\u093E\u0930\u093E \u092E\u093E\u092A\u0947\u0902\u0964","advice.not_rated":"\u0907\u0938 \u092E\u093E\u092A \u092A\u0930 \u0938\u093E\u092E\u093E\u0928\u094D\u092F \u0935\u092F\u0938\u094D\u0915 \u0938\u0940\u092E\u093E \u0932\u093E\u0917\u0942 \u0928\u0939\u0940\u0902 \u0915\u0940 \u0917\u0908\u0964 \u0915\u094C\u0928-\u0938\u0940 \u0938\u0940\u092E\u093E \u0932\u093E\u0917\u0942 \u0939\u094B\u0924\u0940 \u0939\u0948, \u092F\u0939 \u0921\u0949\u0915\u094D\u091F\u0930 \u0938\u0947 \u092A\u0942\u091B\u0947\u0902\u0964","advice.prompt_assessment":"\u090F\u0915 \u092E\u093F\u0928\u091F \u0906\u0930\u093E\u092E \u0915\u0930\u0947\u0902 \u0914\u0930 \u0926\u094B\u092C\u093E\u0930\u093E \u092E\u093E\u092A\u0947\u0902\u0964 \u092F\u0926\u093F \u092A\u0930\u093F\u0923\u093E\u092E \u0935\u0939\u0940 \u0930\u0939\u0947, \u0924\u094B \u092C\u093F\u0928\u093E \u0926\u0947\u0930 \u0915\u093F\u090F \u0921\u0949\u0915\u094D\u091F\u0930 \u092F\u093E \u0938\u094D\u0935\u093E\u0938\u094D\u0925\u094D\u092F \u0915\u0947\u0902\u0926\u094D\u0930 \u0938\u0947 \u0938\u0902\u092A\u0930\u094D\u0915 \u0915\u0930\u0947\u0902\u0964 \u0938\u0940\u0928\u0947 \u092E\u0947\u0902 \u0926\u0930\u094D\u0926, \u0938\u093E\u0901\u0938 \u0932\u0947\u0928\u0947 \u092E\u0947\u0902 \u0915\u0920\u093F\u0928\u093E\u0908, \u0915\u092E\u091C\u093C\u094B\u0930\u0940, \u092C\u094B\u0932\u0928\u0947 \u092E\u0947\u0902 \u0915\u0920\u093F\u0928\u093E\u0908 \u092F\u093E \u092C\u0939\u0941\u0924 \u0905\u0938\u094D\u0935\u0938\u094D\u0925 \u092E\u0939\u0938\u0942\u0938 \u0939\u094B\u0928\u0947 \u092A\u0930 \u0924\u0941\u0930\u0902\u0924 \u0938\u094D\u0925\u093E\u0928\u0940\u092F \u0906\u092A\u093E\u0924\u0915\u093E\u0932\u0940\u0928 \u0928\u0902\u092C\u0930 \u092A\u0930 \u0915\u0949\u0932 \u0915\u0930\u0947\u0902\u0964","advice.skin_temperature":"\u0905\u0901\u0917\u0942\u0920\u0940 \u0909\u0901\u0917\u0932\u0940 \u092A\u0930 \u092E\u093E\u092A\u0924\u0940 \u0939\u0948\u0964 \u092F\u0939 \u0924\u094D\u0935\u091A\u093E \u0915\u093E \u0924\u093E\u092A\u092E\u093E\u0928 \u0939\u0948, \u0936\u0930\u0940\u0930 \u0915\u093E \u0928\u0939\u0940\u0902, \u0907\u0938\u0932\u093F\u090F \u0915\u094B\u0908 \u0938\u0940\u092E\u093E \u0932\u093E\u0917\u0942 \u0928\u0939\u0940\u0902 \u0939\u094B\u0924\u0940\u0964 \u092C\u0941\u0916\u093E\u0930 \u091C\u093E\u0901\u091A\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \u0925\u0930\u094D\u092E\u093E\u092E\u0940\u091F\u0930 \u0915\u093E \u0909\u092A\u092F\u094B\u0917 \u0915\u0930\u0947\u0902\u0964","advice.within_range":"\u0905\u092A\u0928\u0940 \u0928\u093F\u092F\u092E\u093F\u0924 \u092E\u093E\u092A \u091C\u093E\u0930\u0940 \u0930\u0916\u0947\u0902\u0964","app.brand":"\u0938\u094D\u0935\u093E\u0938\u094D\u0925\u094D\u092F","app.subtitle":"\u0921\u0947\u091F\u093E \u0938\u0902\u0917\u094D\u0930\u0939 \u0915\u0902\u0938\u094B\u0932","app.title":"\u0938\u094D\u0935\u093E\u0938\u094D\u0925\u094D\u092F \u0921\u0947\u091F\u093E \u0938\u0902\u0917\u094D\u0930\u0939 \u0915\u0902\u0938\u094B\u0932","ble.auto":"\u092A\u0939\u0932\u0947 \u091C\u0941\u0921\u093C\u0947 \u0921\u093F\u0935\u093E\u0907\u0938 \u0905\u092A\u0928\u0947-\u0906\u092A \u092B\u093F\u0930 \u0938\u0947 \u091C\u094B\u0921\u093C\u0947\u0902","ble.conflict":"\u091F\u0915\u0930\u093E\u0935","ble.connect":"\u0938\u0947\u0902\u0938\u0930 \u091C\u094B\u0921\u093C\u0947\u0902","ble.connected":"\u0938\u0947\u0902\u0938\u0930 \u091C\u0941\u0921\u093C \u0917\u092F\u093E\u0964 \u0930\u0940\u0921\u093F\u0902\u0917 \u090F\u0915-\u090F\u0915 \u0915\u0930\u0915\u0947 \u091C\u093E\u0924\u0940 \u0939\u0948\u0902\u0964","ble.connecting":"\u092C\u094D\u0932\u0942\u091F\u0942\u0925 \u091A\u0941\u0928\u0928\u0947 \u0915\u0940 \u0935\u093F\u0902\u0921\u094B \u0916\u0941\u0932 \u0930\u0939\u0940 \u0939\u0948\u0964","ble.disconnect":"\u0915\u093E\u091F\u0947\u0902","ble.disconnected":"\u0938\u0947\u0902\u0938\u0930 \u0915\u091F \u0917\u092F\u093E\u0964 \u0915\u0924\u093E\u0930 \u0915\u0940 \u0930\u0940\u0921\u093F\u0902\u0917 \u092D\u0947\u091C\u0940 \u091C\u093E\u0924\u0940 \u0930\u0939\u0947\u0902\u0917\u0940\u0964","ble.duplicate":"\u0926\u094B\u0939\u0930\u093E","ble.failed":"\u0905\u0938\u092B\u0932","ble.healthBadge":"\u0938\u094D\u0935\u093E\u0938\u094D\u0925\u094D\u092F \u0921\u093F\u0935\u093E\u0907\u0938","ble.knownBadge":"\u092A\u0939\u0932\u0947 \u091C\u0941\u0921\u093C\u093E","ble.knownLive":"\u091C\u0941\u0921\u093C\u093E \u0939\u0941\u0906","ble.knownNone":"\u0907\u0938 \u092C\u094D\u0930\u093E\u0909\u091C\u093C\u0930 \u0938\u0947 \u0905\u092D\u0940 \u0924\u0915 \u0915\u094B\u0908 \u0921\u093F\u0935\u093E\u0907\u0938 \u0928\u0939\u0940\u0902 \u091C\u0941\u0921\u093C\u093E \u0939\u0948\u0964 \u090F\u0915 \u092C\u093E\u0930 \\"\u0938\u0947\u0902\u0938\u0930 \u091C\u094B\u0921\u093C\u0947\u0902\\" \u0915\u093E \u0909\u092A\u092F\u094B\u0917 \u0915\u0930\u0947\u0902\u0964","ble.knownNote":"\u092A\u0939\u0932\u0947 \u091C\u0941\u0921\u093C\u0947 \u0938\u094D\u0935\u093E\u0938\u094D\u0925\u094D\u092F \u0921\u093F\u0935\u093E\u0907\u0938 \u0938\u092C\u0938\u0947 \u090A\u092A\u0930, \u092B\u093F\u0930 \u0905\u0928\u094D\u092F \u0938\u094D\u0935\u093E\u0938\u094D\u0925\u094D\u092F \u0921\u093F\u0935\u093E\u0907\u0938, \u092B\u093F\u0930 \u092C\u093E\u0915\u0940 \u0938\u092C\u0964 \u092F\u0947 Chrome \u0915\u0947 \u091A\u092F\u0928 \u0935\u093F\u0902\u0921\u094B \u0915\u0947 \u092C\u093F\u0928\u093E \u092B\u093F\u0930 \u0938\u0947 \u091C\u0941\u0921\u093C\u0924\u0947 \u0939\u0948\u0902; \u0909\u0938 \u0935\u093F\u0902\u0921\u094B \u0915\u093E \u0915\u094D\u0930\u092E \u092A\u0947\u091C \u0928\u0939\u0940\u0902 \u092C\u0926\u0932 \u0938\u0915\u0924\u093E\u0964","ble.knownTitle":"\u092F\u0939 \u092C\u094D\u0930\u093E\u0909\u091C\u093C\u0930 \u091C\u093F\u0928 \u0921\u093F\u0935\u093E\u0907\u0938 \u0915\u093E \u0909\u092A\u092F\u094B\u0917 \u0915\u0930 \u0938\u0915\u0924\u093E \u0939\u0948","ble.knownUnsupported":"\u092F\u0939 \u092C\u094D\u0930\u093E\u0909\u091C\u093C\u0930 \u092A\u0939\u0932\u0947 \u091C\u0941\u0921\u093C\u0947 \u0921\u093F\u0935\u093E\u0907\u0938 \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u093E \u0938\u0915\u0924\u093E\u0964 \u0921\u093F\u0935\u093E\u0907\u0938 \u091A\u0941\u0928\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \\"\u0938\u0947\u0902\u0938\u0930 \u091C\u094B\u0921\u093C\u0947\u0902\\" \u0915\u093E \u0909\u092A\u092F\u094B\u0917 \u0915\u0930\u0947\u0902\u0964","ble.needHttps":"\u092C\u094D\u0932\u0942\u091F\u0942\u0925 \u0915\u0947 \u0932\u093F\u090F HTTPS \u092F\u093E localhost \u091A\u093E\u0939\u093F\u090F\u0964","ble.otherBadge":"\u0905\u0928\u094D\u092F \u0921\u093F\u0935\u093E\u0907\u0938","ble.overflow":"\u091B\u094B\u0921\u093C\u093E","ble.ownerEmpty":"\u0938\u0902\u0917\u094D\u0930\u0939 \u0938\u0947 \u092A\u0939\u0932\u0947 \u090F\u0915 \u0916\u093E\u0924\u093E \u091C\u094B\u0921\u093C\u0947\u0902\u0964","ble.ownerText":"\u0907\u0938 \u0930\u0915\u094D\u0924\u091A\u093E\u092A \u092E\u0949\u0928\u093F\u091F\u0930, \u0939\u0943\u0926\u092F \u0917\u0924\u093F \u092A\u091F\u094D\u091F\u0940 \u092F\u093E \u0938\u094D\u092E\u093E\u0930\u094D\u091F \u0930\u093F\u0902\u0917 \u0915\u0940 \u0930\u0940\u0921\u093F\u0902\u0917 \u091A\u0941\u0928\u0947 \u0939\u0941\u090F \u0916\u093E\u0924\u0947 \u092E\u0947\u0902 \u0938\u0939\u0947\u091C\u0940 \u091C\u093E\u0924\u0940 \u0939\u0948\u0902\u0964","ble.ownerTitle":"\u0916\u093E\u0924\u093E \u091A\u0941\u0928\u0947\u0902","ble.queued":"\u0915\u0924\u093E\u0930","ble.reconnect":"\u091C\u094B\u0921\u093C\u0947\u0902","ble.reconnecting":"\u0938\u0947\u0902\u0938\u0930 \u0938\u0947 \u092B\u093F\u0930 \u0938\u0947 \u091C\u094B\u0921\u093C\u093E \u091C\u093E \u0930\u0939\u093E \u0939\u0948\u2026","ble.stored":"\u0938\u0939\u0947\u091C\u093E","ble.sub":"\u0907\u0938 \u0915\u0902\u092A\u094D\u092F\u0942\u091F\u0930 \u0915\u093E \u092C\u094D\u0932\u0942\u091F\u0942\u0925 \u0930\u0915\u094D\u0924\u091A\u093E\u092A \u092E\u0949\u0928\u093F\u091F\u0930, \u0939\u0943\u0926\u092F-\u0917\u0924\u093F \u092A\u091F\u094D\u091F\u0940 \u092F\u093E Smart Ring \u092A\u0922\u093C\u0924\u093E \u0939\u0948 \u0914\u0930 \u092B\u093C\u094B\u0928 \u0935\u093E\u0932\u0947 \u0939\u0940 \u0907\u0935\u0947\u0902\u091F \u0905\u0928\u0941\u092C\u0902\u0927 \u0938\u0947 \u092D\u0947\u091C\u0924\u093E \u0939\u0948\u0964","ble.syncFailed":"\u0915\u0932\u0947\u0915\u094D\u091F\u0930 \u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0928\u0939\u0940\u0902 \u0939\u094B \u0938\u0915\u093E \u092F\u093E \u0930\u0940\u0921\u093F\u0902\u0917 \u0915\u093E \u0939\u0948\u0936 \u0928\u0939\u0940\u0902 \u092C\u0928\u093E\u0964","ble.unnamed":"\u092C\u093F\u0928\u093E \u0928\u093E\u092E \u0915\u093E \u0921\u093F\u0935\u093E\u0907\u0938","ble.unsupported":"\u0907\u0938 \u092C\u094D\u0930\u093E\u0909\u091C\u093C\u0930 \u092E\u0947\u0902 Web Bluetooth \u0928\u0939\u0940\u0902 \u0939\u0948\u0964 \u0915\u0902\u092A\u094D\u092F\u0942\u091F\u0930 \u092A\u0930 Chrome \u092F\u093E Edge \u0907\u0938\u094D\u0924\u0947\u092E\u093E\u0932 \u0915\u0930\u0947\u0902\u0964","ble.waiting":"\u0915\u094B\u0908 \u0938\u0947\u0902\u0938\u0930 \u091C\u0941\u0921\u093C\u093E \u0928\u0939\u0940\u0902 \u0939\u0948\u0964","chart.aria":"\u0930\u0941\u091D\u093E\u0928 \u091A\u093E\u0930\u094D\u091F","chart.empty":"\u0905\u092D\u0940 \u092A\u0930\u094D\u092F\u093E\u092A\u094D\u0924 \u0921\u0947\u091F\u093E \u0928\u0939\u0940\u0902 \u0939\u0948\u0964","chart.metric":"\u092E\u0947\u091F\u094D\u0930\u093F\u0915","chart.needTwo":"\u0930\u0941\u091D\u093E\u0928 \u092C\u0928\u093E\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \u0915\u092E \u0938\u0947 \u0915\u092E \u0926\u094B \u092C\u093F\u0902\u0926\u0941 \u091A\u093E\u0939\u093F\u090F\u0964","chart.noPoints":"\u0907\u0938 \u0938\u092E\u092F-\u0938\u0940\u092E\u093E \u092E\u0947\u0902 \u0905\u092D\u0940 {label} \u0915\u0947 \u0915\u094B\u0908 \u092C\u093F\u0902\u0926\u0941 \u0928\u0939\u0940\u0902 \u0939\u0948\u0902","chart.points":"{label} \xB7 {n, plural, one{# \u092C\u093F\u0902\u0926\u0941} other{# \u092C\u093F\u0902\u0926\u0941}} \xB7 \u0938\u0930\u094D\u0935\u0930 \u092A\u094D\u0930\u093E\u092A\u094D\u0924\u093F \u0938\u092E\u092F (\u0936\u0902\u0918\u093E\u0908)","chart.sub":"\u0938\u0930\u094D\u0935\u0930 \u0915\u094B \u092A\u094D\u0930\u093E\u092A\u094D\u0924 \u0939\u094B\u0928\u0947 \u0915\u0947 \u0938\u092E\u092F \u0915\u0947 \u0905\u0928\u0941\u0938\u093E\u0930","chart.title":"\u0930\u0941\u091D\u093E\u0928","col.account":"\u0916\u093E\u0924\u093E","col.collector":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","col.conflicts":"\u091F\u0915\u0930\u093E\u0935","col.content":"\u0938\u093E\u092E\u0917\u094D\u0930\u0940","col.device":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","col.duplicates":"\u0921\u0941\u092A\u094D\u0932\u093F\u0915\u0947\u091F \u092A\u0941\u0937\u094D\u091F\u093F","col.events":"\u0918\u091F\u0928\u093E\u090F\u0901","col.keptHash":"\u0930\u0916\u093E \u0917\u092F\u093E \u0939\u0948\u0936","col.lastReport":"\u0905\u0902\u0924\u093F\u092E \u0930\u093F\u092A\u094B\u0930\u094D\u091F","col.lateHash":"\u092C\u093E\u0926 \u0915\u093E \u0939\u0948\u0936","col.name":"\u0928\u093E\u092E","col.opState":"\u0938\u0902\u091A\u093E\u0932\u0928 \u0938\u094D\u0925\u093F\u0924\u093F","col.sensor":"\u0938\u0947\u0902\u0938\u0930","col.status":"\u0938\u094D\u0925\u093F\u0924\u093F","col.time":"\u0938\u092E\u092F","collectors.all":"\u0938\u092D\u0940 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","collectors.sub":"15 \u092E\u093F\u0928\u091F \u0924\u0915 \u0915\u094B\u0908 \u0928\u0908 \u0930\u0938\u0940\u0926 \u0928 \u0906\u0928\u0947 \u092A\u0930 \u092A\u0941\u0930\u093E\u0928\u093E \u091A\u093F\u0939\u094D\u0928\u093F\u0924 \u0939\u094B\u0924\u093E \u0939\u0948","collectors.title":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u0938\u094D\u0925\u093F\u0924\u093F","common.close":"\u092C\u0902\u0926 \u0915\u0930\u0947\u0902","common.loading":"\u0932\u094B\u0921 \u0939\u094B \u0930\u0939\u093E \u0939\u0948","common.wait":"\u090F\u0915 \u0915\u094D\u0937\u0923 \u0930\u0941\u0915\u0947\u0902\u0964","device.counts":"\u0918\u091F\u0928\u093E\u090F\u0901 {events} \xB7 \u091F\u0915\u0930\u093E\u0935 {conflicts} \xB7 \u0921\u0941\u092A\u094D\u0932\u093F\u0915\u0947\u091F {duplicates}","device.lastReport":"\u0905\u0902\u0924\u093F\u092E \u0930\u093F\u092A\u094B\u0930\u094D\u091F {when}","device.noReceipt":"\u0905\u092D\u0940 \u0915\u094B\u0908 \u0930\u0938\u0940\u0926 \u0928\u0939\u0940\u0902","device.noSensor":"\u0905\u092D\u0940 \u0915\u094B\u0908 \u0938\u0947\u0902\u0938\u0930 \u0928\u0939\u0940\u0902","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"\u0910\u092A \u0916\u094B\u0932\u0928\u0947 \u092A\u0930 \u092B\u093C\u094B\u0928 \u0938\u094D\u0935\u092F\u0902 \u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0939\u094B \u091C\u093E\u0924\u093E \u0939\u0948\u0964","devices.emptyTable":"\u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u0907\u0938 \u0924\u093E\u0932\u093F\u0915\u093E \u092E\u0947\u0902 \u0926\u093F\u0916\u093E\u0908 \u0926\u0947\u0902\u0917\u0947\u0964","devices.emptyTitle":"\u0905\u092D\u0940 \u0915\u094B\u0908 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u0928\u0939\u0940\u0902","devices.sub":"\u092B\u093C\u094B\u0928 \u0910\u092A \u0938\u094D\u0935\u092F\u0902 \u092A\u0902\u091C\u0940\u0915\u0930\u0923 \u0915\u0930\u0924\u093E \u0939\u0948\u0964 \u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915 \u0938\u0947\u091F\u093F\u0902\u0917\u094D\u0938 \u092E\u0947\u0902 \u092D\u0940 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u091C\u094B\u0921\u093C \u0938\u0915\u0924\u0947 \u0939\u0948\u0902\u0964","doctors.all":"\u0938\u092D\u0940","doctors.approve":"\u0938\u094D\u0935\u0940\u0915\u093E\u0930","doctors.approved":"\u0938\u094D\u0935\u0940\u0915\u0943\u0924","doctors.credential":"\u0932\u093E\u0907\u0938\u0947\u0902\u0938","doctors.download":"\u092B\u093C\u093E\u0907\u0932 \u0916\u094B\u0932\u0947\u0902","doctors.email":"Gmail \u092A\u0924\u093E","doctors.emailHint":"\u092A\u0942\u0930\u093E \u092F\u093E \u0906\u0902\u0936\u093F\u0915 \u092A\u0924\u093E","doctors.emptyText":"\u0915\u094B\u0908 \u0926\u0942\u0938\u0930\u0940 \u0938\u094D\u0925\u093F\u0924\u093F \u092F\u093E \u092A\u0924\u093E \u0906\u091C\u093C\u092E\u093E\u090F\u0901\u0964","doctors.emptyTitle":"\u0915\u094B\u0908 \u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0928\u0939\u0940\u0902","doctors.hospital":"\u0938\u0902\u0938\u094D\u0925\u093E","doctors.license":"\u0932\u093E\u0907\u0938\u0947\u0902\u0938 \u0928\u0902\u092C\u0930","doctors.loading":"\u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0932\u094B\u0921 \u0939\u094B \u0930\u0939\u0947 \u0939\u0948\u0902","doctors.network":"\u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0932\u094B\u0921 \u0928\u0939\u0940\u0902 \u0939\u094B \u0938\u0915\u0947","doctors.note":"\u091F\u093F\u092A\u094D\u092A\u0923\u0940","doctors.pending":"\u0932\u0902\u092C\u093F\u0924","doctors.reject":"\u0905\u0938\u094D\u0935\u0940\u0915\u093E\u0930","doctors.rejected":"\u0905\u0938\u094D\u0935\u0940\u0915\u0943\u0924","doctors.schemaHint":"\u0938\u0930\u094D\u0935\u0930 \u0909\u0928\u094D\u0939\u0947\u0902 \u092C\u0928\u093E \u0930\u0939\u093E \u0939\u0948\u0964 \u0925\u094B\u0921\u093C\u0940 \u0926\u0947\u0930 \u092C\u093E\u0926 \u092B\u093F\u0930 \u0915\u094B\u0936\u093F\u0936 \u0915\u0930\u0947\u0902\u0964","doctors.schemaMissing":"\u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0924\u093E\u0932\u093F\u0915\u093E\u090F\u0901 \u0905\u092D\u0940 \u0924\u0948\u092F\u093E\u0930 \u0928\u0939\u0940\u0902 \u0939\u0948\u0902","doctors.serverError":"\u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0938\u0942\u091A\u0940 \u0928\u0939\u0940\u0902 \u092C\u0928 \u0938\u0915\u0940","doctors.serverHint":"\u0935\u093F\u092B\u0932\u0924\u093E \u0938\u0930\u094D\u0935\u0930 \u0932\u0949\u0917 \u092E\u0947\u0902 \u0939\u0948\u0964","doctors.specialty":"\u0935\u093F\u0936\u0947\u0937\u0924\u093E","doctors.status":"\u0938\u094D\u0925\u093F\u0924\u093F","doctors.sub":"\u0905\u0928\u0941\u092E\u094B\u0926\u0928 \u0915\u0947 \u092C\u093E\u0926 \u0939\u0940 \u092A\u0930\u094D\u091A\u0940 \u0932\u093F\u0916\u0940 \u091C\u093E \u0938\u0915\u0924\u0940 \u0939\u0948\u0964","doctors.unverified":"\u091C\u092E\u093E \u0928\u0939\u0940\u0902","doctors.view":"\u0932\u093E\u0907\u0938\u0947\u0902\u0938 \u0926\u0947\u0916\u0947\u0902","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"\u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915 \u0905\u0928\u0941\u092E\u0924\u093F \u0906\u0935\u0936\u094D\u092F\u0915 \u0939\u0948","err.badRequest":"\u0905\u0928\u0941\u0930\u094B\u0927 \u092E\u093E\u0928\u094D\u092F \u0928\u0939\u0940\u0902 \u0939\u0948","err.busy":"\u0938\u0930\u094D\u0935\u0930 \u0935\u094D\u092F\u0938\u094D\u0924 \u0939\u0948\u0964 \u0925\u094B\u0921\u093C\u0940 \u0926\u0947\u0930 \u092C\u093E\u0926 \u092B\u093F\u0930 \u0915\u094B\u0936\u093F\u0936 \u0915\u0930\u0947\u0902\u0964","err.conflict":"\u092E\u094C\u091C\u0942\u0926\u093E \u0930\u093F\u0915\u0949\u0930\u094D\u0921 \u0938\u0947 \u091F\u0915\u0930\u093E\u0935","err.deviceNotFound":"\u0910\u0938\u093E \u0915\u094B\u0908 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u0928\u0939\u0940\u0902","err.forbidden":"\u0906\u092A\u0915\u094B \u092F\u0939 \u0915\u0930\u0928\u0947 \u0915\u0940 \u0905\u0928\u0941\u092E\u0924\u093F \u0928\u0939\u0940\u0902 \u0939\u0948","err.generic":"\u0915\u093E\u0930\u094D\u092F \u0935\u093F\u092B\u0932 \u0930\u0939\u093E ({status})","err.gmailRequired":"\u091C\u0941\u0921\u093C\u093E \u0939\u0941\u0906 \u0908\u092E\u0947\u0932 Gmail \u092A\u0924\u093E \u0939\u094B\u0928\u093E \u091A\u093E\u0939\u093F\u090F","err.invalidCredentials":"\u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0928\u093E\u092E \u092F\u093E \u092A\u093E\u0938\u0935\u0930\u094D\u0921 \u0917\u0932\u0924 \u0939\u0948","err.network":"\u0938\u0930\u094D\u0935\u0930 \u0924\u0915 \u0928\u0939\u0940\u0902 \u092A\u0939\u0941\u0901\u091A \u0938\u0915\u0947","err.notFound":"\u0928\u0939\u0940\u0902 \u092E\u093F\u0932\u093E","err.profileInvalid":"\u0906\u092F\u0941 0 \u0938\u0947 130 \u0915\u0947 \u092C\u0940\u091A \u092A\u0942\u0930\u094D\u0923 \u0938\u0902\u0916\u094D\u092F\u093E \u0939\u094B\u0928\u0940 \u091A\u093E\u0939\u093F\u090F","err.relogin":"\u0915\u0943\u092A\u092F\u093E \u092B\u093F\u0930 \u0938\u0947 \u0938\u093E\u0907\u0928 \u0907\u0928 \u0915\u0930\u0947\u0902","err.saveDevice":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u0938\u0939\u0947\u091C\u093E \u0928\u0939\u0940\u0902 \u091C\u093E \u0938\u0915\u093E","err.server":"\u0938\u0930\u094D\u0935\u0930 \u0924\u094D\u0930\u0941\u091F\u093F\u0964 \u0925\u094B\u0921\u093C\u0940 \u0926\u0947\u0930 \u092C\u093E\u0926 \u092B\u093F\u0930 \u0915\u094B\u0936\u093F\u0936 \u0915\u0930\u0947\u0902\u0964","err.tooLarge":"\u0905\u0928\u0941\u0930\u094B\u0927 \u092C\u0939\u0941\u0924 \u092C\u0921\u093C\u093E \u0939\u0948","export.csv":"\u0918\u091F\u0928\u093E\u090F\u0901 CSV","export.csvHint":"\u092A\u094D\u0930\u093E\u092A\u094D\u0924\u093F \u0938\u092E\u092F, \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u0914\u0930 \u092E\u093E\u0928","export.failed":"\u0928\u093F\u0930\u094D\u092F\u093E\u0924 \u0935\u093F\u092B\u0932","export.json":"\u0918\u091F\u0928\u093E\u090F\u0901 JSON","export.jsonHint":"\u092E\u0942\u0932 \u0930\u0938\u0940\u0926 \u0932\u0949\u0917","export.note":"\u0928\u093F\u0930\u094D\u092F\u093E\u0924 \u0938\u0930\u094D\u0935\u0930 \u0915\u0940 \u092E\u0942\u0932 \u0930\u0938\u0940\u0926\u0947\u0902 \u0914\u0930 \u0938\u093E\u0930\u093E\u0902\u0936 \u0939\u0948\u0902\u0964 \u0938\u0902\u0926\u0930\u094D\u092D \u0921\u0947\u091F\u093E \u0915\u0947 \u092C\u093F\u0928\u093E RQ \u0905\u0928\u0941\u092A\u093E\u0924 not_evaluable \u0939\u0948\u0902 \u0914\u0930 \u0907\u0928\u094D\u0939\u0947\u0902 \u0936\u094B\u0927-\u092A\u094D\u0930\u092C\u0902\u0927 \u092A\u0930\u093F\u0923\u093E\u092E \u0915\u0947 \u0930\u0942\u092A \u092E\u0947\u0902 \u092A\u094D\u0930\u0938\u094D\u0924\u0941\u0924 \u0928\u0939\u0940\u0902 \u0915\u093F\u092F\u093E \u091C\u093E\u0928\u093E \u091A\u093E\u0939\u093F\u090F\u0964","export.recon":"\u092E\u093F\u0932\u093E\u0928 JSON","export.reconHint":"\u0938\u0902\u0917\u094D\u0930\u0939\u0940\u0924, \u0921\u0941\u092A\u094D\u0932\u093F\u0915\u0947\u091F \u0914\u0930 \u091F\u0915\u0930\u093E\u0935 \u0917\u0923\u0928\u093E","export.rq1":"RQ1 JSON","export.rq1Hint":"\u0930\u093F\u092E\u093E\u0907\u0902\u0921\u0930 \u092A\u0941\u0937\u094D\u091F\u093F \u0914\u0930 \u0935\u093F\u0924\u0930\u0923","export.rq2":"RQ2 JSON","export.rq2Hint":"\u0938\u0902\u0926\u0930\u094D\u092D \u092D\u094D\u0930\u092E \u092E\u0948\u091F\u094D\u0930\u093F\u0915\u094D\u0938","export.rq3":"RQ3 JSON","export.rq3Hint":"\u0905\u092A\u0932\u094B\u0921 \u0930\u0938\u0940\u0926\u0947\u0902","export.rq4":"RQ4 JSON","export.rq4Hint":"\u0915\u093E\u0930\u094D\u092F \u0914\u0930 SUS","filter.account":"\u0916\u093E\u0924\u093E","filter.allAccounts":"\u0938\u092D\u0940 \u0916\u093E\u0924\u0947","filter.allDevices":"\u0938\u092D\u0940 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","filter.allTypes":"\u0938\u092D\u0940 \u092A\u094D\u0930\u0915\u093E\u0930","filter.device":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","filter.time":"\u0938\u092E\u092F","filter.type":"\u092A\u094D\u0930\u0915\u093E\u0930","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"\u0930\u0915\u094D\u0924\u091A\u093E\u092A \u092E\u0949\u0928\u093F\u091F\u0930","kind.collector":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","kind.heart_rate":"\u0939\u0943\u0926\u092F \u0917\u0924\u093F \u0938\u094D\u091F\u094D\u0930\u0948\u092A","kind.ring":"\u0905\u0902\u0917\u0942\u0920\u0940","kpi.conflictsHint":"\u092A\u0939\u0932\u0940 \u0930\u0938\u0940\u0926 \u0930\u0916\u0940 \u0917\u0908","kpi.devices":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","kpi.devicesHint":"\u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","kpi.duplicatesHint":"\u0935\u0939\u0940 \u0939\u0948\u0936 \u0926\u094B\u092C\u093E\u0930\u093E \u0905\u092A\u0932\u094B\u0921 \u0939\u0941\u0906","kpi.events":"\u0915\u0941\u0932 \u0918\u091F\u0928\u093E\u090F\u0901","kpi.eventsHint":"\u0938\u092D\u0940 \u0938\u0902\u0917\u094D\u0930\u0939\u0940\u0924","kpi.none":"\u0915\u094B\u0908 \u0928\u0939\u0940\u0902","kpi.today":"\u0906\u091C \u0915\u0940 \u0918\u091F\u0928\u093E\u090F\u0901","kpi.todayHint":"\u0936\u0902\u0918\u093E\u0908 \u0938\u092E\u092F \xB7 \u0928\u0935\u0940\u0928\u0924\u092E 100 \u092E\u0947\u0902","lang.label":"\u092D\u093E\u0937\u093E","lang.name":"\u0939\u093F\u0928\u094D\u0926\u0940","lang.system":"\u0938\u093F\u0938\u094D\u091F\u092E","login.clientHint":"\u0930\u094B\u0917\u0940, \u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0914\u0930 \u0926\u0947\u0916\u092D\u093E\u0932\u0915\u0930\u094D\u0924\u093E \u0910\u092A \u092E\u0947\u0902 Gmail \u0938\u0947 \u0938\u093E\u0907\u0928 \u0907\u0928 \u0915\u0930\u0924\u0947 \u0939\u0948\u0902\u0964 \u092F\u0939 \u092A\u0943\u0937\u094D\u0920 \u0915\u0947\u0935\u0932 \u0921\u0947\u091F\u093E \u0915\u0902\u0938\u094B\u0932 \u0939\u0948\u0964","login.download":"Android \u0910\u092A \u0921\u093E\u0909\u0928\u0932\u094B\u0921 \u0915\u0930\u0947\u0902","login.downloadHint":"\u0906\u092A \u0910\u092A \u0905\u092A\u0928\u0947 \u092B\u093C\u094B\u0928 \u092A\u0930 \u0938\u094D\u0935\u092F\u0902 \u0938\u094D\u0925\u093E\u092A\u093F\u0924 \u0915\u0930 \u0938\u0915\u0924\u0947 \u0939\u0948\u0902\u0964 \u092F\u0939 \u092A\u0948\u0915\u0947\u091C 64-\u092C\u093F\u091F Android \u092B\u093C\u094B\u0928 \u0915\u0947 \u0932\u093F\u090F \u0939\u0948\u0964","login.failed":"\u0938\u093E\u0907\u0928-\u0907\u0928 \u0935\u093F\u092B\u0932 \u0930\u0939\u093E","login.foot":"\u092F\u0939 \u0915\u0902\u0938\u094B\u0932 \u0915\u0947\u0935\u0932 \u0935\u0939\u0940 \u092A\u094D\u0930\u0924\u093F\u092F\u093E\u0901 \u0926\u093F\u0916\u093E\u0924\u093E \u0939\u0948 \u091C\u094B \u0938\u0930\u094D\u0935\u0930 \u0915\u094B \u092E\u093F\u0932\u0940 \u0939\u0948\u0902\u0964 \u0928\u0935\u0940\u0928\u0924\u092E 100 \u092A\u0902\u0915\u094D\u0924\u093F\u092F\u093E\u0901 \u0939\u093E\u0928\u093F \u0930\u093F\u092A\u094B\u0930\u094D\u091F \u0928\u0939\u0940\u0902 \u0939\u0948\u0902 \u0914\u0930 \u0936\u094B\u0927-\u092A\u094D\u0930\u092C\u0902\u0927 \u0915\u0947 \u092A\u0930\u093F\u0923\u093E\u092E \u0928\u0939\u0940\u0902 \u0939\u0948\u0902\u0964","login.hidePassword":"\u091B\u093F\u092A\u093E\u090F\u0901","login.password":"\u092A\u093E\u0938\u0935\u0930\u094D\u0921","login.role":"\u0926\u0947\u0916\u092D\u093E\u0932\u0915\u0930\u094D\u0924\u093E / \u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915 \u0938\u093E\u0907\u0928-\u0907\u0928","login.showPassword":"\u0926\u093F\u0916\u093E\u090F\u0901","login.submit":"\u0938\u093E\u0907\u0928 \u0907\u0928 \u0915\u0930\u0947\u0902","login.username":"\u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0928\u093E\u092E","nav.collect":"\u092C\u094D\u0932\u0942\u091F\u0942\u0925 \u0938\u0902\u0917\u094D\u0930\u0939","nav.devices":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915","nav.doctors":"\u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0938\u092E\u0940\u0915\u094D\u0937\u093E","nav.exports":"\u0928\u093F\u0930\u094D\u092F\u093E\u0924","nav.overview":"\u0905\u0935\u0932\u094B\u0915\u0928","nav.reconcile":"\u092E\u093F\u0932\u093E\u0928","nav.records":"\u0930\u093F\u0915\u0949\u0930\u094D\u0921","nav.research":"\u0936\u094B\u0927 \u092E\u0947\u091F\u094D\u0930\u093F\u0915\u094D\u0938","nav.settings":"\u0938\u0947\u091F\u093F\u0902\u0917\u094D\u0938","nav.users":"\u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E","op.AUTH_FAILURE":"\u092A\u094D\u0930\u092E\u093E\u0923\u0940\u0915\u0930\u0923 \u0935\u093F\u092B\u0932","op.BLE_DISCONNECTED":"\u092C\u094D\u0932\u0942\u091F\u0942\u0925 \u0921\u093F\u0938\u094D\u0915\u0928\u0947\u0915\u094D\u091F","op.CLOCK_DEGRADED":"\u0918\u0921\u093C\u0940 \u0905\u0935\u093F\u0936\u094D\u0935\u0938\u0928\u0940\u092F","op.NETWORK_DEGRADED":"\u0928\u0947\u091F\u0935\u0930\u094D\u0915 \u0915\u092E\u091C\u093C\u094B\u0930","op.NOMINAL":"\u0938\u093E\u092E\u093E\u0928\u094D\u092F","pager.label":"\u092A\u0943\u0937\u094D\u0920 {page} / {pages} \xB7 {total, plural, one{# \u092A\u0902\u0915\u094D\u0924\u093F} other{# \u092A\u0902\u0915\u094D\u0924\u093F\u092F\u093E\u0901}}","pager.next":"\u0905\u0917\u0932\u093E","pager.none":"\u0915\u094B\u0908 \u092E\u0947\u0932 \u0916\u093E\u0924\u093E \u0930\u093F\u0915\u0949\u0930\u094D\u0921 \u0928\u0939\u0940\u0902","pager.prev":"\u092A\u093F\u091B\u0932\u093E","pair.copied":"\u0915\u0949\u092A\u0940 \u0939\u094B \u0917\u092F\u093E","pair.copy":"\u0915\u0949\u092A\u0940 \u0915\u0930\u0947\u0902","pair.dialogTitle":"\u092A\u0947\u092F\u0930\u093F\u0902\u0917 \u0915\u094B\u0921","pair.generate":"\u092A\u0947\u092F\u0930\u093F\u0902\u0917 \u0915\u094B\u0921 \u092C\u0928\u093E\u090F\u0901","pair.note":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 {device} \xB7 10 \u092E\u093F\u0928\u091F \u0924\u0915 \u092E\u093E\u0928\u094D\u092F \xB7 \u090F\u0915 \u092C\u093E\u0930 \u0909\u092A\u092F\u094B\u0917","pair.sub":"10 \u092E\u093F\u0928\u091F \u0924\u0915 \u092E\u093E\u0928\u094D\u092F, \u090F\u0915 \u092C\u093E\u0930 \u0909\u092A\u092F\u094B\u0917 \u0915\u0947 \u092C\u093E\u0926 \u0938\u092E\u093E\u092A\u094D\u0924\u0964","pair.title":"6 \u0905\u0902\u0915\u094B\u0902 \u0915\u093E \u092A\u0947\u092F\u0930\u093F\u0902\u0917 \u0915\u094B\u0921","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 \u0918\u0902\u091F\u0947","range.30d":"30 \u0926\u093F\u0928","range.7d":"7 \u0926\u093F\u0928","range.all":"\u0938\u092D\u0940","range.allTime":"\u092A\u0942\u0930\u093E \u0938\u092E\u092F","reading.notDiagnosis":"\u090F\u0915 \u092E\u093E\u092A \u0928\u093F\u0926\u093E\u0928 \u0928\u0939\u0940\u0902 \u0939\u0948\u0964 \u092F\u0939 \u0938\u0940\u092E\u093E \u0938\u093E\u092E\u093E\u0928\u094D\u092F \u0939\u0948, \u0935\u094D\u092F\u0915\u094D\u0924\u093F\u0917\u0924 \u0932\u0915\u094D\u0937\u094D\u092F \u0928\u0939\u0940\u0902\u0964","reading.range":"\u0938\u093E\u092E\u093E\u0928\u094D\u092F \u0935\u092F\u0938\u094D\u0915 \u0938\u0902\u0926\u0930\u094D\u092D \u0938\u0940\u092E\u093E: {range}","reading.ruleSet":"\u0928\u093F\u092F\u092E \u0938\u0902\u0938\u094D\u0915\u0930\u0923 {version}\u0964 \u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0940\u092F \u0938\u0924\u094D\u092F\u093E\u092A\u0928 \u092C\u093E\u0915\u0940 \u0939\u0948\u0964","reason.missingItem":"\u090F\u0915 \u0906\u0907\u091F\u092E \u091B\u0942\u091F\u093E \u0939\u0948","reason.noAttempts":"\u0915\u094B\u0908 \u092A\u094D\u0930\u093E\u092A\u094D\u0924\u093F \u092A\u094D\u0930\u092F\u093E\u0938 \u0928\u0939\u0940\u0902","reason.noFired":"\u0921\u093F\u0935\u093E\u0907\u0938 \u091C\u0930\u094D\u0928\u0932 \u092E\u0947\u0902 \u0915\u094B\u0908 \u091F\u094D\u0930\u093F\u0917\u0930 \u0939\u0941\u0906 \u0930\u093F\u092E\u093E\u0907\u0902\u0921\u0930 \u0928\u0939\u0940\u0902","reason.noNegative":"\u0915\u094B\u0908 \u092E\u093F\u0932\u093E\u0928 \u0939\u0941\u0908 \u0928\u0915\u093E\u0930\u093E\u0924\u094D\u092E\u0915 \u0938\u0902\u0926\u0930\u094D\u092D \u092A\u0902\u0915\u094D\u0924\u093F \u0928\u0939\u0940\u0902","reason.noObserver":"\u092A\u0930\u094D\u092F\u0935\u0947\u0915\u094D\u0937\u0915 \u0926\u094D\u0935\u093E\u0930\u093E \u091A\u093F\u0939\u094D\u0928\u093F\u0924 \u0915\u094B\u0908 \u092F\u094B\u0917\u094D\u092F \u0930\u093F\u092E\u093E\u0907\u0902\u0921\u0930 \u0928\u0939\u0940\u0902","reason.noPositive":"\u0915\u094B\u0908 \u092E\u093F\u0932\u093E\u0928 \u0939\u0941\u0908 \u0938\u0915\u093E\u0930\u093E\u0924\u094D\u092E\u0915 \u0938\u0902\u0926\u0930\u094D\u092D \u092A\u0902\u0915\u094D\u0924\u093F \u0928\u0939\u0940\u0902","reason.outOfRange":"\u090F\u0915 \u0906\u0907\u091F\u092E 1\u20135 \u0938\u0947 \u092C\u093E\u0939\u0930 \u0939\u0948","recon.emptyText":"\u0938\u092E\u093E\u0928 \u0938\u093E\u092E\u0917\u094D\u0930\u0940 \u0935\u093E\u0932\u0947 \u0926\u094B\u092C\u093E\u0930\u093E \u0905\u092A\u0932\u094B\u0921 \u092F\u0939\u093E\u0901 \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u0924\u0947\u0964","recon.emptyTitle":"\u0915\u094B\u0908 \u091F\u0915\u0930\u093E\u0935 \u0928\u0939\u0940\u0902","recon.hint":"\u0938\u0930\u094D\u0935\u0930 \u0930\u0938\u0940\u0926\u0947\u0902, \u0939\u093E\u0928\u093F \u0915\u093E \u0905\u0928\u0941\u092E\u093E\u0928 \u0928\u0939\u0940\u0902","recon.records":"\u091F\u0915\u0930\u093E\u0935 \u0930\u093F\u0915\u0949\u0930\u094D\u0921","recon.sub":"\u091C\u092C \u090F\u0915 \u0939\u0940 event_id \u0905\u0932\u0917 payload_hash \u0915\u0947 \u0938\u093E\u0925 \u0906\u0924\u093E \u0939\u0948, \u0924\u094B \u092A\u0939\u0932\u0940 \u0930\u0938\u0940\u0926 \u0930\u0916\u0940 \u091C\u093E\u0924\u0940 \u0939\u0948\u0964","records.emptyText":"\u0915\u094B\u0908 \u0926\u0942\u0938\u0930\u093E \u092A\u094D\u0930\u0915\u093E\u0930, \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u092F\u093E \u0938\u092E\u092F-\u0938\u0940\u092E\u093E \u0906\u091C\u093C\u092E\u093E\u090F\u0901\u0964","records.emptyTitle":"\u0915\u094B\u0908 \u0930\u093F\u0915\u0949\u0930\u094D\u0921 \u0928\u0939\u0940\u0902","records.note":"\u0928\u0935\u0940\u0928\u0924\u092E 100 \u0930\u0938\u0940\u0926\u0947\u0902\u0964 \u092E\u0942\u0932 JSON \u0926\u0947\u0916\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \u0915\u093F\u0938\u0940 \u092A\u0902\u0915\u094D\u0924\u093F \u092A\u0930 \u0915\u094D\u0932\u093F\u0915 \u0915\u0930\u0947\u0902\u0964","records.summary":"\u0939\u0930 \u092E\u093E\u092A \u0915\u0940 \u0928\u0935\u0940\u0928\u0924\u092E \u0930\u0940\u0921\u093F\u0902\u0917","role.admin":"\u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915","role.caregiver":"\u0926\u0947\u0916\u092D\u093E\u0932\u0915\u0930\u094D\u0924\u093E","role.doctor":"\u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915","role.patient":"\u0930\u094B\u0917\u0940","role.user":"\u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E","rq.ack_rate":"\u092A\u0941\u0937\u094D\u091F\u093F \u0926\u0930","rq.computed":"\u0917\u0923\u0928\u093E \u0939\u0941\u0908","rq.delivery_rate":"\u092A\u0930\u094D\u092F\u0935\u0947\u0915\u094D\u0937\u0915 \u0935\u093F\u0924\u0930\u0923 \u0926\u0930","rq.duplicate_attempt_rate":"\u0921\u0941\u092A\u094D\u0932\u093F\u0915\u0947\u091F \u092A\u094D\u0930\u092F\u093E\u0938 \u0926\u0930","rq.fraction":"{num} / {den}","rq.integrity":"\u0935\u093E\u0938\u094D\u0924\u0935\u093F\u0915 \u0930\u093F\u0915\u0949\u0930\u094D\u0921 \u0915\u0947 \u092C\u093F\u0928\u093E \u0938\u092D\u0940 \u0905\u0928\u0941\u092A\u093E\u0924 not_evaluable \u0930\u0939\u0924\u0947 \u0939\u0948\u0902\u0964 \u0915\u0902\u0938\u094B\u0932 \u0915\u092D\u0940 \u092A\u0930\u093F\u0923\u093E\u092E \u0928\u0939\u0940\u0902 \u0917\u0922\u093C\u0924\u093E\u0964","rq.loadingText":"RQ1 \u0938\u0947 RQ4 \u0928\u093F\u0930\u094D\u092F\u093E\u0924 \u090F\u0902\u0921\u092A\u0949\u0907\u0902\u091F \u0938\u0947 \u0906\u0924\u0947 \u0939\u0948\u0902\u0964","rq.loadingTitle":"\u0936\u094B\u0927 \u092E\u0947\u091F\u094D\u0930\u093F\u0915\u094D\u0938 \u0932\u094B\u0921 \u0939\u094B \u0930\u0939\u0947 \u0939\u0948\u0902","rq.miss_rate":"\u091A\u0942\u0915 \u0926\u0930","rq.notEvaluable":"\u0905\u092D\u0940 \u092E\u0942\u0932\u094D\u092F\u093E\u0902\u0915\u0928 \u092F\u094B\u0917\u094D\u092F \u0928\u0939\u0940\u0902","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"\u0921\u093F\u0935\u093E\u0907\u0938 \u091C\u0930\u094D\u0928\u0932 \u0915\u0940 \u0926\u0930\u0947\u0902 \u0915\u0947\u0935\u0932 \u0930\u093F\u092E\u093E\u0907\u0902\u0921\u0930 \u0918\u091F\u0928\u093E\u0913\u0902 \u0915\u093E \u0909\u092A\u092F\u094B\u0917 \u0915\u0930\u0924\u0940 \u0939\u0948\u0902\u0964 \u091C\u092C \u0924\u0915 \u0915\u093F\u0938\u0940 \u0938\u094D\u0935\u0924\u0902\u0924\u094D\u0930 \u0932\u0947\u091C\u0930 \u092E\u0947\u0902 \u092F\u094B\u0917\u094D\u092F \u092A\u0902\u0915\u094D\u0924\u093F\u092F\u093E\u0901 \u0928 \u0939\u094B\u0902, \u092A\u0930\u094D\u092F\u0935\u0947\u0915\u094D\u0937\u0915 \u0935\u093F\u0924\u0930\u0923 \u0926\u0930 not_evaluable \u0930\u0939\u0924\u0940 \u0939\u0948\u0964 \u0916\u093E\u0932\u0940 \u0906\u0909\u091F\u092A\u0941\u091F \u092E\u093E\u092A\u093E \u0917\u092F\u093E \u0936\u0942\u0928\u094D\u092F \u0928\u0939\u0940\u0902 \u0939\u0948\u0964","rq.note2":"\u092D\u094D\u0930\u092E \u092E\u0948\u091F\u094D\u0930\u093F\u0915\u094D\u0938 \u092E\u0947\u0902 \u0915\u0947\u0935\u0932 \u0935\u0947 \u0938\u0902\u0926\u0930\u094D\u092D \u092A\u0902\u0915\u094D\u0924\u093F\u092F\u093E\u0901 \u0906\u0924\u0940 \u0939\u0948\u0902 \u091C\u093F\u0928\u0915\u093E device_id \u0914\u0930 match_key \u0915\u093F\u0938\u0940 \u0921\u093F\u0935\u093E\u0907\u0938 \u0918\u091F\u0928\u093E \u0938\u0947 \u092E\u0947\u0932 \u0916\u093E\u0924\u093E \u0939\u0948\u0964 \u092C\u0947\u092E\u0947\u0932 \u092A\u0902\u0915\u094D\u0924\u093F\u092F\u094B\u0902 \u0915\u094B \u0924\u094D\u0930\u0941\u091F\u093F \u0928\u0939\u0940\u0902 \u092E\u093E\u0928\u093E \u091C\u093E\u0924\u093E\u0964","rq.note3":"\u0917\u093F\u0928\u0924\u0940 \u0938\u0930\u094D\u0935\u0930 \u092A\u0930 \u092A\u094D\u0930\u093E\u092A\u094D\u0924\u093F \u092A\u094D\u0930\u092F\u093E\u0938\u094B\u0902 \u0915\u0940 \u0939\u0948\u0964 \u091C\u094B \u0932\u0902\u092C\u093F\u0924 \u0918\u091F\u0928\u093E\u090F\u0901 \u0915\u092D\u0940 \u092B\u093C\u094B\u0928 \u0938\u0947 \u0928\u0939\u0940\u0902 \u0928\u093F\u0915\u0932\u0940\u0902, \u0935\u0947 \u092F\u0939\u093E\u0901 \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u0924\u0940\u0902\u0964 \u092F\u0939 \u0921\u0947\u091F\u093E \u0939\u093E\u0928\u093F \u0915\u093E \u0905\u0928\u0941\u092E\u093E\u0928 \u0928\u0939\u0940\u0902 \u0939\u0948\u0964","rq.note4":"SUS \u0924\u092D\u0940 \u0917\u093F\u0928\u093E \u091C\u093E\u0924\u093E \u0939\u0948 \u091C\u092C q1 \u0938\u0947 q10 \u0938\u092D\u0940 \u092E\u094C\u091C\u0942\u0926 \u0939\u094B\u0902\u0964 \u0915\u094B\u0908 \u0906\u0907\u091F\u092E \u091B\u0942\u091F\u0928\u0947 \u092A\u0930 \u0915\u0941\u0932 \u0928\u0939\u0940\u0902 \u092C\u0928\u0924\u093E\u0964 \u0915\u093E\u0930\u094D\u092F \u0917\u0923\u0928\u093E\u090F\u0901 \u0926\u0930\u094D\u091C \u092A\u0930\u093F\u0923\u093E\u092E \u0939\u0948\u0902, \u092A\u0942\u0930\u093E \u0939\u0941\u0906 \u0928\u0948\u0924\u093F\u0915 \u0905\u0927\u094D\u092F\u092F\u0928 \u0928\u0939\u0940\u0902\u0964","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"\u0930\u093F\u0915\u0949\u0932","rq.rq1":"RQ1 \u0930\u093F\u092E\u093E\u0907\u0902\u0921\u0930","rq.rq2":"RQ2 \u0938\u0902\u0926\u0930\u094D\u092D \u0921\u0947\u091F\u093E","rq.rq3":"RQ3 \u0930\u0938\u0940\u0926\u0947\u0902","rq.rq4":"RQ4 \u0909\u092A\u092F\u094B\u0917\u093F\u0924\u093E","rq.specificity":"\u0935\u093F\u0936\u093F\u0937\u094D\u091F\u0924\u093E","rq.stored":"\u0938\u0902\u0917\u094D\u0930\u0939\u0940\u0924","rq.summary":"\u0938\u093E\u0930\u093E\u0902\u0936","rq.sus":"SUS {status}","rq.unmatched":"\u092C\u0947\u092E\u0947\u0932 \u0938\u0902\u0926\u0930\u094D\u092D \u0921\u0947\u091F\u093E, \u0924\u094D\u0930\u0941\u091F\u093F \u0915\u0947 \u0930\u0942\u092A \u092E\u0947\u0902 \u0928\u0939\u0940\u0902 \u0917\u093F\u0928\u093E \u091C\u093E\u0924\u093E","series.blood_pressure":"\u0938\u093F\u0938\u094D\u091F\u094B\u0932\u093F\u0915 \u0930\u0915\u094D\u0924\u091A\u093E\u092A","series.heart_rate":"\u0939\u0943\u0926\u092F \u0917\u0924\u093F","series.hrv":"\u0939\u0943\u0926\u092F \u0917\u0924\u093F \u092A\u0930\u093F\u0935\u0930\u094D\u0924\u0928\u0936\u0940\u0932\u0924\u093E","series.spo2":"\u0930\u0915\u094D\u0924 \u0911\u0915\u094D\u0938\u0940\u091C\u0928","series.steps":"\u0915\u0926\u092E","series.stress":"\u0924\u0928\u093E\u0935","series.temperature":"\u0936\u0930\u0940\u0930 \u0915\u093E \u0924\u093E\u092A\u092E\u093E\u0928","settings.deviceId":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 ID","settings.googleAndroid":"Android \u0915\u094D\u0932\u093E\u0907\u0902\u091F \u0906\u0908\u0921\u0940","settings.googleEnabled":"\u0917\u0942\u0917\u0932 \u0938\u093E\u0907\u0928-\u0907\u0928 \u0938\u094D\u0935\u093F\u091A","settings.googleIos":"iOS \u0915\u094D\u0932\u093E\u0907\u0902\u091F \u0906\u0908\u0921\u0940","settings.googleOff":"\u092C\u0902\u0926","settings.googleOn":"\u091A\u093E\u0932\u0942","settings.googleRedirect":"\u0930\u0940\u0921\u093E\u092F\u0930\u0947\u0915\u094D\u091F URI","settings.googleSave":"\u0917\u0942\u0917\u0932 \u0938\u093E\u0907\u0928-\u0907\u0928 \u0938\u0939\u0947\u091C\u0947\u0902","settings.googleSaved":"\u0917\u0942\u0917\u0932 \u0938\u093E\u0907\u0928-\u0907\u0928 \u0938\u0939\u0947\u091C\u093E \u0917\u092F\u093E","settings.googleSecret":"\u0915\u094D\u0932\u093E\u0907\u0902\u091F \u0938\u0940\u0915\u094D\u0930\u0947\u091F","settings.googleSecretHint":"\u0938\u0939\u0947\u091C\u093E \u0938\u0940\u0915\u094D\u0930\u0947\u091F \u0930\u0916\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \u0907\u0938\u0947 \u0916\u093E\u0932\u0940 \u091B\u094B\u0921\u093C\u0947\u0902\u0964","settings.googleSecretMissing":"\u0915\u094B\u0908 \u0938\u0940\u0915\u094D\u0930\u0947\u091F \u0938\u0939\u0947\u091C\u093E \u0928\u0939\u0940\u0902 \u0939\u0948","settings.googleSecretSet":"\u0938\u0940\u0915\u094D\u0930\u0947\u091F \u0938\u0939\u0947\u091C\u093E \u0917\u092F\u093E \u0939\u0948","settings.googleSub":"\u0910\u092A \u0915\u094D\u0932\u093E\u0907\u0902\u091F \u0906\u0908\u0921\u0940 \u092A\u0922\u093C \u0938\u0915\u0924\u093E \u0939\u0948\u0964 \u0915\u094D\u0932\u093E\u0907\u0902\u091F \u0938\u0940\u0915\u094D\u0930\u0947\u091F \u0915\u0947\u0935\u0932 \u0938\u0930\u094D\u0935\u0930 \u092A\u0930 \u0930\u0939\u0924\u093E \u0939\u0948 \u0914\u0930 \u092A\u0942\u0930\u093E \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u093E\u092F\u093E \u091C\u093E\u0924\u093E\u0964","settings.googleTitle":"\u0917\u0942\u0917\u0932 \u0938\u093E\u0907\u0928-\u0907\u0928","settings.googleWeb":"\u0935\u0947\u092C \u0915\u094D\u0932\u093E\u0907\u0902\u091F \u0906\u0908\u0921\u0940","settings.lockText":"\u0926\u0947\u0916\u092D\u093E\u0932\u0915\u0930\u094D\u0924\u093E \u0921\u0947\u091F\u093E \u0926\u0947\u0916 \u0938\u0915\u0924\u0947 \u0939\u0948\u0902\u0964 \u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u092A\u0902\u091C\u0940\u0915\u0930\u0923 \u0914\u0930 \u092A\u0947\u092F\u0930\u093F\u0902\u0917 \u0915\u094B\u0921 \u0915\u0947\u0935\u0932 \u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915\u094B\u0902 \u0915\u0947 \u0932\u093F\u090F \u0939\u0948\u0902\u0964","settings.lockTitle":"\u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915 \u0906\u0935\u0936\u094D\u092F\u0915","settings.register":"\u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0915\u0930\u0947\u0902","settings.registerSub":"\u0909\u0928 \u092B\u093C\u094B\u0928 \u0915\u0947 \u0932\u093F\u090F \u091C\u093F\u0928\u094D\u0939\u094B\u0902\u0928\u0947 \u0938\u094D\u0935\u092F\u0902 \u092A\u0902\u091C\u0940\u0915\u0930\u0923 \u0928\u0939\u0940\u0902 \u0915\u093F\u092F\u093E\u0964","settings.registerTitle":"\u0938\u0902\u0917\u094D\u0930\u093E\u0939\u0915 \u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0915\u0930\u0947\u0902","side.note":"\u0928\u0935\u0940\u0928\u0924\u092E 100 \u092A\u0902\u0915\u094D\u0924\u093F\u092F\u093E\u0901 \u0915\u0947\u0935\u0932 \u0926\u0947\u0916\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \u0939\u0948\u0902, \u0939\u093E\u0928\u093F \u0930\u093F\u092A\u094B\u0930\u094D\u091F \u0928\u0939\u0940\u0902 \u0939\u0948\u0902, \u0914\u0930 \u0936\u094B\u0927-\u092A\u094D\u0930\u092C\u0902\u0927 \u0915\u0947 \u092A\u0930\u093F\u0923\u093E\u092E \u0915\u0947 \u0930\u0942\u092A \u092E\u0947\u0902 \u0909\u092A\u092F\u094B\u0917 \u0928\u0939\u0940\u0902 \u0915\u0940 \u091C\u093E \u0938\u0915\u0924\u0940\u0902\u0964","status.invalid_data":"\u0905\u092E\u093E\u0928\u094D\u092F \u0921\u0947\u091F\u093E","status.needs_attention":"\u0927\u094D\u092F\u093E\u0928 \u0926\u0947\u0928\u0947 \u0915\u0940 \u091C\u093C\u0930\u0942\u0930\u0924","status.no_data":"\u0915\u094B\u0908 \u0921\u0947\u091F\u093E \u0928\u0939\u0940\u0902","status.none":"\u0915\u092D\u0940 \u0930\u093F\u092A\u094B\u0930\u094D\u091F \u0928\u0939\u0940\u0902","status.not_rated":"\u092E\u0942\u0932\u094D\u092F\u093E\u0902\u0915\u0928 \u0928\u0939\u0940\u0902","status.online":"\u0911\u0928\u0932\u093E\u0907\u0928","status.out_of_date":"24 \u0918\u0902\u091F\u0947 \u0938\u0947 \u092A\u0941\u0930\u093E\u0928\u093E","status.prompt_assessment":"\u091C\u0932\u094D\u0926 \u091C\u093E\u0901\u091A \u0915\u0940 \u091C\u093C\u0930\u0942\u0930\u0924","status.stale":"\u0938\u093F\u0902\u0915 \u092A\u0941\u0930\u093E\u0928\u093E","status.within_range":"\u0938\u0902\u0926\u0930\u094D\u092D \u0938\u0940\u092E\u093E \u0915\u0947 \u092D\u0940\u0924\u0930","task.abandoned":"\u091B\u094B\u0921\u093C\u093E \u0917\u092F\u093E","task.assisted":"\u0938\u0939\u093E\u092F\u0924\u093E \u0938\u0947","task.not_started":"\u0936\u0941\u0930\u0942 \u0928\u0939\u0940\u0902 \u0939\u0941\u0906","task.unassisted":"\u092C\u093F\u0928\u093E \u0938\u0939\u093E\u092F\u0924\u093E","time.noReport":"\u0905\u092D\u0940 \u0915\u094B\u0908 \u0930\u093F\u092A\u094B\u0930\u094D\u091F \u0928\u0939\u0940\u0902","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"\u0938\u092E\u092F \u0905\u091C\u094D\u091E\u093E\u0924","title.doctors":"\u091A\u093F\u0915\u093F\u0924\u094D\u0938\u0915 \u0938\u092E\u0940\u0915\u094D\u0937\u093E","title.research":"\u0936\u094B\u0927 \u092E\u0947\u091F\u094D\u0930\u093F\u0915\u094D\u0938 RQ1\u2013RQ4","title.users":"\u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E","topbar.menu":"\u0928\u0947\u0935\u093F\u0917\u0947\u0936\u0928 \u0916\u094B\u0932\u0947\u0902","topbar.never":"\u0905\u092D\u0940 \u0924\u0915 \u0930\u0940\u092B\u093C\u094D\u0930\u0947\u0936 \u0928\u0939\u0940\u0902 \u0939\u0941\u0906","topbar.refresh":"\u0930\u0940\u092B\u093C\u094D\u0930\u0947\u0936 \u0915\u0930\u0947\u0902","topbar.updated":"{time} \u0915\u094B \u0905\u092A\u0921\u0947\u091F \u0939\u0941\u0906","type.blood_pressure":"\u0930\u0915\u094D\u0924\u091A\u093E\u092A","type.care_attention":"\u0926\u0947\u0916\u092D\u093E\u0932 \u0927\u094D\u092F\u093E\u0928","type.data_gap":"\u0921\u0947\u091F\u093E \u0905\u0902\u0924\u0930\u093E\u0932","type.gesture":"\u091C\u0947\u0938\u094D\u091A\u0930","type.heart_rate":"\u0939\u0943\u0926\u092F \u0917\u0924\u093F","type.hrv":"\u0939\u0943\u0926\u092F \u0917\u0924\u093F \u092A\u0930\u093F\u0935\u0930\u094D\u0924\u0928\u0936\u0940\u0932\u0924\u093E","type.operating_state":"\u0938\u0902\u091A\u093E\u0932\u0928 \u0938\u094D\u0925\u093F\u0924\u093F","type.raw_event":"\u0930\u093F\u0902\u0917 \u092A\u0948\u0915\u0947\u091F","type.record":"\u0930\u093F\u0915\u0949\u0930\u094D\u0921","type.reminder":"\u0930\u093F\u092E\u093E\u0907\u0902\u0921\u0930","type.sleep":"\u0928\u0940\u0902\u0926","type.sleep_session":"\u0928\u0940\u0902\u0926 \u0938\u0924\u094D\u0930","type.spo2":"\u0930\u0915\u094D\u0924 \u0911\u0915\u094D\u0938\u0940\u091C\u0928","type.steps":"\u0915\u0926\u092E","type.stress":"\u0924\u0928\u093E\u0935","type.sus":"SUS \u092A\u094D\u0930\u0936\u094D\u0928\u093E\u0935\u0932\u0940","type.temperature":"\u0936\u0930\u0940\u0930 \u0915\u093E \u0924\u093E\u092A\u092E\u093E\u0928","type.usability_task":"\u0909\u092A\u092F\u094B\u0917\u093F\u0924\u093E \u0915\u093E\u0930\u094D\u092F","type.worn_state":"\u092A\u0939\u0928\u0928\u0947 \u0915\u0940 \u0938\u094D\u0925\u093F\u0924\u093F","user.logout":"\u0938\u093E\u0907\u0928 \u0906\u0909\u091F \u0915\u0930\u0947\u0902","user.signedIn":"\u0938\u093E\u0907\u0928 \u0907\u0928 \u0939\u0948","users.actions":"\u0915\u093E\u0930\u094D\u0930\u0935\u093E\u0908","users.add":"\u0916\u093E\u0924\u093E \u091C\u094B\u0921\u093C\u0947\u0902","users.colCreated":"\u092A\u0902\u091C\u0940\u0915\u0930\u0923","users.colEmail":"\u0908\u092E\u0947\u0932","users.colKind":"\u0916\u093E\u0924\u093E","users.colLastLogin":"\u0905\u0902\u0924\u093F\u092E \u092A\u094D\u0930\u0935\u0947\u0936","users.colName":"\u0928\u093E\u092E","users.colRole":"\u092D\u0942\u092E\u093F\u0915\u093E","users.colStatus":"\u0938\u094D\u0925\u093F\u0924\u093F","users.disable":"\u0905\u0915\u094D\u0937\u092E \u0915\u0930\u0947\u0902","users.displayName":"\u0926\u093F\u0916\u0928\u0947 \u0935\u093E\u0932\u093E \u0928\u093E\u092E","users.edit":"\u0938\u0902\u092A\u093E\u0926\u093F\u0924 \u0915\u0930\u0947\u0902","users.emailBind":"\u091C\u0941\u0921\u093C\u093E Gmail","users.emptyText":"\u0915\u094B\u0908 \u0926\u0942\u0938\u0930\u093E \u092A\u0924\u093E \u092F\u093E \u092D\u0942\u092E\u093F\u0915\u093E \u0906\u091C\u093C\u092E\u093E\u090F\u0901\u0964","users.emptyTitle":"\u0915\u094B\u0908 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0928\u0939\u0940\u0902","users.enable":"\u0938\u0915\u094D\u0937\u092E \u0915\u0930\u0947\u0902","users.forbidden":"\u0915\u0947\u0935\u0932 \u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915","users.generate":"\u092C\u0928\u093E\u090F\u0901","users.kindClient":"\u0910\u092A","users.kindConsole":"\u0915\u0902\u0938\u094B\u0932","users.loading":"\u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0932\u094B\u0921 \u0939\u094B \u0930\u0939\u0947 \u0939\u0948\u0902","users.manage":"\u092A\u094D\u0930\u092C\u0902\u0927","users.network":"\u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0932\u094B\u0921 \u0928\u0939\u0940\u0902 \u0939\u094B \u0938\u0915\u0947","users.neverLogin":"\u0905\u092D\u0940 \u092A\u094D\u0930\u0935\u0947\u0936 \u0928\u0939\u0940\u0902","users.password":"\u0928\u092F\u093E \u092A\u093E\u0938\u0935\u0930\u094D\u0921","users.passwordHint":"\u091C\u091F\u093F\u0932 \u092A\u093E\u0938\u0935\u0930\u094D\u0921 \u092C\u0928\u093E\u090F\u0901 \u0914\u0930 \u0938\u0939\u0947\u091C\u0928\u0947 \u0938\u0947 \u092A\u0939\u0932\u0947 \u092C\u0926\u0932\u0947\u0902\u0964 \u0916\u093E\u0932\u0940 \u091B\u094B\u0921\u093C\u0928\u0947 \u092A\u0930 \u092A\u0941\u0930\u093E\u0928\u093E \u092A\u093E\u0938\u0935\u0930\u094D\u0921 \u0930\u0939\u0924\u093E \u0939\u0948\u0964","users.role":"\u092D\u0942\u092E\u093F\u0915\u093E","users.roleAll":"\u0938\u092D\u0940 \u092D\u0942\u092E\u093F\u0915\u093E\u090F\u0901","users.save":"\u0916\u093E\u0924\u093E \u0938\u0939\u0947\u091C\u0947\u0902","users.schemaHint":"\u0938\u0930\u094D\u0935\u0930 \u0909\u0928\u094D\u0939\u0947\u0902 \u092C\u0928\u093E \u0930\u0939\u093E \u0939\u0948\u0964 \u0925\u094B\u0921\u093C\u0940 \u0926\u0947\u0930 \u092C\u093E\u0926 \u092B\u093F\u0930 \u0915\u094B\u0936\u093F\u0936 \u0915\u0930\u0947\u0902\u0964","users.schemaMissing":"\u0916\u093E\u0924\u093E \u0924\u093E\u0932\u093F\u0915\u093E\u090F\u0901 \u0905\u092D\u0940 \u0924\u0948\u092F\u093E\u0930 \u0928\u0939\u0940\u0902 \u0939\u0948\u0902","users.search":"Gmail \u092A\u0924\u093E","users.searchAction":"\u0916\u094B\u091C\u0947\u0902","users.searchHint":"\u092A\u0942\u0930\u093E \u092F\u093E \u0906\u0902\u0936\u093F\u0915 \u092A\u0924\u093E","users.serverError":"\u092A\u0902\u091C\u0940\u0915\u0943\u0924 \u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0928\u0939\u0940\u0902 \u0926\u093F\u0916 \u0938\u0915\u0947","users.serverHint":"\u0935\u093F\u092B\u0932\u0924\u093E \u0938\u0930\u094D\u0935\u0930 \u0932\u0949\u0917 \u092E\u0947\u0902 \u0939\u0948\u0964 \u0916\u093E\u0924\u093E \u0921\u0947\u091F\u093E \u0928\u0939\u0940\u0902 \u0926\u093F\u0916\u093E\u092F\u093E \u0917\u092F\u093E\u0964","users.statusActive":"\u0938\u0915\u094D\u0930\u093F\u092F","users.statusDisabled":"\u0905\u0915\u094D\u0937\u092E","users.sub":"Gmail \u0916\u093E\u0924\u0947 \u0914\u0930 \u0915\u0902\u0938\u094B\u0932 \u0935\u094D\u092F\u0935\u0938\u094D\u0925\u093E\u092A\u0915 \u0916\u094B\u091C\u0947\u0902\u0964","users.unbind":"\u0908\u092E\u0947\u0932 \u0939\u091F\u093E\u090F\u0901","users.username":"\u0909\u092A\u092F\u094B\u0917\u0915\u0930\u094D\u0924\u093E \u0928\u093E\u092E","value.bp":"\u0930\u0915\u094D\u0924\u091A\u093E\u092A {sys}/{dia} mmHg","value.bpPulse":"\u0930\u0915\u094D\u0924\u091A\u093E\u092A {sys}/{dia} mmHg \xB7 \u0928\u093E\u0921\u093C\u0940 {pulse}","value.gesture":"\u091C\u0947\u0938\u094D\u091A\u0930 \xB7 \u2066{hex}\u2069","value.heart_rate":"\u0939\u0943\u0926\u092F \u0917\u0924\u093F {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v} \u092E\u093F\u0928\u091F","value.notWorn":"\u0928\u0939\u0940\u0902 \u092A\u0939\u0928\u093E","value.opState":"\u0938\u0902\u091A\u093E\u0932\u0928 {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"\u0930\u093F\u092E\u093E\u0907\u0902\u0921\u0930 {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"\u0930\u0915\u094D\u0924 \u0911\u0915\u094D\u0938\u0940\u091C\u0928 {v}%","value.steps":"\u0915\u0926\u092E {v}","value.stress":"\u0924\u0928\u093E\u0935 {v}","value.temperature":"\u0924\u093E\u092A\u092E\u093E\u0928 {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"\u092A\u0939\u0928\u093E \u0939\u0941\u0906"},"ja":{"advice.invalid_data":"\u5024\u304C\u4E0D\u5B8C\u5168\u304B\u3001\u3042\u308A\u5F97\u306A\u3044\u5024\u3067\u3059\u3002\u6A5F\u5668\u3092\u78BA\u8A8D\u3057\u3066\u3082\u3046\u4E00\u5EA6\u6E2C\u3063\u3066\u304F\u3060\u3055\u3044\u3002","advice.needs_attention":"\u4F11\u3093\u3067\u304B\u3089\u3082\u3046\u4E00\u5EA6\u6E2C\u3063\u3066\u304F\u3060\u3055\u3044\u3002\u7BC4\u56F2\u5916\u304C\u7D9A\u304F\u5834\u5408\u306F\u3001\u533B\u5E2B\u307E\u305F\u306F\u533B\u7642\u30B9\u30BF\u30C3\u30D5\u306B\u4F1D\u3048\u3066\u304F\u3060\u3055\u3044\u3002","advice.no_data":"\u5024\u3092\u53D7\u4FE1\u3057\u3066\u3044\u307E\u305B\u3093\u3002\u3082\u3046\u4E00\u5EA6\u6E2C\u3063\u3066\u304F\u3060\u3055\u3044\u3002","advice.not_rated":"\u3053\u306E\u6E2C\u5B9A\u5024\u306B\u306F\u4E00\u822C\u6210\u4EBA\u306E\u7BC4\u56F2\u3092\u9069\u7528\u3057\u3066\u3044\u307E\u305B\u3093\u3002\u3069\u306E\u7BC4\u56F2\u304C\u5F53\u3066\u306F\u307E\u308B\u304B\u533B\u5E2B\u306B\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002","advice.prompt_assessment":"1\u5206\u4F11\u3093\u3067\u304B\u3089\u3082\u3046\u4E00\u5EA6\u6E2C\u3063\u3066\u304F\u3060\u3055\u3044\u3002\u540C\u3058\u7D50\u679C\u306A\u3089\u3001\u3059\u3050\u306B\u533B\u5E2B\u307E\u305F\u306F\u533B\u7642\u6A5F\u95A2\u306B\u9023\u7D61\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u80F8\u306E\u75DB\u307F\u3001\u606F\u82E6\u3057\u3055\u3001\u8131\u529B\u3001\u8A71\u3057\u306B\u304F\u3055\u3001\u5F37\u3044\u4F53\u8ABF\u4E0D\u826F\u304C\u3042\u308B\u5834\u5408\u306F\u3001\u4ECA\u3059\u3050\u5730\u57DF\u306E\u6551\u6025\u756A\u53F7\u306B\u96FB\u8A71\u3057\u3066\u304F\u3060\u3055\u3044\u3002","advice.skin_temperature":"\u30EA\u30F3\u30B0\u306F\u6307\u3067\u6E2C\u308A\u307E\u3059\u3002\u3053\u308C\u306F\u76AE\u819A\u306E\u6E29\u5EA6\u3067\u3001\u4F53\u6E29\u3067\u306F\u306A\u3044\u305F\u3081\u3001\u9069\u7528\u3067\u304D\u308B\u7BC4\u56F2\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u767A\u71B1\u306E\u78BA\u8A8D\u306B\u306F\u4F53\u6E29\u8A08\u3092\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044\u3002","advice.within_range":"\u3044\u3064\u3082\u3069\u304A\u308A\u6E2C\u5B9A\u3092\u7D9A\u3051\u3066\u304F\u3060\u3055\u3044\u3002","app.brand":"\u5065\u5EB7","app.subtitle":"\u30C7\u30FC\u30BF\u53CE\u96C6\u7BA1\u7406\u30B3\u30F3\u30BD\u30FC\u30EB","app.title":"\u5065\u5EB7\u30C7\u30FC\u30BF\u53CE\u96C6\u7BA1\u7406\u30B3\u30F3\u30BD\u30FC\u30EB","ble.auto":"\u63A5\u7D9A\u3057\u305F\u3053\u3068\u306E\u3042\u308B\u30C7\u30D0\u30A4\u30B9\u306B\u81EA\u52D5\u3067\u518D\u63A5\u7D9A\u3059\u308B","ble.conflict":"\u7AF6\u5408","ble.connect":"\u30BB\u30F3\u30B5\u30FC\u3092\u63A5\u7D9A","ble.connected":"\u30BB\u30F3\u30B5\u30FC\u3092\u63A5\u7D9A\u3057\u307E\u3057\u305F\u3002\u6E2C\u5B9A\u5024\u306F\u4E00\u4EF6\u305A\u3064\u9001\u4FE1\u3057\u307E\u3059\u3002","ble.connecting":"Bluetooth \u306E\u9078\u629E\u753B\u9762\u3092\u958B\u3044\u3066\u3044\u307E\u3059\u3002","ble.disconnect":"\u5207\u65AD","ble.disconnected":"\u30BB\u30F3\u30B5\u30FC\u3092\u5207\u65AD\u3057\u307E\u3057\u305F\u3002\u5F85\u3061\u884C\u5217\u306E\u6E2C\u5B9A\u5024\u306F\u9001\u4FE1\u3092\u7D9A\u3051\u307E\u3059\u3002","ble.duplicate":"\u91CD\u8907","ble.failed":"\u5931\u6557","ble.healthBadge":"\u5065\u5EB7\u6A5F\u5668","ble.knownBadge":"\u63A5\u7D9A\u6E08\u307F","ble.knownLive":"\u63A5\u7D9A\u4E2D","ble.knownNone":"\u3053\u306E\u30D6\u30E9\u30A6\u30B6\u3067\u306F\u307E\u3060\u30C7\u30D0\u30A4\u30B9\u306B\u63A5\u7D9A\u3057\u3066\u3044\u307E\u305B\u3093\u3002\u307E\u305A\u300C\u30BB\u30F3\u30B5\u30FC\u3092\u63A5\u7D9A\u300D\u3092\u4E00\u5EA6\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044\u3002","ble.knownNote":"\u63A5\u7D9A\u3057\u305F\u3053\u3068\u306E\u3042\u308B\u5065\u5EB7\u6A5F\u5668\u3092\u5148\u982D\u306B\u3001\u6B21\u306B\u305D\u306E\u4ED6\u306E\u5065\u5EB7\u6A5F\u5668\u3001\u6700\u5F8C\u306B\u305D\u308C\u4EE5\u5916\u306E\u30C7\u30D0\u30A4\u30B9\u3092\u8868\u793A\u3057\u307E\u3059\u3002Chrome \u306E\u9078\u629E\u753B\u9762\u3092\u958B\u304B\u305A\u306B\u518D\u63A5\u7D9A\u3067\u304D\u307E\u3059\u3002\u9078\u629E\u753B\u9762\u5185\u306E\u9806\u5E8F\u306F\u30DA\u30FC\u30B8\u304B\u3089\u5909\u66F4\u3067\u304D\u307E\u305B\u3093\u3002","ble.knownTitle":"\u3053\u306E\u30D6\u30E9\u30A6\u30B6\u3067\u4F7F\u3048\u308B\u30C7\u30D0\u30A4\u30B9","ble.knownUnsupported":"\u3053\u306E\u30D6\u30E9\u30A6\u30B6\u306F\u63A5\u7D9A\u3057\u305F\u3053\u3068\u306E\u3042\u308B\u30C7\u30D0\u30A4\u30B9\u3092\u4E00\u89A7\u8868\u793A\u3067\u304D\u307E\u305B\u3093\u3002\u300C\u30BB\u30F3\u30B5\u30FC\u3092\u63A5\u7D9A\u300D\u3067\u9078\u3093\u3067\u304F\u3060\u3055\u3044\u3002","ble.needHttps":"Bluetooth \u306B\u306F HTTPS \u307E\u305F\u306F localhost \u304C\u5FC5\u8981\u3067\u3059\u3002","ble.otherBadge":"\u305D\u306E\u4ED6\u306E\u30C7\u30D0\u30A4\u30B9","ble.overflow":"\u7834\u68C4","ble.ownerEmpty":"\u53CE\u96C6\u306E\u524D\u306B\u30A2\u30AB\u30A6\u30F3\u30C8\u3092\u8FFD\u52A0\u3057\u3066\u304F\u3060\u3055\u3044\u3002","ble.ownerText":"\u3053\u306E\u8840\u5727\u8A08\u3001\u5FC3\u62CD\u30D9\u30EB\u30C8\u3001\u307E\u305F\u306F Smart Ring \u306E\u6E2C\u5B9A\u5024\u306F\u3001\u9078\u629E\u3057\u305F\u30A2\u30AB\u30A6\u30F3\u30C8\u306B\u4FDD\u5B58\u3055\u308C\u307E\u3059\u3002","ble.ownerTitle":"\u30A2\u30AB\u30A6\u30F3\u30C8\u3092\u9078\u629E","ble.queued":"\u5F85\u6A5F","ble.reconnect":"\u63A5\u7D9A","ble.reconnecting":"\u30BB\u30F3\u30B5\u30FC\u306B\u518D\u63A5\u7D9A\u3057\u3066\u3044\u307E\u3059\u2026","ble.stored":"\u4FDD\u5B58","ble.sub":"\u3053\u306E\u30D1\u30BD\u30B3\u30F3\u306E Bluetooth \u3067\u8840\u5727\u8A08\u3001\u5FC3\u62CD\u30D9\u30EB\u30C8\u3001Smart Ring \u3092\u8AAD\u307F\u3001\u643A\u5E2F\u96FB\u8A71\u3068\u540C\u3058\u30A4\u30D9\u30F3\u30C8\u5951\u7D04\u3067\u9001\u4FE1\u3057\u307E\u3059\u3002","ble.syncFailed":"\u30B3\u30EC\u30AF\u30BF\u30FC\u306E\u767B\u9332\u307E\u305F\u306F\u6E2C\u5B9A\u5024\u306E\u30CF\u30C3\u30B7\u30E5\u306B\u5931\u6557\u3057\u307E\u3057\u305F\u3002","ble.unnamed":"\u540D\u524D\u306E\u306A\u3044\u30C7\u30D0\u30A4\u30B9","ble.unsupported":"\u3053\u306E\u30D6\u30E9\u30A6\u30B6\u30FC\u306B\u306F Web Bluetooth \u304C\u3042\u308A\u307E\u305B\u3093\u3002\u30D1\u30BD\u30B3\u30F3\u306E Chrome \u307E\u305F\u306F Edge \u3092\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044\u3002","ble.waiting":"\u30BB\u30F3\u30B5\u30FC\u306F\u672A\u63A5\u7D9A\u3067\u3059\u3002","chart.aria":"\u63A8\u79FB\u30B0\u30E9\u30D5","chart.empty":"\u307E\u3060\u5341\u5206\u306A\u30C7\u30FC\u30BF\u304C\u3042\u308A\u307E\u305B\u3093\u3002","chart.metric":"\u6307\u6A19","chart.needTwo":"\u63A8\u79FB\u3092\u63CF\u304F\u306B\u306F\u5C11\u306A\u304F\u3068\u3082 2 \u70B9\u304C\u5FC5\u8981\u3067\u3059\u3002","chart.noPoints":"\u3053\u306E\u671F\u9593\u306E{label}\u306E\u30C7\u30FC\u30BF\u70B9\u306F\u307E\u3060\u3042\u308A\u307E\u305B\u3093","chart.points":"{label} \xB7 {n, plural, other{# \u4EF6}} \xB7 \u30B5\u30FC\u30D0\u30FC\u53D7\u4FE1\u6642\u523B\uFF08\u4E0A\u6D77\uFF09","chart.sub":"\u30B5\u30FC\u30D0\u30FC\u53D7\u4FE1\u6642\u523B\u9806","chart.title":"\u63A8\u79FB","col.account":"\u30A2\u30AB\u30A6\u30F3\u30C8","col.collector":"\u53CE\u96C6\u7AEF\u672B","col.conflicts":"\u7AF6\u5408","col.content":"\u5185\u5BB9","col.device":"\u7AEF\u672B","col.duplicates":"\u91CD\u8907\u78BA\u8A8D","col.events":"\u30A4\u30D9\u30F3\u30C8","col.keptHash":"\u4FDD\u6301\u3057\u305F\u30CF\u30C3\u30B7\u30E5","col.lastReport":"\u6700\u7D42\u5831\u544A","col.lateHash":"\u5F8C\u7740\u306E\u30CF\u30C3\u30B7\u30E5","col.name":"\u540D\u524D","col.opState":"\u52D5\u4F5C\u72B6\u614B","col.sensor":"\u30BB\u30F3\u30B5\u30FC","col.status":"\u72B6\u614B","col.time":"\u6642\u523B","collectors.all":"\u3059\u3079\u3066\u306E\u7AEF\u672B","collectors.sub":"15 \u5206\u9593\u65B0\u3057\u3044\u53D7\u4FE1\u304C\u306A\u3044\u3068\u540C\u671F\u9045\u5EF6\u3068\u3057\u3066\u8868\u793A\u3057\u307E\u3059","collectors.title":"\u53CE\u96C6\u7AEF\u672B\u306E\u72B6\u614B","common.close":"\u9589\u3058\u308B","common.loading":"\u8AAD\u307F\u8FBC\u307F\u4E2D","common.wait":"\u5C11\u3005\u304A\u5F85\u3061\u304F\u3060\u3055\u3044\u3002","device.counts":"\u30A4\u30D9\u30F3\u30C8 {events} \xB7 \u7AF6\u5408 {conflicts} \xB7 \u91CD\u8907 {duplicates}","device.lastReport":"\u6700\u7D42\u5831\u544A {when}","device.noReceipt":"\u53D7\u4FE1\u8A18\u9332\u306A\u3057","device.noSensor":"\u30BB\u30F3\u30B5\u30FC\u672A\u63A5\u7D9A","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"\u30A2\u30D7\u30EA\u3092\u958B\u304F\u3068\u30B9\u30DE\u30FC\u30C8\u30D5\u30A9\u30F3\u304C\u81EA\u52D5\u767B\u9332\u3055\u308C\u307E\u3059\u3002","devices.emptyTable":"\u767B\u9332\u3057\u305F\u7AEF\u672B\u306F\u3053\u306E\u8868\u306B\u8868\u793A\u3055\u308C\u307E\u3059\u3002","devices.emptyTitle":"\u53CE\u96C6\u7AEF\u672B\u306F\u307E\u3060\u3042\u308A\u307E\u305B\u3093","devices.sub":"\u30B9\u30DE\u30FC\u30C8\u30D5\u30A9\u30F3\u30A2\u30D7\u30EA\u306F\u81EA\u52D5\u3067\u767B\u9332\u3055\u308C\u307E\u3059\u3002\u7BA1\u7406\u8005\u306F\u8A2D\u5B9A\u304B\u3089\u8FFD\u52A0\u3059\u308B\u3053\u3068\u3082\u3067\u304D\u307E\u3059\u3002","doctors.all":"\u3059\u3079\u3066","doctors.approve":"\u627F\u8A8D","doctors.approved":"\u627F\u8A8D","doctors.credential":"\u533B\u5E2B\u514D\u8A31","doctors.download":"\u30D5\u30A1\u30A4\u30EB\u3092\u958B\u304F","doctors.email":"Gmail \u30A2\u30C9\u30EC\u30B9","doctors.emailHint":"\u5168\u90E8\u307E\u305F\u306F\u4E00\u90E8","doctors.emptyText":"\u5225\u306E\u72B6\u614B\u304B\u30A2\u30C9\u30EC\u30B9\u3067\u691C\u7D22\u3057\u3066\u304F\u3060\u3055\u3044\u3002","doctors.emptyTitle":"\u533B\u5E2B\u306F\u3044\u307E\u305B\u3093","doctors.hospital":"\u533B\u7642\u6A5F\u95A2","doctors.license":"\u514D\u8A31\u756A\u53F7","doctors.loading":"\u533B\u5E2B\u3092\u8AAD\u307F\u8FBC\u307F\u4E2D","doctors.network":"\u533B\u5E2B\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093","doctors.note":"\u5BE9\u67FB\u30E1\u30E2","doctors.pending":"\u5BE9\u67FB\u4E2D","doctors.reject":"\u5374\u4E0B","doctors.rejected":"\u5374\u4E0B","doctors.schemaHint":"\u30B5\u30FC\u30D0\u30FC\u304C\u8868\u3092\u4F5C\u6210\u3057\u3066\u3044\u307E\u3059\u3002\u5C11\u3057\u5F85\u3063\u3066\u304B\u3089\u518D\u8A66\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002","doctors.schemaMissing":"\u533B\u5E2B\u8868\u306E\u6E96\u5099\u304C\u3067\u304D\u3066\u3044\u307E\u305B\u3093","doctors.serverError":"\u533B\u5E2B\u3092\u4E00\u89A7\u3067\u304D\u307E\u305B\u3093","doctors.serverHint":"\u5931\u6557\u306F\u30B5\u30FC\u30D0\u30FC\u30ED\u30B0\u306B\u6B8B\u3057\u307E\u3057\u305F\u3002","doctors.specialty":"\u8A3A\u7642\u79D1","doctors.status":"\u72B6\u614B","doctors.sub":"\u627F\u8A8D\u5F8C\u306B\u3060\u3051\u51E6\u65B9\u3067\u304D\u307E\u3059\u3002","doctors.unverified":"\u672A\u63D0\u51FA","doctors.view":"\u8CC7\u683C\u8A3C\u3092\u898B\u308B","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"\u7BA1\u7406\u8005\u6A29\u9650\u304C\u5FC5\u8981\u3067\u3059","err.badRequest":"\u30EA\u30AF\u30A8\u30B9\u30C8\u304C\u6B63\u3057\u304F\u3042\u308A\u307E\u305B\u3093","err.busy":"\u30B5\u30FC\u30D0\u30FC\u304C\u6DF7\u96D1\u3057\u3066\u3044\u307E\u3059\u3002\u3057\u3070\u3089\u304F\u3057\u3066\u304B\u3089\u518D\u8A66\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002","err.conflict":"\u65E2\u5B58\u306E\u8A18\u9332\u3068\u7AF6\u5408\u3057\u3066\u3044\u307E\u3059","err.deviceNotFound":"\u305D\u306E\u53CE\u96C6\u7AEF\u672B\u306F\u3042\u308A\u307E\u305B\u3093","err.forbidden":"\u3053\u306E\u64CD\u4F5C\u3092\u884C\u3046\u6A29\u9650\u304C\u3042\u308A\u307E\u305B\u3093","err.generic":"\u64CD\u4F5C\u306B\u5931\u6557\u3057\u307E\u3057\u305F\uFF08{status}\uFF09","err.gmailRequired":"\u9023\u643A\u3059\u308B\u30E1\u30FC\u30EB\u306F Gmail \u30A2\u30C9\u30EC\u30B9\u3067\u3042\u308B\u5FC5\u8981\u304C\u3042\u308A\u307E\u3059","err.invalidCredentials":"\u30E6\u30FC\u30B6\u30FC\u540D\u307E\u305F\u306F\u30D1\u30B9\u30EF\u30FC\u30C9\u304C\u9055\u3044\u307E\u3059","err.network":"\u30B5\u30FC\u30D0\u30FC\u306B\u63A5\u7D9A\u3067\u304D\u307E\u305B\u3093","err.notFound":"\u898B\u3064\u304B\u308A\u307E\u305B\u3093","err.profileInvalid":"\u5E74\u9F62\u306F 0\u301C130 \u306E\u6574\u6570\u3067\u5165\u529B\u3057\u3066\u304F\u3060\u3055\u3044","err.relogin":"\u3082\u3046\u4E00\u5EA6\u30ED\u30B0\u30A4\u30F3\u3057\u3066\u304F\u3060\u3055\u3044","err.saveDevice":"\u53CE\u96C6\u7AEF\u672B\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F","err.server":"\u30B5\u30FC\u30D0\u30FC\u30A8\u30E9\u30FC\u3067\u3059\u3002\u3057\u3070\u3089\u304F\u3057\u3066\u304B\u3089\u518D\u8A66\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002","err.tooLarge":"\u30EA\u30AF\u30A8\u30B9\u30C8\u304C\u5927\u304D\u3059\u304E\u307E\u3059","export.csv":"\u30A4\u30D9\u30F3\u30C8 CSV","export.csvHint":"\u53D7\u4FE1\u6642\u523B\u3001\u7AEF\u672B\u3001\u6570\u5024","export.failed":"\u51FA\u529B\u306B\u5931\u6557\u3057\u307E\u3057\u305F","export.json":"\u30A4\u30D9\u30F3\u30C8 JSON","export.jsonHint":"\u5143\u306E\u53D7\u4FE1\u30ED\u30B0","export.note":"\u51FA\u529B\u3055\u308C\u308B\u306E\u306F\u30B5\u30FC\u30D0\u30FC\u306E\u5143\u306E\u53D7\u4FE1\u8A18\u9332\u3068\u96C6\u8A08\u3067\u3059\u3002\u6B63\u89E3\u30C7\u30FC\u30BF\u304C\u306A\u3044\u5834\u5408 RQ \u306E\u6BD4\u7387\u306F not_evaluable \u3067\u3042\u308A\u3001\u8AD6\u6587\u306E\u7D50\u679C\u3068\u3057\u3066\u5831\u544A\u3057\u3066\u306F\u3044\u3051\u307E\u305B\u3093\u3002","export.recon":"\u7167\u5408 JSON","export.reconHint":"\u4FDD\u5B58\u30FB\u91CD\u8907\u30FB\u7AF6\u5408\u306E\u4EF6\u6570","export.rq1":"RQ1 JSON","export.rq1Hint":"\u30EA\u30DE\u30A4\u30F3\u30C0\u30FC\u306E\u78BA\u8A8D\u3068\u5230\u9054","export.rq2":"RQ2 JSON","export.rq2Hint":"\u6B63\u89E3\u30C7\u30FC\u30BF\u306E\u6DF7\u540C\u884C\u5217","export.rq3":"RQ3 JSON","export.rq3Hint":"\u30A2\u30C3\u30D7\u30ED\u30FC\u30C9\u53D7\u4FE1\u8A18\u9332","export.rq4":"RQ4 JSON","export.rq4Hint":"\u8AB2\u984C\u3068 SUS","filter.account":"\u30A2\u30AB\u30A6\u30F3\u30C8","filter.allAccounts":"\u3059\u3079\u3066\u306E\u30A2\u30AB\u30A6\u30F3\u30C8","filter.allDevices":"\u3059\u3079\u3066\u306E\u7AEF\u672B","filter.allTypes":"\u3059\u3079\u3066\u306E\u7A2E\u985E","filter.device":"\u7AEF\u672B","filter.time":"\u671F\u9593","filter.type":"\u7A2E\u985E","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"\u8840\u5727\u8A08","kind.collector":"\u53CE\u96C6\u7AEF\u672B","kind.heart_rate":"\u5FC3\u62CD\u30D9\u30EB\u30C8","kind.ring":"\u30EA\u30F3\u30B0","kpi.conflictsHint":"\u6700\u521D\u306E\u53D7\u4FE1\u3092\u4FDD\u6301","kpi.devices":"\u7AEF\u672B\u6570","kpi.devicesHint":"\u767B\u9332\u6E08\u307F\u306E\u53CE\u96C6\u7AEF\u672B","kpi.duplicatesHint":"\u540C\u3058\u30CF\u30C3\u30B7\u30E5\u306E\u518D\u9001","kpi.events":"\u30A4\u30D9\u30F3\u30C8\u7DCF\u6570","kpi.eventsHint":"\u3059\u3079\u3066\u4FDD\u5B58\u6E08\u307F","kpi.none":"\u306A\u3057","kpi.today":"\u672C\u65E5\u306E\u30A4\u30D9\u30F3\u30C8","kpi.todayHint":"\u4E0A\u6D77\u6642\u9593 \xB7 \u76F4\u8FD1 100 \u4EF6\u5185","lang.label":"\u8A00\u8A9E","lang.name":"\u65E5\u672C\u8A9E","lang.system":"\u30B7\u30B9\u30C6\u30E0\u306B\u5408\u308F\u305B\u308B","login.clientHint":"\u60A3\u8005\u30FB\u533B\u5E2B\u30FB\u4ECB\u8B77\u8005\u306F\u30A2\u30D7\u30EA\u3067 Gmail \u304B\u3089\u30B5\u30A4\u30F3\u30A4\u30F3\u3057\u307E\u3059\u3002\u3053\u306E\u30DA\u30FC\u30B8\u306F\u30C7\u30FC\u30BF\u53CE\u96C6\u30B3\u30F3\u30BD\u30FC\u30EB\u3060\u3051\u3067\u3059\u3002","login.download":"Android \u30A2\u30D7\u30EA\u3092\u30C0\u30A6\u30F3\u30ED\u30FC\u30C9","login.downloadHint":"\u3054\u81EA\u8EAB\u306E\u30B9\u30DE\u30FC\u30C8\u30D5\u30A9\u30F3\u306B\u30A2\u30D7\u30EA\u3092\u30A4\u30F3\u30B9\u30C8\u30FC\u30EB\u3067\u304D\u307E\u3059\u3002\u3053\u306E\u30D1\u30C3\u30B1\u30FC\u30B8\u306F 64 \u30D3\u30C3\u30C8\u306E Android \u7AEF\u672B\u5411\u3051\u3067\u3059\u3002","login.failed":"\u30ED\u30B0\u30A4\u30F3\u306B\u5931\u6557\u3057\u307E\u3057\u305F","login.foot":"\u3053\u3053\u306B\u306F\u30B5\u30FC\u30D0\u30FC\u304C\u53D7\u4FE1\u3057\u305F\u30B3\u30D4\u30FC\u306E\u307F\u3092\u8868\u793A\u3057\u307E\u3059\u3002\u76F4\u8FD1 100 \u4EF6\u306F\u6B20\u640D\u30EC\u30DD\u30FC\u30C8\u3067\u306F\u306A\u304F\u3001\u8AD6\u6587\u306E\u7D50\u679C\u3068\u3057\u3066\u3082\u4F7F\u3048\u307E\u305B\u3093\u3002","login.hidePassword":"\u96A0\u3059","login.password":"\u30D1\u30B9\u30EF\u30FC\u30C9","login.role":"\u4ECB\u8B77\u8005 / \u7BA1\u7406\u8005\u30ED\u30B0\u30A4\u30F3","login.showPassword":"\u8868\u793A","login.submit":"\u30ED\u30B0\u30A4\u30F3","login.username":"\u30E6\u30FC\u30B6\u30FC\u540D","nav.collect":"Bluetooth \u53CE\u96C6","nav.devices":"\u53CE\u96C6\u30C7\u30D0\u30A4\u30B9","nav.doctors":"\u533B\u5E2B\u8CC7\u683C\u306E\u5BE9\u67FB","nav.exports":"\u30C7\u30FC\u30BF\u51FA\u529B","nav.overview":"\u6982\u8981","nav.reconcile":"\u7167\u5408\u3068\u7AF6\u5408","nav.records":"\u30C7\u30FC\u30BF\u8A18\u9332","nav.research":"\u7814\u7A76\u6307\u6A19","nav.settings":"\u8A2D\u5B9A","nav.users":"\u767B\u9332\u30E6\u30FC\u30B6\u30FC","op.AUTH_FAILURE":"\u8A8D\u8A3C\u5931\u6557","op.BLE_DISCONNECTED":"Bluetooth \u5207\u65AD","op.CLOCK_DEGRADED":"\u6642\u8A08\u7570\u5E38","op.NETWORK_DEGRADED":"\u30CD\u30C3\u30C8\u30EF\u30FC\u30AF\u4F4E\u4E0B","op.NOMINAL":"\u6B63\u5E38","pager.label":"{page} / {pages} \u30DA\u30FC\u30B8 \xB7 {total, plural, other{# \u4EF6}}","pager.next":"\u6B21\u3078","pager.none":"\u4E00\u81F4\u3059\u308B\u8A18\u9332\u306F\u3042\u308A\u307E\u305B\u3093","pager.prev":"\u524D\u3078","pair.copied":"\u30B3\u30D4\u30FC\u3057\u307E\u3057\u305F","pair.copy":"\u30B3\u30D4\u30FC","pair.dialogTitle":"\u30DA\u30A2\u30EA\u30F3\u30B0\u30B3\u30FC\u30C9","pair.generate":"\u30DA\u30A2\u30EA\u30F3\u30B0\u30B3\u30FC\u30C9\u3092\u751F\u6210","pair.note":"\u53CE\u96C6\u7AEF\u672B {device} \xB7 10 \u5206\u9593\u6709\u52B9 \xB7 1 \u56DE\u306E\u307F\u4F7F\u7528\u53EF","pair.sub":"10 \u5206\u9593\u6709\u52B9\u3067\u30011 \u56DE\u4F7F\u3046\u3068\u7121\u52B9\u306B\u306A\u308A\u307E\u3059\u3002","pair.title":"6 \u6841\u306E\u30DA\u30A2\u30EA\u30F3\u30B0\u30B3\u30FC\u30C9","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 \u6642\u9593","range.30d":"30 \u65E5","range.7d":"7 \u65E5","range.all":"\u3059\u3079\u3066","range.allTime":"\u5168\u671F\u9593","reading.notDiagnosis":"1\u56DE\u306E\u6E2C\u5B9A\u5024\u306F\u8A3A\u65AD\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u3053\u306E\u7BC4\u56F2\u306F\u4E00\u822C\u7684\u306A\u3082\u306E\u3067\u3001\u500B\u4EBA\u306E\u76EE\u6A19\u5024\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002","reading.range":"\u4E00\u822C\u6210\u4EBA\u306E\u53C2\u8003\u7BC4\u56F2\uFF1A{range}","reading.ruleSet":"\u30EB\u30FC\u30EB {version}\u3002\u533B\u5B66\u7684\u691C\u8A3C\u306F\u672A\u5B8C\u4E86\u3067\u3059\u3002","reason.missingItem":"\u672A\u56DE\u7B54\u306E\u9805\u76EE\u304C\u3042\u308A\u307E\u3059","reason.noAttempts":"\u53D7\u4FE1\u8A66\u884C\u304C\u3042\u308A\u307E\u305B\u3093","reason.noFired":"\u7AEF\u672B\u30ED\u30B0\u306B\u767A\u706B\u3057\u305F\u30EA\u30DE\u30A4\u30F3\u30C0\u30FC\u304C\u3042\u308A\u307E\u305B\u3093","reason.noNegative":"\u7167\u5408\u3055\u308C\u305F\u9670\u6027\u306E\u6B63\u89E3\u30C7\u30FC\u30BF\u884C\u304C\u3042\u308A\u307E\u305B\u3093","reason.noObserver":"\u89B3\u5BDF\u8005\u304C\u8A18\u9332\u3057\u305F\u6709\u52B9\u306A\u30EA\u30DE\u30A4\u30F3\u30C0\u30FC\u304C\u3042\u308A\u307E\u305B\u3093","reason.noPositive":"\u7167\u5408\u3055\u308C\u305F\u967D\u6027\u306E\u6B63\u89E3\u30C7\u30FC\u30BF\u884C\u304C\u3042\u308A\u307E\u305B\u3093","reason.outOfRange":"1\u20135 \u306E\u7BC4\u56F2\u5916\u306E\u9805\u76EE\u304C\u3042\u308A\u307E\u3059","recon.emptyText":"\u540C\u4E00\u5185\u5BB9\u306E\u518D\u9001\u306F\u3053\u3053\u306B\u8868\u793A\u3055\u308C\u307E\u305B\u3093\u3002","recon.emptyTitle":"\u7AF6\u5408\u306F\u3042\u308A\u307E\u305B\u3093","recon.hint":"\u30B5\u30FC\u30D0\u30FC\u306E\u53D7\u4FE1\u8A18\u9332\u3067\u3042\u308A\u3001\u6B20\u640D\u306E\u63A8\u5B9A\u3067\u306F\u3042\u308A\u307E\u305B\u3093","recon.records":"\u7AF6\u5408\u8A18\u9332","recon.sub":"\u540C\u3058 event_id \u3067 payload_hash \u304C\u7570\u306A\u308B\u5834\u5408\u3001\u6700\u521D\u306E\u53D7\u4FE1\u3092\u4FDD\u6301\u3057\u307E\u3059\u3002","records.emptyText":"\u7A2E\u985E\u3001\u7AEF\u672B\u3001\u671F\u9593\u3092\u5909\u3048\u3066\u307F\u3066\u304F\u3060\u3055\u3044\u3002","records.emptyTitle":"\u8A18\u9332\u304C\u3042\u308A\u307E\u305B\u3093","records.note":"\u76F4\u8FD1 100 \u4EF6\u306E\u53D7\u4FE1\u8A18\u9332\u3002\u884C\u3092\u30AF\u30EA\u30C3\u30AF\u3059\u308B\u3068\u5143\u306E JSON \u3092\u8868\u793A\u3057\u307E\u3059\u3002","records.summary":"\u9805\u76EE\u3054\u3068\u306E\u6700\u65B0","role.admin":"\u7BA1\u7406\u8005","role.caregiver":"\u4ECB\u8B77\u8005","role.doctor":"\u533B\u5E2B","role.patient":"\u60A3\u8005","role.user":"\u30E6\u30FC\u30B6\u30FC","rq.ack_rate":"\u78BA\u8A8D\u7387","rq.computed":"\u7B97\u51FA\u6E08\u307F","rq.delivery_rate":"\u89B3\u5BDF\u8005\u306B\u3088\u308B\u5230\u9054\u7387","rq.duplicate_attempt_rate":"\u91CD\u8907\u8A66\u884C\u7387","rq.fraction":"{num} / {den}","rq.integrity":"\u5B9F\u969B\u306E\u8A18\u9332\u304C\u306A\u3044\u5834\u5408\u3001\u3059\u3079\u3066\u306E\u6BD4\u7387\u306F not_evaluable \u306E\u307E\u307E\u3067\u3059\u3002\u30B3\u30F3\u30BD\u30FC\u30EB\u304C\u7D50\u679C\u3092\u88DC\u3046\u3053\u3068\u306F\u3042\u308A\u307E\u305B\u3093\u3002","rq.loadingText":"RQ1 \u304B\u3089 RQ4 \u306F\u51FA\u529B\u30A8\u30F3\u30C9\u30DD\u30A4\u30F3\u30C8\u304B\u3089\u53D6\u5F97\u3057\u307E\u3059\u3002","rq.loadingTitle":"\u7814\u7A76\u6307\u6A19\u3092\u8AAD\u307F\u8FBC\u307F\u4E2D","rq.miss_rate":"\u898B\u9003\u3057\u7387","rq.notEvaluable":"\u307E\u3060\u8A55\u4FA1\u3067\u304D\u307E\u305B\u3093","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"\u7AEF\u672B\u30ED\u30B0\u306E\u6BD4\u7387\u306F\u30EA\u30DE\u30A4\u30F3\u30C0\u30FC\u30A4\u30D9\u30F3\u30C8\u306E\u307F\u3092\u4F7F\u3044\u307E\u3059\u3002\u72EC\u7ACB\u3057\u305F\u89B3\u5BDF\u8A18\u9332\u306B\u6709\u52B9\u306A\u884C\u304C\u306A\u3044\u9593\u3001\u89B3\u5BDF\u8005\u306B\u3088\u308B\u5230\u9054\u7387\u306F not_evaluable \u306E\u307E\u307E\u3067\u3059\u3002\u7A7A\u306E\u51FA\u529B\u306F\u6E2C\u5B9A\u3055\u308C\u305F\u30BC\u30ED\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002","rq.note2":"\u7AEF\u672B\u30A4\u30D9\u30F3\u30C8\u3068 device_id \u304A\u3088\u3073 match_key \u304C\u4E00\u81F4\u3059\u308B\u6B63\u89E3\u30C7\u30FC\u30BF\u884C\u306E\u307F\u304C\u6DF7\u540C\u884C\u5217\u306B\u5165\u308A\u307E\u3059\u3002\u7167\u5408\u3055\u308C\u306A\u3044\u884C\u306F\u8AA4\u308A\u3068\u3057\u3066\u6271\u3044\u307E\u305B\u3093\u3002","rq.note3":"\u4EF6\u6570\u306F\u30B5\u30FC\u30D0\u30FC\u3067\u306E\u53D7\u4FE1\u8A66\u884C\u3067\u3059\u3002\u30B9\u30DE\u30FC\u30C8\u30D5\u30A9\u30F3\u304B\u3089\u9001\u4FE1\u3055\u308C\u3066\u3044\u306A\u3044\u4FDD\u7559\u30A4\u30D9\u30F3\u30C8\u306F\u3053\u3053\u306B\u8868\u793A\u3055\u308C\u307E\u305B\u3093\u3002\u30C7\u30FC\u30BF\u6B20\u640D\u306E\u63A8\u5B9A\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002","rq.note4":"SUS \u306F q1 \u304B\u3089 q10 \u304C\u3059\u3079\u3066\u63C3\u3063\u305F\u5834\u5408\u306E\u307F\u63A1\u70B9\u3057\u307E\u3059\u30021 \u554F\u3067\u3082\u6B20\u3051\u308B\u3068\u5408\u8A08\u306F\u51FA\u3057\u307E\u305B\u3093\u3002\u8AB2\u984C\u4EF6\u6570\u306F\u8A18\u9332\u3055\u308C\u305F\u7D50\u679C\u3067\u3042\u308A\u3001\u502B\u7406\u5BE9\u67FB\u6E08\u307F\u306E\u7814\u7A76\u5B8C\u4E86\u3092\u610F\u5473\u3057\u307E\u305B\u3093\u3002","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"\u518D\u73FE\u7387","rq.rq1":"RQ1 \u30EA\u30DE\u30A4\u30F3\u30C0\u30FC","rq.rq2":"RQ2 \u6B63\u89E3\u30C7\u30FC\u30BF","rq.rq3":"RQ3 \u53D7\u4FE1\u8A18\u9332","rq.rq4":"RQ4 \u30E6\u30FC\u30B6\u30D3\u30EA\u30C6\u30A3","rq.specificity":"\u7279\u7570\u5EA6","rq.stored":"\u4FDD\u5B58\u6E08\u307F","rq.summary":"\u96C6\u8A08","rq.sus":"SUS {status}","rq.unmatched":"\u7167\u5408\u3055\u308C\u306A\u3044\u6B63\u89E3\u30C7\u30FC\u30BF\uFF08\u8AA4\u308A\u3068\u3057\u3066\u6570\u3048\u307E\u305B\u3093\uFF09","series.blood_pressure":"\u53CE\u7E2E\u671F\u8840\u5727","series.heart_rate":"\u5FC3\u62CD\u6570","series.hrv":"\u5FC3\u62CD\u5909\u52D5","series.spo2":"\u8840\u4E2D\u9178\u7D20","series.steps":"\u6B69\u6570","series.stress":"\u30B9\u30C8\u30EC\u30B9","series.temperature":"\u4F53\u6E29","settings.deviceId":"\u53CE\u96C6\u7AEF\u672B ID","settings.googleAndroid":"Android \u30AF\u30E9\u30A4\u30A2\u30F3\u30C8 ID","settings.googleEnabled":"Google \u30ED\u30B0\u30A4\u30F3\u306E\u5207\u66FF","settings.googleIos":"iOS \u30AF\u30E9\u30A4\u30A2\u30F3\u30C8 ID","settings.googleOff":"\u30AA\u30D5","settings.googleOn":"\u30AA\u30F3","settings.googleRedirect":"\u30EA\u30C0\u30A4\u30EC\u30AF\u30C8 URI","settings.googleSave":"Google \u30ED\u30B0\u30A4\u30F3\u3092\u4FDD\u5B58","settings.googleSaved":"Google \u30ED\u30B0\u30A4\u30F3\u3092\u4FDD\u5B58\u3057\u307E\u3057\u305F","settings.googleSecret":"\u30AF\u30E9\u30A4\u30A2\u30F3\u30C8 \u30B7\u30FC\u30AF\u30EC\u30C3\u30C8","settings.googleSecretHint":"\u7A7A\u306E\u307E\u307E\u306B\u3059\u308B\u3068\u3001\u4FDD\u5B58\u6E08\u307F\u306E\u30B7\u30FC\u30AF\u30EC\u30C3\u30C8\u3092\u7DAD\u6301\u3057\u307E\u3059\u3002","settings.googleSecretMissing":"\u30B7\u30FC\u30AF\u30EC\u30C3\u30C8\u306F\u672A\u4FDD\u5B58","settings.googleSecretSet":"\u30B7\u30FC\u30AF\u30EC\u30C3\u30C8\u3092\u4FDD\u5B58\u6E08\u307F","settings.googleSub":"\u30AF\u30E9\u30A4\u30A2\u30F3\u30C8 ID \u306F\u30A2\u30D7\u30EA\u304C\u8AAD\u3081\u307E\u3059\u3002\u30AF\u30E9\u30A4\u30A2\u30F3\u30C8\u30B7\u30FC\u30AF\u30EC\u30C3\u30C8\u306F\u30B5\u30FC\u30D0\u30FC\u306B\u3060\u3051\u4FDD\u5B58\u3057\u3001\u5168\u6587\u306F\u8FD4\u3057\u307E\u305B\u3093\u3002","settings.googleTitle":"Google \u30ED\u30B0\u30A4\u30F3","settings.googleWeb":"\u30A6\u30A7\u30D6 \u30AF\u30E9\u30A4\u30A2\u30F3\u30C8 ID","settings.lockText":"\u4ECB\u8B77\u8005\u306F\u30C7\u30FC\u30BF\u3092\u95B2\u89A7\u3067\u304D\u307E\u3059\u3002\u7AEF\u672B\u306E\u767B\u9332\u3068\u30DA\u30A2\u30EA\u30F3\u30B0\u30B3\u30FC\u30C9\u306F\u7BA1\u7406\u8005\u306E\u307F\u304C\u5229\u7528\u3067\u304D\u307E\u3059\u3002","settings.lockTitle":"\u7BA1\u7406\u8005\u304C\u5FC5\u8981\u3067\u3059","settings.register":"\u767B\u9332","settings.registerSub":"\u81EA\u52D5\u767B\u9332\u3055\u308C\u3066\u3044\u306A\u3044\u30B9\u30DE\u30FC\u30C8\u30D5\u30A9\u30F3\u7528\u3067\u3059\u3002","settings.registerTitle":"\u53CE\u96C6\u7AEF\u672B\u3092\u767B\u9332","side.note":"\u76F4\u8FD1 100 \u4EF6\u306F\u53EF\u8996\u5316\u7528\u306E\u8868\u793A\u3067\u3042\u308A\u3001\u6B20\u640D\u30EC\u30DD\u30FC\u30C8\u3067\u306F\u306A\u304F\u3001\u8AD6\u6587\u306E\u7D50\u679C\u3068\u3057\u3066\u3082\u4F7F\u3048\u307E\u305B\u3093\u3002","status.invalid_data":"\u7121\u52B9\u306A\u30C7\u30FC\u30BF","status.needs_attention":"\u6CE8\u610F\u304C\u5FC5\u8981","status.no_data":"\u30C7\u30FC\u30BF\u306A\u3057","status.none":"\u672A\u5831\u544A","status.not_rated":"\u8A55\u4FA1\u306A\u3057","status.online":"\u30AA\u30F3\u30E9\u30A4\u30F3","status.out_of_date":"24\u6642\u9593\u4EE5\u4E0A\u524D","status.prompt_assessment":"\u65E9\u3081\u306E\u8A55\u4FA1\u304C\u5FC5\u8981","status.stale":"\u540C\u671F\u9045\u5EF6","status.within_range":"\u53C2\u8003\u7BC4\u56F2\u5185","task.abandoned":"\u4E2D\u65AD","task.assisted":"\u652F\u63F4\u3042\u308A","task.not_started":"\u672A\u7740\u624B","task.unassisted":"\u81EA\u529B\u3067\u5B8C\u4E86","time.noReport":"\u5831\u544A\u306A\u3057","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"\u6642\u523B\u4E0D\u660E","title.doctors":"\u533B\u5E2B\u8CC7\u683C\u306E\u5BE9\u67FB","title.research":"\u7814\u7A76\u6307\u6A19 RQ1\u2013RQ4","title.users":"\u767B\u9332\u30E6\u30FC\u30B6\u30FC","topbar.menu":"\u30CA\u30D3\u30B2\u30FC\u30B7\u30E7\u30F3\u3092\u958B\u304F","topbar.never":"\u307E\u3060\u66F4\u65B0\u3057\u3066\u3044\u307E\u305B\u3093","topbar.refresh":"\u66F4\u65B0","topbar.updated":"{time} \u306B\u66F4\u65B0","type.blood_pressure":"\u8840\u5727","type.care_attention":"\u898B\u5B88\u308A\u6CE8\u610F","type.data_gap":"\u30C7\u30FC\u30BF\u6B20\u843D","type.gesture":"\u30B8\u30A7\u30B9\u30C1\u30E3\u30FC","type.heart_rate":"\u5FC3\u62CD\u6570","type.hrv":"\u5FC3\u62CD\u5909\u52D5","type.operating_state":"\u52D5\u4F5C\u72B6\u614B","type.raw_event":"\u30EA\u30F3\u30B0\u30D1\u30B1\u30C3\u30C8","type.record":"\u8A18\u9332","type.reminder":"\u30EA\u30DE\u30A4\u30F3\u30C0\u30FC","type.sleep":"\u7761\u7720","type.sleep_session":"\u7761\u7720\u30BB\u30C3\u30B7\u30E7\u30F3","type.spo2":"\u8840\u4E2D\u9178\u7D20","type.steps":"\u6B69\u6570","type.stress":"\u30B9\u30C8\u30EC\u30B9","type.sus":"SUS \u30A2\u30F3\u30B1\u30FC\u30C8","type.temperature":"\u4F53\u6E29","type.usability_task":"\u30E6\u30FC\u30B6\u30D3\u30EA\u30C6\u30A3\u8AB2\u984C","type.worn_state":"\u88C5\u7740\u72B6\u614B","user.logout":"\u30ED\u30B0\u30A2\u30A6\u30C8","user.signedIn":"\u30ED\u30B0\u30A4\u30F3\u4E2D","users.actions":"\u64CD\u4F5C","users.add":"\u30A2\u30AB\u30A6\u30F3\u30C8\u3092\u8FFD\u52A0","users.colCreated":"\u767B\u9332\u65E5\u6642","users.colEmail":"\u30E1\u30FC\u30EB","users.colKind":"\u30A2\u30AB\u30A6\u30F3\u30C8","users.colLastLogin":"\u6700\u7D42\u30ED\u30B0\u30A4\u30F3","users.colName":"\u6C0F\u540D","users.colRole":"\u5F79\u5272","users.colStatus":"\u72B6\u614B","users.disable":"\u7121\u52B9\u306B\u3059\u308B","users.displayName":"\u8868\u793A\u540D","users.edit":"\u7DE8\u96C6","users.emailBind":"\u7D10\u3065\u3051\u308B Gmail","users.emptyText":"\u5225\u306E\u30A2\u30C9\u30EC\u30B9\u304B\u5F79\u5272\u3067\u691C\u7D22\u3057\u3066\u304F\u3060\u3055\u3044\u3002","users.emptyTitle":"\u767B\u9332\u30E6\u30FC\u30B6\u30FC\u306F\u3044\u307E\u305B\u3093","users.enable":"\u6709\u52B9\u306B\u3059\u308B","users.forbidden":"\u7BA1\u7406\u8005\u306E\u307F","users.generate":"\u751F\u6210","users.kindClient":"\u30A2\u30D7\u30EA","users.kindConsole":"\u7BA1\u7406","users.loading":"\u767B\u9332\u30E6\u30FC\u30B6\u30FC\u3092\u8AAD\u307F\u8FBC\u307F\u4E2D","users.manage":"\u7BA1\u7406","users.network":"\u767B\u9332\u30E6\u30FC\u30B6\u30FC\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093","users.neverLogin":"\u672A\u30ED\u30B0\u30A4\u30F3","users.password":"\u65B0\u3057\u3044\u30D1\u30B9\u30EF\u30FC\u30C9","users.passwordHint":"\u8907\u96D1\u306A\u30D1\u30B9\u30EF\u30FC\u30C9\u3092\u751F\u6210\u3057\u3001\u4FDD\u5B58\u524D\u306B\u7DE8\u96C6\u3067\u304D\u307E\u3059\u3002\u7A7A\u6B04\u306A\u3089\u30D1\u30B9\u30EF\u30FC\u30C9\u306F\u5909\u3048\u307E\u305B\u3093\u3002","users.role":"\u5F79\u5272","users.roleAll":"\u3059\u3079\u3066\u306E\u5F79\u5272","users.save":"\u30A2\u30AB\u30A6\u30F3\u30C8\u3092\u4FDD\u5B58","users.schemaHint":"\u30B5\u30FC\u30D0\u30FC\u304C\u8868\u3092\u4F5C\u6210\u3057\u3066\u3044\u307E\u3059\u3002\u5C11\u3057\u5F85\u3063\u3066\u304B\u3089\u518D\u8A66\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002","users.schemaMissing":"\u30A2\u30AB\u30A6\u30F3\u30C8\u8868\u306E\u6E96\u5099\u304C\u3067\u304D\u3066\u3044\u307E\u305B\u3093","users.search":"Gmail \u30A2\u30C9\u30EC\u30B9","users.searchAction":"\u691C\u7D22","users.searchHint":"\u5168\u90E8\u307E\u305F\u306F\u4E00\u90E8","users.serverError":"\u767B\u9332\u30E6\u30FC\u30B6\u30FC\u3092\u4E00\u89A7\u3067\u304D\u307E\u305B\u3093","users.serverHint":"\u5931\u6557\u306F\u30B5\u30FC\u30D0\u30FC\u30ED\u30B0\u306B\u6B8B\u3057\u3001\u30A2\u30AB\u30A6\u30F3\u30C8\u30C7\u30FC\u30BF\u306F\u8868\u793A\u3057\u307E\u305B\u3093\u3002","users.statusActive":"\u6709\u52B9","users.statusDisabled":"\u505C\u6B62","users.sub":"Gmail \u30A2\u30AB\u30A6\u30F3\u30C8\u3068\u7BA1\u7406\u30B3\u30F3\u30BD\u30FC\u30EB\u306E\u7BA1\u7406\u8005\u3092\u691C\u7D22\u3057\u307E\u3059\u3002","users.unbind":"\u30E1\u30FC\u30EB\u3092\u5916\u3059","users.username":"\u30E6\u30FC\u30B6\u30FC\u540D","value.bp":"\u8840\u5727 {sys}/{dia} mmHg","value.bpPulse":"\u8840\u5727 {sys}/{dia} mmHg \xB7 \u8108\u62CD {pulse}","value.gesture":"\u30B8\u30A7\u30B9\u30C1\u30E3\u30FC \xB7 \u2066{hex}\u2069","value.heart_rate":"\u5FC3\u62CD\u6570 {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v} \u5206","value.notWorn":"\u672A\u88C5\u7740","value.opState":"\u52D5\u4F5C {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"\u30EA\u30DE\u30A4\u30F3\u30C0\u30FC {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"\u8840\u4E2D\u9178\u7D20 {v}%","value.steps":"\u6B69\u6570 {v}","value.stress":"\u30B9\u30C8\u30EC\u30B9 {v}","value.temperature":"\u4F53\u6E29 {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"\u88C5\u7740\u4E2D"},"ko":{"advice.invalid_data":"\uAC12\uC774 \uBD88\uC644\uC804\uD558\uAC70\uB098 \uB098\uC62C \uC218 \uC5C6\uB294 \uAC12\uC785\uB2C8\uB2E4. \uAE30\uAE30\uB97C \uD655\uC778\uD558\uACE0 \uB2E4\uC2DC \uCE21\uC815\uD558\uC138\uC694.","advice.needs_attention":"\uC26C\uC5C8\uB2E4\uAC00 \uB2E4\uC2DC \uCE21\uC815\uD558\uC138\uC694. \uACC4\uC18D \uBC94\uC704\uB97C \uBC97\uC5B4\uB098\uBA74 \uC758\uC0AC\uB098 \uC758\uB8CC\uC9C4\uC5D0\uAC8C \uC54C\uB9AC\uC138\uC694.","advice.no_data":"\uBC1B\uC740 \uAC12\uC774 \uC5C6\uC2B5\uB2C8\uB2E4. \uB2E4\uC2DC \uCE21\uC815\uD558\uC138\uC694.","advice.not_rated":"\uC774 \uCE21\uC815\uAC12\uC5D0\uB294 \uC77C\uBC18 \uC131\uC778 \uBC94\uC704\uB97C \uC801\uC6A9\uD558\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4. \uC5B4\uB5A4 \uBC94\uC704\uAC00 \uB9DE\uB294\uC9C0 \uC758\uC0AC\uC5D0\uAC8C \uD655\uC778\uD558\uC138\uC694.","advice.prompt_assessment":"1\uBD84 \uC26C\uACE0 \uB2E4\uC2DC \uCE21\uC815\uD558\uC138\uC694. \uACB0\uACFC\uAC00 \uAC19\uC73C\uBA74 \uC9C0\uCCB4 \uC5C6\uC774 \uC758\uC0AC\uB098 \uC758\uB8CC\uAE30\uAD00\uC5D0 \uC5F0\uB77D\uD558\uC138\uC694. \uAC00\uC2B4 \uD1B5\uC99D, \uD638\uD761 \uACE4\uB780, \uD798 \uBE60\uC9D0, \uB9D0\uD558\uAE30 \uC5B4\uB824\uC6C0\uC774 \uC788\uAC70\uB098 \uBAB8 \uC0C1\uD0DC\uAC00 \uB9E4\uC6B0 \uB098\uC058\uBA74 \uC9C0\uAE08 \uBC14\uB85C \uC9C0\uC5ED \uC751\uAE09 \uBC88\uD638\uB85C \uC804\uD654\uD558\uC138\uC694.","advice.skin_temperature":"\uBC18\uC9C0\uB294 \uC190\uAC00\uB77D\uC5D0\uC11C \uCE21\uC815\uD569\uB2C8\uB2E4. \uC774 \uAC12\uC740 \uD53C\uBD80 \uC628\uB3C4\uC774\uBA70 \uCCB4\uC628\uC774 \uC544\uB2C8\uBBC0\uB85C \uC801\uC6A9\uB418\uB294 \uBC94\uC704\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4. \uC5F4\uC774 \uC788\uB294\uC9C0\uB294 \uCCB4\uC628\uACC4\uB85C \uD655\uC778\uD558\uC138\uC694.","advice.within_range":"\uD3C9\uC18C\uB300\uB85C \uACC4\uC18D \uCE21\uC815\uD558\uC138\uC694.","app.brand":"\uAC74\uAC15","app.subtitle":"\uB370\uC774\uD130 \uC218\uC9D1 \uAD00\uB9AC \uCF58\uC194","app.title":"\uAC74\uAC15 \uB370\uC774\uD130 \uC218\uC9D1 \uAD00\uB9AC \uCF58\uC194","ble.auto":"\uC774\uC804\uC5D0 \uC5F0\uACB0\uD55C \uAE30\uAE30\uC5D0 \uC790\uB3D9\uC73C\uB85C \uB2E4\uC2DC \uC5F0\uACB0","ble.conflict":"\uCDA9\uB3CC","ble.connect":"\uC13C\uC11C \uC5F0\uACB0","ble.connected":"\uC13C\uC11C\uAC00 \uC5F0\uACB0\uB418\uC5C8\uC2B5\uB2C8\uB2E4. \uCE21\uC815\uAC12\uC740 \uD558\uB098\uC529 \uC5C5\uB85C\uB4DC\uB429\uB2C8\uB2E4.","ble.connecting":"\uBE14\uB8E8\uD22C\uC2A4 \uC120\uD0DD \uCC3D\uC744 \uC5EC\uB294 \uC911\uC785\uB2C8\uB2E4.","ble.disconnect":"\uC5F0\uACB0 \uD574\uC81C","ble.disconnected":"\uC13C\uC11C \uC5F0\uACB0\uC774 \uB04A\uC5B4\uC84C\uC2B5\uB2C8\uB2E4. \uB300\uAE30\uC5F4\uC758 \uCE21\uC815\uAC12\uC740 \uACC4\uC18D \uC5C5\uB85C\uB4DC\uB429\uB2C8\uB2E4.","ble.duplicate":"\uC911\uBCF5","ble.failed":"\uC2E4\uD328","ble.healthBadge":"\uAC74\uAC15 \uAE30\uAE30","ble.knownBadge":"\uC774\uC804\uC5D0 \uC5F0\uACB0\uB428","ble.knownLive":"\uC5F0\uACB0\uB428","ble.knownNone":"\uC774 \uBE0C\uB77C\uC6B0\uC800\uC5D0\uC11C \uC544\uC9C1 \uC5F0\uACB0\uD55C \uAE30\uAE30\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4. \uBA3C\uC800 \\"\uC13C\uC11C \uC5F0\uACB0\\"\uC744 \uD55C \uBC88 \uC0AC\uC6A9\uD558\uC138\uC694.","ble.knownNote":"\uC774\uC804\uC5D0 \uC5F0\uACB0\uD55C \uAC74\uAC15 \uAE30\uAE30\uAC00 \uBA3C\uC800, \uB2E4\uC74C\uC740 \uB2E4\uB978 \uAC74\uAC15 \uAE30\uAE30, \uB098\uBA38\uC9C0 \uAE30\uAE30\uB294 \uB9E8 \uB4A4\uC5D0 \uD45C\uC2DC\uB429\uB2C8\uB2E4. Chrome \uC120\uD0DD \uCC3D \uC5C6\uC774 \uB2E4\uC2DC \uC5F0\uACB0\uB418\uBA70, \uC120\uD0DD \uCC3D\uC758 \uC21C\uC11C\uB294 \uD398\uC774\uC9C0\uC5D0\uC11C \uBC14\uAFC0 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.","ble.knownTitle":"\uC774 \uBE0C\uB77C\uC6B0\uC800\uC5D0\uC11C \uC0AC\uC6A9\uD560 \uC218 \uC788\uB294 \uAE30\uAE30","ble.knownUnsupported":"\uC774 \uBE0C\uB77C\uC6B0\uC800\uB294 \uC774\uC804\uC5D0 \uC5F0\uACB0\uD55C \uAE30\uAE30\uB97C \uD45C\uC2DC\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \\"\uC13C\uC11C \uC5F0\uACB0\\"\uB85C \uAE30\uAE30\uB97C \uC120\uD0DD\uD558\uC138\uC694.","ble.needHttps":"\uBE14\uB8E8\uD22C\uC2A4\uC5D0\uB294 HTTPS \uB610\uB294 localhost\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4.","ble.otherBadge":"\uAE30\uD0C0 \uAE30\uAE30","ble.overflow":"\uBC84\uB9BC","ble.ownerEmpty":"\uC218\uC9D1\uD558\uAE30 \uC804\uC5D0 \uACC4\uC815\uC744 \uCD94\uAC00\uD558\uC138\uC694.","ble.ownerText":"\uC774 \uD608\uC555\uACC4, \uC2EC\uBC15 \uBC34\uB4DC \uB610\uB294 Smart Ring\uC758 \uCE21\uC815\uAC12\uC740 \uC120\uD0DD\uD55C \uACC4\uC815\uC5D0 \uC800\uC7A5\uB429\uB2C8\uB2E4.","ble.ownerTitle":"\uACC4\uC815 \uC120\uD0DD","ble.queued":"\uB300\uAE30","ble.reconnect":"\uC5F0\uACB0","ble.reconnecting":"\uC13C\uC11C\uC5D0 \uB2E4\uC2DC \uC5F0\uACB0\uD558\uB294 \uC911\u2026","ble.stored":"\uC800\uC7A5","ble.sub":"\uC774 \uCEF4\uD4E8\uD130\uC758 \uBE14\uB8E8\uD22C\uC2A4\uB85C \uD608\uC555\uACC4, \uC2EC\uBC15 \uBC34\uB4DC, Smart Ring\uC744 \uC77D\uACE0, \uD734\uB300\uD3F0\uACFC \uAC19\uC740 \uC774\uBCA4\uD2B8 \uACC4\uC57D\uC73C\uB85C \uC62C\uB9BD\uB2C8\uB2E4.","ble.syncFailed":"\uC218\uC9D1\uAE30\uB97C \uB4F1\uB85D\uD558\uAC70\uB098 \uCE21\uC815\uAC12 \uD574\uC2DC\uB97C \uACC4\uC0B0\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.","ble.unnamed":"\uC774\uB984 \uC5C6\uB294 \uAE30\uAE30","ble.unsupported":"\uC774 \uBE0C\uB77C\uC6B0\uC800\uC5D0\uB294 Web Bluetooth\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4. \uCEF4\uD4E8\uD130\uC5D0\uC11C Chrome \uB610\uB294 Edge\uB97C \uC0AC\uC6A9\uD558\uC138\uC694.","ble.waiting":"\uC5F0\uACB0\uB41C \uC13C\uC11C\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4.","chart.aria":"\uCD94\uC774 \uCC28\uD2B8","chart.empty":"\uC544\uC9C1 \uB370\uC774\uD130\uAC00 \uCDA9\uBD84\uD558\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.","chart.metric":"\uC9C0\uD45C","chart.needTwo":"\uCD94\uC774\uB97C \uADF8\uB9AC\uB824\uBA74 \uCD5C\uC18C \uB450 \uAC1C\uC758 \uC9C0\uC810\uC774 \uD544\uC694\uD569\uB2C8\uB2E4.","chart.noPoints":"\uC774 \uAE30\uAC04\uC5D0\uB294 \uC544\uC9C1 {label} \uC9C0\uC810\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","chart.points":"{label} \xB7 {n, plural, other{#\uAC1C \uC9C0\uC810}} \xB7 \uC11C\uBC84 \uC218\uC2E0 \uC2DC\uAC01(\uC0C1\uD558\uC774)","chart.sub":"\uC11C\uBC84 \uC218\uC2E0 \uC2DC\uAC04 \uAE30\uC900","chart.title":"\uCD94\uC774","col.account":"\uACC4\uC815","col.collector":"\uC218\uC9D1 \uAE30\uAE30","col.conflicts":"\uCDA9\uB3CC","col.content":"\uB0B4\uC6A9","col.device":"\uAE30\uAE30","col.duplicates":"\uC911\uBCF5 \uD655\uC778","col.events":"\uC774\uBCA4\uD2B8","col.keptHash":"\uBCF4\uC874\uB41C \uD574\uC2DC","col.lastReport":"\uCD5C\uADFC \uBCF4\uACE0","col.lateHash":"\uB098\uC911 \uD574\uC2DC","col.name":"\uC774\uB984","col.opState":"\uC791\uB3D9 \uC0C1\uD0DC","col.sensor":"\uC13C\uC11C","col.status":"\uC0C1\uD0DC","col.time":"\uC2DC\uAC04","collectors.all":"\uBAA8\uB4E0 \uAE30\uAE30","collectors.sub":"15\uBD84 \uB3D9\uC548 \uC0C8 \uC218\uC2E0\uC774 \uC5C6\uC73C\uBA74 \uB3D9\uAE30\uD654 \uC9C0\uC5F0\uC73C\uB85C \uD45C\uC2DC\uD569\uB2C8\uB2E4","collectors.title":"\uC218\uC9D1 \uAE30\uAE30 \uC0C1\uD0DC","common.close":"\uB2EB\uAE30","common.loading":"\uBD88\uB7EC\uC624\uB294 \uC911","common.wait":"\uC7A0\uC2DC\uB9CC \uAE30\uB2E4\uB824 \uC8FC\uC138\uC694.","device.counts":"\uC774\uBCA4\uD2B8 {events} \xB7 \uCDA9\uB3CC {conflicts} \xB7 \uC911\uBCF5 {duplicates}","device.lastReport":"\uCD5C\uADFC \uBCF4\uACE0 {when}","device.noReceipt":"\uC544\uC9C1 \uC218\uC2E0 \uAE30\uB85D \uC5C6\uC74C","device.noSensor":"\uC13C\uC11C \uC5C6\uC74C","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"\uC571\uC744 \uC5F4\uBA74 \uD734\uB300\uD3F0\uC774 \uC790\uB3D9\uC73C\uB85C \uB4F1\uB85D\uB429\uB2C8\uB2E4.","devices.emptyTable":"\uB4F1\uB85D\uD55C \uAE30\uAE30\uB294 \uC774 \uD45C\uC5D0 \uD45C\uC2DC\uB429\uB2C8\uB2E4.","devices.emptyTitle":"\uC544\uC9C1 \uC218\uC9D1 \uAE30\uAE30\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4","devices.sub":"\uD734\uB300\uD3F0 \uC571\uC774 \uC790\uB3D9\uC73C\uB85C \uB4F1\uB85D\uD569\uB2C8\uB2E4. \uAD00\uB9AC\uC790\uB294 \uC124\uC815\uC5D0\uC11C \uCD94\uAC00\uD560 \uC218\uB3C4 \uC788\uC2B5\uB2C8\uB2E4.","doctors.all":"\uC804\uCCB4","doctors.approve":"\uC2B9\uC778","doctors.approved":"\uC2B9\uC778","doctors.credential":"\uBA74\uD5C8","doctors.download":"\uD30C\uC77C \uC5F4\uAE30","doctors.email":"Gmail \uC8FC\uC18C","doctors.emailHint":"\uC804\uCCB4 \uB610\uB294 \uC77C\uBD80 \uC8FC\uC18C","doctors.emptyText":"\uB2E4\uB978 \uC0C1\uD0DC\uB098 \uC8FC\uC18C\uB85C \uAC80\uC0C9\uD558\uC138\uC694.","doctors.emptyTitle":"\uC758\uC0AC\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4","doctors.hospital":"\uC758\uB8CC\uAE30\uAD00","doctors.license":"\uBA74\uD5C8 \uBC88\uD638","doctors.loading":"\uC758\uC0AC\uB97C \uBD88\uB7EC\uC624\uB294 \uC911","doctors.network":"\uC758\uC0AC\uB97C \uBD88\uB7EC\uC62C \uC218 \uC5C6\uC2B5\uB2C8\uB2E4","doctors.note":"\uC2EC\uC0AC \uBA54\uBAA8","doctors.pending":"\uC2EC\uC0AC \uC911","doctors.reject":"\uAC70\uC808","doctors.rejected":"\uAC70\uC808","doctors.schemaHint":"\uC11C\uBC84\uAC00 \uD45C\uB97C \uB9CC\uB4DC\uB294 \uC911\uC785\uB2C8\uB2E4. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD558\uC138\uC694.","doctors.schemaMissing":"\uC758\uC0AC \uD45C\uAC00 \uC544\uC9C1 \uC900\uBE44\uB418\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4","doctors.serverError":"\uC758\uC0AC\uB97C \uB098\uC5F4\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4","doctors.serverHint":"\uC2E4\uD328\uB294 \uC11C\uBC84 \uB85C\uADF8\uC5D0 \uB0A8\uC558\uC2B5\uB2C8\uB2E4.","doctors.specialty":"\uC9C4\uB8CC\uACFC","doctors.status":"\uC0C1\uD0DC","doctors.sub":"\uC2B9\uC778\uB41C \uB4A4\uC5D0\uB9CC \uCC98\uBC29\uD560 \uC218 \uC788\uC2B5\uB2C8\uB2E4.","doctors.unverified":"\uBBF8\uC81C\uCD9C","doctors.view":"\uBA74\uD5C8 \uBCF4\uAE30","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"\uAD00\uB9AC\uC790 \uAD8C\uD55C\uC774 \uD544\uC694\uD569\uB2C8\uB2E4","err.badRequest":"\uC694\uCCAD\uC774 \uC62C\uBC14\uB974\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4","err.busy":"\uC11C\uBC84\uAC00 \uBC14\uC069\uB2C8\uB2E4. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694.","err.conflict":"\uAE30\uC874 \uAE30\uB85D\uACFC \uCDA9\uB3CC\uD569\uB2C8\uB2E4","err.deviceNotFound":"\uD574\uB2F9 \uC218\uC9D1 \uAE30\uAE30\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4","err.forbidden":"\uC774 \uC791\uC5C5\uC744 \uD560 \uAD8C\uD55C\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","err.generic":"\uC791\uC5C5\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4({status})","err.gmailRequired":"\uC5F0\uACB0\uB41C \uC774\uBA54\uC77C\uC740 Gmail \uC8FC\uC18C\uC5EC\uC57C \uD569\uB2C8\uB2E4","err.invalidCredentials":"\uC0AC\uC6A9\uC790 \uC774\uB984 \uB610\uB294 \uBE44\uBC00\uBC88\uD638\uAC00 \uC798\uBABB\uB418\uC5C8\uC2B5\uB2C8\uB2E4","err.network":"\uC11C\uBC84\uC5D0 \uC5F0\uACB0\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4","err.notFound":"\uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4","err.profileInvalid":"\uB098\uC774\uB294 0\uC5D0\uC11C 130 \uC0AC\uC774\uC758 \uC815\uC218\uC5EC\uC57C \uD569\uB2C8\uB2E4","err.relogin":"\uB2E4\uC2DC \uB85C\uADF8\uC778\uD574 \uC8FC\uC138\uC694","err.saveDevice":"\uC218\uC9D1 \uAE30\uAE30\uB97C \uC800\uC7A5\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4","err.server":"\uC11C\uBC84 \uC624\uB958\uC785\uB2C8\uB2E4. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574 \uC8FC\uC138\uC694.","err.tooLarge":"\uC694\uCCAD\uC774 \uB108\uBB34 \uD07D\uB2C8\uB2E4","export.csv":"\uC774\uBCA4\uD2B8 CSV","export.csvHint":"\uC218\uC2E0 \uC2DC\uAC04, \uAE30\uAE30 \uBC0F \uAC12","export.failed":"\uB0B4\uBCF4\uB0B4\uAE30 \uC2E4\uD328","export.json":"\uC774\uBCA4\uD2B8 JSON","export.jsonHint":"\uC6D0\uBCF8 \uC218\uC2E0 \uB85C\uADF8","export.note":"\uB0B4\uBCF4\uB0B4\uAE30\uB294 \uC11C\uBC84\uC758 \uC6D0\uBCF8 \uC218\uC2E0 \uAE30\uB85D\uACFC \uC694\uC57D\uC785\uB2C8\uB2E4. \uAE30\uC900 \uB370\uC774\uD130\uAC00 \uC5C6\uC73C\uBA74 RQ \uBE44\uC728\uC740 not_evaluable\uC774\uBA70 \uB17C\uBB38 \uACB0\uACFC\uB85C \uBCF4\uACE0\uD574\uC11C\uB294 \uC548 \uB429\uB2C8\uB2E4.","export.recon":"\uB300\uC870 JSON","export.reconHint":"\uC800\uC7A5, \uC911\uBCF5, \uCDA9\uB3CC \uAC1C\uC218","export.rq1":"RQ1 JSON","export.rq1Hint":"\uC54C\uB9BC \uD655\uC778 \uBC0F \uC804\uB2EC","export.rq2":"RQ2 JSON","export.rq2Hint":"\uAE30\uC900 \uB370\uC774\uD130 \uD63C\uB3D9 \uD589\uB82C","export.rq3":"RQ3 JSON","export.rq3Hint":"\uC5C5\uB85C\uB4DC \uC218\uC2E0 \uAE30\uB85D","export.rq4":"RQ4 JSON","export.rq4Hint":"\uACFC\uC81C \uBC0F SUS","filter.account":"\uACC4\uC815","filter.allAccounts":"\uBAA8\uB4E0 \uACC4\uC815","filter.allDevices":"\uBAA8\uB4E0 \uAE30\uAE30","filter.allTypes":"\uBAA8\uB4E0 \uC720\uD615","filter.device":"\uAE30\uAE30","filter.time":"\uAE30\uAC04","filter.type":"\uC720\uD615","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"\uD608\uC555\uACC4","kind.collector":"\uC218\uC9D1 \uAE30\uAE30","kind.heart_rate":"\uC2EC\uBC15 \uBCA8\uD2B8","kind.ring":"\uB9C1","kpi.conflictsHint":"\uCCAB \uC218\uC2E0 \uBCF4\uC874","kpi.devices":"\uAE30\uAE30 \uC218","kpi.devicesHint":"\uB4F1\uB85D\uB41C \uC218\uC9D1 \uAE30\uAE30","kpi.duplicatesHint":"\uAC19\uC740 \uD574\uC2DC \uC7AC\uC5C5\uB85C\uB4DC","kpi.events":"\uCD1D \uC774\uBCA4\uD2B8","kpi.eventsHint":"\uBAA8\uB450 \uC800\uC7A5\uB428","kpi.none":"\uC5C6\uC74C","kpi.today":"\uC624\uB298 \uC774\uBCA4\uD2B8","kpi.todayHint":"\uC0C1\uD558\uC774 \uC2DC\uAC04 \xB7 \uCD5C\uADFC 100\uAC74 \uC774\uB0B4","lang.label":"\uC5B8\uC5B4","lang.name":"\uD55C\uAD6D\uC5B4","lang.system":"\uC2DC\uC2A4\uD15C \uC5B8\uC5B4","login.clientHint":"\uD658\uC790, \uC758\uC0AC, \uB3CC\uBD04 \uC81C\uACF5\uC790\uB294 \uC571\uC5D0\uC11C Gmail\uB85C \uB85C\uADF8\uC778\uD569\uB2C8\uB2E4. \uC774 \uD398\uC774\uC9C0\uB294 \uB370\uC774\uD130 \uCF58\uC194\uBFD0\uC785\uB2C8\uB2E4.","login.download":"Android \uC571 \uB2E4\uC6B4\uB85C\uB4DC","login.downloadHint":"\uD734\uB300\uD3F0\uC5D0 \uC9C1\uC811 \uC571\uC744 \uC124\uCE58\uD560 \uC218 \uC788\uC2B5\uB2C8\uB2E4. \uC774 \uD328\uD0A4\uC9C0\uB294 64\uBE44\uD2B8 Android \uD734\uB300\uD3F0\uC6A9\uC785\uB2C8\uB2E4.","login.failed":"\uB85C\uADF8\uC778\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4","login.foot":"\uC774 \uCF58\uC194\uC740 \uC11C\uBC84\uAC00 \uBC1B\uC740 \uC0AC\uBCF8\uB9CC \uBCF4\uC5EC \uC90D\uB2C8\uB2E4. \uCD5C\uADFC 100\uAC74\uC740 \uB204\uB77D \uBCF4\uACE0\uC11C\uAC00 \uC544\uB2C8\uBA70 \uB17C\uBB38 \uACB0\uACFC\uB85C \uC0AC\uC6A9\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.","login.hidePassword":"\uC228\uAE30\uAE30","login.password":"\uBE44\uBC00\uBC88\uD638","login.role":"\uBCF4\uD638\uC790 / \uAD00\uB9AC\uC790 \uB85C\uADF8\uC778","login.showPassword":"\uD45C\uC2DC","login.submit":"\uB85C\uADF8\uC778","login.username":"\uC0AC\uC6A9\uC790 \uC774\uB984","nav.collect":"\uBE14\uB8E8\uD22C\uC2A4 \uC218\uC9D1","nav.devices":"\uC218\uC9D1 \uAE30\uAE30","nav.doctors":"\uC758\uC0AC \uC790\uACA9 \uC2EC\uC0AC","nav.exports":"\uB370\uC774\uD130 \uB0B4\uBCF4\uB0B4\uAE30","nav.overview":"\uAC1C\uC694","nav.reconcile":"\uB300\uC870 \uBC0F \uCDA9\uB3CC","nav.records":"\uB370\uC774\uD130 \uAE30\uB85D","nav.research":"\uC5F0\uAD6C \uC9C0\uD45C","nav.settings":"\uC124\uC815","nav.users":"\uB4F1\uB85D \uC0AC\uC6A9\uC790","op.AUTH_FAILURE":"\uC778\uC99D \uC2E4\uD328","op.BLE_DISCONNECTED":"\uBE14\uB8E8\uD22C\uC2A4 \uC5F0\uACB0 \uB04A\uAE40","op.CLOCK_DEGRADED":"\uC2DC\uACC4 \uC774\uC0C1","op.NETWORK_DEGRADED":"\uB124\uD2B8\uC6CC\uD06C \uC800\uD558","op.NOMINAL":"\uC815\uC0C1","pager.label":"{page} / {pages}\uD398\uC774\uC9C0 \xB7 {total, plural, other{#\uAC74}}","pager.next":"\uB2E4\uC74C","pager.none":"\uC77C\uCE58\uD558\uB294 \uAE30\uB85D\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","pager.prev":"\uC774\uC804","pair.copied":"\uBCF5\uC0AC\uB428","pair.copy":"\uBCF5\uC0AC","pair.dialogTitle":"\uD398\uC5B4\uB9C1 \uCF54\uB4DC","pair.generate":"\uD398\uC5B4\uB9C1 \uCF54\uB4DC \uC0DD\uC131","pair.note":"\uC218\uC9D1 \uAE30\uAE30 {device} \xB7 10\uBD84 \uB3D9\uC548 \uC720\uD6A8 \xB7 1\uD68C\uC6A9","pair.sub":"10\uBD84 \uB3D9\uC548 \uC720\uD6A8\uD558\uBA70 \uD55C \uBC88 \uC0AC\uC6A9\uD558\uBA74 \uB9CC\uB8CC\uB429\uB2C8\uB2E4.","pair.title":"6\uC790\uB9AC \uD398\uC5B4\uB9C1 \uCF54\uB4DC","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24\uC2DC\uAC04","range.30d":"30\uC77C","range.7d":"7\uC77C","range.all":"\uC804\uCCB4","range.allTime":"\uC804\uCCB4 \uAE30\uAC04","reading.notDiagnosis":"\uD55C \uBC88\uC758 \uCE21\uC815\uAC12\uC740 \uC9C4\uB2E8\uC774 \uC544\uB2D9\uB2C8\uB2E4. \uC774 \uBC94\uC704\uB294 \uC77C\uBC18\uC801\uC778 \uAC83\uC774\uBA70 \uAC1C\uC778 \uBAA9\uD45C\uAC00 \uC544\uB2D9\uB2C8\uB2E4.","reading.range":"\uC77C\uBC18 \uC131\uC778 \uCC38\uACE0 \uBC94\uC704: {range}","reading.ruleSet":"\uADDC\uCE59 {version}. \uC758\uD559\uC801 \uAC80\uC99D \uB300\uAE30 \uC911\uC785\uB2C8\uB2E4.","reason.missingItem":"\uBE60\uC9C4 \uBB38\uD56D\uC774 \uC788\uC2B5\uB2C8\uB2E4","reason.noAttempts":"\uC218\uC2E0 \uC2DC\uB3C4\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4","reason.noFired":"\uAE30\uAE30 \uAE30\uB85D\uC5D0 \uBC1C\uC0DD\uD55C \uC54C\uB9BC\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","reason.noNegative":"\uB9E4\uCE6D\uB41C \uC74C\uC131 \uAE30\uC900 \uB370\uC774\uD130 \uD589\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","reason.noObserver":"\uAD00\uCC30\uC790\uAC00 \uD45C\uC2DC\uD55C \uC720\uD6A8 \uC54C\uB9BC\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","reason.noPositive":"\uB9E4\uCE6D\uB41C \uC591\uC131 \uAE30\uC900 \uB370\uC774\uD130 \uD589\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","reason.outOfRange":"1\u20135 \uBC94\uC704\uB97C \uBC97\uC5B4\uB09C \uBB38\uD56D\uC774 \uC788\uC2B5\uB2C8\uB2E4","recon.emptyText":"\uB0B4\uC6A9\uC774 \uAC19\uC740 \uC7AC\uC5C5\uB85C\uB4DC\uB294 \uC5EC\uAE30\uC5D0 \uB098\uD0C0\uB098\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.","recon.emptyTitle":"\uCDA9\uB3CC \uC5C6\uC74C","recon.hint":"\uC11C\uBC84 \uC218\uC2E0 \uAE30\uB85D\uC774\uBA70 \uC190\uC2E4 \uCD94\uC815\uCE58\uAC00 \uC544\uB2D9\uB2C8\uB2E4","recon.records":"\uCDA9\uB3CC \uAE30\uB85D","recon.sub":"\uAC19\uC740 event_id\uAC00 \uB2E4\uB978 payload_hash\uB85C \uB3C4\uCC29\uD558\uBA74 \uCCAB \uC218\uC2E0\uC744 \uBCF4\uC874\uD569\uB2C8\uB2E4.","records.emptyText":"\uB2E4\uB978 \uC720\uD615, \uAE30\uAE30 \uB610\uB294 \uAE30\uAC04\uC744 \uC120\uD0DD\uD574 \uBCF4\uC138\uC694.","records.emptyTitle":"\uAE30\uB85D \uC5C6\uC74C","records.note":"\uCD5C\uADFC 100\uAC74\uC758 \uC218\uC2E0 \uAE30\uB85D\uC785\uB2C8\uB2E4. \uD589\uC744 \uD074\uB9AD\uD558\uBA74 \uC6D0\uBCF8 JSON\uC744 \uBCFC \uC218 \uC788\uC2B5\uB2C8\uB2E4.","records.summary":"\uD56D\uBAA9\uBCC4 \uCD5C\uADFC \uCE21\uC815","role.admin":"\uAD00\uB9AC\uC790","role.caregiver":"\uBCF4\uD638\uC790","role.doctor":"\uC758\uC0AC","role.patient":"\uD658\uC790","role.user":"\uC0AC\uC6A9\uC790","rq.ack_rate":"\uD655\uC778\uC728","rq.computed":"\uACC4\uC0B0\uB428","rq.delivery_rate":"\uAD00\uCC30\uC790 \uC804\uB2EC\uB960","rq.duplicate_attempt_rate":"\uC911\uBCF5 \uC2DC\uB3C4\uC728","rq.fraction":"{num} / {den}","rq.integrity":"\uC2E4\uC81C \uAE30\uB85D\uC774 \uC5C6\uC73C\uBA74 \uBAA8\uB4E0 \uBE44\uC728\uC740 not_evaluable\uB85C \uC720\uC9C0\uB429\uB2C8\uB2E4. \uCF58\uC194\uC740 \uACB0\uACFC\uB97C \uB9CC\uB4E4\uC5B4 \uB0B4\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.","rq.loadingText":"RQ1\uBD80\uD130 RQ4\uAE4C\uC9C0\uB294 \uB0B4\uBCF4\uB0B4\uAE30 \uC5D4\uB4DC\uD3EC\uC778\uD2B8\uC5D0\uC11C \uAC00\uC838\uC635\uB2C8\uB2E4.","rq.loadingTitle":"\uC5F0\uAD6C \uC9C0\uD45C\uB97C \uBD88\uB7EC\uC624\uB294 \uC911","rq.miss_rate":"\uB204\uB77D\uB960","rq.notEvaluable":"\uC544\uC9C1 \uD3C9\uAC00\uD560 \uC218 \uC5C6\uC74C","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"\uAE30\uAE30 \uAE30\uB85D \uBE44\uC728\uC740 \uC54C\uB9BC \uC774\uBCA4\uD2B8\uB9CC \uC0AC\uC6A9\uD569\uB2C8\uB2E4. \uB3C5\uB9BD \uAD00\uCC30 \uAE30\uB85D\uC5D0 \uC720\uD6A8\uD55C \uD589\uC774 \uC0DD\uAE30\uAE30 \uC804\uAE4C\uC9C0 \uAD00\uCC30\uC790 \uC804\uB2EC\uB960\uC740 not_evaluable\uB85C \uC720\uC9C0\uB429\uB2C8\uB2E4. \uBE48 \uCD9C\uB825\uC740 \uCE21\uC815\uB41C 0\uC774 \uC544\uB2D9\uB2C8\uB2E4.","rq.note2":"\uAE30\uAE30 \uC774\uBCA4\uD2B8\uC640 device_id \uBC0F match_key\uAC00 \uAC19\uC740 \uAE30\uC900 \uB370\uC774\uD130 \uD589\uB9CC \uD63C\uB3D9 \uD589\uB82C\uC5D0 \uB4E4\uC5B4\uAC11\uB2C8\uB2E4. \uB9E4\uCE6D\uB418\uC9C0 \uC54A\uC740 \uD589\uC740 \uC624\uB958\uB85C \uCC98\uB9AC\uD558\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.","rq.note3":"\uAC1C\uC218\uB294 \uC11C\uBC84\uC758 \uC218\uC2E0 \uC2DC\uB3C4\uC785\uB2C8\uB2E4. \uD734\uB300\uD3F0\uC744 \uB5A0\uB098\uC9C0 \uC54A\uC740 \uB300\uAE30 \uC774\uBCA4\uD2B8\uB294 \uC5EC\uAE30 \uBCF4\uC774\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4. \uB370\uC774\uD130 \uC190\uC2E4 \uCD94\uC815\uCE58\uAC00 \uC544\uB2D9\uB2C8\uB2E4.","rq.note4":"SUS\uB294 q1\uBD80\uD130 q10\uAE4C\uC9C0 \uBAA8\uB450 \uC788\uC744 \uB54C\uB9CC \uCC44\uC810\uD569\uB2C8\uB2E4. \uD55C \uBB38\uD56D\uC774\uB77C\uB3C4 \uBE60\uC9C0\uBA74 \uCD1D\uC810\uC744 \uB0B4\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4. \uACFC\uC81C \uAC1C\uC218\uB294 \uAE30\uB85D\uB41C \uCC98\uB9AC \uACB0\uACFC\uC774\uBA70 \uC644\uB8CC\uB41C \uC724\uB9AC \uC5F0\uAD6C\uAC00 \uC544\uB2D9\uB2C8\uB2E4.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"\uC7AC\uD604\uC728","rq.rq1":"RQ1 \uC54C\uB9BC","rq.rq2":"RQ2 \uAE30\uC900 \uB370\uC774\uD130","rq.rq3":"RQ3 \uC218\uC2E0 \uAE30\uB85D","rq.rq4":"RQ4 \uC0AC\uC6A9\uC131","rq.specificity":"\uD2B9\uC774\uB3C4","rq.stored":"\uC800\uC7A5\uB428","rq.summary":"\uC694\uC57D","rq.sus":"SUS {status}","rq.unmatched":"\uB9E4\uCE6D\uB418\uC9C0 \uC54A\uC740 \uAE30\uC900 \uB370\uC774\uD130(\uC624\uB958\uB85C \uC138\uC9C0 \uC54A\uC74C)","series.blood_pressure":"\uC218\uCD95\uAE30 \uD608\uC555","series.heart_rate":"\uC2EC\uBC15\uC218","series.hrv":"\uC2EC\uBC15 \uBCC0\uC774\uB3C4","series.spo2":"\uD608\uC911 \uC0B0\uC18C","series.steps":"\uAC78\uC74C \uC218","series.stress":"\uC2A4\uD2B8\uB808\uC2A4","series.temperature":"\uCCB4\uC628","settings.deviceId":"\uC218\uC9D1 \uAE30\uAE30 ID","settings.googleAndroid":"Android \uD074\uB77C\uC774\uC5B8\uD2B8 ID","settings.googleEnabled":"Google \uB85C\uADF8\uC778 \uC2A4\uC704\uCE58","settings.googleIos":"iOS \uD074\uB77C\uC774\uC5B8\uD2B8 ID","settings.googleOff":"\uAEBC\uC9D0","settings.googleOn":"\uCF1C\uC9D0","settings.googleRedirect":"\uB9AC\uB514\uB809\uC158 URI","settings.googleSave":"Google \uB85C\uADF8\uC778 \uC800\uC7A5","settings.googleSaved":"Google \uB85C\uADF8\uC778\uC744 \uC800\uC7A5\uD588\uC2B5\uB2C8\uB2E4","settings.googleSecret":"\uD074\uB77C\uC774\uC5B8\uD2B8 \uBE44\uBC00","settings.googleSecretHint":"\uBE44\uC6CC \uB450\uBA74 \uC800\uC7A5\uB41C \uBE44\uBC00\uC744 \uC720\uC9C0\uD569\uB2C8\uB2E4.","settings.googleSecretMissing":"\uC800\uC7A5\uB41C \uBE44\uBC00\uC774 \uC5C6\uC2B5\uB2C8\uB2E4","settings.googleSecretSet":"\uBE44\uBC00\uC774 \uC800\uC7A5\uB418\uC5B4 \uC788\uC2B5\uB2C8\uB2E4","settings.googleSub":"\uD074\uB77C\uC774\uC5B8\uD2B8 ID\uB294 \uC571\uC774 \uC77D\uC744 \uC218 \uC788\uC2B5\uB2C8\uB2E4. \uD074\uB77C\uC774\uC5B8\uD2B8 \uBE44\uBC00\uC740 \uC11C\uBC84\uC5D0\uB9CC \uC800\uC7A5\uB418\uBA70 \uC804\uBB38\uC740 \uBC18\uD658\uD558\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.","settings.googleTitle":"Google \uB85C\uADF8\uC778","settings.googleWeb":"\uC6F9 \uD074\uB77C\uC774\uC5B8\uD2B8 ID","settings.lockText":"\uBCF4\uD638\uC790\uB294 \uB370\uC774\uD130\uB97C \uBCFC \uC218 \uC788\uC2B5\uB2C8\uB2E4. \uAE30\uAE30 \uB4F1\uB85D\uACFC \uD398\uC5B4\uB9C1 \uCF54\uB4DC\uB294 \uAD00\uB9AC\uC790\uB9CC \uC0AC\uC6A9\uD560 \uC218 \uC788\uC2B5\uB2C8\uB2E4.","settings.lockTitle":"\uAD00\uB9AC\uC790 \uD544\uC694","settings.register":"\uB4F1\uB85D","settings.registerSub":"\uC790\uB3D9\uC73C\uB85C \uB4F1\uB85D\uB418\uC9C0 \uC54A\uC740 \uD734\uB300\uD3F0\uC6A9\uC785\uB2C8\uB2E4.","settings.registerTitle":"\uC218\uC9D1 \uAE30\uAE30 \uB4F1\uB85D","side.note":"\uCD5C\uADFC 100\uAC74\uC740 \uAC00\uC2DC\uC131\uC6A9 \uBCF4\uAE30\uC774\uBA70 \uB204\uB77D \uBCF4\uACE0\uC11C\uAC00 \uC544\uB2C8\uACE0 \uB17C\uBB38 \uACB0\uACFC\uB85C \uC0AC\uC6A9\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.","status.invalid_data":"\uC798\uBABB\uB41C \uB370\uC774\uD130","status.needs_attention":"\uC8FC\uC758 \uD544\uC694","status.no_data":"\uB370\uC774\uD130 \uC5C6\uC74C","status.none":"\uBCF4\uACE0 \uC5C6\uC74C","status.not_rated":"\uD3C9\uAC00 \uC548 \uD568","status.online":"\uC628\uB77C\uC778","status.out_of_date":"24\uC2DC\uAC04 \uC9C0\uB0A8","status.prompt_assessment":"\uBE60\uB978 \uD3C9\uAC00 \uD544\uC694","status.stale":"\uB3D9\uAE30\uD654 \uC9C0\uC5F0","status.within_range":"\uCC38\uACE0 \uBC94\uC704 \uC774\uB0B4","task.abandoned":"\uD3EC\uAE30","task.assisted":"\uB3C4\uC6C0 \uBC1B\uC544 \uC644\uB8CC","task.not_started":"\uC2DC\uC791 \uC548 \uD568","task.unassisted":"\uB3C4\uC6C0 \uC5C6\uC774 \uC644\uB8CC","time.noReport":"\uC544\uC9C1 \uBCF4\uACE0 \uC5C6\uC74C","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"\uC2DC\uAC04 \uC54C \uC218 \uC5C6\uC74C","title.doctors":"\uC758\uC0AC \uC790\uACA9 \uC2EC\uC0AC","title.research":"\uC5F0\uAD6C \uC9C0\uD45C RQ1\u2013RQ4","title.users":"\uB4F1\uB85D \uC0AC\uC6A9\uC790","topbar.menu":"\uD0D0\uC0C9 \uC5F4\uAE30","topbar.never":"\uC544\uC9C1 \uC0C8\uB85C \uACE0\uCE58\uC9C0 \uC54A\uC74C","topbar.refresh":"\uC0C8\uB85C \uACE0\uCE68","topbar.updated":"{time} \uC5C5\uB370\uC774\uD2B8","type.blood_pressure":"\uD608\uC555","type.care_attention":"\uB3CC\uBD04 \uC8FC\uC758","type.data_gap":"\uB370\uC774\uD130 \uACF5\uBC31","type.gesture":"\uC81C\uC2A4\uCC98","type.heart_rate":"\uC2EC\uBC15\uC218","type.hrv":"\uC2EC\uBC15 \uBCC0\uC774\uB3C4","type.operating_state":"\uC791\uB3D9 \uC0C1\uD0DC","type.raw_event":"\uB9C1 \uD328\uD0B7","type.record":"\uAE30\uB85D","type.reminder":"\uC54C\uB9BC","type.sleep":"\uC218\uBA74","type.sleep_session":"\uC218\uBA74 \uC138\uC158","type.spo2":"\uD608\uC911 \uC0B0\uC18C","type.steps":"\uAC78\uC74C \uC218","type.stress":"\uC2A4\uD2B8\uB808\uC2A4","type.sus":"SUS \uC124\uBB38","type.temperature":"\uCCB4\uC628","type.usability_task":"\uC0AC\uC6A9\uC131 \uACFC\uC81C","type.worn_state":"\uCC29\uC6A9 \uC0C1\uD0DC","user.logout":"\uB85C\uADF8\uC544\uC6C3","user.signedIn":"\uB85C\uADF8\uC778\uB428","users.actions":"\uC791\uC5C5","users.add":"\uACC4\uC815 \uCD94\uAC00","users.colCreated":"\uB4F1\uB85D \uC2DC\uAC01","users.colEmail":"\uC774\uBA54\uC77C","users.colKind":"\uACC4\uC815","users.colLastLogin":"\uCD5C\uADFC \uB85C\uADF8\uC778","users.colName":"\uC774\uB984","users.colRole":"\uC5ED\uD560","users.colStatus":"\uC0C1\uD0DC","users.disable":"\uC911\uC9C0","users.displayName":"\uD45C\uC2DC \uC774\uB984","users.edit":"\uD3B8\uC9D1","users.emailBind":"\uC5F0\uACB0\uD55C Gmail","users.emptyText":"\uB2E4\uB978 \uC8FC\uC18C\uB098 \uC5ED\uD560\uB85C \uAC80\uC0C9\uD558\uC138\uC694.","users.emptyTitle":"\uB4F1\uB85D \uC0AC\uC6A9\uC790\uAC00 \uC5C6\uC2B5\uB2C8\uB2E4","users.enable":"\uC0AC\uC6A9","users.forbidden":"\uAD00\uB9AC\uC790\uB9CC \uBCFC \uC218 \uC788\uC2B5\uB2C8\uB2E4","users.generate":"\uC0DD\uC131","users.kindClient":"\uC571","users.kindConsole":"\uCF58\uC194","users.loading":"\uB4F1\uB85D \uC0AC\uC6A9\uC790\uB97C \uBD88\uB7EC\uC624\uB294 \uC911","users.manage":"\uAD00\uB9AC","users.network":"\uB4F1\uB85D \uC0AC\uC6A9\uC790\uB97C \uBD88\uB7EC\uC624\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4","users.neverLogin":"\uB85C\uADF8\uC778 \uC5C6\uC74C","users.password":"\uC0C8 \uBE44\uBC00\uBC88\uD638","users.passwordHint":"\uBCF5\uC7A1\uD55C \uBE44\uBC00\uBC88\uD638\uB97C \uB9CC\uB4E0 \uB4A4 \uC800\uC7A5 \uC804\uC5D0 \uACE0\uCE60 \uC218 \uC788\uC2B5\uB2C8\uB2E4. \uBE44\uC6B0\uBA74 \uBE44\uBC00\uBC88\uD638\uB294 \uADF8\uB300\uB85C\uC785\uB2C8\uB2E4.","users.role":"\uC5ED\uD560","users.roleAll":"\uBAA8\uB4E0 \uC5ED\uD560","users.save":"\uACC4\uC815 \uC800\uC7A5","users.schemaHint":"\uC11C\uBC84\uAC00 \uD45C\uB97C \uB9CC\uB4DC\uB294 \uC911\uC785\uB2C8\uB2E4. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD558\uC138\uC694.","users.schemaMissing":"\uACC4\uC815 \uD45C\uAC00 \uC544\uC9C1 \uC900\uBE44\uB418\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4","users.search":"Gmail \uC8FC\uC18C","users.searchAction":"\uAC80\uC0C9","users.searchHint":"\uC804\uCCB4 \uB610\uB294 \uC77C\uBD80 \uC8FC\uC18C","users.serverError":"\uB4F1\uB85D \uC0AC\uC6A9\uC790\uB97C \uBD88\uB7EC\uC62C \uC218 \uC5C6\uC2B5\uB2C8\uB2E4","users.serverHint":"\uC2E4\uD328\uB294 \uC11C\uBC84 \uB85C\uADF8\uC5D0 \uB0A8\uACE0, \uACC4\uC815 \uB370\uC774\uD130\uB294 \uD45C\uC2DC\uD558\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.","users.statusActive":"\uD65C\uC131","users.statusDisabled":"\uC911\uC9C0","users.sub":"Gmail \uACC4\uC815\uACFC \uCF58\uC194 \uAD00\uB9AC\uC790\uB97C \uAC80\uC0C9\uD569\uB2C8\uB2E4.","users.unbind":"\uBA54\uC77C \uD574\uC81C","users.username":"\uC0AC\uC6A9\uC790 \uC774\uB984","value.bp":"\uD608\uC555 {sys}/{dia} mmHg","value.bpPulse":"\uD608\uC555 {sys}/{dia} mmHg \xB7 \uB9E5\uBC15 {pulse}","value.gesture":"\uC81C\uC2A4\uCC98 \xB7 \u2066{hex}\u2069","value.heart_rate":"\uC2EC\uBC15\uC218 {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v}\uBD84","value.notWorn":"\uBBF8\uCC29\uC6A9","value.opState":"\uC791\uB3D9 {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"\uC54C\uB9BC {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"\uD608\uC911 \uC0B0\uC18C {v}%","value.steps":"\uAC78\uC74C \uC218 {v}","value.stress":"\uC2A4\uD2B8\uB808\uC2A4 {v}","value.temperature":"\uCCB4\uC628 {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"\uCC29\uC6A9 \uC911"},"pt":{"advice.invalid_data":"O valor est\xE1 incompleto ou n\xE3o \xE9 poss\xEDvel. Verifique o dispositivo e me\xE7a de novo.","advice.needs_attention":"Descanse e me\xE7a de novo. Se continuar fora do intervalo, avise um m\xE9dico ou profissional de sa\xFAde.","advice.no_data":"Nenhum valor foi recebido. Me\xE7a de novo.","advice.not_rated":"O intervalo geral de adultos n\xE3o foi aplicado a esta leitura. Pergunte a um m\xE9dico qual intervalo se aplica.","advice.prompt_assessment":"Descanse um minuto e me\xE7a de novo. Se o resultado for o mesmo, contacte sem demora um m\xE9dico ou unidade de sa\xFAde. Se a pessoa tiver dor no peito, dificuldade em respirar, fraqueza, dificuldade em falar ou se sentir muito mal, ligue j\xE1 para o n\xFAmero de emerg\xEAncia local.","advice.skin_temperature":"O anel mede no dedo. \xC9 a temperatura da pele, n\xE3o a do corpo, por isso nenhum intervalo se aplica. Use um term\xF3metro para verificar se h\xE1 febre.","advice.within_range":"Continue as suas medi\xE7\xF5es habituais.","app.brand":"Sa\xFAde","app.subtitle":"Console de coleta de dados","app.title":"Consola de coleta de dados de sa\xFAde","ble.auto":"Reconectar automaticamente os dispositivos j\xE1 conectados","ble.conflict":"Conflitos","ble.connect":"Ligar sensor","ble.connected":"Sensor ligado. As leituras sobem uma de cada vez.","ble.connecting":"A abrir o seletor Bluetooth.","ble.disconnect":"Desligar","ble.disconnected":"Sensor desligado. As leituras na fila continuam a subir.","ble.duplicate":"Duplicadas","ble.failed":"Falhadas","ble.healthBadge":"Dispositivo de sa\xFAde","ble.knownBadge":"Conectado antes","ble.knownLive":"Conectado","ble.knownNone":"Nenhum dispositivo foi conectado neste navegador ainda. Use \\"Ligar sensor\\" uma vez.","ble.knownNote":"Primeiro os dispositivos de sa\xFAde j\xE1 conectados, depois outros dispositivos de sa\xFAde e, por fim, o resto. Eles se reconectam sem o seletor do Chrome, cuja ordem a p\xE1gina n\xE3o pode mudar.","ble.knownTitle":"Dispositivos que este navegador pode usar","ble.knownUnsupported":"Este navegador n\xE3o consegue listar os dispositivos j\xE1 conectados. Use \\"Ligar sensor\\" para escolher um.","ble.needHttps":"O Bluetooth precisa de HTTPS ou localhost.","ble.otherBadge":"Outro dispositivo","ble.overflow":"Descartadas","ble.ownerEmpty":"Adicione uma conta antes de recolher dados.","ble.ownerText":"As leituras deste medidor de tens\xE3o, desta cinta de frequ\xEAncia card\xEDaca ou deste Smart Ring ficam na conta escolhida.","ble.ownerTitle":"Escolher uma conta","ble.queued":"Na fila","ble.reconnect":"Conectar","ble.reconnecting":"Reconectando ao sensor\u2026","ble.stored":"Guardadas","ble.sub":"O Bluetooth deste computador l\xEA um medidor de tens\xE3o, uma cinta de pulso ou um Smart Ring e envia-o com o mesmo contrato de eventos do telem\xF3vel.","ble.syncFailed":"N\xE3o foi poss\xEDvel registar o coletor nem calcular a leitura.","ble.unnamed":"Dispositivo sem nome","ble.unsupported":"Este navegador n\xE3o tem Web Bluetooth. Use Chrome ou Edge num computador.","ble.waiting":"Nenhum sensor ligado.","chart.aria":"Gr\xE1fico de tend\xEAncia","chart.empty":"Ainda n\xE3o h\xE1 dados suficientes.","chart.metric":"M\xE9trica","chart.needTwo":"S\xE3o necess\xE1rios pelo menos dois pontos para tra\xE7ar uma tend\xEAncia.","chart.noPoints":"Ainda n\xE3o h\xE1 pontos de {label} neste intervalo","chart.points":"{label} \xB7 {n, plural, one{# ponto} other{# pontos}} \xB7 hora de recebimento do servidor (Xangai)","chart.sub":"Pelo hor\xE1rio de recebimento no servidor","chart.title":"Tend\xEAncia","col.account":"Conta","col.collector":"Coletor","col.conflicts":"Conflitos","col.content":"Conte\xFAdo","col.device":"Coletor","col.duplicates":"Confirma\xE7\xF5es duplicadas","col.events":"Eventos","col.keptHash":"Hash mantido","col.lastReport":"\xDAltimo relat\xF3rio","col.lateHash":"Hash posterior","col.name":"Nome","col.opState":"Estado operacional","col.sensor":"Sensor","col.status":"Status","col.time":"Hor\xE1rio","collectors.all":"Todos os coletores","collectors.sub":"Marcado como desatualizado quando nenhum recibo chega em 15 minutos","collectors.title":"Status dos coletores","common.close":"Fechar","common.loading":"Carregando","common.wait":"S\xF3 um momento.","device.counts":"Eventos {events} \xB7 Conflitos {conflicts} \xB7 Duplicados {duplicates}","device.lastReport":"\xDAltimo relat\xF3rio {when}","device.noReceipt":"Ainda sem recibos","device.noSensor":"Ainda sem sensor","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"O celular se registra ao abrir o app.","devices.emptyTable":"Os coletores registrados aparecer\xE3o nesta tabela.","devices.emptyTitle":"Ainda n\xE3o h\xE1 coletores","devices.sub":"O app do celular se registra sozinho. Administradores tamb\xE9m podem adicionar coletores em Configura\xE7\xF5es.","doctors.all":"Todos","doctors.approve":"Aprovar","doctors.approved":"Aprovado","doctors.credential":"Licen\xE7a","doctors.download":"Abrir ficheiro","doctors.email":"Endere\xE7o Gmail","doctors.emailHint":"Endere\xE7o completo ou parcial","doctors.emptyText":"Tente outro estado ou endere\xE7o.","doctors.emptyTitle":"Sem m\xE9dicos","doctors.hospital":"Institui\xE7\xE3o","doctors.license":"N\xFAmero da licen\xE7a","doctors.loading":"A carregar m\xE9dicos","doctors.network":"N\xE3o foi poss\xEDvel carregar m\xE9dicos","doctors.note":"Nota","doctors.pending":"Pendente","doctors.reject":"Recusar","doctors.rejected":"Recusado","doctors.schemaHint":"O servidor est\xE1 a cri\xE1-las. Tente de novo dentro de momentos.","doctors.schemaMissing":"As tabelas de m\xE9dicos ainda n\xE3o est\xE3o prontas","doctors.serverError":"N\xE3o foi poss\xEDvel listar m\xE9dicos","doctors.serverHint":"A falha ficou no registo do servidor.","doctors.specialty":"Especialidade","doctors.status":"Estado","doctors.sub":"S\xF3 pode receitar depois da aprova\xE7\xE3o.","doctors.unverified":"N\xE3o enviado","doctors.view":"Ver licen\xE7a","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"Permiss\xE3o de administrador necess\xE1ria","err.badRequest":"A solicita\xE7\xE3o n\xE3o \xE9 v\xE1lida","err.busy":"O servidor est\xE1 ocupado. Tente novamente em instantes.","err.conflict":"Conflita com um registro existente","err.deviceNotFound":"Coletor inexistente","err.forbidden":"Voc\xEA n\xE3o tem permiss\xE3o para fazer isso","err.generic":"A opera\xE7\xE3o falhou ({status})","err.gmailRequired":"O e-mail vinculado deve ser um endere\xE7o do Gmail","err.invalidCredentials":"Usu\xE1rio ou senha incorretos","err.network":"N\xE3o foi poss\xEDvel conectar ao servidor","err.notFound":"N\xE3o encontrado","err.profileInvalid":"A idade deve ser um n\xFAmero inteiro de 0 a 130","err.relogin":"Entre novamente","err.saveDevice":"N\xE3o foi poss\xEDvel salvar o coletor","err.server":"Erro no servidor. Tente novamente em instantes.","err.tooLarge":"A solicita\xE7\xE3o \xE9 grande demais","export.csv":"Eventos CSV","export.csvHint":"Hor\xE1rio de recebimento, coletor e valores","export.failed":"Falha na exporta\xE7\xE3o","export.json":"Eventos JSON","export.jsonHint":"Log original de recibos","export.note":"As exporta\xE7\xF5es s\xE3o recibos e resumos originais do servidor. Sem refer\xEAncia, as propor\xE7\xF5es RQ s\xE3o not_evaluable e n\xE3o devem ser apresentadas como resultados da tese.","export.recon":"Concilia\xE7\xE3o JSON","export.reconHint":"Contagens de armazenados, duplicados e conflitos","export.rq1":"RQ1 JSON","export.rq1Hint":"Confirma\xE7\xE3o e entrega de lembretes","export.rq2":"RQ2 JSON","export.rq2Hint":"Matriz de confus\xE3o de refer\xEAncia","export.rq3":"RQ3 JSON","export.rq3Hint":"Recibos de envio","export.rq4":"RQ4 JSON","export.rq4Hint":"Tarefas e SUS","filter.account":"Conta","filter.allAccounts":"Todas as contas","filter.allDevices":"Todos os coletores","filter.allTypes":"Todos os tipos","filter.device":"Coletor","filter.time":"Per\xEDodo","filter.type":"Tipo","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"Medidor de press\xE3o","kind.collector":"Coletor","kind.heart_rate":"Cinta card\xEDaca","kind.ring":"Anel","kpi.conflictsHint":"Primeiro recibo mantido","kpi.devices":"Coletores","kpi.devicesHint":"Coletores registrados","kpi.duplicatesHint":"Mesmo hash enviado de novo","kpi.events":"Total de eventos","kpi.eventsHint":"Todos armazenados","kpi.none":"Nenhum","kpi.today":"Eventos de hoje","kpi.todayHint":"Hor\xE1rio de Xangai \xB7 entre os \xFAltimos 100","lang.label":"Idioma","lang.name":"Portugu\xEAs","lang.system":"Sistema","login.clientHint":"Pacientes, m\xE9dicos e cuidadores entram com Gmail na aplica\xE7\xE3o. Esta p\xE1gina \xE9 s\xF3 a consola de dados.","login.download":"Transferir a aplica\xE7\xE3o Android","login.downloadHint":"Pode instalar a aplica\xE7\xE3o no seu telem\xF3vel. Este pacote destina-se a telem\xF3veis Android de 64 bits.","login.failed":"Falha ao entrar","login.foot":"Este console mostra apenas as c\xF3pias recebidas pelo servidor. As \xFAltimas 100 linhas n\xE3o s\xE3o um relat\xF3rio de perdas nem resultados da tese.","login.hidePassword":"Ocultar","login.password":"Senha","login.role":"Acesso de cuidador / administrador","login.showPassword":"Mostrar","login.submit":"Entrar","login.username":"Usu\xE1rio","nav.collect":"Recolha Bluetooth","nav.devices":"Coletores","nav.doctors":"Revis\xE3o de m\xE9dicos","nav.exports":"Exporta\xE7\xF5es","nav.overview":"Vis\xE3o geral","nav.reconcile":"Concilia\xE7\xE3o","nav.records":"Registros","nav.research":"M\xE9tricas de pesquisa","nav.settings":"Configura\xE7\xF5es","nav.users":"Utilizadores registados","op.AUTH_FAILURE":"Falha de autentica\xE7\xE3o","op.BLE_DISCONNECTED":"Bluetooth desconectado","op.CLOCK_DEGRADED":"Rel\xF3gio n\xE3o confi\xE1vel","op.NETWORK_DEGRADED":"Rede degradada","op.NOMINAL":"Normal","pager.label":"P\xE1gina {page} de {pages} \xB7 {total, plural, one{# linha} other{# linhas}}","pager.next":"Pr\xF3xima","pager.none":"Nenhum registro correspondente","pager.prev":"Anterior","pair.copied":"Copiado","pair.copy":"Copiar","pair.dialogTitle":"C\xF3digo de pareamento","pair.generate":"Gerar c\xF3digo","pair.note":"Coletor {device} \xB7 v\xE1lido por 10 minutos \xB7 uso \xFAnico","pair.sub":"V\xE1lido por 10 minutos e expira ap\xF3s um uso.","pair.title":"C\xF3digo de pareamento de 6 d\xEDgitos","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 horas","range.30d":"30 dias","range.7d":"7 dias","range.all":"Tudo","range.allTime":"Todo o per\xEDodo","reading.notDiagnosis":"Uma \xFAnica leitura n\xE3o \xE9 um diagn\xF3stico. O intervalo \xE9 geral e n\xE3o \xE9 uma meta pessoal.","reading.range":"Intervalo geral de refer\xEAncia para adultos: {range}","reading.ruleSet":"Regras {version}. Valida\xE7\xE3o m\xE9dica pendente.","reason.missingItem":"Falta um item","reason.noAttempts":"Nenhuma tentativa de ingest\xE3o","reason.noFired":"Nenhum lembrete disparado no di\xE1rio do dispositivo","reason.noNegative":"Nenhuma linha de refer\xEAncia negativa correspondente","reason.noObserver":"Nenhum lembrete v\xE1lido marcado por observador","reason.noPositive":"Nenhuma linha de refer\xEAncia positiva correspondente","reason.outOfRange":"Um item est\xE1 fora de 1\u20135","recon.emptyText":"Reenvios com conte\xFAdo id\xEAntico n\xE3o aparecem aqui.","recon.emptyTitle":"Sem conflitos","recon.hint":"Recibos do servidor, n\xE3o uma estimativa de perdas","recon.records":"Registros de conflito","recon.sub":"Quando um event_id chega com outro payload_hash, o primeiro recibo \xE9 mantido.","records.emptyText":"Tente outro tipo, coletor ou intervalo.","records.emptyTitle":"Nenhum registro","records.note":"\xDAltimos 100 recibos. Clique em uma linha para ver o JSON original.","records.summary":"A mais recente de cada medi\xE7\xE3o","role.admin":"Administrador","role.caregiver":"Cuidador","role.doctor":"M\xE9dico","role.patient":"Paciente","role.user":"Usu\xE1rio","rq.ack_rate":"Taxa de confirma\xE7\xE3o","rq.computed":"Calculado","rq.delivery_rate":"Taxa de entrega observada","rq.duplicate_attempt_rate":"Taxa de tentativas duplicadas","rq.fraction":"{num} / {den}","rq.integrity":"Sem registros reais, todas as propor\xE7\xF5es continuam not_evaluable. O console nunca inventa resultados.","rq.loadingText":"RQ1 a RQ4 v\xEAm dos endpoints de exporta\xE7\xE3o.","rq.loadingTitle":"Carregando m\xE9tricas de pesquisa","rq.miss_rate":"Taxa de perda","rq.notEvaluable":"Ainda n\xE3o avali\xE1vel","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"As taxas do di\xE1rio do dispositivo usam apenas eventos de lembrete. A taxa de entrega observada fica not_evaluable at\xE9 que um registro independente tenha linhas v\xE1lidas. Sa\xEDda vazia n\xE3o \xE9 um zero medido.","rq.note2":"S\xF3 entram na matriz de confus\xE3o as linhas de refer\xEAncia que compartilham device_id e match_key com um evento do dispositivo. Linhas sem correspond\xEAncia n\xE3o s\xE3o tratadas como erros.","rq.note3":"As contagens s\xE3o tentativas de ingest\xE3o no servidor. Eventos pendentes que nunca sa\xEDram do celular n\xE3o aparecem aqui. Isto n\xE3o \xE9 uma estimativa de perda de dados.","rq.note4":"O SUS s\xF3 \xE9 pontuado quando q1 a q10 est\xE3o todos presentes. Um item ausente n\xE3o gera total. As contagens de tarefas s\xE3o disposi\xE7\xF5es registradas, n\xE3o um estudo \xE9tico conclu\xEDdo.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"Sensibilidade","rq.rq1":"RQ1 Lembretes","rq.rq2":"RQ2 Refer\xEAncia","rq.rq3":"RQ3 Recibos","rq.rq4":"RQ4 Usabilidade","rq.specificity":"Especificidade","rq.stored":"Armazenados","rq.summary":"Resumo","rq.sus":"SUS {status}","rq.unmatched":"Refer\xEAncias sem correspond\xEAncia, n\xE3o contadas como erros","series.blood_pressure":"Press\xE3o sist\xF3lica","series.heart_rate":"Frequ\xEAncia card\xEDaca","series.hrv":"Variabilidade da frequ\xEAncia card\xEDaca","series.spo2":"Oxig\xEAnio no sangue","series.steps":"Passos","series.stress":"Estresse","series.temperature":"Temperatura corporal","settings.deviceId":"ID do coletor","settings.googleAndroid":"ID de cliente Android","settings.googleEnabled":"Interruptor do Google","settings.googleIos":"ID de cliente iOS","settings.googleOff":"Desligado","settings.googleOn":"Ligado","settings.googleRedirect":"URI de redirecionamento","settings.googleSave":"Guardar in\xEDcio Google","settings.googleSaved":"In\xEDcio Google guardado","settings.googleSecret":"Segredo do cliente","settings.googleSecretHint":"Deixe em branco para manter o segredo guardado.","settings.googleSecretMissing":"Nenhum segredo guardado","settings.googleSecretSet":"Um segredo est\xE1 guardado","settings.googleSub":"A aplica\xE7\xE3o pode ler os IDs de cliente. O segredo fica no servidor e nunca \xE9 mostrado por completo.","settings.googleTitle":"In\xEDcio de sess\xE3o Google","settings.googleWeb":"ID de cliente Web","settings.lockText":"Cuidadores podem ver os dados. Registrar coletores e c\xF3digos de pareamento s\xE3o apenas para administradores.","settings.lockTitle":"Administrador necess\xE1rio","settings.register":"Registrar","settings.registerSub":"Para celulares que n\xE3o se registraram sozinhos.","settings.registerTitle":"Registrar um coletor","side.note":"As \xFAltimas 100 linhas s\xE3o uma vis\xE3o de visibilidade, n\xE3o um relat\xF3rio de perdas, e n\xE3o podem ser usadas como resultados da tese.","status.invalid_data":"Dados inv\xE1lidos","status.needs_attention":"Requer aten\xE7\xE3o","status.no_data":"Sem dados","status.none":"Nunca relatou","status.not_rated":"N\xE3o avaliado","status.online":"On-line","status.out_of_date":"Mais de 24 horas","status.prompt_assessment":"Requer avalia\xE7\xE3o r\xE1pida","status.stale":"Sincroniza\xE7\xE3o desatualizada","status.within_range":"Dentro do intervalo de refer\xEAncia","task.abandoned":"Abandonada","task.assisted":"Com ajuda","task.not_started":"N\xE3o iniciada","task.unassisted":"Sem ajuda","time.noReport":"Ainda sem relat\xF3rios","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"Hor\xE1rio desconhecido","title.doctors":"Revis\xE3o de m\xE9dicos","title.research":"M\xE9tricas de pesquisa RQ1\u2013RQ4","title.users":"Utilizadores registados","topbar.menu":"Abrir navega\xE7\xE3o","topbar.never":"Ainda n\xE3o atualizado","topbar.refresh":"Atualizar","topbar.updated":"Atualizado {time}","type.blood_pressure":"Press\xE3o arterial","type.care_attention":"Aten\xE7\xE3o de cuidado","type.data_gap":"Lacuna de dados","type.gesture":"Gesto","type.heart_rate":"Frequ\xEAncia card\xEDaca","type.hrv":"Variabilidade card\xEDaca","type.operating_state":"Estado operacional","type.raw_event":"Pacote do anel","type.record":"Registro","type.reminder":"Lembrete","type.sleep":"Sono","type.sleep_session":"Sess\xE3o de sono","type.spo2":"Oxig\xEAnio no sangue","type.steps":"Passos","type.stress":"Estresse","type.sus":"Question\xE1rio SUS","type.temperature":"Temperatura corporal","type.usability_task":"Tarefa de usabilidade","type.worn_state":"Estado de uso","user.logout":"Sair","user.signedIn":"Conectado","users.actions":"A\xE7\xF5es","users.add":"Adicionar conta","users.colCreated":"Registo","users.colEmail":"E-mail","users.colKind":"Conta","users.colLastLogin":"\xDAltimo acesso","users.colName":"Nome","users.colRole":"Fun\xE7\xE3o","users.colStatus":"Estado","users.disable":"Desativar","users.displayName":"Nome apresentado","users.edit":"Editar","users.emailBind":"Gmail ligado","users.emptyText":"Tente outro endere\xE7o ou fun\xE7\xE3o.","users.emptyTitle":"Sem utilizadores","users.enable":"Ativar","users.forbidden":"Apenas administradores","users.generate":"Gerar","users.kindClient":"Aplica\xE7\xE3o","users.kindConsole":"Consola","users.loading":"A carregar utilizadores","users.manage":"Gerir","users.network":"N\xE3o foi poss\xEDvel carregar os utilizadores","users.neverLogin":"Sem acesso","users.password":"Nova palavra-passe","users.passwordHint":"Gere uma palavra-passe complexa e edite-a antes de guardar. Deixe em branco para manter a atual.","users.role":"Fun\xE7\xE3o","users.roleAll":"Todas as fun\xE7\xF5es","users.save":"Guardar conta","users.schemaHint":"O servidor est\xE1 a cri\xE1-las. Tente de novo dentro de momentos.","users.schemaMissing":"As tabelas de contas ainda n\xE3o est\xE3o prontas","users.search":"Endere\xE7o Gmail","users.searchAction":"Pesquisar","users.searchHint":"Endere\xE7o completo ou parcial","users.serverError":"N\xE3o foi poss\xEDvel listar as contas","users.serverHint":"A falha ficou no registo do servidor. Nenhum dado de conta foi mostrado.","users.statusActive":"Ativo","users.statusDisabled":"Desativado","users.sub":"Pesquise contas Gmail e administradores da consola.","users.unbind":"Desligar e-mail","users.username":"Nome de utilizador","value.bp":"Press\xE3o {sys}/{dia} mmHg","value.bpPulse":"Press\xE3o {sys}/{dia} mmHg \xB7 pulso {pulse}","value.gesture":"Gesto \xB7 \u2066{hex}\u2069","value.heart_rate":"Frequ\xEAncia card\xEDaca {bpm} bpm","value.hrv":"VFC {v} ms","value.minutes":"{v} min","value.notWorn":"Fora de uso","value.opState":"Opera\xE7\xE3o {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"Lembrete {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"Oxig\xEAnio no sangue {v}%","value.steps":"Passos {v}","value.stress":"Estresse {v}","value.temperature":"Temperatura {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"Em uso"},"ru":{"advice.invalid_data":"\u0417\u043D\u0430\u0447\u0435\u043D\u0438\u0435 \u043D\u0435\u043F\u043E\u043B\u043D\u043E\u0435 \u0438\u043B\u0438 \u043D\u0435\u0432\u043E\u0437\u043C\u043E\u0436\u043D\u043E\u0435. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u0440\u0438\u0431\u043E\u0440 \u0438 \u0438\u0437\u043C\u0435\u0440\u044C\u0442\u0435 \u0435\u0449\u0451 \u0440\u0430\u0437.","advice.needs_attention":"\u041E\u0442\u0434\u043E\u0445\u043D\u0438\u0442\u0435 \u0438 \u0438\u0437\u043C\u0435\u0440\u044C\u0442\u0435 \u0435\u0449\u0451 \u0440\u0430\u0437. \u0415\u0441\u043B\u0438 \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u0435 \u043E\u0441\u0442\u0430\u0451\u0442\u0441\u044F \u0432\u043D\u0435 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D\u0430, \u0441\u043E\u043E\u0431\u0449\u0438\u0442\u0435 \u0432\u0440\u0430\u0447\u0443 \u0438\u043B\u0438 \u043C\u0435\u0434\u0440\u0430\u0431\u043E\u0442\u043D\u0438\u043A\u0443.","advice.no_data":"\u0417\u043D\u0430\u0447\u0435\u043D\u0438\u0435 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u043E. \u0418\u0437\u043C\u0435\u0440\u044C\u0442\u0435 \u0435\u0449\u0451 \u0440\u0430\u0437.","advice.not_rated":"\u041E\u0431\u0449\u0438\u0439 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D \u0434\u043B\u044F \u0432\u0437\u0440\u043E\u0441\u043B\u044B\u0445 \u043A \u044D\u0442\u043E\u043C\u0443 \u0438\u0437\u043C\u0435\u0440\u0435\u043D\u0438\u044E \u043D\u0435 \u043F\u0440\u0438\u043C\u0435\u043D\u044F\u043B\u0441\u044F. \u0421\u043F\u0440\u043E\u0441\u0438\u0442\u0435 \u0432\u0440\u0430\u0447\u0430, \u043A\u0430\u043A\u043E\u0439 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D \u043F\u043E\u0434\u0445\u043E\u0434\u0438\u0442.","advice.prompt_assessment":"\u041E\u0442\u0434\u043E\u0445\u043D\u0438\u0442\u0435 \u043C\u0438\u043D\u0443\u0442\u0443 \u0438 \u0438\u0437\u043C\u0435\u0440\u044C\u0442\u0435 \u0435\u0449\u0451 \u0440\u0430\u0437. \u0415\u0441\u043B\u0438 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442 \u0442\u043E\u0442 \u0436\u0435, \u0431\u0435\u0437 \u043F\u0440\u043E\u043C\u0435\u0434\u043B\u0435\u043D\u0438\u044F \u043E\u0431\u0440\u0430\u0442\u0438\u0442\u0435\u0441\u044C \u043A \u0432\u0440\u0430\u0447\u0443 \u0438\u043B\u0438 \u0432 \u043C\u0435\u0434\u0443\u0447\u0440\u0435\u0436\u0434\u0435\u043D\u0438\u0435. \u041F\u0440\u0438 \u0431\u043E\u043B\u0438 \u0432 \u0433\u0440\u0443\u0434\u0438, \u0437\u0430\u0442\u0440\u0443\u0434\u043D\u0451\u043D\u043D\u043E\u043C \u0434\u044B\u0445\u0430\u043D\u0438\u0438, \u0441\u043B\u0430\u0431\u043E\u0441\u0442\u0438, \u043D\u0430\u0440\u0443\u0448\u0435\u043D\u0438\u0438 \u0440\u0435\u0447\u0438 \u0438\u043B\u0438 \u043E\u0447\u0435\u043D\u044C \u043F\u043B\u043E\u0445\u043E\u043C \u0441\u0430\u043C\u043E\u0447\u0443\u0432\u0441\u0442\u0432\u0438\u0438 \u0441\u0440\u0430\u0437\u0443 \u0437\u0432\u043E\u043D\u0438\u0442\u0435 \u043F\u043E \u043C\u0435\u0441\u0442\u043D\u043E\u043C\u0443 \u043D\u043E\u043C\u0435\u0440\u0443 \u044D\u043A\u0441\u0442\u0440\u0435\u043D\u043D\u043E\u0439 \u043F\u043E\u043C\u043E\u0449\u0438.","advice.skin_temperature":"\u041A\u043E\u043B\u044C\u0446\u043E \u0438\u0437\u043C\u0435\u0440\u044F\u0435\u0442 \u043D\u0430 \u043F\u0430\u043B\u044C\u0446\u0435. \u042D\u0442\u043E \u0442\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430 \u043A\u043E\u0436\u0438, \u0430 \u043D\u0435 \u0442\u0435\u043B\u0430, \u043F\u043E\u044D\u0442\u043E\u043C\u0443 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D \u043D\u0435 \u043F\u0440\u0438\u043C\u0435\u043D\u044F\u0435\u0442\u0441\u044F. \u0427\u0442\u043E\u0431\u044B \u043F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C, \u0435\u0441\u0442\u044C \u043B\u0438 \u0436\u0430\u0440, \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0439\u0442\u0435 \u0442\u0435\u0440\u043C\u043E\u043C\u0435\u0442\u0440.","advice.within_range":"\u041F\u0440\u043E\u0434\u043E\u043B\u0436\u0430\u0439\u0442\u0435 \u0438\u0437\u043C\u0435\u0440\u0435\u043D\u0438\u044F \u043A\u0430\u043A \u043E\u0431\u044B\u0447\u043D\u043E.","app.brand":"\u0417\u0434\u043E\u0440\u043E\u0432\u044C\u0435","app.subtitle":"\u041A\u043E\u043D\u0441\u043E\u043B\u044C \u0441\u0431\u043E\u0440\u0430 \u0434\u0430\u043D\u043D\u044B\u0445","app.title":"\u041A\u043E\u043D\u0441\u043E\u043B\u044C \u0441\u0431\u043E\u0440\u0430 \u0434\u0430\u043D\u043D\u044B\u0445 \u043E \u0437\u0434\u043E\u0440\u043E\u0432\u044C\u0435","ble.auto":"\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 \u043F\u0435\u0440\u0435\u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0430\u0442\u044C \u0440\u0430\u043D\u0435\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u044B\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430","ble.conflict":"\u041A\u043E\u043D\u0444\u043B\u0438\u043A\u0442","ble.connect":"\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0434\u0430\u0442\u0447\u0438\u043A","ble.connected":"\u0414\u0430\u0442\u0447\u0438\u043A \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D. \u041F\u043E\u043A\u0430\u0437\u0430\u043D\u0438\u044F \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u044F\u044E\u0442\u0441\u044F \u043F\u043E \u043E\u0434\u043D\u043E\u043C\u0443.","ble.connecting":"\u041E\u0442\u043A\u0440\u044B\u0432\u0430\u0435\u0442\u0441\u044F \u0432\u044B\u0431\u043E\u0440 Bluetooth.","ble.disconnect":"\u041E\u0442\u043A\u043B\u044E\u0447\u0438\u0442\u044C","ble.disconnected":"\u0414\u0430\u0442\u0447\u0438\u043A \u043E\u0442\u043A\u043B\u044E\u0447\u0435\u043D. \u041F\u043E\u043A\u0430\u0437\u0430\u043D\u0438\u044F \u0432 \u043E\u0447\u0435\u0440\u0435\u0434\u0438 \u043F\u0440\u043E\u0434\u043E\u043B\u0436\u0430\u044E\u0442 \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u044F\u0442\u044C\u0441\u044F.","ble.duplicate":"\u041F\u043E\u0432\u0442\u043E\u0440","ble.failed":"\u041E\u0448\u0438\u0431\u043A\u0430","ble.healthBadge":"\u041C\u0435\u0434\u0438\u0446\u0438\u043D\u0441\u043A\u043E\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E","ble.knownBadge":"\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0430\u043B\u043E\u0441\u044C \u0440\u0430\u043D\u0435\u0435","ble.knownLive":"\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u043E","ble.knownNone":"\u0418\u0437 \u044D\u0442\u043E\u0433\u043E \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0430 \u0435\u0449\u0451 \u043D\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0430\u043B\u0438 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432. \u041E\u0434\u0438\u043D \u0440\u0430\u0437 \u0432\u043E\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0439\u0442\u0435\u0441\u044C \xAB\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0434\u0430\u0442\u0447\u0438\u043A\xBB.","ble.knownNote":"\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0440\u0430\u043D\u0435\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u044B\u0435 \u043C\u0435\u0434\u0438\u0446\u0438\u043D\u0441\u043A\u0438\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430, \u0437\u0430\u0442\u0435\u043C \u0434\u0440\u0443\u0433\u0438\u0435 \u043C\u0435\u0434\u0438\u0446\u0438\u043D\u0441\u043A\u0438\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430, \u0437\u0430\u0442\u0435\u043C \u0432\u0441\u0435 \u043E\u0441\u0442\u0430\u043B\u044C\u043D\u044B\u0435. \u041E\u043D\u0438 \u043F\u0435\u0440\u0435\u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0430\u044E\u0442\u0441\u044F \u0431\u0435\u0437 \u043E\u043A\u043D\u0430 \u0432\u044B\u0431\u043E\u0440\u0430 Chrome; \u043F\u043E\u0440\u044F\u0434\u043E\u043A \u0432 \u0442\u043E\u043C \u043E\u043A\u043D\u0435 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u0438\u0437\u043C\u0435\u043D\u0438\u0442\u044C \u043D\u0435 \u043C\u043E\u0436\u0435\u0442.","ble.knownTitle":"\u0423\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430, \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B\u0435 \u044D\u0442\u043E\u043C\u0443 \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0443","ble.knownUnsupported":"\u042D\u0442\u043E\u0442 \u0431\u0440\u0430\u0443\u0437\u0435\u0440 \u043D\u0435 \u043C\u043E\u0436\u0435\u0442 \u043F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0440\u0430\u043D\u0435\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u044B\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430. \u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E \u0447\u0435\u0440\u0435\u0437 \xAB\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0434\u0430\u0442\u0447\u0438\u043A\xBB.","ble.needHttps":"Bluetooth \u043D\u0443\u0436\u0435\u043D HTTPS \u0438\u043B\u0438 localhost.","ble.otherBadge":"\u0414\u0440\u0443\u0433\u043E\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E","ble.overflow":"\u041E\u0442\u0431\u0440\u043E\u0448\u0435\u043D\u043E","ble.ownerEmpty":"\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0434\u043E\u0431\u0430\u0432\u044C\u0442\u0435 \u0430\u043A\u043A\u0430\u0443\u043D\u0442.","ble.ownerText":"\u041F\u043E\u043A\u0430\u0437\u0430\u043D\u0438\u044F \u044D\u0442\u043E\u0433\u043E \u0442\u043E\u043D\u043E\u043C\u0435\u0442\u0440\u0430, \u043F\u0443\u043B\u044C\u0441\u043E\u043C\u0435\u0442\u0440\u0430 \u0438\u043B\u0438 Smart Ring \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u044E\u0442\u0441\u044F \u0434\u043B\u044F \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u043E\u0433\u043E \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0430.","ble.ownerTitle":"\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0430\u043A\u043A\u0430\u0443\u043D\u0442","ble.queued":"\u0412 \u043E\u0447\u0435\u0440\u0435\u0434\u0438","ble.reconnect":"\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0438\u0442\u044C","ble.reconnecting":"\u041F\u0435\u0440\u0435\u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435 \u043A \u0434\u0430\u0442\u0447\u0438\u043A\u0443\u2026","ble.stored":"\u0421\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u043E","ble.sub":"Bluetooth \u044D\u0442\u043E\u0433\u043E \u043A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u0430 \u0447\u0438\u0442\u0430\u0435\u0442 \u0442\u043E\u043D\u043E\u043C\u0435\u0442\u0440, \u043D\u0430\u0433\u0440\u0443\u0434\u043D\u044B\u0439 \u043F\u0443\u043B\u044C\u0441\u043E\u043C\u0435\u0442\u0440 \u0438\u043B\u0438 Smart Ring \u0438 \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u044F\u0435\u0442 \u0434\u0430\u043D\u043D\u044B\u0435 \u0442\u0435\u043C \u0436\u0435 \u043A\u043E\u043D\u0442\u0440\u0430\u043A\u0442\u043E\u043C \u0441\u043E\u0431\u044B\u0442\u0438\u0439, \u0447\u0442\u043E \u0438 \u0442\u0435\u043B\u0435\u0444\u043E\u043D.","ble.syncFailed":"\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u043A\u043E\u043B\u043B\u0435\u043A\u0442\u043E\u0440 \u0438\u043B\u0438 \u043F\u043E\u0441\u0447\u0438\u0442\u0430\u0442\u044C \u0445\u0435\u0448.","ble.unnamed":"\u0423\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E \u0431\u0435\u0437 \u0438\u043C\u0435\u043D\u0438","ble.unsupported":"\u0412 \u044D\u0442\u043E\u043C \u0431\u0440\u0430\u0443\u0437\u0435\u0440\u0435 \u043D\u0435\u0442 Web Bluetooth. \u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0439\u0442\u0435 Chrome \u0438\u043B\u0438 Edge \u043D\u0430 \u043A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u0435.","ble.waiting":"\u0414\u0430\u0442\u0447\u0438\u043A \u043D\u0435 \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D.","chart.aria":"\u0413\u0440\u0430\u0444\u0438\u043A \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0438","chart.empty":"\u0414\u0430\u043D\u043D\u044B\u0445 \u043F\u043E\u043A\u0430 \u043D\u0435\u0434\u043E\u0441\u0442\u0430\u0442\u043E\u0447\u043D\u043E.","chart.metric":"\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u0435\u043B\u044C","chart.needTwo":"\u0414\u043B\u044F \u043F\u043E\u0441\u0442\u0440\u043E\u0435\u043D\u0438\u044F \u0434\u0438\u043D\u0430\u043C\u0438\u043A\u0438 \u043D\u0443\u0436\u043D\u043E \u043C\u0438\u043D\u0438\u043C\u0443\u043C \u0434\u0432\u0435 \u0442\u043E\u0447\u043A\u0438.","chart.noPoints":"\u0417\u0430 \u044D\u0442\u043E\u0442 \u043F\u0435\u0440\u0438\u043E\u0434 \u0442\u043E\u0447\u0435\u043A \xAB{label}\xBB \u043F\u043E\u043A\u0430 \u043D\u0435\u0442","chart.points":"{label} \xB7 {n, plural, one{# \u0442\u043E\u0447\u043A\u0430} few{# \u0442\u043E\u0447\u043A\u0438} many{# \u0442\u043E\u0447\u0435\u043A} other{# \u0442\u043E\u0447\u043A\u0438}} \xB7 \u0432\u0440\u0435\u043C\u044F \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0438\u044F \u0441\u0435\u0440\u0432\u0435\u0440\u043E\u043C (\u0428\u0430\u043D\u0445\u0430\u0439)","chart.sub":"\u041F\u043E \u0432\u0440\u0435\u043C\u0435\u043D\u0438 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0438\u044F \u0441\u0435\u0440\u0432\u0435\u0440\u043E\u043C","chart.title":"\u0414\u0438\u043D\u0430\u043C\u0438\u043A\u0430","col.account":"\u0410\u043A\u043A\u0430\u0443\u043D\u0442","col.collector":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A","col.conflicts":"\u041A\u043E\u043D\u0444\u043B\u0438\u043A\u0442\u044B","col.content":"\u0421\u043E\u0434\u0435\u0440\u0436\u0438\u043C\u043E\u0435","col.device":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A","col.duplicates":"\u041F\u043E\u0432\u0442\u043E\u0440\u043D\u044B\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F","col.events":"\u0421\u043E\u0431\u044B\u0442\u0438\u044F","col.keptHash":"\u0421\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u044B\u0439 \u0445\u0435\u0448","col.lastReport":"\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u043E\u0442\u0447\u0451\u0442","col.lateHash":"\u041F\u043E\u0437\u0434\u043D\u0438\u0439 \u0445\u0435\u0448","col.name":"\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435","col.opState":"\u0420\u0430\u0431\u043E\u0447\u0435\u0435 \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435","col.sensor":"\u0414\u0430\u0442\u0447\u0438\u043A","col.status":"\u0421\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435","col.time":"\u0412\u0440\u0435\u043C\u044F","collectors.all":"\u0412\u0441\u0435 \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0438","collectors.sub":"\u041F\u043E\u043C\u0435\u0447\u0430\u0435\u0442\u0441\u044F \u043A\u0430\u043A \u0443\u0441\u0442\u0430\u0440\u0435\u0432\u0448\u0438\u0439, \u0435\u0441\u043B\u0438 15 \u043C\u0438\u043D\u0443\u0442 \u043D\u0435\u0442 \u043D\u043E\u0432\u044B\u0445 \u043A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0439","collectors.title":"\u0421\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u043E\u0432","common.close":"\u0417\u0430\u043A\u0440\u044B\u0442\u044C","common.loading":"\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430","common.wait":"\u041C\u0438\u043D\u0443\u0442\u043A\u0443.","device.counts":"\u0421\u043E\u0431\u044B\u0442\u0438\u044F {events} \xB7 \u041A\u043E\u043D\u0444\u043B\u0438\u043A\u0442\u044B {conflicts} \xB7 \u0414\u0443\u0431\u043B\u0438\u043A\u0430\u0442\u044B {duplicates}","device.lastReport":"\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u043E\u0442\u0447\u0451\u0442 {when}","device.noReceipt":"\u041A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0439 \u043F\u043E\u043A\u0430 \u043D\u0435\u0442","device.noSensor":"\u0414\u0430\u0442\u0447\u0438\u043A\u0430 \u043F\u043E\u043A\u0430 \u043D\u0435\u0442","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"\u0422\u0435\u043B\u0435\u0444\u043E\u043D \u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u0443\u0435\u0442\u0441\u044F \u043F\u0440\u0438 \u043E\u0442\u043A\u0440\u044B\u0442\u0438\u0438 \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u044F.","devices.emptyTable":"\u0417\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0435 \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0438 \u043F\u043E\u044F\u0432\u044F\u0442\u0441\u044F \u0432 \u044D\u0442\u043E\u0439 \u0442\u0430\u0431\u043B\u0438\u0446\u0435.","devices.emptyTitle":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A\u043E\u0432 \u043F\u043E\u043A\u0430 \u043D\u0435\u0442","devices.sub":"\u041F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u0435 \u043D\u0430 \u0442\u0435\u043B\u0435\u0444\u043E\u043D\u0435 \u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u0443\u0435\u0442\u0441\u044F \u0441\u0430\u043C\u043E. \u0410\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u044B \u0442\u0430\u043A\u0436\u0435 \u043C\u043E\u0433\u0443\u0442 \u0434\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0438 \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445.","doctors.all":"\u0412\u0441\u0435","doctors.approve":"\u041E\u0434\u043E\u0431\u0440\u0438\u0442\u044C","doctors.approved":"\u041E\u0434\u043E\u0431\u0440\u0435\u043D","doctors.credential":"\u041B\u0438\u0446\u0435\u043D\u0437\u0438\u044F","doctors.download":"\u041E\u0442\u043A\u0440\u044B\u0442\u044C \u0444\u0430\u0439\u043B","doctors.email":"\u0410\u0434\u0440\u0435\u0441 Gmail","doctors.emailHint":"\u041F\u043E\u043B\u043D\u044B\u0439 \u0438\u043B\u0438 \u0447\u0430\u0441\u0442\u0438\u0447\u043D\u044B\u0439 \u0430\u0434\u0440\u0435\u0441","doctors.emptyText":"\u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0434\u0440\u0443\u0433\u043E\u0439 \u0441\u0442\u0430\u0442\u0443\u0441 \u0438\u043B\u0438 \u0430\u0434\u0440\u0435\u0441.","doctors.emptyTitle":"\u041D\u0435\u0442 \u0432\u0440\u0430\u0447\u0435\u0439","doctors.hospital":"\u0423\u0447\u0440\u0435\u0436\u0434\u0435\u043D\u0438\u0435","doctors.license":"\u041D\u043E\u043C\u0435\u0440 \u043B\u0438\u0446\u0435\u043D\u0437\u0438\u0438","doctors.loading":"\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 \u0432\u0440\u0430\u0447\u0435\u0439","doctors.network":"\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0432\u0440\u0430\u0447\u0435\u0439","doctors.note":"\u041A\u043E\u043C\u043C\u0435\u043D\u0442\u0430\u0440\u0438\u0439","doctors.pending":"\u041D\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0435","doctors.reject":"\u041E\u0442\u043A\u043B\u043E\u043D\u0438\u0442\u044C","doctors.rejected":"\u041E\u0442\u043A\u043B\u043E\u043D\u0451\u043D","doctors.schemaHint":"\u0421\u0435\u0440\u0432\u0435\u0440 \u0441\u043E\u0437\u0434\u0430\u0451\u0442 \u0438\u0445. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u043F\u044B\u0442\u043A\u0443 \u0447\u0443\u0442\u044C \u043F\u043E\u0437\u0436\u0435.","doctors.schemaMissing":"\u0422\u0430\u0431\u043B\u0438\u0446\u044B \u0432\u0440\u0430\u0447\u0435\u0439 \u0435\u0449\u0451 \u043D\u0435 \u0433\u043E\u0442\u043E\u0432\u044B","doctors.serverError":"\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0432\u0440\u0430\u0447\u0435\u0439","doctors.serverHint":"\u0421\u0431\u043E\u0439 \u0437\u0430\u043F\u0438\u0441\u0430\u043D \u0432 \u0436\u0443\u0440\u043D\u0430\u043B \u0441\u0435\u0440\u0432\u0435\u0440\u0430.","doctors.specialty":"\u0421\u043F\u0435\u0446\u0438\u0430\u043B\u044C\u043D\u043E\u0441\u0442\u044C","doctors.status":"\u0421\u0442\u0430\u0442\u0443\u0441","doctors.sub":"\u041D\u0430\u0437\u043D\u0430\u0447\u0430\u0442\u044C \u043C\u043E\u0436\u043D\u043E \u0442\u043E\u043B\u044C\u043A\u043E \u043F\u043E\u0441\u043B\u0435 \u043E\u0434\u043E\u0431\u0440\u0435\u043D\u0438\u044F.","doctors.unverified":"\u041D\u0435 \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u043E","doctors.view":"\u041E\u0442\u043A\u0440\u044B\u0442\u044C \u043B\u0438\u0446\u0435\u043D\u0437\u0438\u044E","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"\u041D\u0443\u0436\u043D\u044B \u043F\u0440\u0430\u0432\u0430 \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430","err.badRequest":"\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0437\u0430\u043F\u0440\u043E\u0441","err.busy":"\u0421\u0435\u0440\u0432\u0435\u0440 \u0437\u0430\u043D\u044F\u0442. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u043F\u044B\u0442\u043A\u0443 \u043F\u043E\u0437\u0436\u0435.","err.conflict":"\u041A\u043E\u043D\u0444\u043B\u0438\u043A\u0442 \u0441 \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u044E\u0449\u0435\u0439 \u0437\u0430\u043F\u0438\u0441\u044C\u044E","err.deviceNotFound":"\u0422\u0430\u043A\u043E\u0433\u043E \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0430 \u043D\u0435\u0442","err.forbidden":"\u0423 \u0432\u0430\u0441 \u043D\u0435\u0442 \u043F\u0440\u0430\u0432 \u043D\u0430 \u044D\u0442\u043E \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0435","err.generic":"\u041E\u043F\u0435\u0440\u0430\u0446\u0438\u044F \u043D\u0435 \u0432\u044B\u043F\u043E\u043B\u043D\u0435\u043D\u0430 ({status})","err.gmailRequired":"\u041F\u0440\u0438\u0432\u044F\u0437\u0430\u043D\u043D\u0430\u044F \u043F\u043E\u0447\u0442\u0430 \u0434\u043E\u043B\u0436\u043D\u0430 \u0431\u044B\u0442\u044C \u0430\u0434\u0440\u0435\u0441\u043E\u043C Gmail","err.invalidCredentials":"\u041D\u0435\u0432\u0435\u0440\u043D\u043E\u0435 \u0438\u043C\u044F \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044F \u0438\u043B\u0438 \u043F\u0430\u0440\u043E\u043B\u044C","err.network":"\u041D\u0435\u0442 \u0441\u0432\u044F\u0437\u0438 \u0441 \u0441\u0435\u0440\u0432\u0435\u0440\u043E\u043C","err.notFound":"\u041D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E","err.profileInvalid":"\u0412\u043E\u0437\u0440\u0430\u0441\u0442 \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u0446\u0435\u043B\u044B\u043C \u0447\u0438\u0441\u043B\u043E\u043C \u043E\u0442 0 \u0434\u043E 130","err.relogin":"\u0412\u043E\u0439\u0434\u0438\u0442\u0435 \u0441\u043D\u043E\u0432\u0430","err.saveDevice":"\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0441\u0431\u043E\u0440\u0449\u0438\u043A","err.server":"\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u0435\u0440\u0432\u0435\u0440\u0430. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u043F\u044B\u0442\u043A\u0443 \u043F\u043E\u0437\u0436\u0435.","err.tooLarge":"\u0417\u0430\u043F\u0440\u043E\u0441 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439","export.csv":"\u0421\u043E\u0431\u044B\u0442\u0438\u044F CSV","export.csvHint":"\u0412\u0440\u0435\u043C\u044F \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u0438\u044F, \u0441\u0431\u043E\u0440\u0449\u0438\u043A \u0438 \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u044F","export.failed":"\u041E\u0448\u0438\u0431\u043A\u0430 \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430","export.json":"\u0421\u043E\u0431\u044B\u0442\u0438\u044F JSON","export.jsonHint":"\u0418\u0441\u0445\u043E\u0434\u043D\u044B\u0439 \u0436\u0443\u0440\u043D\u0430\u043B \u043A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0439","export.note":"\u042D\u043A\u0441\u043F\u043E\u0440\u0442\u0438\u0440\u0443\u044E\u0442\u0441\u044F \u0438\u0441\u0445\u043E\u0434\u043D\u044B\u0435 \u043A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0438 \u0438 \u0441\u0432\u043E\u0434\u043A\u0438 \u0441\u0435\u0440\u0432\u0435\u0440\u0430. \u0411\u0435\u0437 \u044D\u0442\u0430\u043B\u043E\u043D\u043D\u044B\u0445 \u0434\u0430\u043D\u043D\u044B\u0445 \u0434\u043E\u043B\u0438 RQ \u0440\u0430\u0432\u043D\u044B not_evaluable \u0438 \u043D\u0435 \u0434\u043E\u043B\u0436\u043D\u044B \u043F\u0440\u0435\u0434\u0441\u0442\u0430\u0432\u043B\u044F\u0442\u044C\u0441\u044F \u043A\u0430\u043A \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u044B \u0434\u0438\u0441\u0441\u0435\u0440\u0442\u0430\u0446\u0438\u0438.","export.recon":"\u0421\u0432\u0435\u0440\u043A\u0430 JSON","export.reconHint":"\u0421\u0447\u0451\u0442\u0447\u0438\u043A\u0438 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u044B\u0445, \u0434\u0443\u0431\u043B\u0438\u043A\u0430\u0442\u043E\u0432 \u0438 \u043A\u043E\u043D\u0444\u043B\u0438\u043A\u0442\u043E\u0432","export.rq1":"RQ1 JSON","export.rq1Hint":"\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435 \u0438 \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0430 \u043D\u0430\u043F\u043E\u043C\u0438\u043D\u0430\u043D\u0438\u0439","export.rq2":"RQ2 JSON","export.rq2Hint":"\u041C\u0430\u0442\u0440\u0438\u0446\u0430 \u043E\u0448\u0438\u0431\u043E\u043A \u043F\u043E \u044D\u0442\u0430\u043B\u043E\u043D\u0443","export.rq3":"RQ3 JSON","export.rq3Hint":"\u041A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438","export.rq4":"RQ4 JSON","export.rq4Hint":"\u0417\u0430\u0434\u0430\u0447\u0438 \u0438 SUS","filter.account":"\u0410\u043A\u043A\u0430\u0443\u043D\u0442","filter.allAccounts":"\u0412\u0441\u0435 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u044B","filter.allDevices":"\u0412\u0441\u0435 \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0438","filter.allTypes":"\u0412\u0441\u0435 \u0442\u0438\u043F\u044B","filter.device":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A","filter.time":"\u041F\u0435\u0440\u0438\u043E\u0434","filter.type":"\u0422\u0438\u043F","iso.compatibility":"Compatibility","iso.functional":"Functional suitability","iso.maintainability":"Maintainability","iso.notEvaluable":"Not evaluable yet","iso.note":"Product quality is described with ISO/IEC 25010. A characteristic stays not evaluable until an external review, including at least five doctors, supplies evidence. The console does not invent a score.","iso.performance":"Performance efficiency","iso.portability":"Portability","iso.reliability":"Reliability","iso.security":"Security","iso.title":"ISO/IEC 25010","iso.usability":"Usability","kind.blood_pressure":"\u0422\u043E\u043D\u043E\u043C\u0435\u0442\u0440","kind.collector":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A","kind.heart_rate":"\u041D\u0430\u0433\u0440\u0443\u0434\u043D\u044B\u0439 \u043F\u0443\u043B\u044C\u0441\u043E\u043C\u0435\u0442\u0440","kind.ring":"\u041A\u043E\u043B\u044C\u0446\u043E","kpi.conflictsHint":"\u0421\u043E\u0445\u0440\u0430\u043D\u044F\u0435\u0442\u0441\u044F \u043F\u0435\u0440\u0432\u0430\u044F \u043A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u044F","kpi.devices":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A\u0438","kpi.devicesHint":"\u0417\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0435 \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0438","kpi.duplicatesHint":"\u0422\u043E\u0442 \u0436\u0435 \u0445\u0435\u0448 \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u0435\u043D \u0441\u043D\u043E\u0432\u0430","kpi.events":"\u0412\u0441\u0435\u0433\u043E \u0441\u043E\u0431\u044B\u0442\u0438\u0439","kpi.eventsHint":"\u0412\u0441\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u044B","kpi.none":"\u041D\u0435\u0442","kpi.today":"\u0421\u043E\u0431\u044B\u0442\u0438\u044F \u0437\u0430 \u0441\u0435\u0433\u043E\u0434\u043D\u044F","kpi.todayHint":"\u0412\u0440\u0435\u043C\u044F \u0428\u0430\u043D\u0445\u0430\u044F \xB7 \u0441\u0440\u0435\u0434\u0438 \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0445 100","lang.label":"\u042F\u0437\u044B\u043A","lang.name":"\u0420\u0443\u0441\u0441\u043A\u0438\u0439","lang.system":"\u041A\u0430\u043A \u0432 \u0441\u0438\u0441\u0442\u0435\u043C\u0435","login.clientHint":"\u041F\u0430\u0446\u0438\u0435\u043D\u0442\u044B, \u0432\u0440\u0430\u0447\u0438 \u0438 \u043F\u043E\u043C\u043E\u0449\u043D\u0438\u043A\u0438 \u0432\u0445\u043E\u0434\u044F\u0442 \u0447\u0435\u0440\u0435\u0437 Gmail \u0432 \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u0438. \u042D\u0442\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u0442\u043E\u043B\u044C\u043A\u043E \u043A\u043E\u043D\u0441\u043E\u043B\u044C \u0434\u0430\u043D\u043D\u044B\u0445.","login.download":"\u0421\u043A\u0430\u0447\u0430\u0442\u044C \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u0435 Android","login.downloadHint":"\u041F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u0435 \u043C\u043E\u0436\u043D\u043E \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u044C \u043D\u0430 \u0441\u0432\u043E\u0439 \u0442\u0435\u043B\u0435\u0444\u043E\u043D. \u042D\u0442\u043E\u0442 \u043F\u0430\u043A\u0435\u0442 \u043F\u0440\u0435\u0434\u043D\u0430\u0437\u043D\u0430\u0447\u0435\u043D \u0434\u043B\u044F 64-\u0431\u0438\u0442\u043D\u044B\u0445 \u0442\u0435\u043B\u0435\u0444\u043E\u043D\u043E\u0432 Android.","login.failed":"\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0432\u043E\u0439\u0442\u0438","login.foot":"\u041A\u043E\u043D\u0441\u043E\u043B\u044C \u043F\u043E\u043A\u0430\u0437\u044B\u0432\u0430\u0435\u0442 \u0442\u043E\u043B\u044C\u043A\u043E \u043A\u043E\u043F\u0438\u0438, \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u043D\u044B\u0435 \u0441\u0435\u0440\u0432\u0435\u0440\u043E\u043C. \u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0435 100 \u0441\u0442\u0440\u043E\u043A \u2014 \u043D\u0435 \u043E\u0442\u0447\u0451\u0442 \u043E \u043F\u043E\u0442\u0435\u0440\u044F\u0445 \u0438 \u043D\u0435 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u044B \u0434\u0438\u0441\u0441\u0435\u0440\u0442\u0430\u0446\u0438\u0438.","login.hidePassword":"\u0421\u043A\u0440\u044B\u0442\u044C","login.password":"\u041F\u0430\u0440\u043E\u043B\u044C","login.role":"\u0412\u0445\u043E\u0434 \u0434\u043B\u044F \u043E\u043F\u0435\u043A\u0443\u043D\u0430 / \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430","login.showPassword":"\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u044C","login.submit":"\u0412\u043E\u0439\u0442\u0438","login.username":"\u0418\u043C\u044F \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044F","nav.collect":"\u0421\u0431\u043E\u0440 \u043F\u043E Bluetooth","nav.devices":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A\u0438","nav.doctors":"\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0432\u0440\u0430\u0447\u0435\u0439","nav.exports":"\u042D\u043A\u0441\u043F\u043E\u0440\u0442","nav.overview":"\u041E\u0431\u0437\u043E\u0440","nav.reconcile":"\u0421\u0432\u0435\u0440\u043A\u0430","nav.records":"\u0417\u0430\u043F\u0438\u0441\u0438","nav.research":"\u0418\u0441\u0441\u043B\u0435\u0434\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0435 \u043C\u0435\u0442\u0440\u0438\u043A\u0438","nav.settings":"\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438","nav.users":"\u0417\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0435","op.AUTH_FAILURE":"\u041E\u0448\u0438\u0431\u043A\u0430 \u0430\u0443\u0442\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0446\u0438\u0438","op.BLE_DISCONNECTED":"Bluetooth \u043E\u0442\u043A\u043B\u044E\u0447\u0451\u043D","op.CLOCK_DEGRADED":"\u0427\u0430\u0441\u044B \u043D\u0435\u043D\u0430\u0434\u0451\u0436\u043D\u044B","op.NETWORK_DEGRADED":"\u0421\u0435\u0442\u044C \u0443\u0445\u0443\u0434\u0448\u0435\u043D\u0430","op.NOMINAL":"\u041D\u043E\u0440\u043C\u0430","pager.label":"\u0421\u0442\u0440. {page} \u0438\u0437 {pages} \xB7 {total, plural, one{# \u0441\u0442\u0440\u043E\u043A\u0430} few{# \u0441\u0442\u0440\u043E\u043A\u0438} many{# \u0441\u0442\u0440\u043E\u043A} other{# \u0441\u0442\u0440\u043E\u043A\u0438}}","pager.next":"\u0414\u0430\u043B\u0435\u0435","pager.none":"\u041F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0445 \u0437\u0430\u043F\u0438\u0441\u0435\u0439 \u043D\u0435\u0442","pager.prev":"\u041D\u0430\u0437\u0430\u0434","pair.copied":"\u0421\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u043D\u043E","pair.copy":"\u041A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C","pair.dialogTitle":"\u041A\u043E\u0434 \u0441\u043E\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u044F","pair.generate":"\u0421\u043E\u0437\u0434\u0430\u0442\u044C \u043A\u043E\u0434","pair.note":"\u0421\u0431\u043E\u0440\u0449\u0438\u043A {device} \xB7 \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u0435\u0442 10 \u043C\u0438\u043D\u0443\u0442 \xB7 \u043E\u0434\u043D\u043E\u0440\u0430\u0437\u043E\u0432\u044B\u0439","pair.sub":"\u0414\u0435\u0439\u0441\u0442\u0432\u0443\u0435\u0442 10 \u043C\u0438\u043D\u0443\u0442 \u0438 \u0438\u0441\u0442\u0435\u043A\u0430\u0435\u0442 \u043F\u043E\u0441\u043B\u0435 \u043E\u0434\u043D\u043E\u0433\u043E \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u043D\u0438\u044F.","pair.title":"6-\u0437\u043D\u0430\u0447\u043D\u044B\u0439 \u043A\u043E\u0434 \u0441\u043E\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u044F","profile.age":"Age","profile.female":"Female","profile.male":"Male","profile.sex":"Sex","profile.sexUnset":"Not recorded","profile.unspecified":"Unspecified","range.24h":"24 \u0447\u0430\u0441\u0430","range.30d":"30 \u0434\u043D\u0435\u0439","range.7d":"7 \u0434\u043D\u0435\u0439","range.all":"\u0412\u0441\u0451","range.allTime":"\u0417\u0430 \u0432\u0441\u0451 \u0432\u0440\u0435\u043C\u044F","reading.notDiagnosis":"\u041E\u0434\u043D\u043E \u0438\u0437\u043C\u0435\u0440\u0435\u043D\u0438\u0435 \u2014 \u044D\u0442\u043E \u043D\u0435 \u0434\u0438\u0430\u0433\u043D\u043E\u0437. \u0414\u0438\u0430\u043F\u0430\u0437\u043E\u043D \u043E\u0431\u0449\u0438\u0439 \u0438 \u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F \u043B\u0438\u0447\u043D\u043E\u0439 \u0446\u0435\u043B\u044C\u044E.","reading.range":"\u041E\u0431\u0449\u0438\u0439 \u0440\u0435\u0444\u0435\u0440\u0435\u043D\u0441\u043D\u044B\u0439 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D \u0434\u043B\u044F \u0432\u0437\u0440\u043E\u0441\u043B\u044B\u0445: {range}","reading.ruleSet":"\u041D\u0430\u0431\u043E\u0440 \u043F\u0440\u0430\u0432\u0438\u043B {version}. \u041C\u0435\u0434\u0438\u0446\u0438\u043D\u0441\u043A\u0430\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0435\u0449\u0451 \u043D\u0435 \u043F\u0440\u043E\u0432\u0435\u0434\u0435\u043D\u0430.","reason.missingItem":"\u041D\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u043F\u0443\u043D\u043A\u0442\u0430","reason.noAttempts":"\u041D\u0435\u0442 \u043F\u043E\u043F\u044B\u0442\u043E\u043A \u043F\u0440\u0438\u0451\u043C\u0430","reason.noFired":"\u0412 \u0436\u0443\u0440\u043D\u0430\u043B\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430 \u043D\u0435\u0442 \u0441\u0440\u0430\u0431\u043E\u0442\u0430\u0432\u0448\u0438\u0445 \u043D\u0430\u043F\u043E\u043C\u0438\u043D\u0430\u043D\u0438\u0439","reason.noNegative":"\u041D\u0435\u0442 \u0441\u043E\u043F\u043E\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u043D\u044B\u0445 \u043E\u0442\u0440\u0438\u0446\u0430\u0442\u0435\u043B\u044C\u043D\u044B\u0445 \u044D\u0442\u0430\u043B\u043E\u043D\u043D\u044B\u0445 \u0441\u0442\u0440\u043E\u043A","reason.noObserver":"\u041D\u0435\u0442 \u043F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0445 \u043D\u0430\u043F\u043E\u043C\u0438\u043D\u0430\u043D\u0438\u0439, \u043E\u0442\u043C\u0435\u0447\u0435\u043D\u043D\u044B\u0445 \u043D\u0430\u0431\u043B\u044E\u0434\u0430\u0442\u0435\u043B\u0435\u043C","reason.noPositive":"\u041D\u0435\u0442 \u0441\u043E\u043F\u043E\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u043D\u044B\u0445 \u043F\u043E\u043B\u043E\u0436\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0445 \u044D\u0442\u0430\u043B\u043E\u043D\u043D\u044B\u0445 \u0441\u0442\u0440\u043E\u043A","reason.outOfRange":"\u041F\u0443\u043D\u043A\u0442 \u0432\u043D\u0435 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D\u0430 1\u20135","recon.emptyText":"\u041F\u043E\u0432\u0442\u043E\u0440\u043D\u044B\u0435 \u043E\u0442\u043F\u0440\u0430\u0432\u043A\u0438 \u0441 \u0442\u0435\u043C \u0436\u0435 \u0441\u043E\u0434\u0435\u0440\u0436\u0438\u043C\u044B\u043C \u0437\u0434\u0435\u0441\u044C \u043D\u0435 \u043E\u0442\u043E\u0431\u0440\u0430\u0436\u0430\u044E\u0442\u0441\u044F.","recon.emptyTitle":"\u041A\u043E\u043D\u0444\u043B\u0438\u043A\u0442\u043E\u0432 \u043D\u0435\u0442","recon.hint":"\u041A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0438 \u0441\u0435\u0440\u0432\u0435\u0440\u0430, \u0430 \u043D\u0435 \u043E\u0446\u0435\u043D\u043A\u0430 \u043F\u043E\u0442\u0435\u0440\u044C","recon.records":"\u041A\u043E\u043D\u0444\u043B\u0438\u043A\u0442\u0443\u044E\u0449\u0438\u0435 \u0437\u0430\u043F\u0438\u0441\u0438","recon.sub":"\u0415\u0441\u043B\u0438 event_id \u043F\u0440\u0438\u0445\u043E\u0434\u0438\u0442 \u0441 \u0434\u0440\u0443\u0433\u0438\u043C payload_hash, \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u0435\u0442\u0441\u044F \u043F\u0435\u0440\u0432\u0430\u044F \u043A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u044F.","records.emptyText":"\u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0434\u0440\u0443\u0433\u043E\u0439 \u0442\u0438\u043F, \u0441\u0431\u043E\u0440\u0449\u0438\u043A \u0438\u043B\u0438 \u043F\u0435\u0440\u0438\u043E\u0434.","records.emptyTitle":"\u0417\u0430\u043F\u0438\u0441\u0435\u0439 \u043D\u0435\u0442","records.note":"\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0435 100 \u043A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0439. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \u043D\u0430 \u0441\u0442\u0440\u043E\u043A\u0443, \u0447\u0442\u043E\u0431\u044B \u0443\u0432\u0438\u0434\u0435\u0442\u044C \u0438\u0441\u0445\u043E\u0434\u043D\u044B\u0439 JSON.","records.summary":"\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0435\u0435 \u043F\u043E \u043A\u0430\u0436\u0434\u043E\u043C\u0443 \u043F\u043E\u043A\u0430\u0437\u0430\u0442\u0435\u043B\u044E","role.admin":"\u0410\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440","role.caregiver":"\u041E\u043F\u0435\u043A\u0443\u043D","role.doctor":"\u0412\u0440\u0430\u0447","role.patient":"\u041F\u0430\u0446\u0438\u0435\u043D\u0442","role.user":"\u041F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C","rq.ack_rate":"\u0414\u043E\u043B\u044F \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0439","rq.computed":"\u0412\u044B\u0447\u0438\u0441\u043B\u0435\u043D\u043E","rq.delivery_rate":"\u0414\u043E\u043B\u044F \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u043F\u043E \u043D\u0430\u0431\u043B\u044E\u0434\u0430\u0442\u0435\u043B\u044E","rq.duplicate_attempt_rate":"\u0414\u043E\u043B\u044F \u043F\u043E\u0432\u0442\u043E\u0440\u043D\u044B\u0445 \u043F\u043E\u043F\u044B\u0442\u043E\u043A","rq.fraction":"{num} / {den}","rq.integrity":"\u0411\u0435\u0437 \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0445 \u0437\u0430\u043F\u0438\u0441\u0435\u0439 \u0432\u0441\u0435 \u0434\u043E\u043B\u0438 \u043E\u0441\u0442\u0430\u044E\u0442\u0441\u044F not_evaluable. \u041A\u043E\u043D\u0441\u043E\u043B\u044C \u043D\u0438\u043A\u043E\u0433\u0434\u0430 \u043D\u0435 \u043F\u043E\u0434\u0441\u0442\u0430\u0432\u043B\u044F\u0435\u0442 \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u044B.","rq.loadingText":"RQ1\u2013RQ4 \u0431\u0435\u0440\u0443\u0442\u0441\u044F \u0438\u0437 \u043A\u043E\u043D\u0435\u0447\u043D\u044B\u0445 \u0442\u043E\u0447\u0435\u043A \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430.","rq.loadingTitle":"\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 \u0438\u0441\u0441\u043B\u0435\u0434\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0445 \u043C\u0435\u0442\u0440\u0438\u043A","rq.miss_rate":"\u0414\u043E\u043B\u044F \u043F\u0440\u043E\u043F\u0443\u0441\u043A\u043E\u0432","rq.notEvaluable":"\u041F\u043E\u043A\u0430 \u043D\u0435\u043B\u044C\u0437\u044F \u043E\u0446\u0435\u043D\u0438\u0442\u044C","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"\u0414\u043E\u043B\u0438 \u0438\u0437 \u0436\u0443\u0440\u043D\u0430\u043B\u0430 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430 \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u044E\u0442 \u0442\u043E\u043B\u044C\u043A\u043E \u0441\u043E\u0431\u044B\u0442\u0438\u044F \u043D\u0430\u043F\u043E\u043C\u0438\u043D\u0430\u043D\u0438\u0439. \u0414\u043E\u043B\u044F \u0434\u043E\u0441\u0442\u0430\u0432\u043A\u0438 \u043F\u043E \u043D\u0430\u0431\u043B\u044E\u0434\u0430\u0442\u0435\u043B\u044E \u043E\u0441\u0442\u0430\u0451\u0442\u0441\u044F not_evaluable, \u043F\u043E\u043A\u0430 \u0432 \u043D\u0435\u0437\u0430\u0432\u0438\u0441\u0438\u043C\u043E\u043C \u0436\u0443\u0440\u043D\u0430\u043B\u0435 \u043D\u0435\u0442 \u043F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0445 \u0441\u0442\u0440\u043E\u043A. \u041F\u0443\u0441\u0442\u043E\u0439 \u0432\u044B\u0432\u043E\u0434 \u2014 \u043D\u0435 \u0438\u0437\u043C\u0435\u0440\u0435\u043D\u043D\u044B\u0439 \u043D\u043E\u043B\u044C.","rq.note2":"\u0412 \u043C\u0430\u0442\u0440\u0438\u0446\u0443 \u043E\u0448\u0438\u0431\u043E\u043A \u0432\u0445\u043E\u0434\u044F\u0442 \u0442\u043E\u043B\u044C\u043A\u043E \u044D\u0442\u0430\u043B\u043E\u043D\u043D\u044B\u0435 \u0441\u0442\u0440\u043E\u043A\u0438 \u0441 \u0442\u0435\u043C\u0438 \u0436\u0435 device_id \u0438 match_key, \u0447\u0442\u043E \u0438 \u0443 \u0441\u043E\u0431\u044B\u0442\u0438\u044F \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430. \u041D\u0435\u0441\u043E\u043F\u043E\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u043D\u044B\u0435 \u0441\u0442\u0440\u043E\u043A\u0438 \u043D\u0435 \u0441\u0447\u0438\u0442\u0430\u044E\u0442\u0441\u044F \u043E\u0448\u0438\u0431\u043A\u0430\u043C\u0438.","rq.note3":"\u041F\u043E\u0434\u0441\u0447\u0438\u0442\u044B\u0432\u0430\u044E\u0442\u0441\u044F \u043F\u043E\u043F\u044B\u0442\u043A\u0438 \u043F\u0440\u0438\u0451\u043C\u0430 \u043D\u0430 \u0441\u0435\u0440\u0432\u0435\u0440\u0435. \u041E\u0436\u0438\u0434\u0430\u044E\u0449\u0438\u0435 \u0441\u043E\u0431\u044B\u0442\u0438\u044F, \u043D\u0435 \u043F\u043E\u043A\u0438\u043D\u0443\u0432\u0448\u0438\u0435 \u0442\u0435\u043B\u0435\u0444\u043E\u043D, \u0437\u0434\u0435\u0441\u044C \u043D\u0435 \u0432\u0438\u0434\u043D\u044B. \u042D\u0442\u043E \u043D\u0435 \u043E\u0446\u0435\u043D\u043A\u0430 \u043F\u043E\u0442\u0435\u0440\u0438 \u0434\u0430\u043D\u043D\u044B\u0445.","rq.note4":"SUS \u0440\u0430\u0441\u0441\u0447\u0438\u0442\u044B\u0432\u0430\u0435\u0442\u0441\u044F \u0442\u043E\u043B\u044C\u043A\u043E \u043F\u0440\u0438 \u043D\u0430\u043B\u0438\u0447\u0438\u0438 \u0432\u0441\u0435\u0445 \u043E\u0442\u0432\u0435\u0442\u043E\u0432 q1\u2013q10. \u041F\u0440\u043E\u043F\u0443\u0449\u0435\u043D\u043D\u044B\u0439 \u043F\u0443\u043D\u043A\u0442 \u043D\u0435 \u0434\u0430\u0451\u0442 \u0438\u0442\u043E\u0433\u043E\u0432\u043E\u0439 \u0441\u0443\u043C\u043C\u044B. \u0421\u0447\u0451\u0442\u0447\u0438\u043A\u0438 \u0437\u0430\u0434\u0430\u0447 \u2014 \u044D\u0442\u043E \u0437\u0430\u0444\u0438\u043A\u0441\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0435 \u0438\u0441\u0445\u043E\u0434\u044B, \u0430 \u043D\u0435 \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043D\u043D\u043E\u0435 \u044D\u0442\u0438\u0447\u0435\u0441\u043A\u043E\u0435 \u0438\u0441\u0441\u043B\u0435\u0434\u043E\u0432\u0430\u043D\u0438\u0435.","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"\u041F\u043E\u043B\u043D\u043E\u0442\u0430","rq.rq1":"RQ1 \u041D\u0430\u043F\u043E\u043C\u0438\u043D\u0430\u043D\u0438\u044F","rq.rq2":"RQ2 \u042D\u0442\u0430\u043B\u043E\u043D\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435","rq.rq3":"RQ3 \u041A\u0432\u0438\u0442\u0430\u043D\u0446\u0438\u0438","rq.rq4":"RQ4 \u0423\u0434\u043E\u0431\u0441\u0442\u0432\u043E","rq.specificity":"\u0421\u043F\u0435\u0446\u0438\u0444\u0438\u0447\u043D\u043E\u0441\u0442\u044C","rq.stored":"\u0421\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u043E","rq.summary":"\u0421\u0432\u043E\u0434\u043A\u0430","rq.sus":"SUS {status}","rq.unmatched":"\u041D\u0435\u0441\u043E\u043F\u043E\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u043D\u044B\u0435 \u044D\u0442\u0430\u043B\u043E\u043D\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435, \u043D\u0435 \u0441\u0447\u0438\u0442\u0430\u044E\u0442\u0441\u044F \u043E\u0448\u0438\u0431\u043A\u0430\u043C\u0438","series.blood_pressure":"\u0421\u0438\u0441\u0442\u043E\u043B\u0438\u0447\u0435\u0441\u043A\u043E\u0435 \u0434\u0430\u0432\u043B\u0435\u043D\u0438\u0435","series.heart_rate":"\u041F\u0443\u043B\u044C\u0441","series.hrv":"\u0412\u0430\u0440\u0438\u0430\u0431\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C \u0441\u0435\u0440\u0434\u0435\u0447\u043D\u043E\u0433\u043E \u0440\u0438\u0442\u043C\u0430","series.spo2":"\u041A\u0438\u0441\u043B\u043E\u0440\u043E\u0434 \u0432 \u043A\u0440\u043E\u0432\u0438","series.steps":"\u0428\u0430\u0433\u0438","series.stress":"\u0421\u0442\u0440\u0435\u0441\u0441","series.temperature":"\u0422\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430 \u0442\u0435\u043B\u0430","settings.deviceId":"ID \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0430","settings.googleAndroid":"\u0418\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 \u043A\u043B\u0438\u0435\u043D\u0442\u0430 Android","settings.googleEnabled":"\u041F\u0435\u0440\u0435\u043A\u043B\u044E\u0447\u0430\u0442\u0435\u043B\u044C Google","settings.googleIos":"\u0418\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 \u043A\u043B\u0438\u0435\u043D\u0442\u0430 iOS","settings.googleOff":"\u0412\u044B\u043A\u043B","settings.googleOn":"\u0412\u043A\u043B","settings.googleRedirect":"URI \u043F\u0435\u0440\u0435\u043D\u0430\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u044F","settings.googleSave":"\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0432\u0445\u043E\u0434 Google","settings.googleSaved":"\u0412\u0445\u043E\u0434 Google \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D","settings.googleSecret":"\u0421\u0435\u043A\u0440\u0435\u0442 \u043A\u043B\u0438\u0435\u043D\u0442\u0430","settings.googleSecretHint":"\u041E\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u043F\u043E\u043B\u0435 \u043F\u0443\u0441\u0442\u044B\u043C, \u0447\u0442\u043E\u0431\u044B \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0442\u0435\u043A\u0443\u0449\u0438\u0439 \u0441\u0435\u043A\u0440\u0435\u0442.","settings.googleSecretMissing":"\u0421\u0435\u043A\u0440\u0435\u0442 \u043D\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D","settings.googleSecretSet":"\u0421\u0435\u043A\u0440\u0435\u0442 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D","settings.googleSub":"\u041F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u0435 \u043C\u043E\u0436\u0435\u0442 \u0447\u0438\u0442\u0430\u0442\u044C \u0438\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440\u044B \u043A\u043B\u0438\u0435\u043D\u0442\u043E\u0432. \u0421\u0435\u043A\u0440\u0435\u0442 \u0445\u0440\u0430\u043D\u0438\u0442\u0441\u044F \u0442\u043E\u043B\u044C\u043A\u043E \u043D\u0430 \u0441\u0435\u0440\u0432\u0435\u0440\u0435 \u0438 \u0446\u0435\u043B\u0438\u043A\u043E\u043C \u043D\u0435 \u0432\u043E\u0437\u0432\u0440\u0430\u0449\u0430\u0435\u0442\u0441\u044F.","settings.googleTitle":"\u0412\u0445\u043E\u0434 \u0447\u0435\u0440\u0435\u0437 Google","settings.googleWeb":"\u0418\u0434\u0435\u043D\u0442\u0438\u0444\u0438\u043A\u0430\u0442\u043E\u0440 \u0432\u0435\u0431-\u043A\u043B\u0438\u0435\u043D\u0442\u0430","settings.lockText":"\u041E\u043F\u0435\u043A\u0443\u043D\u044B \u043C\u043E\u0433\u0443\u0442 \u043F\u0440\u043E\u0441\u043C\u0430\u0442\u0440\u0438\u0432\u0430\u0442\u044C \u0434\u0430\u043D\u043D\u044B\u0435. \u0420\u0435\u0433\u0438\u0441\u0442\u0440\u0430\u0446\u0438\u044F \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u043E\u0432 \u0438 \u043A\u043E\u0434\u044B \u0441\u043E\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u044F \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B \u0442\u043E\u043B\u044C\u043A\u043E \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u0430\u043C.","settings.lockTitle":"\u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440","settings.register":"\u0417\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u0442\u044C","settings.registerSub":"\u0414\u043B\u044F \u0442\u0435\u043B\u0435\u0444\u043E\u043D\u043E\u0432, \u043A\u043E\u0442\u043E\u0440\u044B\u0435 \u043D\u0435 \u0437\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u043B\u0438\u0441\u044C \u0441\u0430\u043C\u0438.","settings.registerTitle":"\u0420\u0435\u0433\u0438\u0441\u0442\u0440\u0430\u0446\u0438\u044F \u0441\u0431\u043E\u0440\u0449\u0438\u043A\u0430","side.note":"\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0435 100 \u0441\u0442\u0440\u043E\u043A \u2014 \u044D\u0442\u043E \u043E\u0431\u0437\u043E\u0440\u043D\u043E\u0435 \u043F\u0440\u0435\u0434\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u0438\u0435, \u0430 \u043D\u0435 \u043E\u0442\u0447\u0451\u0442 \u043E \u043F\u043E\u0442\u0435\u0440\u044F\u0445, \u0438 \u0438\u0445 \u043D\u0435\u043B\u044C\u0437\u044F \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u044C \u043A\u0430\u043A \u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u044B \u0434\u0438\u0441\u0441\u0435\u0440\u0442\u0430\u0446\u0438\u0438.","status.invalid_data":"\u041D\u0435\u0434\u0435\u0439\u0441\u0442\u0432\u0438\u0442\u0435\u043B\u044C\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435","status.needs_attention":"\u0422\u0440\u0435\u0431\u0443\u0435\u0442 \u0432\u043D\u0438\u043C\u0430\u043D\u0438\u044F","status.no_data":"\u041D\u0435\u0442 \u0434\u0430\u043D\u043D\u044B\u0445","status.none":"\u041D\u0435\u0442 \u043E\u0442\u0447\u0451\u0442\u043E\u0432","status.not_rated":"\u041D\u0435 \u043E\u0446\u0435\u043D\u0435\u043D\u043E","status.online":"\u0412 \u0441\u0435\u0442\u0438","status.out_of_date":"\u0421\u0442\u0430\u0440\u0448\u0435 24 \u0447\u0430\u0441\u043E\u0432","status.prompt_assessment":"\u041D\u0443\u0436\u043D\u0430 \u0441\u043A\u043E\u0440\u0430\u044F \u043E\u0446\u0435\u043D\u043A\u0430","status.stale":"\u0421\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044F \u0443\u0441\u0442\u0430\u0440\u0435\u043B\u0430","status.within_range":"\u0412 \u043F\u0440\u0435\u0434\u0435\u043B\u0430\u0445 \u0440\u0435\u0444\u0435\u0440\u0435\u043D\u0441\u043D\u043E\u0433\u043E \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D\u0430","task.abandoned":"\u041F\u0440\u0435\u0440\u0432\u0430\u043D\u043E","task.assisted":"\u0421 \u043F\u043E\u043C\u043E\u0449\u044C\u044E","task.not_started":"\u041D\u0435 \u043D\u0430\u0447\u0430\u0442\u043E","task.unassisted":"\u0411\u0435\u0437 \u043F\u043E\u043C\u043E\u0449\u0438","time.noReport":"\u041E\u0442\u0447\u0451\u0442\u043E\u0432 \u043F\u043E\u043A\u0430 \u043D\u0435\u0442","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"\u0412\u0440\u0435\u043C\u044F \u043D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043D\u043E","title.doctors":"\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0432\u0440\u0430\u0447\u0435\u0439","title.research":"\u0418\u0441\u0441\u043B\u0435\u0434\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0435 \u043C\u0435\u0442\u0440\u0438\u043A\u0438 RQ1\u2013RQ4","title.users":"\u0417\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0435","topbar.menu":"\u041E\u0442\u043A\u0440\u044B\u0442\u044C \u043D\u0430\u0432\u0438\u0433\u0430\u0446\u0438\u044E","topbar.never":"\u0415\u0449\u0451 \u043D\u0435 \u043E\u0431\u043D\u043E\u0432\u043B\u044F\u043B\u043E\u0441\u044C","topbar.refresh":"\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C","topbar.updated":"\u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u043E {time}","type.blood_pressure":"\u0414\u0430\u0432\u043B\u0435\u043D\u0438\u0435","type.care_attention":"\u0412\u043D\u0438\u043C\u0430\u043D\u0438\u0435 \u0443\u0445\u043E\u0434\u0430","type.data_gap":"\u041F\u0440\u043E\u0431\u0435\u043B \u0432 \u0434\u0430\u043D\u043D\u044B\u0445","type.gesture":"\u0416\u0435\u0441\u0442","type.heart_rate":"\u041F\u0443\u043B\u044C\u0441","type.hrv":"\u0412\u0430\u0440\u0438\u0430\u0431\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C \u0440\u0438\u0442\u043C\u0430","type.operating_state":"\u0420\u0430\u0431\u043E\u0447\u0435\u0435 \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435","type.raw_event":"\u041F\u0430\u043A\u0435\u0442 \u043A\u043E\u043B\u044C\u0446\u0430","type.record":"\u0417\u0430\u043F\u0438\u0441\u044C","type.reminder":"\u041D\u0430\u043F\u043E\u043C\u0438\u043D\u0430\u043D\u0438\u0435","type.sleep":"\u0421\u043E\u043D","type.sleep_session":"\u041F\u0435\u0440\u0438\u043E\u0434 \u0441\u043D\u0430","type.spo2":"\u041A\u0438\u0441\u043B\u043E\u0440\u043E\u0434 \u0432 \u043A\u0440\u043E\u0432\u0438","type.steps":"\u0428\u0430\u0433\u0438","type.stress":"\u0421\u0442\u0440\u0435\u0441\u0441","type.sus":"\u0410\u043D\u043A\u0435\u0442\u0430 SUS","type.temperature":"\u0422\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430 \u0442\u0435\u043B\u0430","type.usability_task":"\u0417\u0430\u0434\u0430\u0447\u0430 \u044E\u0437\u0430\u0431\u0438\u043B\u0438\u0442\u0438","type.worn_state":"\u041D\u043E\u0448\u0435\u043D\u0438\u0435","user.logout":"\u0412\u044B\u0439\u0442\u0438","user.signedIn":"\u0412\u0445\u043E\u0434 \u0432\u044B\u043F\u043E\u043B\u043D\u0435\u043D","users.actions":"\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u044F","users.add":"\u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C \u0430\u043A\u043A\u0430\u0443\u043D\u0442","users.colCreated":"\u0420\u0435\u0433\u0438\u0441\u0442\u0440\u0430\u0446\u0438\u044F","users.colEmail":"\u041F\u043E\u0447\u0442\u0430","users.colKind":"\u0410\u043A\u043A\u0430\u0443\u043D\u0442","users.colLastLogin":"\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u0432\u0445\u043E\u0434","users.colName":"\u0418\u043C\u044F","users.colRole":"\u0420\u043E\u043B\u044C","users.colStatus":"\u0421\u0442\u0430\u0442\u0443\u0441","users.disable":"\u041E\u0442\u043A\u043B\u044E\u0447\u0438\u0442\u044C","users.displayName":"\u041E\u0442\u043E\u0431\u0440\u0430\u0436\u0430\u0435\u043C\u043E\u0435 \u0438\u043C\u044F","users.edit":"\u0418\u0437\u043C\u0435\u043D\u0438\u0442\u044C","users.emailBind":"\u041F\u0440\u0438\u0432\u044F\u0437\u0430\u043D\u043D\u044B\u0439 Gmail","users.emptyText":"\u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0434\u0440\u0443\u0433\u043E\u0439 \u0430\u0434\u0440\u0435\u0441 \u0438\u043B\u0438 \u0440\u043E\u043B\u044C.","users.emptyTitle":"\u041D\u0435\u0442 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u0439","users.enable":"\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u044C","users.forbidden":"\u0422\u043E\u043B\u044C\u043A\u043E \u0434\u043B\u044F \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u043E\u0432","users.generate":"\u0421\u043E\u0437\u0434\u0430\u0442\u044C","users.kindClient":"\u041F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u0435","users.kindConsole":"\u041A\u043E\u043D\u0441\u043E\u043B\u044C","users.loading":"\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u0439","users.manage":"\u041F\u0440\u0430\u0432\u0438\u0442\u044C","users.network":"\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u0439","users.neverLogin":"\u0412\u0445\u043E\u0434\u0430 \u043D\u0435 \u0431\u044B\u043B\u043E","users.password":"\u041D\u043E\u0432\u044B\u0439 \u043F\u0430\u0440\u043E\u043B\u044C","users.passwordHint":"\u0421\u043E\u0437\u0434\u0430\u0439\u0442\u0435 \u0441\u043B\u043E\u0436\u043D\u044B\u0439 \u043F\u0430\u0440\u043E\u043B\u044C \u0438 \u043E\u0442\u0440\u0435\u0434\u0430\u043A\u0442\u0438\u0440\u0443\u0439\u0442\u0435 \u0435\u0433\u043E \u043F\u0435\u0440\u0435\u0434 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435\u043C. \u041F\u0443\u0441\u0442\u043E\u0435 \u043F\u043E\u043B\u0435 \u043E\u0441\u0442\u0430\u0432\u043B\u044F\u0435\u0442 \u0442\u0435\u043A\u0443\u0449\u0438\u0439 \u043F\u0430\u0440\u043E\u043B\u044C.","users.role":"\u0420\u043E\u043B\u044C","users.roleAll":"\u0412\u0441\u0435 \u0440\u043E\u043B\u0438","users.save":"\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0430\u043A\u043A\u0430\u0443\u043D\u0442","users.schemaHint":"\u0421\u0435\u0440\u0432\u0435\u0440 \u0441\u043E\u0437\u0434\u0430\u0451\u0442 \u0438\u0445. \u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u043F\u044B\u0442\u043A\u0443 \u0447\u0443\u0442\u044C \u043F\u043E\u0437\u0436\u0435.","users.schemaMissing":"\u0422\u0430\u0431\u043B\u0438\u0446\u044B \u0443\u0447\u0451\u0442\u043D\u044B\u0445 \u0437\u0430\u043F\u0438\u0441\u0435\u0439 \u0435\u0449\u0451 \u043D\u0435 \u0433\u043E\u0442\u043E\u0432\u044B","users.search":"\u0410\u0434\u0440\u0435\u0441 Gmail","users.searchAction":"\u041D\u0430\u0439\u0442\u0438","users.searchHint":"\u041F\u043E\u043B\u043D\u044B\u0439 \u0438\u043B\u0438 \u0447\u0430\u0441\u0442\u0438\u0447\u043D\u044B\u0439 \u0430\u0434\u0440\u0435\u0441","users.serverError":"\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0437\u0430\u0440\u0435\u0433\u0438\u0441\u0442\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0445 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u0439","users.serverHint":"\u0421\u0431\u043E\u0439 \u0437\u0430\u043F\u0438\u0441\u0430\u043D \u0432 \u0436\u0443\u0440\u043D\u0430\u043B \u0441\u0435\u0440\u0432\u0435\u0440\u0430. \u0414\u0430\u043D\u043D\u044B\u0435 \u0443\u0447\u0451\u0442\u043D\u044B\u0445 \u0437\u0430\u043F\u0438\u0441\u0435\u0439 \u043D\u0435 \u043F\u043E\u043A\u0430\u0437\u0430\u043D\u044B.","users.statusActive":"\u0410\u043A\u0442\u0438\u0432\u0435\u043D","users.statusDisabled":"\u041E\u0442\u043A\u043B\u044E\u0447\u0451\u043D","users.sub":"\u0418\u0449\u0438\u0442\u0435 \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u044B Gmail \u0438 \u0430\u0434\u043C\u0438\u043D\u0438\u0441\u0442\u0440\u0430\u0442\u043E\u0440\u043E\u0432 \u043A\u043E\u043D\u0441\u043E\u043B\u0438.","users.unbind":"\u041E\u0442\u0432\u044F\u0437\u0430\u0442\u044C \u043F\u043E\u0447\u0442\u0443","users.username":"\u0418\u043C\u044F \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044F","value.bp":"\u0414\u0430\u0432\u043B\u0435\u043D\u0438\u0435 {sys}/{dia} \u043C\u043C \u0440\u0442. \u0441\u0442.","value.bpPulse":"\u0414\u0430\u0432\u043B\u0435\u043D\u0438\u0435 {sys}/{dia} \u043C\u043C \u0440\u0442. \u0441\u0442. \xB7 \u043F\u0443\u043B\u044C\u0441 {pulse}","value.gesture":"\u0416\u0435\u0441\u0442 \xB7 \u2066{hex}\u2069","value.heart_rate":"\u041F\u0443\u043B\u044C\u0441 {bpm} \u0443\u0434/\u043C\u0438\u043D","value.hrv":"\u0412\u0421\u0420 {v} \u043C\u0441","value.minutes":"{v} \u043C\u0438\u043D","value.notWorn":"\u041D\u0435 \u043D\u0430\u0434\u0435\u0442\u043E","value.opState":"\u0420\u0430\u0431\u043E\u0442\u0430 {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"\u041D\u0430\u043F\u043E\u043C\u0438\u043D\u0430\u043D\u0438\u0435 {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"\u041A\u0438\u0441\u043B\u043E\u0440\u043E\u0434 \u0432 \u043A\u0440\u043E\u0432\u0438 {v}%","value.steps":"\u0428\u0430\u0433\u0438 {v}","value.stress":"\u0421\u0442\u0440\u0435\u0441\u0441 {v}","value.temperature":"\u0422\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430 {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"\u041D\u0430\u0434\u0435\u0442\u043E"},"zh-CN":{"advice.invalid_data":"\u6570\u503C\u4E0D\u5B8C\u6574\u6216\u4E0D\u53EF\u80FD\u51FA\u73B0\u3002\u8BF7\u68C0\u67E5\u8BBE\u5907\u5E76\u91CD\u65B0\u6D4B\u91CF\u3002","advice.needs_attention":"\u8BF7\u4F11\u606F\u540E\u518D\u6D4B\u4E00\u6B21\u3002\u82E5\u4ECD\u8D85\u51FA\u8303\u56F4\uFF0C\u8BF7\u544A\u8BC9\u533B\u751F\u6216\u533B\u62A4\u4EBA\u5458\u3002","advice.no_data":"\u6CA1\u6709\u6536\u5230\u6570\u503C\u3002\u8BF7\u91CD\u65B0\u6D4B\u91CF\u3002","advice.not_rated":"\u6B64\u8BFB\u6570\u672A\u4F7F\u7528\u4E00\u822C\u6210\u4EBA\u8303\u56F4\u3002\u8BF7\u5411\u533B\u751F\u786E\u8BA4\u9002\u7528\u7684\u8303\u56F4\u3002","advice.prompt_assessment":"\u8BF7\u4F11\u606F\u4E00\u5206\u949F\u540E\u518D\u6D4B\u4E00\u6B21\u3002\u82E5\u7ED3\u679C\u76F8\u540C\uFF0C\u8BF7\u5C3D\u5FEB\u8054\u7CFB\u533B\u751F\u6216\u533B\u7597\u673A\u6784\u3002\u5982\u6709\u80F8\u75DB\u3001\u547C\u5438\u56F0\u96BE\u3001\u65E0\u529B\u3001\u8BF4\u8BDD\u56F0\u96BE\u6216\u611F\u89C9\u975E\u5E38\u4E0D\u9002\uFF0C\u8BF7\u7ACB\u5373\u62E8\u6253\u5F53\u5730\u6025\u6551\u7535\u8BDD\u3002","advice.skin_temperature":"\u6212\u6307\u5728\u624B\u6307\u5904\u6D4B\u91CF\u3002\u8FD9\u662F\u76AE\u80A4\u6E29\u5EA6\uFF0C\u4E0D\u662F\u4F53\u6E29\uFF0C\u56E0\u6B64\u6CA1\u6709\u9002\u7528\u7684\u8303\u56F4\u3002\u8981\u5224\u65AD\u662F\u5426\u53D1\u70E7\uFF0C\u8BF7\u4F7F\u7528\u4F53\u6E29\u8BA1\u3002","advice.within_range":"\u6309\u5E73\u65F6\u7684\u5B89\u6392\u7EE7\u7EED\u6D4B\u91CF\u3002","app.brand":"\u5065\u5EB7","app.subtitle":"\u6570\u636E\u91C7\u96C6\u7BA1\u7406\u7CFB\u7EDF","app.title":"\u5065\u5EB7\u6570\u636E\u91C7\u96C6\u7BA1\u7406\u7CFB\u7EDF","ble.auto":"\u81EA\u52A8\u91CD\u8FDE\u5DF2\u8FDE\u63A5\u8FC7\u7684\u8BBE\u5907","ble.conflict":"\u51B2\u7A81","ble.connect":"\u8FDE\u63A5\u4F20\u611F\u5668","ble.connected":"\u4F20\u611F\u5668\u5DF2\u8FDE\u63A5\u3002\u8BFB\u6570\u4F1A\u9010\u6761\u4E0A\u4F20\u3002","ble.connecting":"\u6B63\u5728\u6253\u5F00\u84DD\u7259\u9009\u62E9\u5668\u3002","ble.disconnect":"\u65AD\u5F00","ble.disconnected":"\u4F20\u611F\u5668\u5DF2\u65AD\u5F00\u3002\u961F\u5217\u4E2D\u7684\u8BFB\u6570\u4F1A\u7EE7\u7EED\u4E0A\u4F20\u3002","ble.duplicate":"\u91CD\u590D","ble.failed":"\u5931\u8D25","ble.healthBadge":"\u5065\u5EB7\u8BBE\u5907","ble.knownBadge":"\u5DF2\u8FDE\u63A5\u8FC7","ble.knownLive":"\u5DF2\u8FDE\u63A5","ble.knownNone":"\u6B64\u6D4F\u89C8\u5668\u8FD8\u6CA1\u6709\u8FDE\u63A5\u8FC7\u8BBE\u5907\u3002\u8BF7\u5148\u7528\u201C\u8FDE\u63A5\u4F20\u611F\u5668\u201D\u8FDE\u63A5\u4E00\u6B21\u3002","ble.knownNote":"\u5DF2\u8FDE\u63A5\u8FC7\u7684\u5065\u5EB7\u8BBE\u5907\u6392\u5728\u6700\u524D\uFF0C\u5176\u6B21\u662F\u5176\u4ED6\u5065\u5EB7\u8BBE\u5907\uFF0C\u5176\u4F59\u8BBE\u5907\u6392\u5728\u6700\u540E\u3002\u8FD9\u91CC\u7684\u8BBE\u5907\u65E0\u9700\u518D\u6253\u5F00 Chrome \u7684\u9009\u62E9\u7A97\u53E3\u5373\u53EF\u91CD\u8FDE\uFF1BChrome \u9009\u62E9\u7A97\u53E3\u91CC\u7684\u987A\u5E8F\u7531\u6D4F\u89C8\u5668\u51B3\u5B9A\uFF0C\u9875\u9762\u65E0\u6CD5\u66F4\u6539\u3002","ble.knownTitle":"\u6B64\u6D4F\u89C8\u5668\u53EF\u7528\u7684\u8BBE\u5907","ble.knownUnsupported":"\u6B64\u6D4F\u89C8\u5668\u65E0\u6CD5\u5217\u51FA\u5DF2\u8FDE\u63A5\u8FC7\u7684\u8BBE\u5907\u3002\u8BF7\u7528\u201C\u8FDE\u63A5\u4F20\u611F\u5668\u201D\u9009\u62E9\u8BBE\u5907\u3002","ble.needHttps":"\u84DD\u7259\u9700\u8981 HTTPS \u6216 localhost\u3002","ble.otherBadge":"\u5176\u4ED6\u8BBE\u5907","ble.overflow":"\u4E22\u5F03","ble.ownerEmpty":"\u8BF7\u5148\u6DFB\u52A0\u8D26\u53F7\uFF0C\u518D\u6536\u96C6\u6570\u636E\u3002","ble.ownerText":"\u8FD9\u6B21\u8FDE\u63A5\u7684\u8840\u538B\u8BA1\u3001\u5FC3\u7387\u5E26\u6216 Smart Ring \u8BFB\u6570\u4F1A\u8BB0\u5230\u6240\u9009\u8D26\u53F7\u3002","ble.ownerTitle":"\u9009\u62E9\u8D26\u53F7","ble.queued":"\u6392\u961F","ble.reconnect":"\u8FDE\u63A5","ble.reconnecting":"\u6B63\u5728\u91CD\u65B0\u8FDE\u63A5\u4F20\u611F\u5668\u2026","ble.stored":"\u5DF2\u5B58","ble.sub":"\u7528\u8FD9\u53F0\u7535\u8111\u7684\u84DD\u7259\u8BFB\u53D6\u8840\u538B\u8BA1\u3001\u5FC3\u7387\u5E26\u6216 Smart Ring\uFF0C\u5E76\u6309\u4E0E\u624B\u673A\u76F8\u540C\u7684\u4E8B\u4EF6\u5951\u7EA6\u4E0A\u4F20\u3002","ble.syncFailed":"\u65E0\u6CD5\u6CE8\u518C\u91C7\u96C6\u5668\u6216\u8BA1\u7B97\u8BFB\u6570\u54C8\u5E0C\u3002","ble.unnamed":"\u672A\u547D\u540D\u8BBE\u5907","ble.unsupported":"\u8FD9\u4E2A\u6D4F\u89C8\u5668\u6CA1\u6709 Web Bluetooth\u3002\u8BF7\u5728\u7535\u8111\u4E0A\u4F7F\u7528 Chrome \u6216 Edge\u3002","ble.waiting":"\u5C1A\u672A\u8FDE\u63A5\u4F20\u611F\u5668\u3002","chart.aria":"\u8D8B\u52BF\u56FE","chart.empty":"\u8FD8\u6CA1\u6709\u8DB3\u591F\u7684\u6570\u636E\u3002","chart.metric":"\u6307\u6807","chart.needTwo":"\u81F3\u5C11\u9700\u8981\u4E24\u4E2A\u70B9\u624D\u753B\u8D8B\u52BF\u3002","chart.noPoints":"{label}\u5728\u8FD9\u4E2A\u65F6\u95F4\u8303\u56F4\u5185\u8FD8\u6CA1\u6709\u70B9","chart.points":"{label} \xB7 {n, plural, other{# \u4E2A\u70B9}} \xB7 \u670D\u52A1\u5668\u6536\u5230\u65F6\u95F4\uFF08\u4E0A\u6D77\uFF09","chart.sub":"\u6309\u670D\u52A1\u5668\u6536\u5230\u7684\u65F6\u95F4","chart.title":"\u8D8B\u52BF","col.account":"\u8D26\u53F7","col.collector":"\u91C7\u96C6\u7AEF","col.conflicts":"\u51B2\u7A81","col.content":"\u5185\u5BB9","col.device":"\u8BBE\u5907","col.duplicates":"\u91CD\u590D\u786E\u8BA4","col.events":"\u4E8B\u4EF6","col.keptHash":"\u5DF2\u4FDD\u7559\u54C8\u5E0C","col.lastReport":"\u6700\u8FD1\u4E0A\u62A5","col.lateHash":"\u540E\u5230\u54C8\u5E0C","col.name":"\u540D\u79F0","col.opState":"\u8FD0\u884C\u72B6\u6001","col.sensor":"\u4F20\u611F\u5668","col.status":"\u72B6\u6001","col.time":"\u65F6\u95F4","collectors.all":"\u5168\u90E8\u8BBE\u5907","collectors.sub":"\u8D85\u8FC7 15 \u5206\u949F\u6CA1\u6709\u65B0\u56DE\u6267\u4F1A\u6807\u6210\u540C\u6B65\u504F\u65E7","collectors.title":"\u91C7\u96C6\u7AEF\u72B6\u6001","common.close":"\u5173\u95ED","common.loading":"\u6B63\u5728\u8BFB\u53D6","common.wait":"\u7A0D\u7B49\u4E00\u4E0B\u3002","device.counts":"\u4E8B\u4EF6 {events} \xB7 \u51B2\u7A81 {conflicts} \xB7 \u91CD\u590D {duplicates}","device.lastReport":"\u6700\u8FD1\u4E0A\u62A5 {when}","device.noReceipt":"\u8FD8\u6CA1\u6709\u56DE\u6267","device.noSensor":"\u5C1A\u65E0\u4F20\u611F\u5668","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"\u624B\u673A\u6253\u5F00\u5E94\u7528\u540E\u4F1A\u81EA\u52A8\u767B\u8BB0\u3002","devices.emptyTable":"\u767B\u8BB0\u4E4B\u540E\u4F1A\u51FA\u73B0\u5728\u8FD9\u5F20\u8868\u91CC\u3002","devices.emptyTitle":"\u8FD8\u6CA1\u6709\u91C7\u96C6\u7AEF","devices.sub":"\u624B\u673A\u5E94\u7528\u4F1A\u81EA\u52A8\u767B\u8BB0\u3002\u7BA1\u7406\u5458\u4E5F\u53EF\u4EE5\u5728\u8BBE\u7F6E\u91CC\u6DFB\u52A0\u3002","doctors.all":"\u5168\u90E8","doctors.approve":"\u901A\u8FC7","doctors.approved":"\u5DF2\u901A\u8FC7","doctors.credential":"\u884C\u533B\u8D44\u683C\u8BC1","doctors.download":"\u6253\u5F00\u6587\u4EF6","doctors.email":"\u8C37\u6B4C\u90AE\u7BB1","doctors.emailHint":"\u5B8C\u6574\u6216\u90E8\u5206\u90AE\u7BB1","doctors.emptyText":"\u6362\u4E00\u4E2A\u72B6\u6001\u6216\u90AE\u7BB1\u518D\u67E5\u3002","doctors.emptyTitle":"\u6CA1\u6709\u533B\u751F","doctors.hospital":"\u6267\u4E1A\u673A\u6784","doctors.license":"\u8BC1\u4E66\u7F16\u53F7","doctors.loading":"\u6B63\u5728\u52A0\u8F7D\u533B\u751F","doctors.network":"\u65E0\u6CD5\u52A0\u8F7D\u533B\u751F","doctors.note":"\u5BA1\u6838\u610F\u89C1","doctors.pending":"\u5F85\u5BA1\u6838","doctors.reject":"\u62D2\u7EDD","doctors.rejected":"\u5DF2\u62D2\u7EDD","doctors.schemaHint":"\u670D\u52A1\u5668\u6B63\u5728\u5EFA\u8868\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002","doctors.schemaMissing":"\u533B\u751F\u8868\u5C1A\u672A\u5C31\u7EEA","doctors.serverError":"\u65E0\u6CD5\u5217\u51FA\u533B\u751F","doctors.serverHint":"\u5931\u8D25\u5DF2\u8BB0\u5165\u670D\u52A1\u5668\u65E5\u5FD7\u3002","doctors.specialty":"\u79D1\u5BA4","doctors.status":"\u72B6\u6001","doctors.sub":"\u5BA1\u6838\u901A\u8FC7\u540E\uFF0C\u533B\u751F\u624D\u80FD\u5F00\u5904\u65B9\u3002","doctors.unverified":"\u672A\u63D0\u4EA4","doctors.view":"\u67E5\u770B\u8D44\u683C\u8BC1","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"\u9700\u8981\u7BA1\u7406\u5458\u6743\u9650","err.badRequest":"\u8BF7\u6C42\u5185\u5BB9\u6709\u8BEF","err.busy":"\u670D\u52A1\u5668\u7E41\u5FD9\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5","err.conflict":"\u4E0E\u5DF2\u6709\u8BB0\u5F55\u51B2\u7A81","err.deviceNotFound":"\u6CA1\u6709\u8FD9\u4E2A\u91C7\u96C6\u7AEF","err.forbidden":"\u6CA1\u6709\u6743\u9650\u6267\u884C\u8FD9\u4E2A\u64CD\u4F5C","err.generic":"\u64CD\u4F5C\u5931\u8D25\uFF08{status}\uFF09","err.gmailRequired":"\u7ED1\u5B9A\u7684\u90AE\u7BB1\u5FC5\u987B\u662F Gmail \u5730\u5740","err.invalidCredentials":"\u7528\u6237\u540D\u6216\u5BC6\u7801\u9519\u8BEF","err.network":"\u65E0\u6CD5\u8FDE\u63A5\u670D\u52A1\u5668","err.notFound":"\u6CA1\u6709\u627E\u5230","err.profileInvalid":"\u5E74\u9F84\u5FC5\u987B\u662F 0 \u5230 130 \u4E4B\u95F4\u7684\u6574\u6570","err.relogin":"\u8BF7\u91CD\u65B0\u767B\u5F55","err.saveDevice":"\u65E0\u6CD5\u4FDD\u5B58\u91C7\u96C6\u7AEF","err.server":"\u670D\u52A1\u5668\u51FA\u9519\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5","err.tooLarge":"\u8BF7\u6C42\u5185\u5BB9\u8FC7\u5927","export.csv":"\u4E8B\u4EF6 CSV","export.csvHint":"\u56DE\u6267\u65F6\u95F4\u3001\u8BBE\u5907\u548C\u6570\u503C","export.failed":"\u5BFC\u51FA\u5931\u8D25","export.json":"\u4E8B\u4EF6 JSON","export.jsonHint":"\u539F\u59CB\u56DE\u6267\u65E5\u5FD7","export.note":"\u5BFC\u51FA\u7684\u662F\u670D\u52A1\u5668\u539F\u59CB\u56DE\u6267\u548C\u6C47\u603B\u3002\u6CA1\u6709\u5BF9\u7167\u6570\u636E\u65F6 RQ \u6BD4\u7387\u4E3A not_evaluable\uFF0C\u4E0D\u80FD\u5F53\u4F5C\u8BBA\u6587\u7ED3\u679C\u3002","export.recon":"\u5BF9\u8D26 JSON","export.reconHint":"\u5B58\u50A8\u3001\u91CD\u590D\u548C\u51B2\u7A81\u8BA1\u6570","export.rq1":"RQ1 JSON","export.rq1Hint":"\u63D0\u9192\u786E\u8BA4\u4E0E\u9001\u8FBE","export.rq2":"RQ2 JSON","export.rq2Hint":"\u5BF9\u7167\u6DF7\u6DC6\u77E9\u9635","export.rq3":"RQ3 JSON","export.rq3Hint":"\u4E0A\u4F20\u56DE\u6267","export.rq4":"RQ4 JSON","export.rq4Hint":"\u4EFB\u52A1\u4E0E SUS","filter.account":"\u8D26\u53F7","filter.allAccounts":"\u5168\u90E8\u8D26\u53F7","filter.allDevices":"\u5168\u90E8\u8BBE\u5907","filter.allTypes":"\u5168\u90E8\u7C7B\u578B","filter.device":"\u8BBE\u5907","filter.time":"\u65F6\u95F4","filter.type":"\u7C7B\u578B","iso.compatibility":"\u517C\u5BB9\u6027","iso.functional":"\u529F\u80FD\u9002\u5408\u6027","iso.maintainability":"\u53EF\u7EF4\u62A4\u6027","iso.notEvaluable":"\u5C1A\u4E0D\u53EF\u8BC4\u4EF7","iso.note":"\u4EA7\u54C1\u8D28\u91CF\u6309 ISO/IEC 25010 \u63CF\u8FF0\u3002\u5728\u81F3\u5C11\u4E94\u540D\u533B\u751F\u53C2\u52A0\u7684\u5916\u90E8\u8BC4\u5BA1\u7ED9\u51FA\u8BC1\u636E\u4E4B\u524D\uFF0C\u5404\u9879\u4FDD\u6301\u5C1A\u4E0D\u53EF\u8BC4\u4EF7\u3002\u63A7\u5236\u53F0\u4E0D\u4F1A\u7F16\u9020\u5206\u6570\u3002","iso.performance":"\u6027\u80FD\u6548\u7387","iso.portability":"\u53EF\u79FB\u690D\u6027","iso.reliability":"\u53EF\u9760\u6027","iso.security":"\u5B89\u5168\u6027","iso.title":"ISO/IEC 25010","iso.usability":"\u6613\u7528\u6027","kind.blood_pressure":"\u8840\u538B\u8BA1","kind.collector":"\u91C7\u96C6\u7AEF","kind.heart_rate":"\u5FC3\u7387\u5E26","kind.ring":"\u6212\u6307","kpi.conflictsHint":"\u4FDD\u7559\u9996\u6B21\u56DE\u6267","kpi.devices":"\u8BBE\u5907\u6570","kpi.devicesHint":"\u5DF2\u767B\u8BB0\u91C7\u96C6\u7AEF","kpi.duplicatesHint":"\u76F8\u540C\u54C8\u5E0C\u518D\u6B21\u4E0A\u4F20","kpi.events":"\u4E8B\u4EF6\u603B\u6570","kpi.eventsHint":"\u5168\u90E8\u5DF2\u5165\u5E93","kpi.none":"\u5C1A\u65E0","kpi.today":"\u4ECA\u65E5\u4E8B\u4EF6","kpi.todayHint":"\u4E0A\u6D77\u65F6\u533A \xB7 \u6700\u8FD1 100 \u6761\u5185","lang.label":"\u8BED\u8A00","lang.name":"\u7B80\u4F53\u4E2D\u6587","lang.system":"\u8DDF\u968F\u7CFB\u7EDF","login.clientHint":"\u75C5\u4EBA\u3001\u533B\u751F\u548C\u62A4\u7406\u8005\u5728\u5E94\u7528\u91CC\u7528 Gmail \u767B\u5F55\u3002\u8FD9\u4E2A\u9875\u9762\u53EA\u662F\u6570\u636E\u91C7\u96C6\u540E\u53F0\u3002","login.download":"\u4E0B\u8F7D Android \u5E94\u7528","login.downloadHint":"\u53EF\u4EE5\u5728\u81EA\u5DF1\u7684\u624B\u673A\u4E0A\u5B89\u88C5\u5E94\u7528\u3002\u5F53\u524D\u5B89\u88C5\u5305\u9002\u7528\u4E8E 64 \u4F4D\u5B89\u5353\u624B\u673A\u3002","login.failed":"\u767B\u5F55\u5931\u8D25","login.foot":"\u8FD9\u91CC\u53EA\u5C55\u793A\u670D\u52A1\u5668\u5DF2\u7ECF\u6536\u5230\u7684\u526F\u672C\u3002\u6700\u8FD1 100 \u6761\u4E0D\u662F\u4E22\u5931\u6E05\u5355\uFF0C\u4E5F\u4E0D\u80FD\u5F53\u4F5C\u8BBA\u6587\u7ED3\u679C\u3002","login.hidePassword":"\u9690\u85CF","login.password":"\u5BC6\u7801","login.role":"\u62A4\u7406\u8005 / \u7BA1\u7406\u5458\u767B\u5F55","login.showPassword":"\u663E\u793A","login.submit":"\u767B\u5F55","login.username":"\u7528\u6237\u540D","nav.collect":"\u84DD\u7259\u91C7\u96C6","nav.devices":"\u91C7\u96C6\u8BBE\u5907","nav.doctors":"\u533B\u751F\u8D44\u8D28\u5BA1\u6838","nav.exports":"\u6570\u636E\u5BFC\u51FA","nav.overview":"\u6982\u89C8","nav.reconcile":"\u5BF9\u8D26\u4E0E\u51B2\u7A81","nav.records":"\u6570\u636E\u8BB0\u5F55","nav.research":"\u7814\u7A76\u6307\u6807","nav.settings":"\u8BBE\u7F6E","nav.users":"\u6CE8\u518C\u7528\u6237","op.AUTH_FAILURE":"\u8BA4\u8BC1\u5931\u8D25","op.BLE_DISCONNECTED":"\u84DD\u7259\u65AD\u5F00","op.CLOCK_DEGRADED":"\u65F6\u949F\u5F02\u5E38","op.NETWORK_DEGRADED":"\u7F51\u7EDC\u964D\u7EA7","op.NOMINAL":"\u6B63\u5E38","pager.label":"\u7B2C {page} / {pages} \u9875 \xB7 \u5171 {total, plural, other{# \u6761}}","pager.next":"\u4E0B\u4E00\u9875","pager.none":"\u6CA1\u6709\u5339\u914D\u7684\u8BB0\u5F55","pager.prev":"\u4E0A\u4E00\u9875","pair.copied":"\u5DF2\u590D\u5236","pair.copy":"\u590D\u5236","pair.dialogTitle":"\u914D\u5BF9\u7801","pair.generate":"\u751F\u6210\u914D\u5BF9\u7801","pair.note":"\u91C7\u96C6\u7AEF {device} \xB7 10 \u5206\u949F\u5185\u6709\u6548 \xB7 \u53EA\u80FD\u4F7F\u7528\u4E00\u6B21","pair.sub":"10 \u5206\u949F\u5185\u6709\u6548\uFF0C\u624B\u673A\u7528\u4E00\u6B21\u540E\u5931\u6548\u3002","pair.title":"6 \u4F4D\u914D\u5BF9\u7801","profile.age":"\u5E74\u9F84","profile.female":"\u5973","profile.male":"\u7537","profile.sex":"\u6027\u522B","profile.sexUnset":"\u672A\u586B\u5199","profile.unspecified":"\u672A\u8BF4\u660E","range.24h":"24 \u5C0F\u65F6","range.30d":"30 \u5929","range.7d":"7 \u5929","range.all":"\u5168\u90E8","range.allTime":"\u5168\u90E8\u65F6\u95F4","reading.notDiagnosis":"\u5355\u6B21\u8BFB\u6570\u4E0D\u662F\u8BCA\u65AD\u3002\u6B64\u8303\u56F4\u662F\u4E00\u822C\u8303\u56F4\uFF0C\u4E0D\u662F\u4E2A\u4EBA\u76EE\u6807\u3002","reading.range":"\u4E00\u822C\u6210\u4EBA\u53C2\u8003\u8303\u56F4\uFF1A{range}","reading.ruleSet":"\u89C4\u5219\u7248\u672C {version}\u3002\u5C1A\u5F85\u533B\u5B66\u9A8C\u8BC1\u3002","reason.missingItem":"\u7F3A\u5C11\u9898\u76EE","reason.noAttempts":"\u8FD8\u6CA1\u6709\u4E0A\u4F20\u5C1D\u8BD5","reason.noFired":"\u8BBE\u5907\u65E5\u5FD7\u91CC\u6CA1\u6709\u5DF2\u89E6\u53D1\u7684\u63D0\u9192","reason.noNegative":"\u6CA1\u6709\u5339\u914D\u7684\u9634\u6027\u5BF9\u7167\u8BB0\u5F55","reason.noObserver":"\u6CA1\u6709\u89C2\u5BDF\u8005\u6807\u8BB0\u7684\u5408\u683C\u63D0\u9192","reason.noPositive":"\u6CA1\u6709\u5339\u914D\u7684\u9633\u6027\u5BF9\u7167\u8BB0\u5F55","reason.outOfRange":"\u6709\u9898\u76EE\u8D85\u51FA 1\u20135","recon.emptyText":"\u76F8\u540C\u5185\u5BB9\u7684\u91CD\u590D\u4E0A\u4F20\u4E0D\u4F1A\u51FA\u73B0\u5728\u8FD9\u91CC\u3002","recon.emptyTitle":"\u6CA1\u6709\u51B2\u7A81","recon.hint":"\u670D\u52A1\u5668\u56DE\u6267\uFF0C\u4E0D\u662F\u4E22\u5931\u4F30\u8BA1","recon.records":"\u51B2\u7A81\u8BB0\u5F55","recon.sub":"\u76F8\u540C event_id\u3001\u4E0D\u540C payload_hash \u65F6\u4FDD\u7559\u7B2C\u4E00\u4EFD\u56DE\u6267\u3002","records.emptyText":"\u6362\u4E00\u4E2A\u7C7B\u578B\u3001\u8BBE\u5907\u6216\u65F6\u95F4\u8303\u56F4\u3002","records.emptyTitle":"\u6CA1\u6709\u8BB0\u5F55","records.note":"\u6700\u8FD1 100 \u6761\u56DE\u6267\u3002\u70B9\u51FB\u4E00\u884C\u67E5\u770B\u539F\u59CB JSON\u3002","records.summary":"\u5404\u9879\u6700\u8FD1\u4E00\u6B21","role.admin":"\u7BA1\u7406\u5458","role.caregiver":"\u62A4\u7406\u8005","role.doctor":"\u533B\u751F","role.patient":"\u75C5\u4EBA","role.user":"\u7528\u6237","rq.ack_rate":"\u786E\u8BA4\u7387","rq.computed":"\u5DF2\u8BA1\u7B97","rq.delivery_rate":"\u89C2\u5BDF\u8005\u9001\u8FBE\u7387","rq.duplicate_attempt_rate":"\u91CD\u590D\u5C1D\u8BD5\u7387","rq.fraction":"{num} / {den}","rq.integrity":"\u6CA1\u6709\u771F\u5B9E\u8BB0\u5F55\u65F6\uFF0C\u6240\u6709\u6BD4\u7387\u4FDD\u6301 not_evaluable\uFF0C\u7BA1\u7406\u9875\u4E0D\u4F1A\u8865\u9020\u7ED3\u679C\u3002","rq.loadingText":"RQ1 \u5230 RQ4 \u6765\u81EA\u5BFC\u51FA\u63A5\u53E3\u3002","rq.loadingTitle":"\u6B63\u5728\u8BFB\u53D6\u7814\u7A76\u6307\u6807","rq.miss_rate":"\u6F0F\u62A5\u7387","rq.notEvaluable":"\u5C1A\u4E0D\u53EF\u8BA1\u7B97","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"\u8BBE\u5907\u65E5\u5FD7\u6BD4\u7387\u53EA\u4F7F\u7528\u63D0\u9192\u4E8B\u4EF6\u3002\u72EC\u7ACB\u89C2\u5BDF\u8D26\u6CA1\u6709\u5408\u683C\u8BB0\u5F55\u65F6\uFF0C\u89C2\u5BDF\u8005\u9001\u8FBE\u7387\u4FDD\u6301 not_evaluable\u3002\u7A7A\u8F93\u51FA\u4E0D\u4EE3\u8868\u6D4B\u5F97\u7684\u96F6\u3002","rq.note2":"\u53EA\u6709\u4E0E\u8BBE\u5907\u4E8B\u4EF6 device_id \u548C match_key \u90FD\u76F8\u540C\u7684\u5BF9\u7167\u8BB0\u5F55\u624D\u8BA1\u5165\u6DF7\u6DC6\u77E9\u9635\u3002\u672A\u5339\u914D\u7684\u8BB0\u5F55\u4E0D\u7B97\u9519\u8BEF\u3002","rq.note3":"\u8BA1\u6570\u662F\u670D\u52A1\u5668\u6536\u5230\u7684\u4E0A\u4F20\u5C1D\u8BD5\u3002\u4ECE\u672A\u79BB\u5F00\u624B\u673A\u7684\u5F85\u4F20\u4E8B\u4EF6\u5728\u8FD9\u91CC\u770B\u4E0D\u5230\u3002\u8FD9\u4E0D\u662F\u6570\u636E\u4E22\u5931\u4F30\u8BA1\u3002","rq.note4":"\u53EA\u6709 q1 \u5230 q10 \u5168\u90E8\u4F5C\u7B54\u65F6\u624D\u8BA1\u7B97 SUS\u3002\u7F3A\u4E00\u9898\u4E0D\u4F1A\u7B97\u603B\u5206\u3002\u4EFB\u52A1\u8BA1\u6570\u662F\u8BB0\u5F55\u4E0B\u7684\u5904\u7F6E\uFF0C\u4E0D\u4EE3\u8868\u4F26\u7406\u7814\u7A76\u5DF2\u5B8C\u6210\u3002","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"\u53EC\u56DE\u7387","rq.rq1":"RQ1 \u63D0\u9192","rq.rq2":"RQ2 \u5BF9\u7167","rq.rq3":"RQ3 \u56DE\u6267","rq.rq4":"RQ4 \u53EF\u7528\u6027","rq.specificity":"\u7279\u5F02\u5EA6","rq.stored":"\u5DF2\u5B58\u50A8","rq.summary":"\u6C47\u603B","rq.sus":"SUS {status}","rq.unmatched":"\u672A\u5339\u914D\u5BF9\u7167\uFF0C\u4E0D\u8BA1\u5165\u9519\u8BEF","series.blood_pressure":"\u8840\u538B\u6536\u7F29\u538B","series.heart_rate":"\u5FC3\u7387","series.hrv":"\u5FC3\u7387\u53D8\u5F02","series.spo2":"\u8840\u6C27","series.steps":"\u6B65\u6570","series.stress":"\u538B\u529B","series.temperature":"\u4F53\u6E29","settings.deviceId":"\u91C7\u96C6\u7AEF ID","settings.googleAndroid":"Android \u5BA2\u6237\u7AEF ID","settings.googleEnabled":"\u8C37\u6B4C\u767B\u5F55\u5F00\u5173","settings.googleIos":"iOS \u5BA2\u6237\u7AEF ID","settings.googleOff":"\u5173\u95ED","settings.googleOn":"\u5F00\u542F","settings.googleRedirect":"\u91CD\u5B9A\u5411 URI","settings.googleSave":"\u4FDD\u5B58\u8C37\u6B4C\u767B\u5F55","settings.googleSaved":"\u8C37\u6B4C\u767B\u5F55\u5DF2\u4FDD\u5B58","settings.googleSecret":"\u5BA2\u6237\u7AEF\u5BC6\u94A5","settings.googleSecretHint":"\u7559\u7A7A\u5219\u4FDD\u7559\u5DF2\u4FDD\u5B58\u7684\u5BC6\u94A5\u3002","settings.googleSecretMissing":"\u5C1A\u672A\u4FDD\u5B58\u5BC6\u94A5","settings.googleSecretSet":"\u5DF2\u4FDD\u5B58\u5BC6\u94A5","settings.googleSub":"\u5BA2\u6237\u7AEF ID \u53EF\u4F9B\u5E94\u7528\u8BFB\u53D6\u3002\u5BA2\u6237\u7AEF\u5BC6\u94A5\u53EA\u4FDD\u5B58\u5728\u670D\u52A1\u5668\u4E0A\uFF0C\u63A5\u53E3\u4E0D\u4F1A\u8FD4\u56DE\u5B8C\u6574\u5BC6\u94A5\u3002","settings.googleTitle":"\u8C37\u6B4C\u767B\u5F55","settings.googleWeb":"\u7F51\u9875\u5BA2\u6237\u7AEF ID","settings.lockText":"\u62A4\u7406\u8005\u53EF\u4EE5\u67E5\u770B\u6570\u636E\uFF0C\u767B\u8BB0\u8BBE\u5907\u548C\u914D\u5BF9\u7801\u53EA\u5BF9\u7BA1\u7406\u5458\u5F00\u653E\u3002","settings.lockTitle":"\u9700\u8981\u7BA1\u7406\u5458","settings.register":"\u767B\u8BB0","settings.registerSub":"\u53D1\u7ED9\u8FD8\u6CA1\u6709\u81EA\u52A8\u767B\u8BB0\u7684\u624B\u673A\u3002","settings.registerTitle":"\u767B\u8BB0\u91C7\u96C6\u7AEF","side.note":"\u6700\u8FD1 100 \u6761\u662F\u53EF\u89C1\u6027\u89C6\u56FE\uFF0C\u4E0D\u662F\u4E22\u5931\u6E05\u5355\uFF0C\u4E5F\u4E0D\u80FD\u5F53\u4F5C\u8BBA\u6587\u7ED3\u679C\u3002","status.invalid_data":"\u6570\u636E\u65E0\u6548","status.needs_attention":"\u9700\u8981\u7559\u610F","status.no_data":"\u65E0\u6570\u636E","status.none":"\u672A\u4E0A\u62A5","status.not_rated":"\u672A\u8BC4\u7EA7","status.online":"\u5728\u7EBF","status.out_of_date":"\u8D85\u8FC7 24 \u5C0F\u65F6","status.prompt_assessment":"\u9700\u8981\u5C3D\u5FEB\u8BC4\u4F30","status.stale":"\u540C\u6B65\u504F\u65E7","status.within_range":"\u5728\u53C2\u8003\u8303\u56F4\u5185","task.abandoned":"\u653E\u5F03","task.assisted":"\u534F\u52A9\u5B8C\u6210","task.not_started":"\u672A\u5F00\u59CB","task.unassisted":"\u72EC\u7ACB\u5B8C\u6210","time.noReport":"\u5C1A\u65E0\u4E0A\u62A5","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"\u65F6\u95F4\u672A\u77E5","title.doctors":"\u533B\u751F\u8D44\u8D28\u5BA1\u6838","title.research":"\u7814\u7A76\u6307\u6807 RQ1\u2013RQ4","title.users":"\u6CE8\u518C\u7528\u6237","topbar.menu":"\u6253\u5F00\u5BFC\u822A","topbar.never":"\u5C1A\u672A\u5237\u65B0","topbar.refresh":"\u5237\u65B0","topbar.updated":"\u66F4\u65B0\u4E8E {time}","type.blood_pressure":"\u8840\u538B","type.care_attention":"\u7167\u62A4\u5173\u6CE8","type.data_gap":"\u6570\u636E\u7F3A\u53E3","type.gesture":"\u624B\u52BF","type.heart_rate":"\u5FC3\u7387","type.hrv":"\u5FC3\u7387\u53D8\u5F02","type.operating_state":"\u8FD0\u884C\u72B6\u6001","type.raw_event":"\u6212\u6307\u62A5\u6587","type.record":"\u8BB0\u5F55","type.reminder":"\u63D0\u9192","type.sleep":"\u7761\u7720","type.sleep_session":"\u7761\u7720\u65F6\u6BB5","type.spo2":"\u8840\u6C27","type.steps":"\u6B65\u6570","type.stress":"\u538B\u529B","type.sus":"SUS \u95EE\u5377","type.temperature":"\u4F53\u6E29","type.usability_task":"\u53EF\u7528\u6027\u4EFB\u52A1","type.worn_state":"\u4F69\u6234","user.logout":"\u9000\u51FA\u767B\u5F55","user.signedIn":"\u5DF2\u767B\u5F55","users.actions":"\u64CD\u4F5C","users.add":"\u65B0\u589E\u8D26\u53F7","users.colCreated":"\u6CE8\u518C\u65F6\u95F4","users.colEmail":"\u90AE\u7BB1","users.colKind":"\u8D26\u53F7","users.colLastLogin":"\u6700\u8FD1\u767B\u5F55","users.colName":"\u59D3\u540D","users.colRole":"\u89D2\u8272","users.colStatus":"\u72B6\u6001","users.disable":"\u7981\u7528","users.displayName":"\u663E\u793A\u540D\u79F0","users.edit":"\u7F16\u8F91","users.emailBind":"\u7ED1\u5B9A\u7684 Gmail","users.emptyText":"\u6362\u4E00\u4E2A\u90AE\u7BB1\u6216\u89D2\u8272\u518D\u67E5\u3002","users.emptyTitle":"\u6CA1\u6709\u6CE8\u518C\u7528\u6237","users.enable":"\u542F\u7528","users.forbidden":"\u4EC5\u7BA1\u7406\u5458\u53EF\u67E5\u770B","users.generate":"\u751F\u6210","users.kindClient":"\u5BA2\u6237\u7AEF","users.kindConsole":"\u540E\u53F0","users.loading":"\u6B63\u5728\u52A0\u8F7D\u6CE8\u518C\u7528\u6237","users.manage":"\u7BA1\u7406","users.network":"\u65E0\u6CD5\u52A0\u8F7D\u6CE8\u518C\u7528\u6237","users.neverLogin":"\u5C1A\u672A\u767B\u5F55","users.password":"\u65B0\u5BC6\u7801","users.passwordHint":"\u53EF\u751F\u6210\u590D\u6742\u5BC6\u7801\uFF0C\u518D\u4FEE\u6539\u540E\u4FDD\u5B58\u3002\u7559\u7A7A\u5219\u4E0D\u6539\u5BC6\u7801\u3002","users.role":"\u89D2\u8272","users.roleAll":"\u5168\u90E8\u89D2\u8272","users.save":"\u4FDD\u5B58\u8D26\u53F7","users.schemaHint":"\u670D\u52A1\u5668\u6B63\u5728\u5EFA\u8868\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002","users.schemaMissing":"\u8D26\u53F7\u8868\u5C1A\u672A\u5C31\u7EEA","users.search":"\u8C37\u6B4C\u90AE\u7BB1","users.searchAction":"\u67E5\u8BE2","users.searchHint":"\u5B8C\u6574\u6216\u90E8\u5206\u90AE\u7BB1","users.serverError":"\u65E0\u6CD5\u5217\u51FA\u6CE8\u518C\u7528\u6237","users.serverHint":"\u5931\u8D25\u5DF2\u8BB0\u5165\u670D\u52A1\u5668\u65E5\u5FD7\uFF0C\u9875\u9762\u4E0D\u4F1A\u5C55\u793A\u8D26\u53F7\u6570\u636E\u3002","users.statusActive":"\u6B63\u5E38","users.statusDisabled":"\u5DF2\u505C\u7528","users.sub":"\u641C\u7D22 Gmail \u8D26\u53F7\u548C\u540E\u53F0\u7BA1\u7406\u5458\u3002","users.unbind":"\u89E3\u7ED1\u90AE\u7BB1","users.username":"\u7528\u6237\u540D","value.bp":"\u8840\u538B {sys}/{dia} mmHg","value.bpPulse":"\u8840\u538B {sys}/{dia} mmHg \xB7 \u8109\u640F {pulse}","value.gesture":"\u624B\u52BF \xB7 \u2066{hex}\u2069","value.heart_rate":"\u5FC3\u7387 {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v} \u5206\u949F","value.notWorn":"\u672A\u4F69\u6234","value.opState":"\u8FD0\u884C {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"\u63D0\u9192 {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"\u8840\u6C27 {v}%","value.steps":"\u6B65\u6570 {v}","value.stress":"\u538B\u529B {v}","value.temperature":"\u4F53\u6E29 {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"\u4F69\u6234\u4E2D"},"zh-TW":{"advice.invalid_data":"\u6578\u503C\u4E0D\u5B8C\u6574\u6216\u4E0D\u53EF\u80FD\u51FA\u73FE\u3002\u8ACB\u6AA2\u67E5\u88DD\u7F6E\u4E26\u91CD\u65B0\u6E2C\u91CF\u3002","advice.needs_attention":"\u8ACB\u4F11\u606F\u5F8C\u518D\u6E2C\u4E00\u6B21\u3002\u82E5\u4ECD\u8D85\u51FA\u7BC4\u570D\uFF0C\u8ACB\u544A\u8A34\u91AB\u5E2B\u6216\u91AB\u8B77\u4EBA\u54E1\u3002","advice.no_data":"\u6C92\u6709\u6536\u5230\u6578\u503C\u3002\u8ACB\u91CD\u65B0\u6E2C\u91CF\u3002","advice.not_rated":"\u6B64\u8B80\u6578\u672A\u4F7F\u7528\u4E00\u822C\u6210\u4EBA\u7BC4\u570D\u3002\u8ACB\u5411\u91AB\u5E2B\u78BA\u8A8D\u9069\u7528\u7684\u7BC4\u570D\u3002","advice.prompt_assessment":"\u8ACB\u4F11\u606F\u4E00\u5206\u9418\u5F8C\u518D\u6E2C\u4E00\u6B21\u3002\u82E5\u7D50\u679C\u76F8\u540C\uFF0C\u8ACB\u76E1\u5FEB\u806F\u7D61\u91AB\u5E2B\u6216\u91AB\u7642\u6A5F\u69CB\u3002\u5982\u6709\u80F8\u75DB\u3001\u547C\u5438\u56F0\u96E3\u3001\u7121\u529B\u3001\u8AAA\u8A71\u56F0\u96E3\u6216\u611F\u89BA\u975E\u5E38\u4E0D\u9069\uFF0C\u8ACB\u7ACB\u5373\u64A5\u6253\u7576\u5730\u6025\u6551\u96FB\u8A71\u3002","advice.skin_temperature":"\u6212\u6307\u5728\u624B\u6307\u8655\u6E2C\u91CF\u3002\u9019\u662F\u76AE\u819A\u6EAB\u5EA6\uFF0C\u4E0D\u662F\u9AD4\u6EAB\uFF0C\u56E0\u6B64\u6C92\u6709\u9069\u7528\u7684\u7BC4\u570D\u3002\u8981\u5224\u65B7\u662F\u5426\u767C\u71D2\uFF0C\u8ACB\u4F7F\u7528\u9AD4\u6EAB\u8A08\u3002","advice.within_range":"\u6309\u5E73\u6642\u7684\u5B89\u6392\u7E7C\u7E8C\u6E2C\u91CF\u3002","app.brand":"\u5065\u5EB7","app.subtitle":"\u8CC7\u6599\u63A1\u96C6\u7BA1\u7406\u7CFB\u7D71","app.title":"\u5065\u5EB7\u8CC7\u6599\u63A1\u96C6\u7BA1\u7406\u7CFB\u7D71","ble.auto":"\u81EA\u52D5\u91CD\u65B0\u9023\u7DDA\u5DF2\u9023\u7DDA\u904E\u7684\u88DD\u7F6E","ble.conflict":"\u885D\u7A81","ble.connect":"\u9023\u63A5\u611F\u6E2C\u5668","ble.connected":"\u611F\u6E2C\u5668\u5DF2\u9023\u63A5\u3002\u8B80\u6578\u6703\u9010\u7B46\u4E0A\u50B3\u3002","ble.connecting":"\u6B63\u5728\u958B\u555F\u85CD\u7259\u9078\u64C7\u5668\u3002","ble.disconnect":"\u4E2D\u65B7","ble.disconnected":"\u611F\u6E2C\u5668\u5DF2\u4E2D\u65B7\u3002\u4F47\u5217\u4E2D\u7684\u8B80\u6578\u6703\u7E7C\u7E8C\u4E0A\u50B3\u3002","ble.duplicate":"\u91CD\u8907","ble.failed":"\u5931\u6557","ble.healthBadge":"\u5065\u5EB7\u88DD\u7F6E","ble.knownBadge":"\u5DF2\u9023\u7DDA\u904E","ble.knownLive":"\u5DF2\u9023\u7DDA","ble.knownNone":"\u6B64\u700F\u89BD\u5668\u5C1A\u672A\u9023\u7DDA\u904E\u88DD\u7F6E\u3002\u8ACB\u5148\u7528\u300C\u9023\u63A5\u611F\u6E2C\u5668\u300D\u9023\u7DDA\u4E00\u6B21\u3002","ble.knownNote":"\u5DF2\u9023\u7DDA\u904E\u7684\u5065\u5EB7\u88DD\u7F6E\u6392\u5728\u6700\u524D\uFF0C\u5176\u6B21\u662F\u5176\u4ED6\u5065\u5EB7\u88DD\u7F6E\uFF0C\u5176\u9918\u88DD\u7F6E\u6392\u5728\u6700\u5F8C\u3002\u9019\u88E1\u7684\u88DD\u7F6E\u4E0D\u5FC5\u518D\u958B\u555F Chrome \u7684\u9078\u64C7\u8996\u7A97\u5373\u53EF\u91CD\u65B0\u9023\u7DDA\uFF1BChrome \u9078\u64C7\u8996\u7A97\u4E2D\u7684\u9806\u5E8F\u7531\u700F\u89BD\u5668\u6C7A\u5B9A\uFF0C\u9801\u9762\u7121\u6CD5\u8B8A\u66F4\u3002","ble.knownTitle":"\u6B64\u700F\u89BD\u5668\u53EF\u7528\u7684\u88DD\u7F6E","ble.knownUnsupported":"\u6B64\u700F\u89BD\u5668\u7121\u6CD5\u5217\u51FA\u5DF2\u9023\u7DDA\u904E\u7684\u88DD\u7F6E\u3002\u8ACB\u7528\u300C\u9023\u63A5\u611F\u6E2C\u5668\u300D\u9078\u64C7\u88DD\u7F6E\u3002","ble.needHttps":"\u85CD\u7259\u9700\u8981 HTTPS \u6216 localhost\u3002","ble.otherBadge":"\u5176\u4ED6\u88DD\u7F6E","ble.overflow":"\u6368\u68C4","ble.ownerEmpty":"\u8ACB\u5148\u65B0\u589E\u5E33\u865F\uFF0C\u518D\u6536\u96C6\u8CC7\u6599\u3002","ble.ownerText":"\u9019\u6B21\u9023\u63A5\u7684\u8840\u58D3\u8A08\u3001\u5FC3\u7387\u5E36\u6216 Smart Ring \u8B80\u6578\u6703\u8A18\u5230\u6240\u9078\u5E33\u865F\u3002","ble.ownerTitle":"\u9078\u64C7\u5E33\u865F","ble.queued":"\u6392\u968A","ble.reconnect":"\u9023\u7DDA","ble.reconnecting":"\u6B63\u5728\u91CD\u65B0\u9023\u7DDA\u611F\u6E2C\u5668\u2026","ble.stored":"\u5DF2\u5B58","ble.sub":"\u7528\u9019\u53F0\u96FB\u8166\u7684\u85CD\u7259\u8B80\u53D6\u8840\u58D3\u8A08\u3001\u5FC3\u7387\u5E36\u6216 Smart Ring\uFF0C\u4E26\u4F9D\u8207\u624B\u6A5F\u76F8\u540C\u7684\u4E8B\u4EF6\u5951\u7D04\u4E0A\u50B3\u3002","ble.syncFailed":"\u7121\u6CD5\u8A3B\u518A\u63A1\u96C6\u5668\u6216\u8A08\u7B97\u8B80\u6578\u96DC\u6E4A\u3002","ble.unnamed":"\u672A\u547D\u540D\u88DD\u7F6E","ble.unsupported":"\u9019\u500B\u700F\u89BD\u5668\u6C92\u6709 Web Bluetooth\u3002\u8ACB\u5728\u96FB\u8166\u4E0A\u4F7F\u7528 Chrome \u6216 Edge\u3002","ble.waiting":"\u5C1A\u672A\u9023\u63A5\u611F\u6E2C\u5668\u3002","chart.aria":"\u8DA8\u52E2\u5716","chart.empty":"\u8CC7\u6599\u9084\u4E0D\u5920\u3002","chart.metric":"\u6307\u6A19","chart.needTwo":"\u81F3\u5C11\u9700\u8981\u5169\u500B\u9EDE\u624D\u80FD\u756B\u51FA\u8DA8\u52E2\u3002","chart.noPoints":"{label}\u5728\u9019\u500B\u6642\u9593\u7BC4\u570D\u5167\u9084\u6C92\u6709\u8CC7\u6599\u9EDE","chart.points":"{label} \xB7 {n, plural, other{# \u500B\u9EDE}} \xB7 \u4F3A\u670D\u5668\u6536\u5230\u6642\u9593\uFF08\u4E0A\u6D77\uFF09","chart.sub":"\u4F9D\u4F3A\u670D\u5668\u6536\u5230\u7684\u6642\u9593","chart.title":"\u8DA8\u52E2","col.account":"\u5E33\u865F","col.collector":"\u63A1\u96C6\u7AEF","col.conflicts":"\u885D\u7A81","col.content":"\u5167\u5BB9","col.device":"\u88DD\u7F6E","col.duplicates":"\u91CD\u8907\u78BA\u8A8D","col.events":"\u4E8B\u4EF6","col.keptHash":"\u5DF2\u4FDD\u7559\u96DC\u6E4A","col.lastReport":"\u6700\u8FD1\u56DE\u5831","col.lateHash":"\u5F8C\u5230\u96DC\u6E4A","col.name":"\u540D\u7A31","col.opState":"\u904B\u4F5C\u72C0\u614B","col.sensor":"\u611F\u6E2C\u5668","col.status":"\u72C0\u614B","col.time":"\u6642\u9593","collectors.all":"\u5168\u90E8\u88DD\u7F6E","collectors.sub":"\u8D85\u904E 15 \u5206\u9418\u6C92\u6709\u65B0\u56DE\u57F7\u6703\u6A19\u70BA\u540C\u6B65\u504F\u820A","collectors.title":"\u63A1\u96C6\u7AEF\u72C0\u614B","common.close":"\u95DC\u9589","common.loading":"\u8B80\u53D6\u4E2D","common.wait":"\u8ACB\u7A0D\u5019\u3002","device.counts":"\u4E8B\u4EF6 {events} \xB7 \u885D\u7A81 {conflicts} \xB7 \u91CD\u8907 {duplicates}","device.lastReport":"\u6700\u8FD1\u56DE\u5831 {when}","device.noReceipt":"\u9084\u6C92\u6709\u56DE\u57F7","device.noSensor":"\u5C1A\u7121\u611F\u6E2C\u5668","device.sensorModel":"{kind} \xB7 {model}","devices.emptyOverview":"\u624B\u6A5F\u958B\u555F\u61C9\u7528\u7A0B\u5F0F\u5F8C\u6703\u81EA\u52D5\u767B\u8A18\u3002","devices.emptyTable":"\u767B\u8A18\u5F8C\u6703\u51FA\u73FE\u5728\u9019\u5F35\u8868\u4E2D\u3002","devices.emptyTitle":"\u9084\u6C92\u6709\u63A1\u96C6\u7AEF","devices.sub":"\u624B\u6A5F\u61C9\u7528\u7A0B\u5F0F\u6703\u81EA\u52D5\u767B\u8A18\u3002\u7BA1\u7406\u54E1\u4E5F\u53EF\u4EE5\u5728\u8A2D\u5B9A\u4E2D\u65B0\u589E\u3002","doctors.all":"\u5168\u90E8","doctors.approve":"\u901A\u904E","doctors.approved":"\u5DF2\u901A\u904E","doctors.credential":"\u884C\u91AB\u8CC7\u683C\u8B49","doctors.download":"\u958B\u555F\u6A94\u6848","doctors.email":"Google \u4FE1\u7BB1","doctors.emailHint":"\u5B8C\u6574\u6216\u90E8\u5206\u4FE1\u7BB1","doctors.emptyText":"\u63DB\u4E00\u500B\u72C0\u614B\u6216\u4FE1\u7BB1\u518D\u67E5\u3002","doctors.emptyTitle":"\u6C92\u6709\u91AB\u5E2B","doctors.hospital":"\u57F7\u696D\u6A5F\u69CB","doctors.license":"\u8B49\u66F8\u7DE8\u865F","doctors.loading":"\u6B63\u5728\u8F09\u5165\u91AB\u5E2B","doctors.network":"\u7121\u6CD5\u8F09\u5165\u91AB\u5E2B","doctors.note":"\u5BE9\u6838\u610F\u898B","doctors.pending":"\u5F85\u5BE9\u6838","doctors.reject":"\u62D2\u7D55","doctors.rejected":"\u5DF2\u62D2\u7D55","doctors.schemaHint":"\u4F3A\u670D\u5668\u6B63\u5728\u5EFA\u8868\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66\u3002","doctors.schemaMissing":"\u91AB\u5E2B\u8868\u5C1A\u672A\u5C31\u7DD2","doctors.serverError":"\u7121\u6CD5\u5217\u51FA\u91AB\u5E2B","doctors.serverHint":"\u5931\u6557\u5DF2\u5BEB\u5165\u4F3A\u670D\u5668\u65E5\u8A8C\u3002","doctors.specialty":"\u79D1\u5225","doctors.status":"\u72C0\u614B","doctors.sub":"\u5BE9\u6838\u901A\u904E\u5F8C\uFF0C\u91AB\u5E2B\u624D\u80FD\u958B\u7ACB\u8655\u65B9\u3002","doctors.unverified":"\u672A\u63D0\u4EA4","doctors.view":"\u67E5\u770B\u8CC7\u683C\u8B49","drawer.hash":"payload_hash {hash}","drawer.sub":"{device} \xB7 {rel} \xB7 {abs}","err.adminRequired":"\u9700\u8981\u7BA1\u7406\u54E1\u6B0A\u9650","err.badRequest":"\u8ACB\u6C42\u5167\u5BB9\u6709\u8AA4","err.busy":"\u4F3A\u670D\u5668\u5FD9\u788C\u4E2D\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66","err.conflict":"\u8207\u73FE\u6709\u7D00\u9304\u885D\u7A81","err.deviceNotFound":"\u6C92\u6709\u9019\u500B\u63A1\u96C6\u7AEF","err.forbidden":"\u6C92\u6709\u6B0A\u9650\u57F7\u884C\u6B64\u64CD\u4F5C","err.generic":"\u64CD\u4F5C\u5931\u6557\uFF08{status}\uFF09","err.gmailRequired":"\u7D81\u5B9A\u7684\u4FE1\u7BB1\u5FC5\u9808\u662F Gmail \u5730\u5740","err.invalidCredentials":"\u4F7F\u7528\u8005\u540D\u7A31\u6216\u5BC6\u78BC\u932F\u8AA4","err.network":"\u7121\u6CD5\u9023\u7DDA\u5230\u4F3A\u670D\u5668","err.notFound":"\u627E\u4E0D\u5230","err.profileInvalid":"\u5E74\u9F61\u5FC5\u9808\u662F 0 \u5230 130 \u4E4B\u9593\u7684\u6574\u6578","err.relogin":"\u8ACB\u91CD\u65B0\u767B\u5165","err.saveDevice":"\u7121\u6CD5\u5132\u5B58\u63A1\u96C6\u7AEF","err.server":"\u4F3A\u670D\u5668\u767C\u751F\u932F\u8AA4\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66","err.tooLarge":"\u8ACB\u6C42\u5167\u5BB9\u904E\u5927","export.csv":"\u4E8B\u4EF6 CSV","export.csvHint":"\u56DE\u57F7\u6642\u9593\u3001\u88DD\u7F6E\u548C\u6578\u503C","export.failed":"\u532F\u51FA\u5931\u6557","export.json":"\u4E8B\u4EF6 JSON","export.jsonHint":"\u539F\u59CB\u56DE\u57F7\u65E5\u8A8C","export.note":"\u532F\u51FA\u7684\u662F\u4F3A\u670D\u5668\u539F\u59CB\u56DE\u57F7\u548C\u5F59\u7E3D\u3002\u6C92\u6709\u5C0D\u7167\u8CC7\u6599\u6642 RQ \u6BD4\u7387\u70BA not_evaluable\uFF0C\u4E0D\u80FD\u7576\u4F5C\u8AD6\u6587\u7D50\u679C\u3002","export.recon":"\u5C0D\u5E33 JSON","export.reconHint":"\u5132\u5B58\u3001\u91CD\u8907\u548C\u885D\u7A81\u8A08\u6578","export.rq1":"RQ1 JSON","export.rq1Hint":"\u63D0\u9192\u78BA\u8A8D\u8207\u9001\u9054","export.rq2":"RQ2 JSON","export.rq2Hint":"\u5C0D\u7167\u6DF7\u6DC6\u77E9\u9663","export.rq3":"RQ3 JSON","export.rq3Hint":"\u4E0A\u50B3\u56DE\u57F7","export.rq4":"RQ4 JSON","export.rq4Hint":"\u4EFB\u52D9\u8207 SUS","filter.account":"\u5E33\u865F","filter.allAccounts":"\u5168\u90E8\u5E33\u865F","filter.allDevices":"\u5168\u90E8\u88DD\u7F6E","filter.allTypes":"\u5168\u90E8\u985E\u578B","filter.device":"\u88DD\u7F6E","filter.time":"\u6642\u9593","filter.type":"\u985E\u578B","iso.compatibility":"\u76F8\u5BB9\u6027","iso.functional":"\u529F\u80FD\u9069\u5408\u6027","iso.maintainability":"\u53EF\u7DAD\u8B77\u6027","iso.notEvaluable":"\u5C1A\u4E0D\u53EF\u8A55\u50F9","iso.note":"\u7522\u54C1\u54C1\u8CEA\u6309 ISO/IEC 25010 \u63CF\u8FF0\u3002\u5728\u81F3\u5C11\u4E94\u540D\u91AB\u5E2B\u53C3\u52A0\u7684\u5916\u90E8\u8A55\u5BE9\u7D66\u51FA\u8B49\u64DA\u4E4B\u524D\uFF0C\u5404\u9805\u4FDD\u6301\u5C1A\u4E0D\u53EF\u8A55\u50F9\u3002\u63A7\u5236\u53F0\u4E0D\u6703\u7DE8\u9020\u5206\u6578\u3002","iso.performance":"\u6027\u80FD\u6548\u7387","iso.portability":"\u53EF\u79FB\u690D\u6027","iso.reliability":"\u53EF\u9760\u6027","iso.security":"\u5B89\u5168\u6027","iso.title":"ISO/IEC 25010","iso.usability":"\u6613\u7528\u6027","kind.blood_pressure":"\u8840\u58D3\u8A08","kind.collector":"\u63A1\u96C6\u7AEF","kind.heart_rate":"\u5FC3\u7387\u5E36","kind.ring":"\u6212\u6307","kpi.conflictsHint":"\u4FDD\u7559\u9996\u6B21\u56DE\u57F7","kpi.devices":"\u88DD\u7F6E\u6578","kpi.devicesHint":"\u5DF2\u767B\u8A18\u63A1\u96C6\u7AEF","kpi.duplicatesHint":"\u76F8\u540C\u96DC\u6E4A\u518D\u6B21\u4E0A\u50B3","kpi.events":"\u4E8B\u4EF6\u7E3D\u6578","kpi.eventsHint":"\u5168\u90E8\u5DF2\u5165\u5EAB","kpi.none":"\u5C1A\u7121","kpi.today":"\u4ECA\u65E5\u4E8B\u4EF6","kpi.todayHint":"\u4E0A\u6D77\u6642\u5340 \xB7 \u6700\u8FD1 100 \u7B46\u5167","lang.label":"\u8A9E\u8A00","lang.name":"\u7E41\u9AD4\u4E2D\u6587","lang.system":"\u8DDF\u96A8\u7CFB\u7D71","login.clientHint":"\u75C5\u4EBA\u3001\u91AB\u5E2B\u548C\u7167\u8B77\u8005\u5728\u61C9\u7528\u7A0B\u5F0F\u88E1\u7528 Gmail \u767B\u5165\u3002\u9019\u500B\u9801\u9762\u53EA\u662F\u8CC7\u6599\u63A1\u96C6\u5F8C\u53F0\u3002","login.download":"\u4E0B\u8F09 Android \u61C9\u7528","login.downloadHint":"\u53EF\u4EE5\u5728\u81EA\u5DF1\u7684\u624B\u6A5F\u4E0A\u5B89\u88DD\u61C9\u7528\u3002\u76EE\u524D\u7684\u5B89\u88DD\u5305\u9069\u7528\u65BC 64 \u4F4D\u5143 Android \u624B\u6A5F\u3002","login.failed":"\u767B\u5165\u5931\u6557","login.foot":"\u9019\u88E1\u53EA\u986F\u793A\u4F3A\u670D\u5668\u5DF2\u6536\u5230\u7684\u526F\u672C\u3002\u6700\u8FD1 100 \u7B46\u4E0D\u662F\u907A\u5931\u6E05\u55AE\uFF0C\u4E5F\u4E0D\u80FD\u7576\u4F5C\u8AD6\u6587\u7D50\u679C\u3002","login.hidePassword":"\u96B1\u85CF","login.password":"\u5BC6\u78BC","login.role":"\u7167\u8B77\u8005 / \u7BA1\u7406\u54E1\u767B\u5165","login.showPassword":"\u986F\u793A","login.submit":"\u767B\u5165","login.username":"\u4F7F\u7528\u8005\u540D\u7A31","nav.collect":"\u85CD\u7259\u63A1\u96C6","nav.devices":"\u63A1\u96C6\u88DD\u7F6E","nav.doctors":"\u91AB\u5E2B\u8CC7\u683C\u5BE9\u6838","nav.exports":"\u8CC7\u6599\u532F\u51FA","nav.overview":"\u7E3D\u89BD","nav.reconcile":"\u5C0D\u5E33\u8207\u885D\u7A81","nav.records":"\u8CC7\u6599\u7D00\u9304","nav.research":"\u7814\u7A76\u6307\u6A19","nav.settings":"\u8A2D\u5B9A","nav.users":"\u8A3B\u518A\u4F7F\u7528\u8005","op.AUTH_FAILURE":"\u9A57\u8B49\u5931\u6557","op.BLE_DISCONNECTED":"\u85CD\u7259\u4E2D\u65B7","op.CLOCK_DEGRADED":"\u6642\u9418\u7570\u5E38","op.NETWORK_DEGRADED":"\u7DB2\u8DEF\u964D\u7D1A","op.NOMINAL":"\u6B63\u5E38","pager.label":"\u7B2C {page} / {pages} \u9801 \xB7 \u5171 {total, plural, other{# \u7B46}}","pager.next":"\u4E0B\u4E00\u9801","pager.none":"\u6C92\u6709\u7B26\u5408\u7684\u7D00\u9304","pager.prev":"\u4E0A\u4E00\u9801","pair.copied":"\u5DF2\u8907\u88FD","pair.copy":"\u8907\u88FD","pair.dialogTitle":"\u914D\u5C0D\u78BC","pair.generate":"\u7522\u751F\u914D\u5C0D\u78BC","pair.note":"\u63A1\u96C6\u7AEF {device} \xB7 10 \u5206\u9418\u5167\u6709\u6548 \xB7 \u53EA\u80FD\u4F7F\u7528\u4E00\u6B21","pair.sub":"10 \u5206\u9418\u5167\u6709\u6548\uFF0C\u624B\u6A5F\u4F7F\u7528\u4E00\u6B21\u5F8C\u5931\u6548\u3002","pair.title":"6 \u4F4D\u6578\u914D\u5C0D\u78BC","profile.age":"\u5E74\u9F61","profile.female":"\u5973","profile.male":"\u7537","profile.sex":"\u6027\u5225","profile.sexUnset":"\u672A\u586B\u5BEB","profile.unspecified":"\u672A\u8AAA\u660E","range.24h":"24 \u5C0F\u6642","range.30d":"30 \u5929","range.7d":"7 \u5929","range.all":"\u5168\u90E8","range.allTime":"\u5168\u90E8\u6642\u9593","reading.notDiagnosis":"\u55AE\u6B21\u8B80\u6578\u4E0D\u662F\u8A3A\u65B7\u3002\u6B64\u7BC4\u570D\u662F\u4E00\u822C\u7BC4\u570D\uFF0C\u4E0D\u662F\u500B\u4EBA\u76EE\u6A19\u3002","reading.range":"\u4E00\u822C\u6210\u4EBA\u53C3\u8003\u7BC4\u570D\uFF1A{range}","reading.ruleSet":"\u898F\u5247\u7248\u672C {version}\u3002\u5C1A\u5F85\u91AB\u5B78\u9A57\u8B49\u3002","reason.missingItem":"\u7F3A\u5C11\u984C\u76EE","reason.noAttempts":"\u9084\u6C92\u6709\u4E0A\u50B3\u5617\u8A66","reason.noFired":"\u88DD\u7F6E\u65E5\u8A8C\u4E2D\u6C92\u6709\u5DF2\u89F8\u767C\u7684\u63D0\u9192","reason.noNegative":"\u6C92\u6709\u914D\u5C0D\u7684\u9670\u6027\u5C0D\u7167\u7D00\u9304","reason.noObserver":"\u6C92\u6709\u89C0\u5BDF\u8005\u6A19\u8A18\u7684\u5408\u683C\u63D0\u9192","reason.noPositive":"\u6C92\u6709\u914D\u5C0D\u7684\u967D\u6027\u5C0D\u7167\u7D00\u9304","reason.outOfRange":"\u6709\u984C\u76EE\u8D85\u51FA 1\u20135","recon.emptyText":"\u76F8\u540C\u5167\u5BB9\u7684\u91CD\u8907\u4E0A\u50B3\u4E0D\u6703\u51FA\u73FE\u5728\u9019\u88E1\u3002","recon.emptyTitle":"\u6C92\u6709\u885D\u7A81","recon.hint":"\u4F3A\u670D\u5668\u56DE\u57F7\uFF0C\u4E0D\u662F\u907A\u5931\u4F30\u8A08","recon.records":"\u885D\u7A81\u7D00\u9304","recon.sub":"\u76F8\u540C event_id\u3001\u4E0D\u540C payload_hash \u6642\u4FDD\u7559\u7B2C\u4E00\u4EFD\u56DE\u57F7\u3002","records.emptyText":"\u63DB\u4E00\u500B\u985E\u578B\u3001\u88DD\u7F6E\u6216\u6642\u9593\u7BC4\u570D\u3002","records.emptyTitle":"\u6C92\u6709\u7D00\u9304","records.note":"\u6700\u8FD1 100 \u7B46\u56DE\u57F7\u3002\u9EDE\u9078\u4E00\u5217\u67E5\u770B\u539F\u59CB JSON\u3002","records.summary":"\u5404\u9805\u6700\u8FD1\u4E00\u6B21","role.admin":"\u7BA1\u7406\u54E1","role.caregiver":"\u7167\u8B77\u8005","role.doctor":"\u91AB\u751F","role.patient":"\u75C5\u4EBA","role.user":"\u4F7F\u7528\u8005","rq.ack_rate":"\u78BA\u8A8D\u7387","rq.computed":"\u5DF2\u8A08\u7B97","rq.delivery_rate":"\u89C0\u5BDF\u8005\u9001\u9054\u7387","rq.duplicate_attempt_rate":"\u91CD\u8907\u5617\u8A66\u7387","rq.fraction":"{num} / {den}","rq.integrity":"\u6C92\u6709\u771F\u5BE6\u7D00\u9304\u6642\uFF0C\u6240\u6709\u6BD4\u7387\u7DAD\u6301 not_evaluable\uFF0C\u7BA1\u7406\u9801\u4E0D\u6703\u88DC\u9020\u7D50\u679C\u3002","rq.loadingText":"RQ1 \u5230 RQ4 \u4F86\u81EA\u532F\u51FA\u4ECB\u9762\u3002","rq.loadingTitle":"\u6B63\u5728\u8B80\u53D6\u7814\u7A76\u6307\u6A19","rq.miss_rate":"\u6F0F\u5831\u7387","rq.notEvaluable":"\u5C1A\u7121\u6CD5\u8A08\u7B97","rq.notEvaluableReason":"{status} \xB7 {reason}","rq.note1":"\u88DD\u7F6E\u65E5\u8A8C\u6BD4\u7387\u53EA\u4F7F\u7528\u63D0\u9192\u4E8B\u4EF6\u3002\u7368\u7ACB\u89C0\u5BDF\u5E33\u6C92\u6709\u5408\u683C\u7D00\u9304\u6642\uFF0C\u89C0\u5BDF\u8005\u9001\u9054\u7387\u7DAD\u6301 not_evaluable\u3002\u7A7A\u8F38\u51FA\u4E0D\u4EE3\u8868\u6E2C\u5F97\u7684\u96F6\u3002","rq.note2":"\u53EA\u6709\u8207\u88DD\u7F6E\u4E8B\u4EF6 device_id \u548C match_key \u90FD\u76F8\u540C\u7684\u5C0D\u7167\u7D00\u9304\u624D\u8A08\u5165\u6DF7\u6DC6\u77E9\u9663\u3002\u672A\u914D\u5C0D\u7684\u7D00\u9304\u4E0D\u7B97\u932F\u8AA4\u3002","rq.note3":"\u8A08\u6578\u662F\u4F3A\u670D\u5668\u6536\u5230\u7684\u4E0A\u50B3\u5617\u8A66\u3002\u5F9E\u672A\u96E2\u958B\u624B\u6A5F\u7684\u5F85\u50B3\u4E8B\u4EF6\u5728\u9019\u88E1\u770B\u4E0D\u5230\u3002\u9019\u4E0D\u662F\u8CC7\u6599\u907A\u5931\u4F30\u8A08\u3002","rq.note4":"\u53EA\u6709 q1 \u5230 q10 \u5168\u90E8\u4F5C\u7B54\u6642\u624D\u8A08\u7B97 SUS\u3002\u7F3A\u4E00\u984C\u4E0D\u6703\u7B97\u7E3D\u5206\u3002\u4EFB\u52D9\u8A08\u6578\u662F\u8A18\u9304\u4E0B\u7684\u8655\u7F6E\uFF0C\u4E0D\u4EE3\u8868\u502B\u7406\u7814\u7A76\u5DF2\u5B8C\u6210\u3002","rq.rateNotEvaluable":"{title} \xB7 {status}","rq.recall":"\u53EC\u56DE\u7387","rq.rq1":"RQ1 \u63D0\u9192","rq.rq2":"RQ2 \u5C0D\u7167","rq.rq3":"RQ3 \u56DE\u57F7","rq.rq4":"RQ4 \u6613\u7528\u6027","rq.specificity":"\u7279\u7570\u5EA6","rq.stored":"\u5DF2\u5132\u5B58","rq.summary":"\u5F59\u7E3D","rq.sus":"SUS {status}","rq.unmatched":"\u672A\u914D\u5C0D\u7684\u5C0D\u7167\uFF0C\u4E0D\u8A08\u70BA\u932F\u8AA4","series.blood_pressure":"\u6536\u7E2E\u58D3","series.heart_rate":"\u5FC3\u7387","series.hrv":"\u5FC3\u7387\u8B8A\u7570","series.spo2":"\u8840\u6C27","series.steps":"\u6B65\u6578","series.stress":"\u58D3\u529B","series.temperature":"\u9AD4\u6EAB","settings.deviceId":"\u63A1\u96C6\u7AEF ID","settings.googleAndroid":"Android \u7528\u6236\u7AEF ID","settings.googleEnabled":"Google \u767B\u5165\u958B\u95DC","settings.googleIos":"iOS \u7528\u6236\u7AEF ID","settings.googleOff":"\u95DC\u9589","settings.googleOn":"\u958B\u555F","settings.googleRedirect":"\u91CD\u65B0\u5C0E\u5411 URI","settings.googleSave":"\u5132\u5B58 Google \u767B\u5165","settings.googleSaved":"Google \u767B\u5165\u5DF2\u5132\u5B58","settings.googleSecret":"\u7528\u6236\u7AEF\u5BC6\u9470","settings.googleSecretHint":"\u7559\u7A7A\u5247\u4FDD\u7559\u5DF2\u5132\u5B58\u7684\u5BC6\u9470\u3002","settings.googleSecretMissing":"\u5C1A\u672A\u5132\u5B58\u5BC6\u9470","settings.googleSecretSet":"\u5DF2\u5132\u5B58\u5BC6\u9470","settings.googleSub":"\u7528\u6236\u7AEF ID \u53EF\u4F9B\u61C9\u7528\u8B80\u53D6\u3002\u7528\u6236\u7AEF\u5BC6\u9470\u53EA\u4FDD\u5B58\u5728\u4F3A\u670D\u5668\u4E0A\uFF0C\u4ECB\u9762\u4E0D\u6703\u56DE\u50B3\u5B8C\u6574\u5BC6\u9470\u3002","settings.googleTitle":"Google \u767B\u5165","settings.googleWeb":"\u7DB2\u9801\u7528\u6236\u7AEF ID","settings.lockText":"\u7167\u8B77\u8005\u53EF\u4EE5\u67E5\u770B\u8CC7\u6599\uFF0C\u767B\u8A18\u88DD\u7F6E\u548C\u914D\u5C0D\u78BC\u53EA\u958B\u653E\u7D66\u7BA1\u7406\u54E1\u3002","settings.lockTitle":"\u9700\u8981\u7BA1\u7406\u54E1","settings.register":"\u767B\u8A18","settings.registerSub":"\u63D0\u4F9B\u7D66\u5C1A\u672A\u81EA\u52D5\u767B\u8A18\u7684\u624B\u6A5F\u3002","settings.registerTitle":"\u767B\u8A18\u63A1\u96C6\u7AEF","side.note":"\u6700\u8FD1 100 \u7B46\u662F\u53EF\u898B\u6027\u6AA2\u8996\uFF0C\u4E0D\u662F\u907A\u5931\u6E05\u55AE\uFF0C\u4E5F\u4E0D\u80FD\u7576\u4F5C\u8AD6\u6587\u7D50\u679C\u3002","status.invalid_data":"\u8CC7\u6599\u7121\u6548","status.needs_attention":"\u9700\u8981\u7559\u610F","status.no_data":"\u7121\u8CC7\u6599","status.none":"\u672A\u56DE\u5831","status.not_rated":"\u672A\u8A55\u7D1A","status.online":"\u7DDA\u4E0A","status.out_of_date":"\u8D85\u904E 24 \u5C0F\u6642","status.prompt_assessment":"\u9700\u8981\u76E1\u5FEB\u8A55\u4F30","status.stale":"\u540C\u6B65\u504F\u820A","status.within_range":"\u5728\u53C3\u8003\u7BC4\u570D\u5167","task.abandoned":"\u653E\u68C4","task.assisted":"\u5354\u52A9\u5B8C\u6210","task.not_started":"\u672A\u958B\u59CB","task.unassisted":"\u7368\u7ACB\u5B8C\u6210","time.noReport":"\u5C1A\u7121\u56DE\u5831","time.relAbs":"{rel} \xB7 {abs}","time.unknown":"\u6642\u9593\u4E0D\u660E","title.doctors":"\u91AB\u5E2B\u8CC7\u683C\u5BE9\u6838","title.research":"\u7814\u7A76\u6307\u6A19 RQ1\u2013RQ4","title.users":"\u8A3B\u518A\u4F7F\u7528\u8005","topbar.menu":"\u958B\u555F\u5C0E\u89BD","topbar.never":"\u5C1A\u672A\u91CD\u65B0\u6574\u7406","topbar.refresh":"\u91CD\u65B0\u6574\u7406","topbar.updated":"\u66F4\u65B0\u65BC {time}","type.blood_pressure":"\u8840\u58D3","type.care_attention":"\u7167\u8B77\u95DC\u6CE8","type.data_gap":"\u8CC7\u6599\u7F3A\u53E3","type.gesture":"\u624B\u52E2","type.heart_rate":"\u5FC3\u7387","type.hrv":"\u5FC3\u7387\u8B8A\u7570","type.operating_state":"\u904B\u4F5C\u72C0\u614B","type.raw_event":"\u6212\u6307\u5C01\u5305","type.record":"\u7D00\u9304","type.reminder":"\u63D0\u9192","type.sleep":"\u7761\u7720","type.sleep_session":"\u7761\u7720\u6642\u6BB5","type.spo2":"\u8840\u6C27","type.steps":"\u6B65\u6578","type.stress":"\u58D3\u529B","type.sus":"SUS \u554F\u5377","type.temperature":"\u9AD4\u6EAB","type.usability_task":"\u6613\u7528\u6027\u4EFB\u52D9","type.worn_state":"\u914D\u6234","user.logout":"\u767B\u51FA","user.signedIn":"\u5DF2\u767B\u5165","users.actions":"\u64CD\u4F5C","users.add":"\u65B0\u589E\u5E33\u865F","users.colCreated":"\u8A3B\u518A\u6642\u9593","users.colEmail":"\u4FE1\u7BB1","users.colKind":"\u5E33\u865F","users.colLastLogin":"\u6700\u8FD1\u767B\u5165","users.colName":"\u59D3\u540D","users.colRole":"\u89D2\u8272","users.colStatus":"\u72C0\u614B","users.disable":"\u505C\u7528","users.displayName":"\u986F\u793A\u540D\u7A31","users.edit":"\u7DE8\u8F2F","users.emailBind":"\u7D81\u5B9A\u7684 Gmail","users.emptyText":"\u63DB\u4E00\u500B\u4FE1\u7BB1\u6216\u89D2\u8272\u518D\u67E5\u3002","users.emptyTitle":"\u6C92\u6709\u8A3B\u518A\u4F7F\u7528\u8005","users.enable":"\u555F\u7528","users.forbidden":"\u50C5\u7BA1\u7406\u54E1\u53EF\u67E5\u770B","users.generate":"\u7522\u751F","users.kindClient":"\u7528\u6236\u7AEF","users.kindConsole":"\u5F8C\u53F0","users.loading":"\u6B63\u5728\u8F09\u5165\u8A3B\u518A\u4F7F\u7528\u8005","users.manage":"\u7BA1\u7406","users.network":"\u7121\u6CD5\u8F09\u5165\u8A3B\u518A\u4F7F\u7528\u8005","users.neverLogin":"\u5C1A\u672A\u767B\u5165","users.password":"\u65B0\u5BC6\u78BC","users.passwordHint":"\u53EF\u7522\u751F\u8907\u96DC\u5BC6\u78BC\uFF0C\u518D\u4FEE\u6539\u5F8C\u5132\u5B58\u3002\u7559\u7A7A\u5247\u4E0D\u6539\u5BC6\u78BC\u3002","users.role":"\u89D2\u8272","users.roleAll":"\u5168\u90E8\u89D2\u8272","users.save":"\u5132\u5B58\u5E33\u865F","users.schemaHint":"\u4F3A\u670D\u5668\u6B63\u5728\u5EFA\u8868\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66\u3002","users.schemaMissing":"\u5E33\u865F\u8868\u5C1A\u672A\u5C31\u7DD2","users.search":"Google \u4FE1\u7BB1","users.searchAction":"\u67E5\u8A62","users.searchHint":"\u5B8C\u6574\u6216\u90E8\u5206\u4FE1\u7BB1","users.serverError":"\u7121\u6CD5\u5217\u51FA\u8A3B\u518A\u4F7F\u7528\u8005","users.serverHint":"\u5931\u6557\u5DF2\u5BEB\u5165\u4F3A\u670D\u5668\u65E5\u8A8C\uFF0C\u9801\u9762\u4E0D\u6703\u986F\u793A\u5E33\u865F\u8CC7\u6599\u3002","users.statusActive":"\u6B63\u5E38","users.statusDisabled":"\u5DF2\u505C\u7528","users.sub":"\u641C\u5C0B Gmail \u5E33\u865F\u548C\u5F8C\u53F0\u7BA1\u7406\u54E1\u3002","users.unbind":"\u89E3\u9664\u7D81\u5B9A\u4FE1\u7BB1","users.username":"\u4F7F\u7528\u8005\u540D\u7A31","value.bp":"\u8840\u58D3 {sys}/{dia} mmHg","value.bpPulse":"\u8840\u58D3 {sys}/{dia} mmHg \xB7 \u8108\u640F {pulse}","value.gesture":"\u624B\u52E2 \xB7 \u2066{hex}\u2069","value.heart_rate":"\u5FC3\u7387 {bpm} bpm","value.hrv":"HRV {v} ms","value.minutes":"{v} \u5206\u9418","value.notWorn":"\u672A\u914D\u6234","value.opState":"\u904B\u4F5C {v}","value.raw_event":"{label} \xB7 \u2066{hex}\u2069","value.raw_hex":"\u2066{hex}\u2069","value.raw_label":"{label}","value.reminder":"\u63D0\u9192 {v}","value.sleepDuration":"{type} {duration}","value.sleepStage":"{type} {stage}","value.sleepStageDuration":"{type} {stage} {duration}","value.spo2":"\u8840\u6C27 {v}%","value.steps":"\u6B65\u6578 {v}","value.stress":"\u58D3\u529B {v}","value.temperature":"\u9AD4\u6EAB {v} \xB0C","value.withUnit":"{type} \xB7 {unit}","value.worn":"\u914D\u6234\u4E2D"}}<\/script>
  <div id="login-screen" class="login-screen">
    <form id="login-form" class="login-card">
      <div class="login-top"><select class="lang" data-lang-select data-i18n-attr="aria-label:lang.label"></select></div>
      <div class="login-brand">
        <svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#0E7C73"/><path d="M6 17h4l2.2-6 3.2 11 2.3-5H26" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <div>
          <strong data-i18n="app.title">Health Data Collection Console</strong>
          <span data-i18n="login.role"></span>
        </div>
      </div>
      <label class="field"><span data-i18n="login.username"></span><input name="username" required autocomplete="username"></label>
      <label class="field secret"><span data-i18n="login.password"></span><input id="login-password" name="password" type="password" required autocomplete="current-password"><button id="login-eye" class="eye" type="button" data-i18n="login.showPassword"></button></label>
      <button class="primary" type="submit" data-i18n="login.submit"></button>
      <div id="login-error" class="login-error" role="alert"></div>
      <p class="login-foot" data-i18n="login.clientHint"></p>
      <a class="login-foot" href="/download/healthApp.apk" data-i18n="login.download"></a>
      <p class="login-foot" data-i18n="login.downloadHint"></p>
      <p class="login-foot" data-i18n="login.foot"></p>
    </form>
  </div>
  <div id="app" class="shell" hidden>
    <aside id="sidebar" class="sidebar">
      <div class="side-brand">
        <svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#0E7C73"/><path d="M6 17h4l2.2-6 3.2 11 2.3-5H26" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <div><strong data-i18n="app.brand">Health</strong><span data-i18n="app.subtitle"></span></div>
      </div>
      <nav class="nav" id="nav">
        <button type="button" data-view="overview" class="active"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 13h6V4H4v9zm10 7h6V4h-6v16zM4 20h6v-5H4v5z"/></svg><span data-i18n="nav.overview"></span></button>
        <button type="button" data-view="devices"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg><span data-i18n="nav.devices"></span></button>
        <button type="button" data-view="collect"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 7.5a7 7 0 0 1 10 0M9.2 10a4 4 0 0 1 5.6 0"/><path d="M12 13.5v3"/><circle cx="12" cy="19" r="1"/></svg><span data-i18n="nav.collect"></span></button>
        <button type="button" data-view="records"><svg class="rtl-flip" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg><span data-i18n="nav.records"></span></button>
        <button type="button" data-view="research"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 19V5M4 19h16"/><path d="M8 15l4-5 3 3 5-7"/></svg><span data-i18n="nav.research"></span></button>
        <button type="button" data-view="reconcile"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 8v5M12 17h.01"/><path d="M10.3 4.5 2.8 18a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.5a2 2 0 0 0-3.4 0z"/></svg><span data-i18n="nav.reconcile"></span></button>
        <button type="button" data-view="exports"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 4v10m0 0 4-4m-4 4-4-4"/><path d="M5 19h14"/></svg><span data-i18n="nav.exports"></span></button>
        <button type="button" data-view="doctors"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 12h6M12 9v6"/><circle cx="12" cy="12" r="9"/></svg><span data-i18n="nav.doctors"></span></button>
        <button type="button" data-view="users"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="3"/><path d="M20 8v6M17 11h6"/></svg><span data-i18n="nav.users"></span></button>
        <div class="split"></div>
        <button type="button" data-view="settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9c.3.6.9 1 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg><span data-i18n="nav.settings"></span></button>
      </nav>
      <a class="side-download" href="/download/healthApp.apk" data-i18n="login.download"></a>
      <p class="side-note" data-i18n="side.note"></p>
    </aside>
    <div id="backdrop" class="backdrop"></div>
    <div class="workspace">
      <header class="topbar">
        <button id="menu" class="icon-btn" type="button" data-i18n-attr="aria-label:topbar.menu"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>
        <h1 id="view-title"></h1>
        <div class="top-actions">
          <span id="updated" class="updated"></span>
          <select class="lang" data-lang-select data-i18n-attr="aria-label:lang.label"></select>
          <button id="refresh" class="ghost" type="button" data-i18n="topbar.refresh"></button>
          <div class="user-wrap">
            <button id="user-btn" class="user-btn" type="button"><strong id="user-name">\u2014</strong><span id="user-role">\u2014</span></button>
            <div id="user-menu" class="user-menu" hidden><button id="logout" type="button" data-i18n="user.logout"></button></div>
          </div>
        </div>
      </header>
      <div id="banner" class="banner" role="alert"></div>
      <main class="content">
        <section id="view-overview">
          <div id="kpi" class="kpi"></div>
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 data-i18n="chart.title"></h2>
                <p class="sub" id="chart-sub" data-i18n="chart.sub"></p>
              </div>
              <div class="toolbar">
                <select id="series-type" data-i18n-attr="aria-label:chart.metric">
                  <option value="heart_rate" data-i18n="series.heart_rate"></option>
                  <option value="blood_pressure" data-i18n="series.blood_pressure"></option>
                  <option value="spo2" data-i18n="series.spo2"></option>
                  <option value="temperature" data-i18n="series.temperature"></option>
                  <option value="steps" data-i18n="series.steps"></option>
                  <option value="stress" data-i18n="series.stress"></option>
                  <option value="hrv" data-i18n="series.hrv"></option>
                </select>
                <div class="seg" id="range">
                  <button type="button" data-range="24h" data-i18n="range.24h"></button>
                  <button type="button" data-range="7d" class="on" data-i18n="range.7d"></button>
                  <button type="button" data-range="30d" data-i18n="range.30d"></button>
                  <button type="button" data-range="all" data-i18n="range.all"></button>
                </div>
              </div>
            </div>
            <div class="chart-wrap"><svg id="chart" class="chart" viewBox="0 0 720 240" role="img" data-i18n-attr="aria-label:chart.aria"></svg></div>
          </section>
          <section class="panel">
            <div class="panel-head"><div><h2 data-i18n="collectors.title"></h2><p class="sub" data-i18n="collectors.sub"></p></div><button class="ghost" type="button" data-jump="devices" data-i18n="collectors.all"></button></div>
            <div id="overview-devices" class="device-grid"></div>
          </section>
        </section>
        <section id="view-devices" hidden>
          <section class="panel">
            <div class="panel-head"><div><h2 data-i18n="nav.devices"></h2><p class="sub" data-i18n="devices.sub"></p></div></div>
            <div id="device-table"></div>
          </section>
        </section>
        <section id="view-collect" hidden>
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 data-i18n="nav.collect"></h2>
                <p class="sub" data-i18n="ble.sub"></p>
              </div>
              <div class="toolbar">
                <button class="primary" id="ble-connect" type="button" style="width:auto" data-i18n="ble.connect"></button>
                <button class="ghost" id="ble-disconnect" type="button" data-i18n="ble.disconnect"></button>
              </div>
            </div>
            <p id="ble-status" class="sub" data-i18n="ble.waiting"></p>
            <p id="ble-device" class="sub" dir="ltr"></p>
            <label class="ble-auto"><input type="checkbox" id="ble-auto" checked> <span data-i18n="ble.auto"></span></label>
            <h3 class="ble-known-title" data-i18n="ble.knownTitle"></h3>
            <p class="sub" data-i18n="ble.knownNote"></p>
            <div id="ble-known" class="ble-known"></div>
            <div id="ble-live" class="kpi"></div>
            <div id="ble-sync" class="sub"></div>
            <div id="ble-log"></div>
          </section>
        </section>
        <section id="view-records" hidden>
          <section class="panel">
            <div class="panel-head">
              <div><h2 data-i18n="nav.records"></h2><p class="sub" data-i18n="records.note"></p></div>
              <div class="toolbar">
                <select id="filter-account" data-i18n-attr="aria-label:filter.account"><option value="" data-i18n="filter.allAccounts"></option></select>
                <select id="filter-type" data-i18n-attr="aria-label:filter.type"><option value="" data-i18n="filter.allTypes"></option></select>
                <select id="filter-device" data-i18n-attr="aria-label:filter.device"><option value="" data-i18n="filter.allDevices"></option></select>
                <select id="filter-range" data-i18n-attr="aria-label:filter.time"><option value="all" data-i18n="range.allTime"></option><option value="24h" data-i18n="range.24h"></option><option value="7d" data-i18n="range.7d"></option><option value="30d" data-i18n="range.30d"></option></select>
              </div>
            </div>
            <p id="record-summary-title" class="sub" data-i18n="records.summary" hidden></p>
            <div id="record-summary" class="kpi"></div>
            <div id="records"></div>
            <div class="pager"><span id="page-label"></span><span><button class="ghost" id="prev" type="button" data-i18n="pager.prev"></button> <button class="ghost" id="next" type="button" data-i18n="pager.next"></button></span></div>
          </section>
        </section>
        <section id="view-research" hidden>
          <p class="integrity" data-i18n="rq.integrity"></p>
          <section class="panel">
            <div class="panel-head"><div><h2 data-i18n="iso.title"></h2><p class="sub" data-i18n="iso.note"></p></div></div>
            <div id="iso" class="rq-stats"></div>
          </section>
          <div id="rq" class="rq-grid"></div>
        </section>
        <section id="view-reconcile" hidden>
          <div id="recon-kpi" class="kpi"></div>
          <section class="panel">
            <div class="panel-head"><div><h2 data-i18n="col.conflicts"></h2><p class="sub" data-i18n="recon.sub"></p></div></div>
            <div id="conflicts"></div>
          </section>
        </section>
        <section id="view-exports" hidden>
          <p class="integrity" data-i18n="export.note"></p>
          <div class="export-grid" id="exports"></div>
        </section>
        <section id="view-doctors" hidden>
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 data-i18n="title.doctors"></h2>
                <p class="sub" data-i18n="doctors.sub"></p>
              </div>
            </div>
            <form id="doctors-form" class="toolbar">
              <label class="field"><span data-i18n="doctors.email"></span><input id="doctors-email" dir="ltr" autocomplete="off" data-i18n-attr="placeholder:doctors.emailHint"></label>
              <label class="field"><span data-i18n="doctors.status"></span>
                <select id="doctors-status">
                  <option value="pending" data-i18n="doctors.pending"></option>
                  <option value="approved" data-i18n="doctors.approved"></option>
                  <option value="rejected" data-i18n="doctors.rejected"></option>
                  <option value="all" data-i18n="doctors.all"></option>
                </select>
              </label>
              <button class="primary" type="submit" style="width:auto" data-i18n="users.searchAction"></button>
            </form>
            <div id="doctors-table"></div>
          </section>
        </section>
        <div id="doctor-modal" class="modal" role="dialog" aria-modal="true" hidden>
          <div class="modal-card">
            <h2 id="doctor-modal-title" data-i18n="doctors.credential"></h2>
            <p id="doctor-modal-note" class="sub"></p>
            <div id="doctor-preview"></div>
            <label class="field"><span data-i18n="doctors.note"></span><input id="doctor-note" autocomplete="off"></label>
            <div class="modal-actions">
              <button id="doctor-reject" class="ghost" type="button" data-i18n="doctors.reject"></button>
              <button id="doctor-approve" class="primary" type="button" style="width:auto" data-i18n="doctors.approve"></button>
              <button id="doctor-close" class="ghost" type="button" data-i18n="common.close"></button>
            </div>
          </div>
        </div>
        <section id="view-users" hidden>
          <section class="panel">
            <div class="panel-head">
              <div>
                <h2 data-i18n="title.users"></h2>
                <p class="sub" data-i18n="users.sub"></p>
              </div>
              <button id="users-add" class="primary" type="button" style="width:auto" data-i18n="users.add"></button>
            </div>
            <form id="users-form" class="toolbar">
              <label class="field"><span data-i18n="users.search"></span><input id="users-email" name="email" autocomplete="off" dir="ltr" data-i18n-attr="placeholder:users.searchHint"></label>
              <label class="field"><span data-i18n="users.role"></span>
                <select id="users-role">
                  <option value="" data-i18n="users.roleAll"></option>
                  <option value="admin" data-i18n="role.admin"></option>
                  <option value="patient" data-i18n="role.patient"></option>
                  <option value="doctor" data-i18n="role.doctor"></option>
                  <option value="caregiver" data-i18n="role.caregiver"></option>
                </select>
              </label>
              <button class="primary" type="submit" style="width:auto" data-i18n="users.searchAction"></button>
            </form>
            <div id="users-table"></div>
          </section>
        </section>
        <div id="owner-modal" class="modal" role="dialog" aria-modal="true" hidden>
          <div class="modal-card">
            <h2 data-i18n="ble.ownerTitle"></h2>
            <p class="sub" data-i18n="ble.ownerText"></p>
            <div id="owner-list" style="text-align:start;max-height:240px;overflow:auto"></div>
            <div class="modal-actions">
              <button class="primary" id="owner-connect" type="button" style="width:auto" data-i18n="ble.connect"></button>
              <button class="ghost" id="owner-close" type="button" data-i18n="common.close"></button>
            </div>
          </div>
        </div>
        <div id="account-modal" class="modal" role="dialog" aria-modal="true" hidden>
          <div class="modal-card">
            <h2 id="account-modal-title" data-i18n="users.edit"></h2>
            <p id="account-modal-who" class="sub" dir="ltr"></p>
            <label class="field" id="account-kind-field"><span data-i18n="users.colKind"></span>
              <select id="account-kind">
                <option value="console" data-i18n="users.kindConsole"></option>
                <option value="client" data-i18n="users.kindClient"></option>
              </select>
            </label>
            <label class="field" id="account-username-field"><span data-i18n="users.username"></span><input id="account-username" autocomplete="off" dir="ltr"></label>
            <label class="field" id="account-name-field"><span data-i18n="users.displayName"></span><input id="account-name" autocomplete="off"></label>
            <label class="field" id="account-age-field"><span data-i18n="profile.age"></span><input id="account-age" inputmode="numeric" autocomplete="off"></label>
            <label class="field" id="account-sex-field"><span data-i18n="profile.sex"></span>
              <select id="account-sex">
                <option value="" data-i18n="profile.sexUnset"></option>
                <option value="female" data-i18n="profile.female"></option>
                <option value="male" data-i18n="profile.male"></option>
                <option value="unspecified" data-i18n="profile.unspecified"></option>
              </select>
            </label>
            <label class="field"><span data-i18n="users.emailBind"></span><input id="account-email" dir="ltr" autocomplete="off"></label>
            <div id="account-roles"></div>
            <label class="field secret">
              <span data-i18n="users.password"></span>
              <input id="account-password" type="password" autocomplete="new-password">
              <button id="account-generate" class="gen" type="button" data-i18n="users.generate"></button>
              <button id="account-eye" class="eye" type="button" data-i18n="login.showPassword"></button>
            </label>
            <p class="sub" data-i18n="users.passwordHint"></p>
            <div class="modal-actions">
              <button id="account-unbind" class="ghost" type="button" data-i18n="users.unbind"></button>
              <button id="account-save" class="primary" type="button" style="width:auto" data-i18n="users.save"></button>
              <button id="account-close" class="ghost" type="button" data-i18n="common.close"></button>
            </div>
          </div>
        </div>
        <section id="view-settings" hidden>
          <div class="forms">
            <section class="panel" id="admin-forms">
              <h2 data-i18n="settings.registerTitle"></h2>
              <p class="sub" data-i18n="settings.registerSub"></p>
              <form id="device-form" style="margin-top:12px">
                <label class="field"><span data-i18n="settings.deviceId"></span><input name="device_id" required autocomplete="off"></label>
                <label class="field"><span data-i18n="col.name"></span><input name="name" required autocomplete="off"></label>
                <button class="primary" type="submit" style="width:auto" data-i18n="settings.register"></button>
              </form>
            </section>
            <section class="panel" id="google-panel">
              <h2 data-i18n="settings.googleTitle"></h2>
              <p class="sub" data-i18n="settings.googleSub"></p>
              <form id="google-form" style="margin-top:12px">
                <label class="field"><span data-i18n="settings.googleEnabled"></span>
                  <select name="google_login_enabled">
                    <option value="false" data-i18n="settings.googleOff"></option>
                    <option value="true" data-i18n="settings.googleOn"></option>
                  </select>
                </label>
                <label class="field"><span data-i18n="settings.googleWeb"></span><input name="google_web_client_id" autocomplete="off" dir="ltr"></label>
                <label class="field"><span data-i18n="settings.googleAndroid"></span><input name="google_android_client_id" autocomplete="off" dir="ltr"></label>
                <label class="field"><span data-i18n="settings.googleIos"></span><input name="google_ios_client_id" autocomplete="off" dir="ltr"></label>
                <label class="field"><span data-i18n="settings.googleRedirect"></span><input name="google_redirect_uri" autocomplete="off" dir="ltr"></label>
                <label class="field"><span data-i18n="settings.googleSecret"></span><input name="google_client_secret" type="password" autocomplete="new-password" dir="ltr"></label>
                <p class="sub" data-i18n="settings.googleSecretHint"></p>
                <p id="google-secret-state" class="sub"></p>
                <button class="primary" type="submit" style="width:auto" data-i18n="settings.googleSave"></button>
              </form>
            </section>
            <section class="panel" id="pair-panel">
              <h2 data-i18n="pair.title"></h2>
              <p class="sub" data-i18n="pair.sub"></p>
              <form id="pair-form" style="margin-top:12px">
                <label class="field"><span data-i18n="settings.deviceId"></span><input name="device_id" required autocomplete="off"></label>
                <button class="primary" type="submit" style="width:auto" data-i18n="pair.generate"></button>
              </form>
            </section>
          </div>
          <p id="settings-lock" class="empty" hidden><strong data-i18n="settings.lockTitle"></strong><span data-i18n="settings.lockText"></span></p>
        </section>
      </main>
    </div>
  </div>
  <div id="drawer" class="drawer" hidden>
    <div class="drawer-panel">
      <header>
        <div><h2 id="drawer-title"></h2><p id="drawer-sub" class="sub"></p></div>
        <button id="drawer-close" class="ghost" type="button" data-i18n="common.close"></button>
      </header>
      <div id="drawer-reading" class="drawer-reading" hidden></div>
      <p id="drawer-hash" class="hash"></p>
      <pre id="drawer-json"></pre>
    </div>
  </div>
  <div id="pair-modal" class="modal" role="dialog" aria-modal="true" aria-labelledby="pair-modal-title" hidden>
    <div class="modal-card">
      <h2 id="pair-modal-title" data-i18n="pair.dialogTitle"></h2>
      <p id="pair-code" class="pair-code"><bdi id="pair-code-val"></bdi></p>
      <p id="pair-note" class="sub"></p>
      <div class="modal-actions">
        <button id="pair-copy" class="ghost" type="button" data-i18n="pair.copy"></button>
        <button id="pair-close" class="primary" type="button" style="width:auto" data-i18n="common.close"></button>
      </div>
    </div>
  </div>
  <script>// Browser Bluetooth collector helpers. Classic script: window.BylwCollector.
// The same file is require()-able from Node tests.
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.BylwCollector = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  var SCHEMA = "bylw-measure/1";
  var SKEW_MS = 3 * 24 * 60 * 60 * 1000;
  var RING_SERVICE_V1 = "6e40fff0-b5a3-f393-e0a9-e50e24dcca9e";
  var RING_SERVICE_V2 = "de5bf728-d711-4e47-af26-65e3012a5dc7";
  var RING_NAME_PREFIXES = ["R02", "R03", "R05", "R06", "R07", "R09", "R10", "R12", "Smart Ring", "SMART RING", "smart ring", "SmartRing", "COLMI", "Colmi", "QRing", "Q Ring"];

  var AUTO_REFRESH_MS = 5000;

  function shouldAutoRefresh(opts) {
    opts = opts || {};
    return !!(opts.loggedIn && !opts.hidden && !opts.modal && !opts.editing && !opts.busy);
  }

  // Every refresh reads some 400 database rows, and the hosted database has a daily limit.
  // A page that nobody uses and that gets no new reading asks once a minute.
  function refreshDue(now, lastActive, lastRefresh) {
    return now - lastActive < 120000 || now - lastRefresh >= 60000;
  }

  function autoRefreshView(view) {
    // Research and reconciliation reread the whole event history. Refresh them on open, not every 5 seconds.
    if (view === "settings" || view === "exports" || view === "collect" || view === "research" || view === "reconcile") return "";
    return view || "overview";
  }

  function matchLocale(tags) {
    var supported = ["zh-CN", "zh-TW", "en", "es", "fr", "de", "ja", "ko", "pt", "ru", "ar", "hi", "fil"];
    var list = Array.isArray(tags) ? tags : [tags];
    for (var i = 0; i < list.length; i++) {
      var tag = String(list[i] || "").trim().toLowerCase().replace(/_/g, "-");
      if (!tag || tag === "*") continue;
      for (var exact = 0; exact < supported.length; exact++) {
        if (supported[exact].toLowerCase() === tag) return supported[exact];
      }
      var parts = tag.split("-");
      if (parts[0] === "zh") {
        var traditional = false;
        for (var sub = 1; sub < parts.length; sub++) {
          if (parts[sub] === "hant" || parts[sub] === "tw" || parts[sub] === "hk" || parts[sub] === "mo") traditional = true;
        }
        return traditional ? "zh-TW" : "zh-CN";
      }
      if (parts[0] === "tl" || parts[0] === "fil") return "fil";
      for (var base = 0; base < supported.length; base++) {
        if (supported[base].toLowerCase() === parts[0]) return supported[base];
      }
    }
    return "";
  }

  function isSmartRingName(name) {
    var text = String(name || "").trim();
    if (/^(R02|R03|R05|R06|R07|R09|R10|R12)(_|$)/.test(text)) return true;
    var folded = text.toLowerCase();
    return folded === "smart ring" || folded.indexOf("smart ring ") === 0 || folded.indexOf("smartring") === 0 || folded.indexOf("colmi") === 0 || folded.indexOf("qring") === 0 || folded.indexOf("q ring") === 0;
  }

  // How the console shows the assessment that the server sent with a reading.
  // Words, an icon and a color always go together. No thresholds live here:
  // see server/internal/rules/health-rules.json.
  var READING_COLORS = { ok: "ok", warn: "warn", bad: "bad", neutral: "neutral" };
  var READING_ICONS = {
    check: "M5 12.5 10 17.5 19 7.5",
    alert: "M12 4 2.8 20h18.4L12 4ZM12 10v4.5M12 17.3v.2",
    urgent: "M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2L8.2 3ZM12 7.5v5.5M12 16.3v.2",
    info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v5.5M12 7.6v.2",
    invalid: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9 9l6 6M15 9l-6 6",
    empty: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 12h8"
  };

  function readingView(item) {
    var a = item && item.assessment;
    if (!a) return null;
    return {
      labelKey: a.label_key,
      adviceKey: a.recommendation_key,
      range: a.reference_range,
      ruleVersion: a.rule_version,
      source: a.source,
      color: READING_COLORS[a.color] || "neutral",
      icon: READING_ICONS[a.icon] || READING_ICONS.info,
      outOfDate: !!item.out_of_date
    };
  }

  function iso25010() {
    return [
      { id: "functional", evidence: "rq1" },
      { id: "performance", evidence: "events" },
      { id: "compatibility", evidence: "ble" },
      { id: "usability", evidence: "rq4" },
      { id: "reliability", evidence: "rq3" },
      { id: "security", evidence: "auth" },
      { id: "maintainability", evidence: "tests" },
      { id: "portability", evidence: "clients" }
    ];
  }

  function isHeartRateName(name) {
    var text = String(name || "").toUpperCase();
    var compact = text.replace(/[^A-Z0-9]/g, "");
    return compact.indexOf("H303") >= 0 || text.indexOf("MAGENE") >= 0 || text.indexOf("HRM") >= 0 || text.indexOf("MHR") === 0;
  }

  function isBloodPressureName(name) {
    var text = String(name || "");
    var upper = text.toUpperCase();
    return upper.indexOf("YE680") >= 0 || upper.indexOf("YUWELL") >= 0 || text.indexOf("\u8840\u538B") >= 0;
  }

  function isHealthDeviceName(name) {
    return isBloodPressureName(name) || isHeartRateName(name) || isSmartRingName(name);
  }

  // Order for the device list: health devices connected before (most recent
  // first), then other health devices (strongest signal first), then every
  // other device. Each item is { id, name, known, lastAt, rssi, health }.
  // \`health\` may be omitted; the name decides it then.
  function orderBleDevices(items) {
    function group(item) {
      var health = item.health != null ? !!item.health : isHealthDeviceName(item.name);
      if (health && item.known) return 0;
      if (health) return 1;
      return 2;
    }
    return (items || []).map(function (item, index) { return { item: item, group: group(item), index: index }; })
      .sort(function (a, b) {
        if (a.group !== b.group) return a.group - b.group;
        if (a.group === 0) {
          var at = (Number(b.item.lastAt) || 0) - (Number(a.item.lastAt) || 0);
          if (at) return at;
        }
        var ra = isFinite(Number(a.item.rssi)) && a.item.rssi != null ? Number(a.item.rssi) : -999;
        var rb = isFinite(Number(b.item.rssi)) && b.item.rssi != null ? Number(b.item.rssi) : -999;
        if (ra !== rb) return rb - ra;
        return a.index - b.index;
      })
      .map(function (entry) { return entry.item; });
  }

  function bluetoothRequest() {
    // Chrome applies namePrefix and service filters to the advertising packet only.
    // H303 often puts "H303" / "Magene" and the Heart Rate UUID in the scan response,
    // so a filter list hides the strap. Show every nearby device and subscribe after connect.
    return {
      acceptAllDevices: true,
      optionalServices: ["heart_rate", "0000180d-0000-1000-8000-00805f9b34fb", "blood_pressure", "device_information", RING_SERVICE_V1, RING_SERVICE_V2, "6e400002-b5a3-f393-e0a9-e50e24dcca9e", "6e400003-b5a3-f393-e0a9-e50e24dcca9e", "de5bf729-d711-4e47-af26-65e3012a5dc7", "de5bf72a-d711-4e47-af26-65e3012a5dc7"]
    };
  }

  function ringCommand(contents) {
    var packet = [];
    var sum = 0;
    for (var i = 0; i < 16; i++) {
      var byte = i < contents.length ? (contents[i] & 0xff) : 0;
      packet.push(byte);
      if (i < 15) sum = (sum + byte) & 0xff;
    }
    packet[15] = sum;
    return packet;
  }

  function ringChecksum(packet) {
    if (!packet || packet.length !== 16) return false;
    var sum = 0;
    for (var i = 0; i < 15; i++) sum = (sum + (packet[i] & 0xff)) & 0xff;
    return sum === (packet[15] & 0xff);
  }

  function decimalByte(value) {
    var n = value % 100;
    return ((Math.floor(n / 10) << 4) | (n % 10)) & 0xff;
  }

  function bcdByte(byte) {
    var hi = (byte >> 4) & 0x0f;
    var lo = byte & 0x0f;
    if (hi > 9 || lo > 9) return null;
    return hi * 10 + lo;
  }

  function ringSetTime(date) {
    var wall = date || new Date();
    return ringCommand([0x01, decimalByte(wall.getFullYear()), decimalByte(wall.getMonth() + 1), decimalByte(wall.getDate()), decimalByte(wall.getHours()), decimalByte(wall.getMinutes()), decimalByte(wall.getSeconds())]);
  }

  function ringStartHeartRate() { return ringCommand([0x69, 0x01, 0x01]); }
  function ringContinueHeartRate() { return ringCommand([0x1e, 0x03]); }
  function ringSyncActivity(daysAgo) { return ringCommand([0x43, daysAgo & 0xff, 0x0f, 0x00, 0x5f, 0x01]); }
  function ringSyncHeartRate(date) {
    var seconds = Math.floor((date || new Date()).getTime() / 1000);
    return ringCommand([0x15, seconds & 0xff, (seconds >> 8) & 0xff, (seconds >> 16) & 0xff, (seconds >>> 24) & 0xff]);
  }

  function ringSample(type, unit, values, at) {
    return { measurementType: type, unit: unit, values: values, timestamp: at || null };
  }

  function parseRingPacket(packet, now) {
    var receive = now || new Date();
    if (!packet || !packet.length) return [];
    var command = packet[0] & 0xff;
    if (command === 0x69 && packet.length >= 4 && packet.length !== 16) {
      if ((packet[1] & 0xff) !== 0x01) return [];
      var manual = packet[3] & 0xff;
      return manual ? [ringSample("heart_rate", "bpm", { bpm: manual, source: "manual" }, receive)] : [];
    }
    if (command === 0xbc || !ringChecksum(packet)) return [];
    if (command === 0x1e) {
      var live = packet[1] & 0xff;
      return live ? [ringSample("heart_rate", "bpm", { bpm: live, source: "realtime" }, receive)] : [];
    }
    if (command === 0x73 && (packet[1] & 0xff) === 0x12 && packet.length >= 11) {
      function u24(a, b, c) { return (a & 0xff) | ((b & 0xff) << 8) | ((c & 0xff) << 16); }
      return [ringSample("steps", "steps", { steps: u24(packet[2], packet[3], packet[4]), calories: Math.floor(u24(packet[5], packet[6], packet[7]) / 10), distance_m: u24(packet[8], packet[9], packet[10]), cumulative: true }, receive)];
    }
    if (command === 0x43) {
      var marker = packet[1] & 0xff;
      if (marker === 0xff || marker === 0xf0) return [];
      var year = bcdByte(packet[1]);
      var month = bcdByte(packet[2]);
      var day = bcdByte(packet[3]);
      if (year == null || month == null || day == null) return [];
      var hour = Math.floor((packet[4] & 0xff) / 4);
      var recorded = new Date(2000 + year, month - 1, day, hour);
      return [ringSample("steps", "steps", { steps: u16(packet, 9), calories: u16(packet, 7), distance_m: u16(packet, 11) }, recorded)];
    }
    if (command === 0x15) {
      var number = packet[1] & 0xff;
      if (number === 0 || number === 0xff) return [];
      var start = number === 1 ? 6 : 2;
      var previous = number > 1 ? 9 * 5 + (number - 2) * 13 * 5 : 0;
      var today = new Date(receive.getFullYear(), receive.getMonth(), receive.getDate());
      var samples = [];
      for (var i = start; i < packet.length - 1; i++) {
        var bpm = packet[i] & 0xff;
        if (!bpm) continue;
        var minute = previous + (i - start) * 5;
        var at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), Math.floor(minute / 60), minute % 60);
        if (at.getTime() > receive.getTime()) continue;
        samples.push(ringSample("heart_rate", "bpm", { bpm: bpm }, at));
      }
      return samples;
    }
    return [];
  }

  function parseHeartRate(bytes) {
    if (!bytes || !bytes.length) throw new Error("empty heart rate packet");
    var flags = bytes[0] & 0xff;
    var offset = 1;
    var uint16 = (flags & 0x01) !== 0;
    var bpm;
    if (uint16) {
      need(bytes, offset, 2);
      bpm = u16(bytes, offset);
      offset += 2;
    } else {
      need(bytes, offset, 1);
      bpm = bytes[offset] & 0xff;
      offset += 1;
    }
    var contactBits = (flags >> 1) & 0x03;
    var contact = contactBits === 2 ? "not_detected" : contactBits === 3 ? "detected" : "unsupported";
    var energy = null;
    if ((flags & 0x08) !== 0) {
      need(bytes, offset, 2);
      energy = u16(bytes, offset);
      offset += 2;
    }
    var rr = [];
    if ((flags & 0x10) !== 0) {
      while (offset + 1 < bytes.length) {
        rr.push((u16(bytes, offset) * 1000) / 1024);
        offset += 2;
      }
    }
    return { bpm: bpm, valueIsUint16: uint16, sensorContact: contact, energyExpendedKj: energy, rrIntervalsMs: rr };
  }

  function parseBloodPressure(bytes) {
    var offset = 0;
    function u8() {
      need(bytes, offset, 1);
      return bytes[offset++] & 0xff;
    }
    function u16le() {
      need(bytes, offset, 2);
      var value = u16(bytes, offset);
      offset += 2;
      return value;
    }
    var flags = u8();
    var unit = (flags & 0x01) === 0 ? "mmHg" : "kPa";
    var systolic = finiteSfloat(u16le(), "systolic");
    var diastolic = finiteSfloat(u16le(), "diastolic");
    var mean = finiteSfloat(u16le(), "mean_arterial");
    var timestamp = null;
    var deviceTime = null;
    if ((flags & 0x02) !== 0) {
      var year = u16le();
      var month = u8();
      var day = u8();
      var hour = u8();
      var minute = u8();
      var second = u8();
      deviceTime = pad(year, 4) + "-" + pad(month, 2) + "-" + pad(day, 2) + "T" + pad(hour, 2) + ":" + pad(minute, 2) + ":" + pad(second, 2);
      var probe = new Date(year, month - 1, day);
      var valid = year >= 1 && probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day && hour <= 23 && minute <= 59 && second <= 59;
      if (valid) timestamp = new Date(year, month - 1, day, hour, minute, second);
    }
    var pulse = null;
    if ((flags & 0x04) !== 0) pulse = finiteSfloat(u16le(), "pulse");
    var userId = null;
    if ((flags & 0x08) !== 0) userId = u8();
    var status = null;
    if ((flags & 0x10) !== 0) status = u16le();
    return { unit: unit, systolic: systolic, diastolic: diastolic, meanArterial: mean, pulse: pulse, userId: userId, status: status, timestamp: timestamp, deviceTime: deviceTime };
  }

  function measurementValues(kind, bytes) {
    if (kind === "heart_rate") {
      var hr = parseHeartRate(bytes);
      var values = { bpm: hr.bpm, format: hr.valueIsUint16 ? "uint16" : "uint8", sensor_contact: hr.sensorContact, raw: hex(bytes) };
      if (hr.energyExpendedKj != null) values.energy_expended_kj = hr.energyExpendedKj;
      if (hr.rrIntervalsMs.length) values.rr_intervals_ms = hr.rrIntervalsMs;
      return { sensorKind: "heart_rate", measurementType: "heart_rate", unit: "bpm", values: values, deviceTime: null, timestamp: null };
    }
    if (kind === "blood_pressure") {
      var bp = parseBloodPressure(bytes);
      var bpValues = {
        systolic: bp.systolic,
        diastolic: bp.diastolic,
        mean_arterial: bp.meanArterial,
        timestamp_from_device: false,
      };
      if (bp.pulse != null) bpValues.pulse = bp.pulse;
      if (bp.userId != null) bpValues.user_id = bp.userId;
      if (bp.status != null) bpValues.status = bp.status;
      if (bp.deviceTime) bpValues.device_time = bp.deviceTime;
      return { sensorKind: "blood_pressure", measurementType: "blood_pressure", unit: bp.unit, values: bpValues, deviceTime: bp.deviceTime, timestamp: bp.timestamp };
    }
    throw new Error("unsupported measurement");
  }

  function prepareSample(sample, now) {
    var receive = now || new Date();
    var wall = chooseWall(sample.timestamp, receive);
    var values = {};
    var source = sample.values || {};
    for (var key in source) values[key] = source[key];
    values.timestamp_from_device = !!(sample.timestamp && wall === rfc3339(sample.timestamp));
    return { sensorKind: "ring", measurementType: sample.measurementType, unit: sample.unit, values: values, wallTime: wall };
  }

  function prepareMeasurement(kind, bytes, now) {
    var parsed = measurementValues(kind, bytes);
    var wall = chooseWall(parsed.timestamp, now || new Date());
    parsed.values.timestamp_from_device = !!(parsed.timestamp && wall === rfc3339(parsed.timestamp));
    return { sensorKind: parsed.sensorKind, measurementType: parsed.measurementType, unit: parsed.unit, values: parsed.values, wallTime: wall };
  }

  function chooseWall(timestamp, now) {
    var receive = now || new Date();
    if (timestamp && Math.abs(timestamp.getTime() - receive.getTime()) <= SKEW_MS) return rfc3339(timestamp);
    return rfc3339(receive);
  }

  function buildEvent(spec) {
    var wall = spec.wallTime == null ? null : String(spec.wallTime);
    return {
      schema_version: SCHEMA,
      event_id: spec.eventId,
      device_id: spec.deviceId,
      session_id: spec.sessionId,
      sensor_address: spec.sensorAddress,
      sensor_kind: spec.sensorKind,
      sensor_model: String(spec.sensorModel || "Web Bluetooth").slice(0, 80),
      measurement_type: spec.measurementType,
      unit: spec.unit,
      monotonic_us: spec.monotonicUs,
      wall_time_utc: wall,
      clock_state: wall ? "NTP_SYNCED" : "UNSET",
      operating_state: "NOMINAL",
      values: spec.values || {},
    };
  }

  function canonicalJSON(event) {
    var values = encodeValue(event.values);
    var parts = [
      ["clock_state", jsonString(event.clock_state)],
      ["device_id", jsonString(event.device_id)],
      ["event_id", jsonString(event.event_id)],
      ["measurement_type", jsonString(event.measurement_type)],
      ["monotonic_us", String(event.monotonic_us)],
      ["operating_state", jsonString(event.operating_state)],
      ["schema_version", jsonString(event.schema_version)],
      ["sensor_address", jsonString(event.sensor_address)],
      ["sensor_kind", jsonString(event.sensor_kind)],
      ["sensor_model", jsonString(event.sensor_model)],
      ["session_id", jsonString(event.session_id)],
      ["unit", jsonString(event.unit)],
      ["values", values],
      ["wall_time_utc", event.wall_time_utc == null ? "null" : jsonString(event.wall_time_utc)],
    ];
    var body = "{";
    for (var i = 0; i < parts.length; i++) {
      if (i) body += ",";
      body += jsonString(parts[i][0]) + ":" + parts[i][1];
    }
    return body + "}";
  }

  function payloadHash(event) {
    var body = canonicalJSON(event);
    var subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) return Promise.reject(new Error("sha256 unavailable"));
    return subtle.digest("SHA-256", new TextEncoder().encode(body)).then(function (buf) {
      var bytes = new Uint8Array(buf);
      var hexOut = "";
      for (var i = 0; i < bytes.length; i++) hexOut += hexByte(bytes[i]);
      return { hash: hexOut, canonical: body };
    });
  }

  function sanitizeToken(value, fallback) {
    var cleaned = String(value || "").replace(/[^A-Za-z0-9._-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    if (!cleaned) cleaned = fallback;
    return cleaned.slice(0, 128);
  }

  function createSyncQueue(options) {
    var send = options.send;
    var maxQueue = options.maxQueue || 500;
    var maxAttempts = options.maxAttempts == null ? 5 : options.maxAttempts;
    var delay = options.delay || function () { return Promise.resolve(); };
    var onChange = options.onChange || function () {};
    var pending = [];
    var seen = Object.create(null);
    var inflight = false;
    var running = false;
    var stats = { stored: 0, duplicate: 0, conflict: 0, failed: 0, overflow: 0 };
    var idleWait = [];

    function queued() { return pending.length + (inflight ? 1 : 0); }
    function snapshot() {
      return { stored: stats.stored, duplicate: stats.duplicate, conflict: stats.conflict, failed: stats.failed, overflow: stats.overflow, queued: queued() };
    }
    function changed() { onChange(snapshot()); }
    function settle() {
      if (queued() === 0 && !running) {
        var waiters = idleWait.splice(0);
        waiters.forEach(function (fn) { fn(snapshot()); });
      }
    }
    function enqueue(item) {
      if (!item || !item.event_id) return false;
      if (seen[item.event_id]) return false;
      if (pending.length >= maxQueue) {
        var dropped = pending.shift();
        delete seen[dropped.event_id];
        stats.overflow += 1;
      }
      seen[item.event_id] = true;
      pending.push(item);
      changed();
      kick();
      return true;
    }
    function kick() {
      if (running) return;
      running = true;
      work().then(function () {
        running = false;
        if (pending.length) kick();
        else settle();
      }, function () {
        running = false;
        settle();
      });
    }
    function work() {
      function next() {
        if (!pending.length) return Promise.resolve();
        var item = pending.shift();
        inflight = true;
        changed();
        var attempt = 0;
        function finish() {
          delete seen[item.event_id];
          inflight = false;
          changed();
          return next();
        }
        function tryOnce() {
          attempt += 1;
          return Promise.resolve().then(function () { return send(item); }).then(function (response) {
            var status = response && typeof response.status === "number" ? response.status : 0;
            if (status === 503 || status === 0) {
              if (attempt >= maxAttempts) {
                stats.failed += 1;
                return finish();
              }
              return Promise.resolve(delay(attempt)).then(tryOnce);
            }
            if (status === 201) stats.stored += 1;
            else if (status === 200) stats.duplicate += 1;
            else if (status === 409) stats.conflict += 1;
            else stats.failed += 1;
            return finish();
          }, function () {
            if (attempt >= maxAttempts) {
              stats.failed += 1;
              return finish();
            }
            return Promise.resolve(delay(attempt)).then(tryOnce);
          });
        }
        return tryOnce();
      }
      return next();
    }
    function idle() {
      if (queued() === 0 && !running) return Promise.resolve(snapshot());
      return new Promise(function (resolve) { idleWait.push(resolve); });
    }
    return { enqueue: enqueue, snapshot: snapshot, idle: idle };
  }

  function decodeSfloat(raw) {
    var word = raw & 0xffff;
    if (word === 0x07ff || word === 0x0800 || word === 0x0801) return null;
    if (word === 0x07fe) return Infinity;
    if (word === 0x0802) return -Infinity;
    var mantissa = word & 0x0fff;
    if (mantissa >= 0x0800) mantissa -= 0x1000;
    var exponent = (word >> 12) & 0x0f;
    if (exponent >= 0x08) exponent -= 0x10;
    return mantissa * Math.pow(10, exponent);
  }

  function finiteSfloat(raw, field) {
    var value = decodeSfloat(raw);
    if (value == null || !isFinite(value)) throw new Error("blood pressure " + field + " is not a finite SFLOAT");
    return value;
  }

  function encodeValue(value) {
    if (value == null) return "null";
    if (typeof value === "string") return jsonString(value);
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") return encodeNumber(value);
    if (Array.isArray(value)) {
      var items = "";
      for (var i = 0; i < value.length; i++) {
        if (i) items += ",";
        items += encodeValue(value[i]);
      }
      return "[" + items + "]";
    }
    if (typeof value === "object") {
      var keys = Object.keys(value).sort();
      var body = "";
      for (var k = 0; k < keys.length; k++) {
        if (k) body += ",";
        body += jsonString(keys[k]) + ":" + encodeValue(value[keys[k]]);
      }
      return "{" + body + "}";
    }
    throw new Error("unsupported value");
  }

  function encodeNumber(n) {
    if (!isFinite(n)) throw new Error("values cannot contain NaN or infinity");
    if (Math.abs(n) < 1e15 && n === Math.trunc(n)) return String(Math.trunc(n));
    var text = n.toFixed(4);
    if (text === "-0.0000") return "0.0000";
    return text;
  }

  function jsonString(value) {
    return JSON.stringify(String(value))
      .replace(/&/g, "\\\\u0026")
      .replace(/</g, "\\\\u003c")
      .replace(/>/g, "\\\\u003e")
      .replace(/\\u2028/g, "\\\\u2028")
      .replace(/\\u2029/g, "\\\\u2029");
  }

  function rfc3339(date) {
    return new Date(date.getTime()).toISOString().replace(/\\.\\d{3}Z$/, "Z");
  }

  function u16(bytes, offset) {
    return (bytes[offset] & 0xff) | ((bytes[offset + 1] & 0xff) << 8);
  }

  function need(bytes, offset, count) {
    if (offset + count > bytes.length) throw new Error("truncated packet");
  }

  function pad(value, width) {
    var text = String(value);
    while (text.length < width) text = "0" + text;
    return text;
  }

  function hexByte(value) {
    var text = (value & 0xff).toString(16);
    return text.length === 1 ? "0" + text : text;
  }

  function hex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += hexByte(bytes[i]);
    return out;
  }

  return {
    SCHEMA: SCHEMA,
    SKEW_MS: SKEW_MS,
    parseHeartRate: parseHeartRate,
    parseBloodPressure: parseBloodPressure,
    measurementValues: measurementValues,
    prepareMeasurement: prepareMeasurement,
    prepareSample: prepareSample,
    chooseWall: chooseWall,
    buildEvent: buildEvent,
    canonicalJSON: canonicalJSON,
    payloadHash: payloadHash,
    autoRefreshMs: AUTO_REFRESH_MS,
    shouldAutoRefresh: shouldAutoRefresh,
    refreshDue: refreshDue,
    autoRefreshView: autoRefreshView,
    matchLocale: matchLocale,
    isSmartRingName: isSmartRingName,
    isHeartRateName: isHeartRateName,
    isBloodPressureName: isBloodPressureName,
    isHealthDeviceName: isHealthDeviceName,
    orderBleDevices: orderBleDevices,
    readingView: readingView,
    iso25010: iso25010,
    bluetoothRequest: bluetoothRequest,
    ringCommand: ringCommand,
    ringSetTime: ringSetTime,
    ringStartHeartRate: ringStartHeartRate,
    ringContinueHeartRate: ringContinueHeartRate,
    ringSyncActivity: ringSyncActivity,
    ringSyncHeartRate: ringSyncHeartRate,
    parseRingPacket: parseRingPacket,
    sanitizeToken: sanitizeToken,
    createSyncQueue: createSyncQueue,
    rfc3339: rfc3339,
  };
});
<\/script>
  <script>
    var I18N = JSON.parse(document.getElementById("i18n-data").textContent);
    var LOCALES = ["zh-CN", "zh-TW", "en", "es", "fr", "de", "ja", "ko", "pt", "ru", "ar", "hi", "fil"];
    var RTL = { ar: true };
    var TITLES = { overview: "nav.overview", devices: "nav.devices", collect: "nav.collect", records: "nav.records", research: "title.research", reconcile: "nav.reconcile", exports: "nav.exports", users: "title.users", doctors: "title.doctors", settings: "nav.settings" };
    var TYPES = ["blood_pressure", "heart_rate", "steps", "spo2", "sleep", "sleep_session", "stress", "hrv", "temperature", "raw_event", "gesture", "operating_state", "reminder", "care_attention", "worn_state", "data_gap", "usability_task", "sus"];
    var KINDS = ["blood_pressure", "heart_rate", "ring", "collector"];
    var OPS = ["NOMINAL", "BLE_DISCONNECTED", "NETWORK_DEGRADED", "AUTH_FAILURE", "CLOCK_DEGRADED"];
    var TASKS = ["unassisted", "assisted", "abandoned", "not_started"];
    var REASONS = {
      "no fired reminder instances in the device journal": "reason.noFired",
      "no observer-marked eligible reminders": "reason.noObserver",
      "no positive matched ground-truth rows": "reason.noPositive",
      "no negative matched ground-truth rows": "reason.noNegative",
      "no ingest attempts": "reason.noAttempts",
      "missing item": "reason.missingItem",
      "item outside 1..5": "reason.outOfRange"
    };
    var ERRORS = {
      "invalid credentials": "err.invalidCredentials",
      "login required": "err.relogin",
      "admin required": "err.adminRequired",
      "forbidden": "err.forbidden",
      "device not found": "err.deviceNotFound",
      "could not save device": "err.saveDevice",
      "server busy": "err.busy",
      "request body too large": "err.tooLarge",
      "email must be a Gmail address": "err.gmailRequired",
      "profile is invalid": "err.profileInvalid"
    };
    var PREFER = ["heart_rate", "blood_pressure", "spo2", "temperature", "steps", "stress", "hrv"];
    var locale = "en";
    var state = { token: "", role: "", roles: [], username: "", view: "overview", devices: [], events: [], recordEvents: null, recordOwner: "", accounts: null, conflicts: [], series: [], seriesType: "heart_rate", seriesTouched: false, range: "7d", page: 1, pageSize: 8, loading: false, updatedAt: null, rq: null, recon: null, pair: null, error: null, autoBusy: false, lastActive: Date.now(), lastRefresh: 0, refreshGen: 0, recordGen: 0 };
    function $(id) { return document.getElementById(id); }
    function fmtInt(value) {
      var n = Number(value);
      if (!isFinite(n)) return value == null ? "" : String(value);
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(n);
    }
    function selectPlural(n, body) {
      var options = {};
      var i = 0;
      while (i < body.length) {
        while (i < body.length && /\\s/.test(body[i])) i++;
        var start = i;
        while (i < body.length && body[i] !== "{" && !/\\s/.test(body[i])) i++;
        var key = body.slice(start, i);
        while (i < body.length && /\\s/.test(body[i])) i++;
        if (body[i] !== "{") break;
        i++;
        var depth = 1, valStart = i;
        while (i < body.length && depth > 0) {
          if (body[i] === "{") depth++;
          else if (body[i] === "}") depth--;
          i++;
        }
        options[key] = body.slice(valStart, i - 1);
      }
      var exact = "=" + n;
      var chosen = options[exact] != null ? options[exact] : null;
      if (chosen == null) {
        var cat = new Intl.PluralRules(locale).select(n);
        chosen = options[cat] != null ? options[cat] : (options.other != null ? options.other : "");
      }
      return chosen.replace(/#/g, fmtInt(n));
    }
    function formatMessage(template, params) {
      if (!params) return template;
      var out = "";
      var i = 0;
      while (i < template.length) {
        if (template[i] !== "{") { out += template[i++]; continue; }
        var depth = 1, j = i + 1;
        while (j < template.length && depth > 0) {
          if (template[j] === "{") depth++;
          else if (template[j] === "}") depth--;
          j++;
        }
        var inner = template.slice(i + 1, j - 1);
        var m = inner.match(/^(\\w+)\\s*,\\s*plural\\s*,([\\s\\S]*)$/);
        if (m && params[m[1]] != null) {
          out += formatMessage(selectPlural(Number(params[m[1]]), m[2]), params);
        } else if (/^\\w+$/.test(inner) && params[inner] != null) {
          var v = params[inner];
          out += typeof v === "number" ? fmtInt(v) : String(v);
        } else {
          out += template.slice(i, j);
        }
        i = j;
      }
      return out;
    }
    function t(key, params) {
      var dict = I18N[locale] || {};
      var text = dict[key] != null ? dict[key] : (I18N.en[key] != null ? I18N.en[key] : key);
      return formatMessage(text, params);
    }
    function supported(code) { return LOCALES.indexOf(code) >= 0; }
    function storedLocale() { try { return localStorage.getItem("bylw_lang") || ""; } catch (e) { return ""; } }
    function setLocale(code, persist) {
      var follow = !code || code === "system";
      locale = follow ? systemLocale() : (supported(code) ? code : systemLocale());
      if (persist) {
        try {
          if (follow) localStorage.removeItem("bylw_lang");
          else localStorage.setItem("bylw_lang", locale);
        } catch (e) { /* private mode */ }
      }
      document.documentElement.lang = locale;
      document.documentElement.dir = RTL[locale] ? "rtl" : "ltr";
      applyStatic();
      if (!$("app").hidden) { paintUser(); showView(state.view); renderAll(); if (state.rq) renderRQ(); renderPairNote(); }
      if (state.error) showError(state.error);
      refreshDialogs();
    }
    function systemLocale() {
      var tags = [];
      if (navigator.languages && navigator.languages.length) {
        for (var i = 0; i < navigator.languages.length; i++) tags.push(navigator.languages[i]);
      } else if (navigator.language) tags.push(navigator.language);
      if (document.documentElement.lang) tags.push(document.documentElement.lang);
      return (window.BylwCollector && BylwCollector.matchLocale(tags)) || "en";
    }
    function applyStatic() {
      document.title = t("app.title");
      document.querySelectorAll("[data-i18n]").forEach(function (node) { node.textContent = t(node.getAttribute("data-i18n")); });
      document.querySelectorAll("[data-i18n-attr]").forEach(function (node) {
        node.getAttribute("data-i18n-attr").split(";").forEach(function (pair) {
          var parts = pair.split(":");
          if (parts.length === 2) node.setAttribute(parts[0], t(parts[1]));
        });
      });
      document.querySelectorAll("[data-lang-select]").forEach(function (select) {
        select.replaceChildren();
        LOCALES.forEach(function (code) {
          var option = new Option(I18N[code]["lang.name"], code);
          option.lang = code;
          select.append(option);
        });
        var saved = storedLocale();
        var follow = document.createElement("option");
        follow.value = "system";
        follow.textContent = t("lang.system");
        select.insertBefore(follow, select.firstChild);
        select.value = supported(saved) ? saved : "system";
      });
      renderExports();
    }
    function token() { return sessionStorage.getItem("bylw_token") || ""; }
    function clearError() { state.error = null; $("banner").style.display = "none"; }
    function showError(error) {
      state.error = error;
      var el = $("banner");
      el.style.display = "block";
      el.textContent = describe(error);
    }
    function failure(status, code) { return { status: status, code: code || "" }; }
    function describe(error) {
      if (!error) return "";
      if (error.code && ERRORS[error.code]) return t(ERRORS[error.code]);
      var status = error.status;
      if (status === 0) return t("err.network");
      if (status === 400) return t("err.badRequest");
      if (status === 401) return t("err.relogin");
      if (status === 403) return t("err.forbidden");
      if (status === 404) return t("err.notFound");
      if (status === 409) return t("err.conflict");
      if (status === 413) return t("err.tooLarge");
      if (status === 503) return t("err.busy");
      if (status >= 500) return t("err.server");
      if (error.key) return t(error.key);
      return t("err.generic", { status: status == null ? "?" : status });
    }
    function readJSON(text) { try { return text ? JSON.parse(text) : null; } catch (e) { return null; } }
    function api(path, options) {
      var headers = { Authorization: "Bearer " + state.token };
      if (options && options.headers) Object.keys(options.headers).forEach(function (key) { headers[key] = options.headers[key]; });
      return fetch(path, { method: (options && options.method) || "GET", headers: headers, body: options && options.body }).catch(function () {
        throw failure(0);
      }).then(function (response) {
        return response.text().then(function (text) {
          var data = readJSON(text);
          if (response.status === 401) { logout(); throw failure(401, data && data.error); }
          if (!response.ok) throw failure(response.status, data && data.error);
          return data;
        });
      });
    }
    function shanghai(date) {
      return new Intl.DateTimeFormat(locale, { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
    }
    function dayKey(date) {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    }
    function relative(iso) {
      if (!iso) return t("time.noReport");
      var date = new Date(iso);
      if (isNaN(date.getTime())) return t("time.unknown");
      var diff = Date.now() - date.getTime();
      if (diff < 0) return shanghai(date);
      var rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
      if (diff < 60000) return rtf.format(0, "second");
      if (diff < 3600000) return rtf.format(-Math.floor(diff / 60000), "minute");
      if (diff < 86400000) return rtf.format(-Math.floor(diff / 3600000), "hour");
      if (diff < 7 * 86400000) return rtf.format(-Math.floor(diff / 86400000), "day");
      return shanghai(date);
    }
    function within(iso, range) {
      if (!range || range === "all" || !iso) return range === "all" || !range;
      var diff = Date.now() - new Date(iso).getTime();
      if (range === "24h") return diff <= 86400000;
      if (range === "7d") return diff <= 7 * 86400000;
      if (range === "30d") return diff <= 30 * 86400000;
      return true;
    }
    function num(value) {
      if (typeof value !== "number" || !isFinite(value)) return value == null ? "" : String(value);
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
    }
    function typeLabel(type) { return TYPES.indexOf(type) >= 0 ? t("type." + type) : (type || t("type.record")); }
    function kindLabel(kind) { return KINDS.indexOf(kind) >= 0 ? t("kind." + kind) : (kind || ""); }
    function opLabel(op) { return OPS.indexOf(op) >= 0 ? t("op." + op) : (op || ""); }
    function humanValue(event) {
      var v = event.values || {};
      var type = event.measurement_type;
      if (type === "heart_rate" && v.bpm != null) return t("value.heart_rate", { bpm: num(v.bpm) });
      if (type === "blood_pressure" && v.systolic != null) {
        var bp = { sys: num(v.systolic), dia: num(v.diastolic), pulse: num(v.pulse) };
        return v.pulse != null ? t("value.bpPulse", bp) : t("value.bp", bp);
      }
      if (type === "spo2" && v.spo2 != null) return t("value.spo2", { v: num(v.spo2) });
      if (type === "temperature" && v.celsius != null) return t("value.temperature", { v: num(v.celsius) });
      if (type === "steps" && v.steps != null) return t("value.steps", { v: num(v.steps) });
      if (type === "stress" && v.stress != null) return t("value.stress", { v: num(v.stress) });
      if (type === "hrv" && v.hrv_ms != null) return t("value.hrv", { v: num(v.hrv_ms) });
      if (type === "sleep" || type === "sleep_session") {
        var label = typeLabel(type);
        if (v.stage && v.duration_min != null) return t("value.sleepStageDuration", { type: label, stage: v.stage, duration: t("value.minutes", { v: num(v.duration_min) }) });
        if (v.stage) return t("value.sleepStage", { type: label, stage: v.stage });
        if (v.duration_min != null) return t("value.sleepDuration", { type: label, duration: t("value.minutes", { v: num(v.duration_min) }) });
        return label;
      }
      if (type === "gesture") return v.hex ? t("value.gesture", { hex: String(v.hex) }) : t("type.gesture");
      if (type === "raw_event") {
        var label = v.label == null ? "" : String(v.label);
        var hex = v.hex == null ? "" : String(v.hex);
        if (label && hex) return t("value.raw_event", { label: label, hex: hex });
        if (label) return t("value.raw_label", { label: label });
        if (hex) return t("value.raw_hex", { hex: hex });
        return t("type.raw_event");
      }
      if (type === "worn_state") return v.worn ? t("value.worn") : t("value.notWorn");
      if (type === "reminder") return t("value.reminder", { v: v.disposition || "" });
      if (type === "operating_state") return t("value.opState", { v: opLabel(v.state) || opLabel(event.operating_state) });
      if (type === "sus") return t("type.sus");
      return event.unit ? t("value.withUnit", { type: typeLabel(type), unit: event.unit }) : typeLabel(type);
    }
    function deviceStatus(device) {
      if (!device.last_received_at) return { cls: "neutral", text: t("status.none") };
      if (device.stale) return { cls: "wait", text: t("status.stale") };
      return { cls: "ok", text: t("status.online") };
    }
    function el(tag, className, text) {
      var node = document.createElement(tag);
      if (className) node.className = className;
      if (text != null) node.textContent = text;
      return node;
    }
    function badge(info) {
      var node = el("span", "badge " + info.cls, info.text);
      node.title = info.text;
      return node;
    }
    function bdi(text, className) {
      var node = document.createElement("bdi");
      node.dir = "ltr";
      if (className) node.className = className;
      node.textContent = text == null ? "" : String(text);
      return node;
    }
    function empty(title, text) {
      var box = el("div", "empty");
      box.append(el("strong", "", title), document.createTextNode(text));
      return box;
    }
    function table(headers, rows) {
      var wrap = el("div", "table-wrap");
      var tableEl = document.createElement("table");
      var head = document.createElement("tr");
      headers.forEach(function (label) { head.append(el("th", "", label)); });
      tableEl.append(head);
      rows.forEach(function (row) {
        var tr = document.createElement("tr");
        row.cells.forEach(function (cell) { var td = document.createElement("td"); if (cell instanceof Node) td.append(cell); else td.textContent = cell == null ? "" : String(cell); tr.append(td); });
        if (row.onClick) tr.addEventListener("click", row.onClick);
        tableEl.append(tr);
      });
      wrap.append(tableEl);
      return wrap;
    }
    function mono(text) { return bdi(text, "hash"); }
    function chooseSeriesType(events) {
      var seen = {};
      events.forEach(function (item) { if (item.event) seen[item.event.measurement_type] = true; });
      for (var i = 0; i < PREFER.length; i++) if (seen[PREFER[i]]) return PREFER[i];
      return "heart_rate";
    }
    function setLoading(on) {
      state.loading = on;
      $("refresh").disabled = on;
      if (on && !state.devices.length && !state.events.length) {
        $("kpi").replaceChildren();
        for (var i = 0; i < 6; i++) {
          var card = el("article", "card");
          card.append(el("div", "label sk", t("chart.metric")), el("div", "value sk", "00"), el("div", "hint sk", t("common.loading")));
          $("kpi").append(card);
        }
      }
    }
    function paintUser() {
      $("user-name").textContent = state.username || t("user.signedIn");
      var roles = state.roles && state.roles.length ? state.roles : [state.role];
      $("user-role").textContent = roles.filter(Boolean).map(roleLabel).join(" \xB7 ") || t("role.user");
      var admin = roles.indexOf("admin") >= 0 || state.role === "admin";
      $("admin-forms").hidden = !admin;
      $("pair-panel").hidden = !admin;
      var googlePanel = $("google-panel");
      if (googlePanel) googlePanel.hidden = !admin;
      $("settings-lock").hidden = admin;
      var usersNav = document.querySelector('#nav button[data-view="users"]');
      if (usersNav) usersNav.hidden = !admin;
      var doctorsNav = document.querySelector('#nav button[data-view="doctors"]');
      if (doctorsNav) doctorsNav.hidden = !admin;
    }
    function showView(name) {
      state.view = name;
      Object.keys(TITLES).forEach(function (key) {
        var section = $("view-" + key);
        if (section) section.hidden = key !== name;
      });
      var viewTitle = t(TITLES[name]);
      $("view-title").textContent = viewTitle;
      $("view-title").title = viewTitle;
      document.querySelectorAll("#nav button").forEach(function (button) { button.classList.toggle("active", button.getAttribute("data-view") === name); });
      $("sidebar").classList.remove("open");
      $("backdrop").classList.remove("show");
      if (name === "research") { renderIso(); ensureRQ(); }
      if (name === "reconcile") ensureRecon();
      if (name === "users") loadUsers();
      if (name === "records") ensureAccounts();
      if (name === "doctors") loadDoctors();
      if (name === "settings") loadGoogleSettings();
      if (name === "collect") renderKnownBle().then(autoReconnectBle);
    }
    function adminLoadError(err, host, kind) {
      host.replaceChildren();
      if (err && (err.status === 401 || err.status === 403)) host.append(empty(t("users.forbidden"), t("err.adminRequired")));
      else if (!err || err.status === 0) host.append(empty(t(kind + ".network"), t("err.network")));
      else if (err.status === 503 && err.code === "schema unavailable") host.append(empty(t(kind + ".schemaMissing"), t(kind + ".schemaHint")));
      else if (err.status >= 500) host.append(empty(t(kind + ".serverError"), t(kind + ".serverHint")));
      else host.append(empty(t(kind + ".serverError"), describe(err)));
    }
    function loadGoogleSettings() {
      var form = $("google-form");
      if (!form || state.role !== "admin") return;
      api("/api/v1/admin/settings/google-oauth").then(function (data) {
        form.google_login_enabled.value = data.google_login_enabled ? "true" : "false";
        form.google_web_client_id.value = data.google_web_client_id || "";
        form.google_android_client_id.value = data.google_android_client_id || "";
        form.google_ios_client_id.value = data.google_ios_client_id || "";
        form.google_redirect_uri.value = data.google_redirect_uri || "";
        form.google_client_secret.value = "";
        var note = $("google-secret-state");
        note.textContent = data.has_client_secret ? t("settings.googleSecretSet") + " " + (data.client_secret_mask || "") : t("settings.googleSecretMissing");
      }).catch(function (err) {
        $("google-secret-state").textContent = describe(err);
      });
    }
    var doctorReviewID = 0;
    function doctorStatusText(status) {
      if (status === "pending") return t("doctors.pending");
      if (status === "approved") return t("doctors.approved");
      if (status === "rejected") return t("doctors.rejected");
      return t("doctors.unverified");
    }
    var doctorsGen = 0;
    function loadDoctors(quiet) {
      var host = $("doctors-table");
      if (!host) return Promise.resolve();
      var gen = ++doctorsGen;
      if (!quiet || !host.childElementCount) host.replaceChildren(empty(t("doctors.loading"), t("common.wait")));
      var params = new URLSearchParams();
      params.set("status", $("doctors-status").value || "pending");
      var email = $("doctors-email").value.trim();
      if (email) params.set("email", email);
      return api("/api/v1/admin/doctors?" + params.toString()).then(function (data) {
        if (gen !== doctorsGen) return;
        var rows = data.doctors || [];
        host.replaceChildren();
        if (!rows.length) { host.append(empty(t("doctors.emptyTitle"), t("doctors.emptyText"))); return; }
        host.append(table([t("users.colEmail"), t("users.colName"), t("doctors.specialty"), t("doctors.hospital"), t("doctors.license"), t("doctors.status"), t("users.colCreated"), t("doctors.view")], rows.map(function (doctor) {
          var mail = document.createElement("bdi");
          mail.dir = "ltr";
          mail.textContent = doctor.email || "";
          var open = document.createElement("button");
          open.className = "ghost";
          open.type = "button";
          open.textContent = t("doctors.view");
          open.addEventListener("click", function () { openDoctor(doctor.user_id); });
          var when = doctor.updated_at ? shanghai(new Date(doctor.updated_at)) : t("time.unknown");
          return { cells: [mail, doctor.display_name || "", doctor.specialty || "", doctor.hospital || "", doctor.license_number || "", badge({ cls: doctor.verification_status === "approved" ? "ok" : doctor.verification_status === "rejected" ? "bad" : "wait", text: doctorStatusText(doctor.verification_status) }), when, open] };
        })));
      }).catch(function (err) { if (gen === doctorsGen && !quiet) adminLoadError(err, host, "doctors"); });
    }
    function openDoctor(id) {
      doctorReviewID = id;
      api("/api/v1/admin/doctors/" + encodeURIComponent(id) + "/credential").then(function (data) {
        var item = data.credential || {};
        $("doctor-modal-note").textContent = (item.display_name || "") + " \xB7 " + (item.license_number || "");
        var preview = $("doctor-preview");
        preview.replaceChildren();
        var mime = item.license_mime_type || "";
        var raw = item.license_data_base64 || "";
        if (mime.indexOf("image/") === 0 && raw) {
          var img = document.createElement("img");
          img.alt = "";
          img.style.maxWidth = "100%";
          img.src = "data:" + mime + ";base64," + raw;
          preview.append(img);
        } else if (raw) {
          var link = document.createElement("a");
          link.href = "data:" + mime + ";base64," + raw;
          link.download = item.license_file_name || "license";
          link.textContent = t("doctors.download");
          preview.append(link);
        }
        $("doctor-modal").hidden = false;
      }).catch(showError);
    }
    function reviewDoctor(decision) {
      if (!doctorReviewID) return;
      api("/api/v1/admin/doctors/" + encodeURIComponent(doctorReviewID) + "/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: decision, review_note: $("doctor-note").value })
      }).then(function () {
        $("doctor-modal").hidden = true;
        loadDoctors();
      }).catch(showError);
    }
    function roleLabel(role) {
      if (role === "admin") return t("role.admin");
      if (role === "patient") return t("role.patient");
      if (role === "doctor") return t("role.doctor");
      if (role === "caregiver") return t("role.caregiver");
      return role || "";
    }
    function accountName(user) {
      var source = (user.username || "").trim();
      if (!source && user.email && /@local\\.invalid$/i.test(user.email)) source = user.email.split("@")[0];
      var match = /^(doctor|patient|caregiver)([12])$/i.exec(source);
      if (!match && user.display_name) {
        var known = { "\u533B\u751F1": ["doctor", "1"], "\u533B\u751F2": ["doctor", "2"], "\u75C5\u4EBA1": ["patient", "1"], "\u75C5\u4EBA2": ["patient", "2"], "\u770B\u62A4\u80051": ["caregiver", "1"], "\u770B\u62A4\u80052": ["caregiver", "2"] };
        var hit = known[user.display_name];
        if (hit) match = [user.display_name, hit[0], hit[1]];
      }
      if (!match) return user.display_name || user.username || "";
      var label = roleLabel(match[1].toLowerCase());
      var gap = /[\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af]/.test(label) ? "" : " ";
      return label + gap + match[2];
    }
    function toggleSecret(button, input) {
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      button.textContent = t(show ? "login.hidePassword" : "login.showPassword");
    }
    function generatePassword() {
      var upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
      var lower = "abcdefghijkmnopqrstuvwxyz";
      var digits = "23456789";
      var symbols = "!@#$%*-_";
      var all = upper + lower + digits + symbols;
      var bytes = new Uint8Array(20);
      crypto.getRandomValues(bytes);
      var chars = [upper[bytes[0] % upper.length], lower[bytes[1] % lower.length], digits[bytes[2] % digits.length], symbols[bytes[3] % symbols.length]];
      for (var i = 4; i < bytes.length; i++) chars.push(all[bytes[i] % all.length]);
      for (var j = chars.length - 1; j > 0; j--) {
        var swap = bytes[j] % (j + 1);
        var hold = chars[j];
        chars[j] = chars[swap];
        chars[swap] = hold;
      }
      return chars.join("");
    }
    var accountEditing = null;
    function paintRoles(kind, selected) {
      var box = $("account-roles");
      box.replaceChildren();
      var choices = ["admin", "doctor", "patient", "caregiver"];
      choices.forEach(function (role) {
        var label = document.createElement("label");
        var input = document.createElement("input");
        input.type = "checkbox";
        input.value = role;
        input.checked = selected.indexOf(role) >= 0;
        label.append(input, document.createTextNode(" " + roleLabel(role)));
        box.append(label);
      });
    }
    function openNewAccount() {
      accountEditing = null;
      $("account-modal-title").textContent = t("users.add");
      $("account-modal-who").textContent = "";
      $("account-kind-field").hidden = false;
      $("account-username-field").hidden = false;
      $("account-name-field").hidden = false;
      $("account-kind").value = "console";
      $("account-username").value = "";
      $("account-name").value = "";
      $("account-age-field").hidden = true;
      $("account-sex-field").hidden = true;
      $("account-email").value = "";
      $("account-password").value = "";
      $("account-password").type = "password";
      $("account-eye").textContent = t("login.showPassword");
      $("account-unbind").hidden = true;
      paintRoles("console", ["caregiver"]);
      $("account-modal").hidden = false;
    }
    function openAccount(user) {
      accountEditing = user;
      $("account-modal-title").textContent = t("users.edit");
      $("account-modal-who").textContent = (user.username || user.email || "") + " \xB7 " + (user.kind || "");
      $("account-kind-field").hidden = true;
      $("account-username-field").hidden = false;
      $("account-username").value = user.username || "";
      $("account-name-field").hidden = true;
      $("account-age-field").hidden = user.kind !== "client";
      $("account-sex-field").hidden = user.kind !== "client";
      $("account-age").value = user.age_years ? String(user.age_years) : "";
      $("account-sex").value = user.sex || "";
      $("account-email").value = user.email || "";
      $("account-password").value = "";
      $("account-password").type = "password";
      $("account-eye").textContent = t("login.showPassword");
      var selected = user.roles && user.roles.length ? user.roles : [user.role];
      paintRoles(user.kind, selected);
      $("account-unbind").hidden = user.kind !== "console";
      $("account-modal").hidden = false;
    }
    function saveAccount(unbind) {
      var roles = Array.prototype.map.call($("account-roles").querySelectorAll("input:checked"), function (input) { return input.value; });
      if (!accountEditing) {
        api("/api/v1/admin/accounts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: $("account-kind").value,
            username: $("account-username").value.trim(),
            display_name: $("account-name").value.trim(),
            email: $("account-email").value.trim(),
            roles: roles,
            password: $("account-password").value
          })
        }).then(function () {
          $("account-modal").hidden = true;
          loadUsers();
        }).catch(showError);
        return;
      }
      var nextUsername = $("account-username").value.trim();
      var renamedSelf = accountEditing.kind === "console" && accountEditing.username === state.username;
      var body = { roles: roles, password: $("account-password").value, username: nextUsername };
      if (unbind) body.email = "";
      else body.email = $("account-email").value.trim();
      if (accountEditing.kind === "client") {
        body.age_years = $("account-age").value.trim() === "" ? 0 : Number($("account-age").value);
        body.sex = $("account-sex").value;
      }
      api("/api/v1/admin/accounts/" + encodeURIComponent(accountEditing.kind) + "/" + encodeURIComponent(accountEditing.id), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }).then(function () {
        if (renamedSelf && nextUsername) {
          state.username = nextUsername;
          try { sessionStorage.setItem("bylw_user", nextUsername); } catch (e) { /* private mode */ }
          paintUser();
        }
        $("account-modal").hidden = true;
        // Drop the cached list so the records view picks up a changed age.
        state.accounts = null;
        loadUsers();
      }).catch(showError);
    }
    function setAccountStatus(user) {
      var next = user.status === "disabled" ? "active" : "disabled";
      api("/api/v1/admin/accounts/" + encodeURIComponent(user.kind) + "/" + encodeURIComponent(user.id) + "/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next })
      }).then(function () { loadUsers(); }).catch(showError);
    }
    var usersGen = 0;
    function loadUsers(quiet) {
      var host = $("users-table");
      if (!host) return Promise.resolve();
      var gen = ++usersGen;
      if (!quiet || !host.childElementCount) host.replaceChildren(empty(t("users.loading"), t("common.wait")));
      var params = new URLSearchParams();
      var email = $("users-email").value.trim();
      var role = $("users-role").value;
      if (email) params.set("email", email);
      if (role) params.set("role", role);
      return api("/api/v1/admin/users?" + params.toString()).then(function (data) {
        if (gen !== usersGen) return;
        var rows = data.users || [];
        host.replaceChildren();
        if (!rows.length) { host.append(empty(t("users.emptyTitle"), t("users.emptyText"))); return; }
        host.append(table([t("users.colKind"), t("users.username"), t("users.colEmail"), t("users.colName"), t("users.colRole"), t("users.colStatus"), t("users.actions")], rows.map(function (user) {
          var login = document.createElement("bdi");
          login.dir = "ltr";
          login.textContent = user.username || "";
          var mail = document.createElement("bdi");
          mail.dir = "ltr";
          mail.textContent = user.email || "";
          var roles = user.roles && user.roles.length ? user.roles : [user.role];
          var roleText = roles.map(roleLabel).join(", ");
          var status = user.status === "disabled" ? t("users.statusDisabled") : t("users.statusActive");
          var actions = document.createElement("div");
          actions.className = "row-actions";
          var edit = document.createElement("button");
          edit.className = "ghost";
          edit.type = "button";
          edit.textContent = t("users.edit");
          edit.addEventListener("click", function () { openAccount(user); });
          var toggle = document.createElement("button");
          toggle.className = "ghost";
          toggle.type = "button";
          toggle.textContent = user.status === "disabled" ? t("users.enable") : t("users.disable");
          toggle.addEventListener("click", function () { setAccountStatus(user); });
          actions.append(edit, toggle);
          return { cells: [user.kind === "console" ? t("users.kindConsole") : t("users.kindClient"), login, mail, accountName(user), roleText, status, actions] };
        })));
      }).catch(function (err) { if (gen === usersGen && !quiet) adminLoadError(err, host, "users"); });
    }
    function renderAll() {
      renderKpi();
      renderChart();
      renderOverviewDevices();
      renderDeviceTable();
      renderRecords();
      renderConflicts();
      var updText = state.updatedAt ? t("topbar.updated", { time: shanghai(state.updatedAt) }) : t("topbar.never");
      $("updated").textContent = updText;
      $("updated").title = updText;
    }
    function renderKpi() {
      if (state.loading && !state.devices.length && !state.events.length) return;
      var eventsTotal = state.devices.reduce(function (sum, device) { return sum + (device.event_count || 0); }, 0);
      var conflicts = state.devices.reduce(function (sum, device) { return sum + (device.open_conflicts || 0); }, 0);
      var duplicates = state.devices.reduce(function (sum, device) { return sum + (device.duplicate_acks || 0); }, 0);
      var today = dayKey(new Date());
      var todayCount = state.events.filter(function (item) { return item.server_received_at && dayKey(new Date(item.server_received_at)) === today; }).length;
      var latest = null;
      state.devices.forEach(function (device) {
        if (device.last_received_at && (!latest || device.last_received_at > latest)) latest = device.last_received_at;
      });
      var cards = [
        [t("kpi.devices"), fmtInt(state.devices.length), t("kpi.devicesHint"), true],
        [t("kpi.events"), fmtInt(eventsTotal), t("kpi.eventsHint"), true],
        [t("kpi.today"), fmtInt(todayCount), t("kpi.todayHint"), true],
        [t("col.conflicts"), fmtInt(conflicts), t("kpi.conflictsHint"), true],
        [t("col.duplicates"), fmtInt(duplicates), t("kpi.duplicatesHint"), true],
        [t("col.lastReport"), latest ? relative(latest) : t("kpi.none"), latest ? shanghai(new Date(latest)) : t("device.noReceipt"), false]
      ];
      $("kpi").replaceChildren();
      cards.forEach(function (item) {
        var card = el("article", "card");
        var val = el("div", "value");
        val.append(item[3] ? bdi(item[1]) : document.createTextNode(item[1]));
        card.append(el("div", "label", item[0]), val, el("div", "hint", item[2]));
        $("kpi").append(card);
      });
    }
    function renderChart() {
      var svg = $("chart");
      svg.replaceChildren();
      var points = state.series.filter(function (point) { return within(point.at, state.range); }).slice().reverse();
      var label = t("series." + state.seriesType);
      $("chart-sub").textContent = points.length ? t("chart.points", { label: label, n: points.length }) : t("chart.noPoints", { label: label });
      var ns = "http://www.w3.org/2000/svg";
      if (points.length < 2) {
        var text = document.createElementNS(ns, "text");
        text.setAttribute("x", "24"); text.setAttribute("y", "120"); text.setAttribute("fill", "#5d6d69");
        text.textContent = points.length === 0 ? t("chart.empty") : t("chart.needTwo");
        svg.append(text);
        return;
      }
      var values = points.map(function (point) { return Number(point.value) || 0; });
      var min = Math.min.apply(null, values);
      var max = Math.max.apply(null, values);
      var span = max - min || 1;
      for (var g = 0; g < 4; g++) {
        var gy = 28 + g * 48;
        var grid = document.createElementNS(ns, "line");
        grid.setAttribute("x1", "56"); grid.setAttribute("x2", "700"); grid.setAttribute("y1", String(gy)); grid.setAttribute("y2", String(gy));
        grid.setAttribute("stroke", "#e4eeeb");
        svg.append(grid);
      }
      var coords = points.map(function (point, index) {
        var x = 56 + (index * 644) / (points.length - 1);
        var y = 200 - ((Number(point.value) - min) / span) * 160;
        return x.toFixed(1) + "," + y.toFixed(1);
      }).join(" ");
      var line = document.createElementNS(ns, "polyline");
      line.setAttribute("fill", "none"); line.setAttribute("stroke", "#0E7C73"); line.setAttribute("stroke-width", "2.5"); line.setAttribute("points", coords);
      svg.append(line);
      var minLabel = document.createElementNS(ns, "text");
      minLabel.setAttribute("x", "48"); minLabel.setAttribute("y", "204"); minLabel.setAttribute("text-anchor", "end"); minLabel.setAttribute("fill", "#5d6d69"); minLabel.setAttribute("font-size", "12");
      minLabel.textContent = num(min);
      var maxLabel = document.createElementNS(ns, "text");
      maxLabel.setAttribute("x", "48"); maxLabel.setAttribute("y", "36"); maxLabel.setAttribute("text-anchor", "end"); maxLabel.setAttribute("fill", "#5d6d69"); maxLabel.setAttribute("font-size", "12");
      maxLabel.textContent = num(max);
      svg.append(minLabel, maxLabel);
    }
    function sensorText(device) {
      var kind = kindLabel(device.sensor_kind) || t("device.noSensor");
      return device.sensor_model ? t("device.sensorModel", { kind: kind, model: device.sensor_model }) : kind;
    }
    function deviceCard(device) {
      var card = el("article", "card device-card");
      var header = el("header");
      var title = el("div");
      title.append(el("h3", "", device.name || device.device_id));
      var idLine = el("div", "meta");
      idLine.append(bdi(device.device_id));
      title.append(idLine);
      header.append(title, badge(deviceStatus(device)));
      var body = el("div", "meta", sensorText(device));
      var when = el("div", "meta", device.last_received_at ? t("device.lastReport", { when: t("time.relAbs", { rel: relative(device.last_received_at), abs: shanghai(new Date(device.last_received_at)) }) }) : t("device.noReceipt"));
      var counts = el("div", "meta", t("device.counts", { events: device.event_count || 0, conflicts: device.open_conflicts || 0, duplicates: device.duplicate_acks || 0 }));
      card.append(header, body, when, counts);
      return card;
    }
    function renderOverviewDevices() {
      var host = $("overview-devices");
      host.replaceChildren();
      if (!state.devices.length) { host.append(empty(t("devices.emptyTitle"), t("devices.emptyOverview"))); return; }
      state.devices.slice(0, 6).forEach(function (device) { host.append(deviceCard(device)); });
    }
    function renderDeviceTable() {
      var host = $("device-table");
      host.replaceChildren();
      if (!state.devices.length) { host.append(empty(t("devices.emptyTitle"), t("devices.emptyTable"))); return; }
      host.append(table([t("col.name"), t("col.status"), t("col.sensor"), t("col.lastReport"), t("col.events"), t("col.conflicts"), t("col.duplicates")], state.devices.map(function (device) {
        var nameCell = document.createElement("span");
        nameCell.append(document.createTextNode((device.name || "") + " ("), bdi(device.device_id), document.createTextNode(")"));
        return { cells: [nameCell, badge(deviceStatus(device)), device.sensor_kind ? sensorText(device) : "\u2014", device.last_received_at ? relative(device.last_received_at) : t("time.noReport"), bdi(fmtInt(device.event_count || 0)), bdi(fmtInt(device.open_conflicts || 0)), bdi(fmtInt(device.duplicate_acks || 0))] };
      })));
    }
    function recordSource() {
      return state.recordOwner ? (state.recordEvents || []) : state.events;
    }
    function filteredEvents() {
      var type = $("filter-type").value;
      var device = $("filter-device").value;
      var range = $("filter-range").value;
      return recordSource().filter(function (item) {
        var event = item.event || {};
        if (type && event.measurement_type !== type) return false;
        if (device && event.device_id !== device) return false;
        if (!within(item.server_received_at, range)) return false;
        return true;
      });
    }
    function fillAccountFilter() {
      var select = $("filter-account");
      if (!select) return;
      var value = select.value || state.recordOwner || "";
      select.replaceChildren(new Option(t("filter.allAccounts"), ""));
      (state.accounts || []).forEach(function (user) {
        if (!user.username) return;
        var label = accountName(user);
        if (label && label !== user.username) label = user.username + " \xB7 " + label;
        else label = user.username;
        select.append(new Option(label, user.username));
      });
      if ([].some.call(select.options, function (option) { return option.value === value; })) select.value = value;
    }
    function ensureAccounts() {
      if (state.accounts) {
        fillAccountFilter();
        return Promise.resolve();
      }
      return api("/api/v1/admin/users").then(function (data) {
        state.accounts = data.users || [];
        fillAccountFilter();
      }).catch(function () { state.accounts = []; });
    }
    function reloadAccountEvents() {
      var owner = state.recordOwner || "";
      if (!owner) {
        state.recordEvents = null;
        return Promise.resolve();
      }
      var gen = ++state.recordGen;
      return api("/api/v1/dashboard/events?owner=" + encodeURIComponent(owner)).then(function (data) {
        if (gen !== state.recordGen) return;
        state.recordEvents = (data && data.events) || [];
      });
    }
    // The card already names the measurement, so its large text is only the value.
    function shortValue(event) {
      var v = event.values || {};
      var type = event.measurement_type;
      if (type === "blood_pressure" && v.systolic != null && v.diastolic != null) return bdi(num(v.systolic) + "/" + num(v.diastolic) + " " + event.unit);
      var key = { heart_rate: "bpm", spo2: "spo2", temperature: "celsius", hrv: "hrv_ms", steps: "steps", stress: "stress" }[type];
      if (!key || v[key] == null) return document.createTextNode(humanValue(event));
      if (type === "steps" || type === "stress") return bdi(num(v[key]));
      return bdi(num(v[key]) + (event.unit === "%" ? "" : " ") + event.unit);
    }
    function renderRecordSummary(rows) {
      var host = $("record-summary");
      if (!host) return;
      host.replaceChildren();
      var title = $("record-summary-title");
      if (title) title.hidden = true;
      if (!state.recordOwner) return;
      var latest = {};
      rows.forEach(function (item) {
        var type = item.event && item.event.measurement_type;
        if (!type || latest[type]) return;
        latest[type] = item;
      });
      var types = Object.keys(latest);
      if (!types.length) return;
      if (title) title.hidden = false;
      types.forEach(function (type) {
        var item = latest[type];
        var event = item.event || {};
        var card = el("article", "card");
        var reading = BylwCollector.readingView(item);
        var value = el("div", "value");
        value.append(shortValue(event));
        card.append(el("div", "label", typeLabel(type)), value);
        if (reading) card.append(readingLine(reading, true), el("div", "hint", t(reading.adviceKey)));
        else card.append(el("div", "hint", item.server_received_at ? relative(item.server_received_at) : ""));
        host.append(card);
      });
    }
    function fillFilters() {
      var type = $("filter-type");
      var device = $("filter-device");
      var typeValue = type.value;
      var deviceValue = device.value;
      type.replaceChildren(new Option(t("filter.allTypes"), ""));
      var seen = {};
      recordSource().forEach(function (item) { if (item.event) seen[item.event.measurement_type] = true; });
      TYPES.forEach(function (key) { if (seen[key]) type.append(new Option(t("type." + key), key)); });
      type.value = typeValue;
      device.replaceChildren(new Option(t("filter.allDevices"), ""));
      state.devices.forEach(function (item) { device.append(new Option(item.name || item.device_id, item.device_id)); });
      if ([].some.call(device.options, function (option) { return option.value === deviceValue; })) device.value = deviceValue;
    }
    function renderRecords() {
      fillAccountFilter();
      fillFilters();
      var rows = filteredEvents();
      renderRecordSummary(recordSource());
      var pages = Math.max(1, Math.ceil(rows.length / state.pageSize));
      if (state.page > pages) state.page = pages;
      var start = (state.page - 1) * state.pageSize;
      var slice = rows.slice(start, start + state.pageSize);
      var host = $("records");
      host.replaceChildren();
      if (!slice.length) { host.append(empty(t("records.emptyTitle"), t("records.emptyText"))); }
      else host.append(table([t("col.time"), t("col.account"), t("col.device"), t("col.content"), t("col.opState")], slice.map(function (item) {
        var event = item.event || {};
        var when = item.server_received_at ? t("time.relAbs", { rel: relative(item.server_received_at), abs: shanghai(new Date(item.server_received_at)) }) : t("time.unknown");
        var owner = item.owner_username || item.owner_name ? accountName({ username: item.owner_username || "", display_name: item.owner_name || "", email: "" }) : "\u2014";
        var reading = BylwCollector.readingView(item);
        var content = el("div", "reading-line");
        content.append(el("span", "", humanValue(event)));
        if (reading) content.append(readingBadge(reading.color, reading.icon, t(reading.labelKey)));
        return { cells: [when, owner, mono(event.device_id || ""), content, opLabel(event.operating_state)], onClick: function () { openDrawer(item); } };
      })));
      $("page-label").textContent = rows.length ? t("pager.label", { page: state.page, pages: pages, total: rows.length }) : t("pager.none");
      $("prev").disabled = state.page <= 1;
      $("next").disabled = state.page >= pages;
    }
    function readingBadge(color, path, text) {
      var badge = el("span", "reading reading-" + color);
      var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      var shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
      shape.setAttribute("d", path);
      svg.append(shape);
      badge.append(svg, el("span", "", text));
      return badge;
    }
    // Age of the reading is shown beside the status, never as a status.
    function readingLine(reading, latest) {
      var line = el("div", "reading-line");
      line.append(readingBadge(reading.color, reading.icon, t(reading.labelKey)));
      if (latest && reading.outOfDate) line.append(readingBadge("neutral", "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.5V12l3 2", t("status.out_of_date")));
      return line;
    }
    function renderDrawerReading(item) {
      var host = $("drawer-reading");
      if (!host) return;
      host.replaceChildren();
      var reading = BylwCollector.readingView(item);
      host.hidden = !reading;
      if (!reading) return;
      host.append(readingLine(reading, true));
      if (reading.range) {
        var range = el("p");
        range.append(bdi(t("reading.range", { range: reading.range })));
        host.append(range);
      }
      host.append(el("p", "", t(reading.adviceKey)), el("p", "sub", t("reading.notDiagnosis")));
      var source = el("p", "sub", t("reading.ruleSet", { version: reading.ruleVersion }) + " ");
      source.append(bdi(reading.source));
      host.append(source);
    }
    function renderIso() {
      var host = $("iso");
      if (!host || !window.BylwCollector || !BylwCollector.iso25010) return;
      host.replaceChildren();
      BylwCollector.iso25010().forEach(function (item) {
        host.append(stat(t("iso.notEvaluable"), t("iso." + item.id)));
      });
    }
    function openDrawer(item) {
      var event = item.event || {};
      $("drawer-title").textContent = humanValue(event);
      $("drawer-sub").textContent = t("drawer.sub", { device: event.device_id || "", rel: relative(item.server_received_at), abs: item.server_received_at ? shanghai(new Date(item.server_received_at)) : "" });
      renderDrawerReading(item);
      $("drawer-hash").replaceChildren(bdi(t("drawer.hash", { hash: item.payload_hash || "" })));
      var payload = { server_received_at: item.server_received_at, payload_hash: item.payload_hash, event: event };
      if (item.canonical_json) payload.canonical_json = item.canonical_json;
      $("drawer-json").textContent = JSON.stringify(payload, null, 2);
      $("drawer").hidden = false;
    }
    function rateText(rate) {
      if (!rate || rate.status !== "computed" || rate.value == null) return "\u2014";
      return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(rate.value);
    }
    function reasonText(reason) { return REASONS[reason] ? t(REASONS[reason]) : reason; }
    function rateCard(title, rate) {
      var box = el("div", "stat");
      var computed = rate && rate.status === "computed";
      var val = el("b");
      val.append(bdi(rateText(rate)));
      box.append(val, el("span", "", rate && !computed ? t("rq.rateNotEvaluable", { title: title, status: t("rq.notEvaluable") }) : title));
      if (rate && rate.reason && !computed) box.append(el("span", "", reasonText(rate.reason)));
      else if (rate) {
        var frac = el("span");
        frac.append(bdi(t("rq.fraction", { num: rate.numerator || 0, den: rate.denominator || 0 })));
        box.append(frac);
      }
      return box;
    }
    function stat(value, label) {
      var box = el("div", "stat");
      var val = el("b");
      val.append(bdi(value));
      box.append(val, el("span", "", label));
      return box;
    }
    function renderRQ() {
      var host = $("rq");
      host.replaceChildren();
      if (!state.rq) { host.append(empty(t("rq.loadingTitle"), t("rq.loadingText"))); return; }
      var specs = [
        ["rq1", "rq.rq1", "rq.note1", [["rq.ack_rate", "ack_rate"], ["rq.miss_rate", "miss_rate"], ["rq.delivery_rate", "delivery_rate"]]],
        ["rq2", "rq.rq2", "rq.note2", [["rq.recall", "recall"], ["rq.specificity", "specificity"]]],
        ["rq3", "rq.rq3", "rq.note3", [["rq.duplicate_attempt_rate", "duplicate_attempt_rate"]]],
        ["rq4", "rq.rq4", "rq.note4", []]
      ];
      specs.forEach(function (spec) {
        var report = state.rq[spec[0]] || {};
        var card = el("article", "panel");
        var head = el("div", "panel-head");
        head.append(el("h2", "", t(spec[1])));
        var status = report.ack_rate || report.recall || report.duplicate_attempt_rate || (report.sus && report.sus[0]);
        if (status && status.status) head.append(badge(status.status === "computed" ? { cls: "ok", text: t("rq.computed") } : { cls: "wait", text: t("rq.notEvaluable") }));
        else head.append(badge({ cls: "neutral", text: t("rq.summary") }));
        card.append(head);
        var grid = el("div", "rq-stats");
        spec[3].forEach(function (pair) { grid.append(rateCard(t(pair[0]), report[pair[1]])); });
        if (spec[0] === "rq2" && report.confusion) grid.append(stat(fmtInt(report.unmatched_ground_truth || 0), t("rq.unmatched")));
        if (spec[0] === "rq3") {
          [["rq.stored", report.stored_events], ["col.duplicates", report.duplicate_acks], ["col.conflicts", report.conflicts]].forEach(function (pair) {
            grid.append(stat(fmtInt(pair[1] || 0), t(pair[0])));
          });
        }
        if (spec[0] === "rq4") {
          var tasks = report.task_dispositions || {};
          Object.keys(tasks).forEach(function (key) { grid.append(stat(fmtInt(tasks[key]), TASKS.indexOf(key) >= 0 ? t("task." + key) : key)); });
          (report.sus || []).forEach(function (item) {
            var label = item.status === "computed" ? t("rq.computed") : (item.reason ? t("rq.notEvaluableReason", { status: t("rq.notEvaluable"), reason: reasonText(item.reason) }) : t("rq.notEvaluable"));
            grid.append(stat(item.score == null ? "\u2014" : num(item.score), t("rq.sus", { status: label })));
          });
        }
        card.append(grid, el("p", "sub", t(spec[2])));
        host.append(card);
      });
    }
    var rqGen = 0;
    function ensureRQ(force) {
      if (state.rq && !force) { renderRQ(); return Promise.resolve(); }
      var gen = ++rqGen;
      if (!force || !$("rq").childElementCount) $("rq").replaceChildren(empty(t("common.loading"), t("common.wait")));
      return Promise.all(["rq1", "rq2", "rq3", "rq4"].map(function (name) { return api("/api/v1/exports/" + name + ".json"); })).then(function (rows) {
        if (gen !== rqGen) return;
        state.rq = { rq1: rows[0], rq2: rows[1], rq3: rows[2], rq4: rows[3] };
        if (state.view === "research") renderRQ();
      }).catch(function (err) { if (gen === rqGen && !force) showError(err); });
    }
    function renderConflicts() {
      var host = $("conflicts");
      var kpi = $("recon-kpi");
      kpi.replaceChildren();
      var counts = state.recon && state.recon.counts ? state.recon.counts : null;
      var cards = counts ? [["rq.stored", counts.stored_events], ["col.duplicates", counts.duplicate_acks], ["col.conflicts", counts.conflicts]] : [["recon.records", state.conflicts.length]];
      cards.forEach(function (item) {
        var card = el("article", "card");
        var val = el("div", "value");
        val.append(bdi(fmtInt(item[1] == null ? 0 : item[1])));
        card.append(el("div", "label", t(item[0])), val, el("div", "hint", t("recon.hint")));
        kpi.append(card);
      });
      host.replaceChildren();
      var rows = (state.recon && state.recon.conflicts) || state.conflicts;
      if (!rows.length) { host.append(empty(t("recon.emptyTitle"), t("recon.emptyText"))); return; }
      host.append(table([t("col.time"), t("col.collector"), "event_id", t("col.keptHash"), t("col.lateHash")], rows.map(function (row) {
        return { cells: [relative(row.at), mono(row.device_id), mono(row.event_id), mono(row.stored_hash), mono(row.presented_hash)] };
      })));
    }
    var reconGen = 0;
    function ensureRecon(force) {
      if (state.recon && !force) { renderConflicts(); return Promise.resolve(); }
      var gen = ++reconGen;
      return api("/api/v1/exports/reconciliation.json").then(function (data) {
        if (gen !== reconGen) return;
        state.recon = data;
        if (state.view === "reconcile") renderConflicts();
      }).catch(function (err) { if (gen === reconGen && !force) showError(err); });
    }
    function renderExports() {
      var items = [
        ["/api/v1/exports/events.csv", "events.csv", "export.csv", "export.csvHint"],
        ["/api/v1/exports/events.json", "events.json", "export.json", "export.jsonHint"],
        ["/api/v1/exports/reconciliation.json", "reconciliation.json", "export.recon", "export.reconHint"],
        ["/api/v1/exports/rq1.json", "rq1.json", "export.rq1", "export.rq1Hint"],
        ["/api/v1/exports/rq2.json", "rq2.json", "export.rq2", "export.rq2Hint"],
        ["/api/v1/exports/rq3.json", "rq3.json", "export.rq3", "export.rq3Hint"],
        ["/api/v1/exports/rq4.json", "rq4.json", "export.rq4", "export.rq4Hint"]
      ];
      var host = $("exports");
      host.replaceChildren();
      items.forEach(function (item) {
        var button = el("button", "panel");
        button.type = "button";
        button.append(document.createTextNode(t(item[2])), el("small", "", t(item[3])));
        button.addEventListener("click", function () { download(item[0], item[1]); });
        host.append(button);
      });
    }
    function download(path, filename) {
      fetch(path, { headers: { Authorization: "Bearer " + state.token } }).catch(function () {
        throw failure(0);
      }).then(function (response) {
        if (!response.ok) throw { status: response.status, key: "export.failed" };
        return response.blob();
      }).then(function (blob) {
        var link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        link.click();
        setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
      }).catch(showError);
    }
    function refresh(quiet) {
      var gen = ++state.refreshGen;
      if (!quiet) { clearError(); setLoading(true); }
      return Promise.all([
        api("/api/v1/dashboard/devices"),
        api("/api/v1/dashboard/events"),
        api("/api/v1/dashboard/conflicts")
      ]).then(function (rows) {
        if (gen !== state.refreshGen) return;
        state.devices = Array.isArray(rows[0]) ? rows[0] : [];
        var newest = state.events[0] && state.events[0].payload_hash;
        state.events = rows[1] && Array.isArray(rows[1].events) ? rows[1].events : [];
        if (state.events[0] && state.events[0].payload_hash !== newest) state.lastActive = Date.now();
        state.conflicts = Array.isArray(rows[2]) ? rows[2] : [];
        if (!state.recordOwner) state.recordEvents = null;
        if (!state.seriesTouched) {
          state.seriesType = chooseSeriesType(state.events);
          $("series-type").value = state.seriesType;
        }
        return api("/api/v1/dashboard/series?type=" + encodeURIComponent(state.seriesType));
      }).then(function (series) {
        if (gen !== state.refreshGen || !Array.isArray(series)) return;
        state.series = series;
        state.updatedAt = new Date();
        if (!quiet) { state.rq = null; state.recon = null; }
        state.loading = false;
        var owned = state.recordOwner
          ? api("/api/v1/dashboard/events?owner=" + encodeURIComponent(state.recordOwner))
          : Promise.resolve(null);
        return owned.then(function (data) {
          if (gen !== state.refreshGen) return;
          if (data) state.recordEvents = data.events || [];
          renderAll();
          if (!quiet && state.view === "research") ensureRQ();
          if (!quiet && state.view === "reconcile") ensureRecon();
        });
      }).catch(function (err) { if (gen === state.refreshGen && !quiet) showError(err); }).then(function () { if (!quiet) setLoading(false); });
    }
    function modalOpen() {
      return ["account-modal", "doctor-modal", "pair-modal", "owner-modal"].some(function (id) {
        var node = $(id);
        return node && !node.hidden;
      });
    }
    function editing() {
      var active = document.activeElement;
      if (!active || !active.tagName) return false;
      var tag = active.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    }
    function refreshCurrent() {
      if (!window.BylwCollector || !BylwCollector.shouldAutoRefresh({
        loggedIn: !$("app").hidden && !!state.token,
        hidden: document.hidden,
        modal: modalOpen(),
        editing: editing(),
        busy: state.autoBusy
      })) return;
      var view = BylwCollector.autoRefreshView(state.view);
      if (!view || !BylwCollector.refreshDue(Date.now(), state.lastActive, state.lastRefresh)) return;
      state.lastRefresh = Date.now();
      state.autoBusy = true;
      var job = view === "users" ? loadUsers(true) : view === "doctors" ? loadDoctors(true) : view === "research" ? ensureRQ(true) : view === "reconcile" ? ensureRecon(true) : refresh(true);
      Promise.resolve(job).then(function () { state.autoBusy = false; }, function () { state.autoBusy = false; });
    }
    function logout() {
      sessionStorage.removeItem("bylw_token");
      sessionStorage.removeItem("bylw_role");
      sessionStorage.removeItem("bylw_roles");
      sessionStorage.removeItem("bylw_user");
      state.token = "";
      $("app").hidden = true;
      $("login-screen").hidden = false;
      $("user-menu").hidden = true;
    }
    function signedIn(data) {
      if (!data || data.audience !== "console" || !data.username || !data.token) {
        var rejected = $("login-error");
        rejected.style.display = "block";
        rejected.textContent = t("login.clientHint");
        return;
      }
      state.token = data.token;
      state.roles = Array.isArray(data.roles) ? data.roles.filter(Boolean) : [];
      state.role = state.roles.indexOf("admin") >= 0 ? "admin" : (data.role || "");
      state.username = data.username || "";
      sessionStorage.setItem("bylw_token", state.token);
      sessionStorage.setItem("bylw_role", state.role);
      sessionStorage.setItem("bylw_roles", state.roles.join(","));
      sessionStorage.setItem("bylw_user", state.username);
      $("login-screen").hidden = true;
      $("app").hidden = false;
      paintUser();
      showView("overview");
      refresh();
    }
    function renderPairNote() {
      if (!state.pair) return;
      $("pair-code-val").textContent = state.pair.code;
      $("pair-note").textContent = t("pair.note", { device: state.pair.device_id });
    }
    document.querySelectorAll("[data-lang-select]").forEach(function (select) {
      select.addEventListener("change", function () { setLocale(select.value === "system" ? "" : select.value, true); });
    });
    var bleState = { deviceId: "", token: "", sessionId: "", seq: 0, started: 0, peripheral: null, queue: null, live: {}, log: [], accounts: [], owner: null, ownerKey: "" };
    function bleCreds() {
      try { return JSON.parse(localStorage.getItem("bylw_web_ble") || "null"); } catch (e) { return null; }
    }
    function saveBleCreds(creds) { localStorage.setItem("bylw_web_ble", JSON.stringify(creds)); }
    function bleStatus(key) { bleState.statusKey = key; var node = $("ble-status"); if (node) node.textContent = t(key); }
    function refreshDialogs() {
      if ($("view-collect") && !$("view-collect").hidden && typeof renderKnownBle === "function") renderKnownBle();
      var account = $("account-modal");
      if (account && !account.hidden && $("account-roles")) {
        $("account-modal-title").textContent = accountEditing ? t("users.edit") : t("users.add");
        var selected = Array.prototype.map.call($("account-roles").querySelectorAll("input:checked"), function (input) { return input.value; });
        paintRoles(accountEditing ? accountEditing.kind : $("account-kind").value, selected);
        if ($("account-password") && $("account-eye")) $("account-eye").textContent = $("account-password").type === "text" ? t("login.hidePassword") : t("login.showPassword");
      }
      if (bleState && bleState.statusKey) bleStatus(bleState.statusKey);
      var ownerDialog = $("owner-modal");
      if (ownerDialog && !ownerDialog.hidden && typeof paintOwners === "function") paintOwners();
      if (typeof renderBle === "function") renderBle();
    }
    function renderBle() {
      var live = $("ble-live");
      if (!live) return;
      live.replaceChildren();
      Object.keys(bleState.live).forEach(function (kind) {
        var item = bleState.live[kind];
        if (!item) return;
        var card = el("p", "sub");
        card.append(el("strong", "", t("type." + kind) || kind), document.createTextNode(" " + item.summary));
        live.append(card);
      });
      var snap = bleState.queue ? bleState.queue.snapshot() : { queued: 0, stored: 0, duplicate: 0, conflict: 0, failed: 0, overflow: 0 };
      $("ble-sync").textContent = [t("ble.queued") + " " + snap.queued, t("ble.stored") + " " + snap.stored, t("ble.duplicate") + " " + snap.duplicate, t("ble.conflict") + " " + snap.conflict, t("ble.failed") + " " + snap.failed, t("ble.overflow") + " " + snap.overflow].join(" \xB7 ");
      var log = $("ble-log");
      log.replaceChildren();
      bleState.log.forEach(function (line) {
        var row = el("p", "sub", line);
        row.dir = "ltr";
        log.append(row);
      });
    }
    function ensureBleQueue() {
      if (bleState.queue) return bleState.queue;
      bleState.queue = BylwCollector.createSyncQueue({
        send: function (item) {
          return fetch("/api/v1/devices/" + encodeURIComponent(bleState.deviceId) + "/events", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + bleState.token },
            body: JSON.stringify({ event: item.event, payload_hash: item.hash })
          }).then(function (response) { return { status: response.status }; }).catch(function () { return { status: 0 }; });
        },
        onChange: function () { renderBle(); }
      });
      return bleState.queue;
    }
    function ensureBleDevice() {
      var saved = bleCreds();
      if (saved && saved.token && saved.deviceId) {
        bleState.deviceId = saved.deviceId;
        bleState.token = saved.token;
        return Promise.resolve();
      }
      var id = BylwCollector.sanitizeToken("web-" + Math.random().toString(16).slice(2) + Date.now().toString(16), "web-collector");
      return fetch("/api/v1/devices/register", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + state.token },
        body: JSON.stringify({ device_id: id, name: "bylwapp-web" })
      }).then(function (response) {
        return response.text().then(function (text) { return { ok: response.ok, data: readJSON(text) }; });
      }).then(function (result) {
        if (!result.ok || !result.data || !result.data.token) throw new Error("register");
        bleState.deviceId = result.data.device_id || id;
        bleState.token = result.data.token;
        saveBleCreds({ deviceId: bleState.deviceId, token: bleState.token });
      });
    }
    function onBlePacket(kind, device, view) {
      markBleHealth(device);
      var bytes = [];
      for (var i = 0; i < view.byteLength; i++) bytes.push(view.getUint8(i));
      var prepared;
      try { prepared = BylwCollector.prepareMeasurement(kind, bytes, new Date()); } catch (err) { return; }
      uploadPrepared(device, prepared).catch(function () { bleStatus("ble.syncFailed"); });
    }
    function bleSummary(kind, values) {
      if (!values) return "";
      if (kind === "heart_rate") return String(values.bpm);
      if (kind === "blood_pressure") return String(values.systolic) + "/" + String(values.diastolic);
      if (kind === "steps") return String(values.steps);
      if (kind === "spo2") return String(values.spo2);
      return "";
    }
    function uploadPrepared(device, prepared, sensorKind) {
      bleState.seq += 1;
      var mono = Math.round((performance.now() - bleState.started) * 1000);
      if (mono < 0) mono = bleState.seq;
      var event = BylwCollector.buildEvent({
        eventId: BylwCollector.sanitizeToken("ble-" + bleState.seq.toString(16) + "-" + Date.now().toString(16), "ble-event"),
        deviceId: bleState.deviceId,
        sessionId: bleState.sessionId,
        sensorAddress: BylwCollector.sanitizeToken(device.id, "web-sensor"),
        sensorKind: sensorKind || prepared.sensorKind,
        sensorModel: device.name || "Web Bluetooth",
        measurementType: prepared.measurementType,
        unit: prepared.unit,
        monotonicUs: mono,
        wallTime: prepared.wallTime,
        values: prepared.values
      });
      return BylwCollector.payloadHash(event).then(function (hashed) {
        ensureBleQueue().enqueue({ event_id: event.event_id, event: event, hash: hashed.hash });
        bleState.live[prepared.measurementType] = { summary: bleSummary(prepared.measurementType, prepared.values) };
        bleState.log.unshift(bleSummary(prepared.measurementType, prepared.values) + " " + event.event_id);
        bleState.log = bleState.log.slice(0, 12);
        renderBle();
      });
    }
    function writeRing(char, bytes) {
      var data = new Uint8Array(bytes);
      var without = char.writeValueWithoutResponse ? char.writeValueWithoutResponse(data) : Promise.reject();
      return Promise.resolve(without).catch(function () { return char.writeValue(data); });
    }
    function onRingPacket(device, view) {
      var bytes = [];
      for (var i = 0; i < view.byteLength; i++) bytes.push(view.getUint8(i));
      var samples;
      try { samples = BylwCollector.parseRingPacket(bytes, new Date()); } catch (err) { return; }
      samples.forEach(function (sample) {
        uploadPrepared(device, BylwCollector.prepareSample(sample, new Date()), "ring").catch(function () { bleStatus("ble.syncFailed"); });
      });
    }
    function startRing(server, device) {
      return server.getPrimaryService("6e40fff0-b5a3-f393-e0a9-e50e24dcca9e").then(function (svc) {
        return Promise.all([
          svc.getCharacteristic("6e400002-b5a3-f393-e0a9-e50e24dcca9e"),
          svc.getCharacteristic("6e400003-b5a3-f393-e0a9-e50e24dcca9e")
        ]);
      }).then(function (chars) {
        var write = chars[0];
        var notify = chars[1];
        bleState.ringWrite = write;
        return notify.startNotifications().then(function () {
          notify.addEventListener("characteristicvaluechanged", function (event) { onRingPacket(device, event.target.value); });
          var now = new Date();
          return writeRing(write, BylwCollector.ringSetTime(now)).then(function () {
            return writeRing(write, BylwCollector.ringSyncActivity(0));
          }).then(function () {
            return writeRing(write, BylwCollector.ringSyncHeartRate(now));
          }).then(function () {
            return writeRing(write, BylwCollector.ringStartHeartRate());
          }).then(function () {
            if (bleState.ringTimer) clearInterval(bleState.ringTimer);
            bleState.ringTimer = setInterval(function () {
              if (bleState.ringWrite) writeRing(bleState.ringWrite, BylwCollector.ringContinueHeartRate());
            }, 20000);
          });
        });
      }).catch(function () { return null; });
    }
    function listenBle(server, device, service, characteristic, kind) {
      return server.getPrimaryService(service).then(function (svc) {
        return svc.getCharacteristic(characteristic);
      }).then(function (char) {
        return char.startNotifications().then(function () {
          char.addEventListener("characteristicvaluechanged", function (event) {
            onBlePacket(kind, device, event.target.value);
          });
        });
      }).catch(function () { return null; });
    }
    function paintOwners() {
      var host = $("owner-list");
      if (!host) return;
      host.replaceChildren();
      var rows = bleState.accounts || [];
      if (!rows.length) { host.append(empty(t("ble.ownerEmpty"), "")); return; }
      rows.forEach(function (user) {
        var label = document.createElement("label");
        var input = document.createElement("input");
        input.type = "radio";
        input.name = "ble-owner";
        input.value = user.kind + ":" + user.id;
        if (bleState.ownerKey === input.value) input.checked = true;
        var who = document.createElement("bdi");
        who.dir = "ltr";
        who.textContent = (user.username || user.email || "") + " \xB7 " + accountName(user);
        label.style.display = "flex";
        label.style.gap = "8px";
        label.style.alignItems = "center";
        label.style.margin = "8px 0";
        label.append(input, who, document.createTextNode(" \xB7 " + roleLabel(user.role)));
        host.append(label);
      });
    }
    function openOwnerPicker() {
      api("/api/v1/admin/users").then(function (data) {
        bleState.accounts = data.users || [];
        paintOwners();
        $("owner-modal").hidden = false;
      }).catch(showError);
    }
    function connectBle() {
      if (!window.BylwCollector) { bleStatus("ble.syncFailed"); return; }
      if (!navigator.bluetooth) { bleStatus("ble.unsupported"); return; }
      if (!window.isSecureContext) { bleStatus("ble.needHttps"); return; }
      bleState.pendingDevice = null;
      openOwnerPicker();
    }
    function startOwnedBle() {
      var chosen = document.querySelector("#owner-list input:checked");
      if (!chosen) return;
      var parts = chosen.value.split(":");
      var account = (bleState.accounts || []).filter(function (user) { return user.kind + ":" + user.id === chosen.value; })[0];
      if (!account) return;
      bleState.ownerKey = chosen.value;
      bleState.owner = account;
      $("owner-modal").hidden = true;
      bleStatus("ble.connecting");
      // A device picked from the "connected before" list skips Chrome's picker.
      var pending = bleState.pendingDevice;
      bleState.pendingDevice = null;
      var picked = pending ? Promise.resolve(pending) : navigator.bluetooth.requestDevice(BylwCollector.bluetoothRequest());
      picked.then(function (device) { return connectPeripheral(device, chosen.value); })
        .catch(function () { bleStatus("ble.disconnected"); });
    }
    // Devices that connected once are remembered per browser, with the account
    // their readings went to, so they can reconnect without the picker.
    var BLE_KNOWN_KEY = "bylw_web_ble_known";
    var BLE_AUTO_KEY = "bylw_web_ble_auto";
    var BLE_RETRY_MS = [2000, 5000, 10000];
    function knownBle() {
      try {
        var value = JSON.parse(localStorage.getItem(BLE_KNOWN_KEY) || "{}");
        return value && typeof value === "object" && !Array.isArray(value) ? value : {};
      } catch (e) { return {}; }
    }
    function saveKnownBle(all) { try { localStorage.setItem(BLE_KNOWN_KEY, JSON.stringify(all)); } catch (e) { /* private mode */ } }
    function rememberBle(device, ownerKey) {
      var all = knownBle();
      var old = all[device.id] || {};
      all[device.id] = { id: device.id, name: device.name || old.name || "", ownerKey: ownerKey || old.ownerKey || "", lastAt: Date.now(), health: !!old.health || BylwCollector.isHealthDeviceName(device.name) };
      saveKnownBle(all);
    }
    // A reading proves the device is a health sensor even when its name says nothing.
    function markBleHealth(device) {
      if (!device || !device.id) return;
      var all = knownBle();
      if (!all[device.id] || all[device.id].health) return;
      all[device.id].health = true;
      saveKnownBle(all);
    }
    function bleAutoOn() { try { return localStorage.getItem(BLE_AUTO_KEY) !== "off"; } catch (e) { return true; } }
    function bleConnected() { var device = bleState.peripheral; return !!(device && device.gatt && device.gatt.connected); }
    function connectPeripheral(device, ownerKey) {
      var parts = String(ownerKey || "").split(":");
      if (parts.length !== 2) return Promise.reject(new Error("owner"));
      bleState.peripheral = device;
      bleState.ownerKey = ownerKey;
      bleState.userDisconnect = false;
      if (!device.bylwWatched) {
        device.bylwWatched = true;
        device.addEventListener("gattserverdisconnected", function () { onBleDrop(device); });
      }
      return ensureBleDevice().then(function () {
        return api("/api/v1/admin/devices/" + encodeURIComponent(bleState.deviceId) + "/owner", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: parts[0], id: Number(parts[1]) })
        });
      }).then(function () { return device.gatt.connect(); }).then(function (server) {
        bleState.retry = 0;
        bleState.sessionId = BylwCollector.sanitizeToken("sess-" + Date.now().toString(16), "sess-web");
        bleState.started = performance.now();
        var ownerLabel = bleState.owner ? accountName(bleState.owner) : "";
        $("ble-device").textContent = (device.name || "Bluetooth") + " \xB7 " + bleState.deviceId + (ownerLabel ? " \xB7 " + ownerLabel : "");
        bleStatus("ble.connected");
        rememberBle(device, ownerKey);
        renderKnownBle();
        return Promise.all([
          listenBle(server, device, "heart_rate", "heart_rate_measurement", "heart_rate"),
          listenBle(server, device, "blood_pressure", "blood_pressure_measurement", "blood_pressure"),
          startRing(server, device)
        ]);
      });
    }
    function stopRingTimer() {
      if (bleState.ringTimer) clearInterval(bleState.ringTimer);
      bleState.ringTimer = null;
      bleState.ringWrite = null;
    }
    // An unexpected drop retries a few times while auto-reconnect is on.
    // Disconnecting on purpose never retries.
    function onBleDrop(device) {
      if (device !== bleState.peripheral) return;
      stopRingTimer();
      renderKnownBle();
      var attempt = bleState.retry || 0;
      if (bleState.userDisconnect || !bleAutoOn() || attempt >= BLE_RETRY_MS.length) {
        bleState.retry = 0;
        bleStatus("ble.disconnected");
        return;
      }
      bleState.retry = attempt + 1;
      bleStatus("ble.reconnecting");
      clearTimeout(bleState.retryTimer);
      bleState.retryTimer = setTimeout(function () {
        if (bleState.userDisconnect || device !== bleState.peripheral || bleConnected()) return;
        connectPeripheral(device, bleState.ownerKey).catch(function () { onBleDrop(device); });
      }, BLE_RETRY_MS[attempt]);
    }
    function ownerForKey(key) {
      var known = (bleState.accounts || []).filter(function (user) { return user.kind + ":" + user.id === key; })[0];
      if (known) return Promise.resolve(known);
      return api("/api/v1/admin/users").then(function (data) {
        bleState.accounts = data.users || [];
        return bleState.accounts.filter(function (user) { return user.kind + ":" + user.id === key; })[0] || null;
      }).catch(function () { return null; });
    }
    // Reconnects a device this browser already has permission for.
    // Without a remembered account the account picker opens first.
    function reconnectKnown(device, quiet) {
      if (!window.BylwCollector || bleConnected()) return Promise.resolve();
      var entry = knownBle()[device.id];
      if (!entry || !entry.ownerKey) {
        if (quiet) return Promise.resolve();
        bleState.pendingDevice = device;
        openOwnerPicker();
        return Promise.resolve();
      }
      clearTimeout(bleState.retryTimer);
      bleState.retry = 0;
      bleStatus("ble.reconnecting");
      return ownerForKey(entry.ownerKey).then(function (owner) {
        bleState.owner = owner;
        return connectPeripheral(device, entry.ownerKey);
      }).catch(function () {
        if (bleState.peripheral === device) bleState.peripheral = null;
        bleStatus(quiet ? "ble.waiting" : "ble.disconnected");
        renderKnownBle();
      });
    }
    function permittedBle() {
      if (!navigator.bluetooth || !navigator.bluetooth.getDevices || !window.isSecureContext) return Promise.resolve(null);
      return navigator.bluetooth.getDevices().catch(function () { return null; });
    }
    var bleKnownGen = 0;
    function renderKnownBle() {
      var host = $("ble-known");
      if (!host || !window.BylwCollector) return Promise.resolve();
      var auto = $("ble-auto");
      if (auto) auto.checked = bleAutoOn();
      var gen = ++bleKnownGen;
      return permittedBle().then(function (devices) {
        if (gen !== bleKnownGen) return;
        host.replaceChildren();
        if (!devices) { host.append(el("p", "sub", t("ble.knownUnsupported"))); return; }
        var known = knownBle();
        var items = BylwCollector.orderBleDevices(devices.map(function (device) {
          var entry = known[device.id];
          var name = device.name || (entry && entry.name) || "";
          return { id: device.id, name: name, known: !!entry, lastAt: entry ? entry.lastAt : 0, health: !!(entry && entry.health) || BylwCollector.isHealthDeviceName(name), device: device };
        }));
        if (!items.length) { host.append(el("p", "sub", t("ble.knownNone"))); return; }
        items.forEach(function (item) {
          var row = el("div", "ble-known-row");
          var who = el("div", "who");
          var label = document.createElement("bdi");
          label.dir = "ltr";
          label.textContent = item.name || t("ble.unnamed");
          var tag = item.health && item.known ? { cls: "ok", text: t("ble.knownBadge") } : item.health ? { cls: "wait", text: t("ble.healthBadge") } : { cls: "neutral", text: t("ble.otherBadge") };
          who.append(label, badge(tag));
          var live = bleConnected() && bleState.peripheral === item.device;
          var button = el("button", live ? "ghost" : "primary", live ? t("ble.knownLive") : t("ble.reconnect"));
          button.type = "button";
          button.disabled = live;
          button.addEventListener("click", function () { reconnectKnown(item.device, false); });
          row.append(who, button);
          host.append(row);
        });
      });
    }
    // On opening the view, reconnect the most recent health device that has a
    // remembered account. A device out of range simply fails and stays listed.
    function autoReconnectBle() {
      if (!bleAutoOn() || bleConnected() || !window.BylwCollector) return;
      permittedBle().then(function (devices) {
        if (!devices || bleConnected()) return;
        var known = knownBle();
        var candidates = BylwCollector.orderBleDevices(devices.filter(function (device) {
          var entry = known[device.id];
          return entry && entry.ownerKey;
        }).map(function (device) {
          var entry = known[device.id];
          return { name: device.name || entry.name, known: true, lastAt: entry.lastAt, health: !!entry.health || BylwCollector.isHealthDeviceName(device.name || entry.name), device: device };
        })).filter(function (item) { return item.health; });
        if (candidates.length) reconnectKnown(candidates[0].device, true);
      });
    }
    function disconnectBle() {
      bleState.userDisconnect = true;
      clearTimeout(bleState.retryTimer);
      bleState.retry = 0;
      stopRingTimer();
      var device = bleState.peripheral;
      if (device && device.gatt && device.gatt.connected) device.gatt.disconnect();
      bleState.peripheral = null;
      bleStatus("ble.disconnected");
      renderKnownBle();
    }
    $("ble-auto").addEventListener("change", function () {
      try { localStorage.setItem(BLE_AUTO_KEY, $("ble-auto").checked ? "on" : "off"); } catch (e) { /* private mode */ }
      if ($("ble-auto").checked) autoReconnectBle();
    });
    $("ble-connect").addEventListener("click", connectBle);
    $("owner-connect").addEventListener("click", startOwnedBle);
    $("owner-close").addEventListener("click", function () { bleState.pendingDevice = null; $("owner-modal").hidden = true; });
    $("ble-disconnect").addEventListener("click", disconnectBle);
    $("login-eye").addEventListener("click", function () { toggleSecret($("login-eye"), $("login-password")); });
    $("account-eye").addEventListener("click", function () { toggleSecret($("account-eye"), $("account-password")); });
    $("account-generate").addEventListener("click", function () {
      $("account-password").value = generatePassword();
      $("account-password").type = "text";
      $("account-eye").textContent = t("login.hidePassword");
    });
    $("account-close").addEventListener("click", function () { $("account-modal").hidden = true; });
    $("users-add").addEventListener("click", openNewAccount);
    $("account-kind").addEventListener("change", function () {
      $("account-username-field").hidden = false;
      var selected = Array.prototype.map.call($("account-roles").querySelectorAll("input:checked"), function (input) { return input.value; });
      paintRoles($("account-kind").value, selected);
    });
    $("account-save").addEventListener("click", function () { saveAccount(false); });
    $("account-unbind").addEventListener("click", function () { saveAccount(true); });
    $("login-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var form = new FormData(event.target);
      var error = $("login-error");
      error.style.display = "none";
      fetch("/api/v1/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: form.get("username"), password: form.get("password") }) }).catch(function () {
        throw failure(0);
      }).then(function (response) {
        return response.text().then(function (text) {
          var data = readJSON(text);
          if (!response.ok) throw failure(response.status, (data && data.error) || "");
          signedIn(data);
        });
      }).catch(function (err) {
        error.style.display = "block";
        error.textContent = err && err.status === 401 ? t("err.invalidCredentials") : (err && err.status != null ? describe(err) : t("login.failed"));
      });
    });
    $("nav").addEventListener("click", function (event) {
      var button = event.target.closest("button");
      if (button && button.getAttribute("data-view")) showView(button.getAttribute("data-view"));
    });
    document.body.addEventListener("click", function (event) {
      var jump = event.target.closest("[data-jump]");
      if (jump) showView(jump.getAttribute("data-jump"));
    });
    $("menu").addEventListener("click", function () { $("sidebar").classList.toggle("open"); $("backdrop").classList.toggle("show"); });
    $("backdrop").addEventListener("click", function () { $("sidebar").classList.remove("open"); $("backdrop").classList.remove("show"); });
    $("refresh").addEventListener("click", refresh);
    $("user-btn").addEventListener("click", function () { $("user-menu").hidden = !$("user-menu").hidden; });
    $("logout").addEventListener("click", function () {
      var token = state.token;
      logout();
      // The page is already signed out. This ends the session on the server too.
      if (token) fetch("/api/v1/auth/logout", { method: "POST", headers: { Authorization: "Bearer " + token } }).catch(function () {});
    });
    $("series-type").addEventListener("change", function () { state.seriesTouched = true; state.seriesType = $("series-type").value; refresh(); });
    $("range").addEventListener("click", function (event) {
      var button = event.target.closest("button");
      if (!button) return;
      state.range = button.getAttribute("data-range");
      $("range").querySelectorAll("button").forEach(function (item) { item.classList.toggle("on", item === button); });
      renderChart();
    });
    ["filter-type", "filter-device", "filter-range"].forEach(function (id) { $(id).addEventListener("change", function () { state.page = 1; renderRecords(); }); });
    $("filter-account").addEventListener("change", function () {
      state.recordOwner = $("filter-account").value;
      state.page = 1;
      reloadAccountEvents().then(function () { renderRecords(); }).catch(showError);
    });
    $("prev").addEventListener("click", function () { if (state.page > 1) { state.page--; renderRecords(); } });
    $("next").addEventListener("click", function () { state.page++; renderRecords(); });
    $("drawer-close").addEventListener("click", function () { $("drawer").hidden = true; });
    $("drawer").addEventListener("click", function (event) { if (event.target === $("drawer")) $("drawer").hidden = true; });
    $("pair-close").addEventListener("click", function () { $("pair-modal").hidden = true; });
    $("pair-modal").addEventListener("click", function (event) { if (event.target === $("pair-modal")) $("pair-modal").hidden = true; });
    $("pair-copy").addEventListener("click", function () {
      if (state.pair && navigator.clipboard) navigator.clipboard.writeText(state.pair.code).then(function () { $("pair-copy").textContent = t("pair.copied"); }).catch(function () { /* clipboard blocked */ });
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { $("pair-modal").hidden = true; $("drawer").hidden = true; }
    });
    $("doctors-form").addEventListener("submit", function (event) {
      event.preventDefault();
      loadDoctors();
    });
    $("doctor-close").addEventListener("click", function () { $("doctor-modal").hidden = true; });
    $("doctor-approve").addEventListener("click", function () { reviewDoctor("approved"); });
    $("doctor-reject").addEventListener("click", function () { reviewDoctor("rejected"); });
    $("users-form").addEventListener("submit", function (event) {
      event.preventDefault();
      loadUsers();
    });
    $("google-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var form = event.target;
      api("/api/v1/admin/settings/google-oauth", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          google_login_enabled: form.google_login_enabled.value === "true",
          google_web_client_id: form.google_web_client_id.value.trim(),
          google_android_client_id: form.google_android_client_id.value.trim(),
          google_ios_client_id: form.google_ios_client_id.value.trim(),
          google_redirect_uri: form.google_redirect_uri.value.trim(),
          google_client_secret: form.google_client_secret.value
        })
      }).then(function () {
        $("google-secret-state").textContent = t("settings.googleSaved");
        loadGoogleSettings();
      }).catch(function (err) {
        $("google-secret-state").textContent = describe(err);
      });
    });
    $("device-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var form = new FormData(event.target);
      api("/api/v1/admin/devices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device_id: form.get("device_id"), name: form.get("name") }) }).then(function () {
        $("pair-form").elements.device_id.value = form.get("device_id");
        refresh();
      }).catch(showError);
    });
    $("pair-form").addEventListener("submit", function (event) {
      event.preventDefault();
      var id = String(new FormData(event.target).get("device_id") || "");
      api("/api/v1/admin/devices/" + encodeURIComponent(id) + "/pairing-codes", { method: "POST" }).then(function (data) {
        state.pair = data;
        renderPairNote();
        $("pair-copy").textContent = t("pair.copy");
        $("pair-modal").hidden = false;
      }).catch(showError);
    });
    var initial = storedLocale();
    setLocale(supported(initial) ? initial : "", false);
    ["pointerdown", "keydown", "wheel", "visibilitychange"].forEach(function (name) {
      document.addEventListener(name, function () { state.lastActive = Date.now(); }, { passive: true });
    });
    setInterval(refreshCurrent, window.BylwCollector ? BylwCollector.autoRefreshMs : 5000);
    if (token()) {
      state.token = token();
      state.role = sessionStorage.getItem("bylw_role") || "";
      state.roles = (sessionStorage.getItem("bylw_roles") || "").split(",").filter(Boolean);
      state.username = sessionStorage.getItem("bylw_user") || "";
      $("login-screen").hidden = true;
      $("app").hidden = false;
      paintUser();
      showView("overview");
      refresh();
    }
  <\/script>
</body>
</html>
`;

// src/i18n.ts
var FALLBACK_LOCALE = "en";
var HTML_OPEN = '<html lang="en" dir="ltr">';
function isRTL(locale) {
  return locale === "ar";
}
__name(isRTL, "isRTL");
function matchLocale(header) {
  const prefs = [];
  for (const part of (header ?? "").split(",")) {
    const fields = part.trim().split(";");
    const tag = fields[0].trim();
    if (tag === "" || tag === "*") continue;
    let q = 1;
    for (const raw2 of fields.slice(1)) {
      const param = raw2.trim();
      if (param.startsWith("q=")) {
        const value = param.slice(2);
        if (value !== "" && !Number.isNaN(Number(value))) q = Number(value);
      }
    }
    if (q <= 0) continue;
    prefs.push({ tag, q });
  }
  prefs.sort((a, b) => b.q - a.q);
  for (const pref of prefs) {
    const code = matchTag(pref.tag);
    if (code) return code;
  }
  return FALLBACK_LOCALE;
}
__name(matchLocale, "matchLocale");
function matchTag(tag) {
  const lower = tag.replace(/_/g, "-").toLowerCase();
  const exact = ADMIN_LOCALES.find((code) => code.toLowerCase() === lower);
  if (exact) return exact;
  const parts = lower.split("-");
  if (parts[0] === "zh") {
    return parts.slice(1).some((sub) => sub === "hant" || sub === "tw" || sub === "hk" || sub === "mo") ? "zh-TW" : "zh-CN";
  }
  if (parts[0] === "tl" || parts[0] === "fil") return "fil";
  return ADMIN_LOCALES.find((code) => code.toLowerCase() === parts[0]) ?? "";
}
__name(matchTag, "matchTag");
function localizedAdminPage(locale) {
  const dir = isRTL(locale) ? "rtl" : "ltr";
  return ADMIN_HTML.replace(HTML_OPEN, `<html lang="${locale}" dir="${dir}">`);
}
__name(localizedAdminPage, "localizedAdminPage");

// src/metrics.ts
function ratio(num2, den, emptyReason) {
  if (den === 0) {
    return { status: "not_evaluable", value: null, numerator: num2, denominator: 0, reason: emptyReason };
  }
  return { status: "computed", value: num2 / den, numerator: num2, denominator: den };
}
__name(ratio, "ratio");
function str(value) {
  return typeof value === "string" ? value : "";
}
__name(str, "str");
function asFloat(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
__name(asFloat, "asFloat");
function truthy(value) {
  return value === "true" || value === "1" || value === "yes" || value === "perceived";
}
__name(truthy, "truthy");
function truthyValue(value) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return truthy(value);
  }
  return false;
}
__name(truthyValue, "truthyValue");
function summarizeRQ1(events, ledger) {
  const counts2 = {
    scheduled: 0,
    command_logged: 0,
    ack_timely: 0,
    ack_delayed: 0,
    missed: 0,
    censored: 0
  };
  const latest = /* @__PURE__ */ new Map();
  for (const event of events) {
    if (event.measurement_type !== "reminder") {
      continue;
    }
    let key = str(event.values.schedule_id);
    if (key === "") {
      key = str(event.values.match_key);
    }
    if (key === "") {
      continue;
    }
    const prev = latest.get(key);
    if (!prev || event.monotonic_us >= prev.monotonic_us) {
      latest.set(key, event);
    }
  }
  for (const event of latest.values()) {
    switch (str(event.values.disposition)) {
      case "SCHEDULED":
        counts2.scheduled++;
        break;
      case "COMMAND_LOGGED":
        counts2.command_logged++;
        break;
      case "ACK_TIMELY":
        counts2.ack_timely++;
        break;
      case "ACK_DELAYED":
        counts2.ack_delayed++;
        break;
      case "MISSED":
        counts2.missed++;
        break;
      case "CENSORED":
        counts2.censored++;
        break;
      default:
        break;
    }
  }
  const acked = counts2.ack_timely + counts2.ack_delayed;
  const fired = counts2.command_logged + acked + counts2.missed + counts2.censored;
  let observerEligible = 0;
  let observerPerceived = 0;
  for (const row of ledger) {
    if (row.reference_type === "reminder_eligible" && truthy(row.reference_value)) {
      observerEligible++;
    }
    if (row.reference_type === "reminder_perceived" && truthy(row.reference_value)) {
      observerPerceived++;
    }
  }
  return {
    note: "Device-journal rates use reminder events only. Observer delivery rate stays not_evaluable until an independent ledger has eligible rows. Empty output is not a measured zero performance.",
    device_journal: counts2,
    observer: { eligible: observerEligible, perceived: observerPerceived },
    ack_rate: ratio(acked, fired, "no fired reminder instances in the device journal"),
    miss_rate: ratio(counts2.missed, fired, "no fired reminder instances in the device journal"),
    delivery_rate: ratio(observerPerceived, observerEligible, "no observer-marked eligible reminders")
  };
}
__name(summarizeRQ1, "summarizeRQ1");
function family(measurementType) {
  switch (measurementType) {
    case "worn_state":
      return "worn";
    case "data_gap":
      return "data_gap";
    case "care_attention":
      return "care_attention";
    default:
      return measurementType;
  }
}
__name(family, "family");
function positiveEvent(event) {
  switch (event.measurement_type) {
    case "worn_state":
      return truthyValue(event.values.worn);
    case "data_gap":
      return truthyValue(event.values.gap);
    case "care_attention":
      return str(event.values.flag) === "CARE_ATTENTION_OVERDUE";
    default:
      return false;
  }
}
__name(positiveEvent, "positiveEvent");
function summarizeRQ2(events, ledger) {
  const index = /* @__PURE__ */ new Map();
  for (const event of events) {
    const match2 = str(event.values.match_key);
    if (match2 === "") {
      continue;
    }
    const key = `${event.device_id}|${match2}|${family(event.measurement_type)}`;
    const prev = index.get(key);
    if (!prev || event.monotonic_us >= prev.monotonic_us) {
      index.set(key, event);
    }
  }
  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  let unmatched = 0;
  for (const row of ledger) {
    if (row.reference_type !== "worn" && row.reference_type !== "data_gap" && row.reference_type !== "care_attention") {
      continue;
    }
    const event = index.get(`${row.device_id}|${row.match_key}|${row.reference_type}`);
    if (!event) {
      unmatched++;
      continue;
    }
    const got = positiveEvent(event);
    const want = truthy(row.reference_value);
    if (want && got) {
      tp++;
    } else if (!want && !got) {
      tn++;
    } else if (!want && got) {
      fp++;
    } else {
      fn++;
    }
  }
  return {
    note: "Confusion counts exist only for ground-truth rows that share device_id and match_key with a device event. Unmatched rows are not treated as errors.",
    confusion: { tp, tn, fp, fn },
    unmatched_ground_truth: unmatched,
    recall: ratio(tp, tp + fn, "no positive matched ground-truth rows"),
    specificity: ratio(tn, tn + fp, "no negative matched ground-truth rows")
  };
}
__name(summarizeRQ2, "summarizeRQ2");
function summarizeRQ3(stored, duplicates, conflicts2) {
  const attempts = stored + duplicates + conflicts2;
  return {
    note: "Counts are server ingest attempts. Pending events that never left the phone are not visible here. This is not a data-loss estimate.",
    stored_events: stored,
    duplicate_acks: duplicates,
    conflicts: conflicts2,
    duplicate_attempt_rate: ratio(duplicates, attempts, "no ingest attempts"),
    pending_on_server: "not_observable"
  };
}
__name(summarizeRQ3, "summarizeRQ3");
function itoa(n) {
  return n === 10 ? "10" : String(n);
}
__name(itoa, "itoa");
function scoreSUS(event) {
  const result = {
    device_id: event.device_id,
    match_key: str(event.values.match_key),
    score: null,
    status: "not_evaluable"
  };
  let sum = 0;
  for (let i = 1; i <= 10; i++) {
    const key = "q" + itoa(i);
    if (!(key in event.values)) {
      result.reason = "missing item";
      return result;
    }
    const n = Math.trunc(asFloat(event.values[key]));
    if (n < 1 || n > 5) {
      result.reason = "item outside 1..5";
      return result;
    }
    sum += i % 2 === 1 ? n - 1 : 5 - n;
  }
  result.score = 2.5 * sum;
  result.status = "computed";
  return result;
}
__name(scoreSUS, "scoreSUS");
function summarizeRQ4(events) {
  const tasks = { unassisted: 0, assisted: 0, abandoned: 0, not_started: 0 };
  const scores = [];
  for (const event of events) {
    if (event.measurement_type === "usability_task") {
      const disposition = str(event.values.disposition);
      if (disposition in tasks) {
        tasks[disposition]++;
      }
    }
    if (event.measurement_type === "sus") {
      scores.push(scoreSUS(event));
    }
  }
  return {
    note: "SUS is scored only when q1 through q10 are all present. A missing item does not become a total. Task counts are logged dispositions, not a completed ethics study.",
    task_dispositions: tasks,
    sus: scores
  };
}
__name(summarizeRQ4, "summarizeRQ4");

// src/schema.ts
var SCHEMA_VERSION = "bylw-measure/1";
var KINDS = ["blood_pressure", "heart_rate", "ring", "collector"];
var TYPES2 = [
  "blood_pressure",
  "heart_rate",
  "steps",
  "spo2",
  "sleep",
  "sleep_session",
  "stress",
  "hrv",
  "temperature",
  "operating_state",
  "reminder",
  "care_attention",
  "worn_state",
  "data_gap",
  "usability_task",
  "sus",
  "raw_event",
  "gesture"
];
var CLOCKS = ["UNSET", "NTP_SYNCED", "HOLDOVER", "INVALID"];
var OPS = ["NOMINAL", "BLE_DISCONNECTED", "NETWORK_DEGRADED", "AUTH_FAILURE", "CLOCK_DEGRADED"];
var SchemaError = class extends Error {
  static {
    __name(this, "SchemaError");
  }
};
function token(value) {
  if (value.length < 1 || value.length > 128) {
    return false;
  }
  return /^[A-Za-z0-9._-]+$/.test(value);
}
__name(token, "token");
function oneOf(value, allowed) {
  return allowed.includes(value);
}
__name(oneOf, "oneOf");
function normalizeWallClock(raw2) {
  if (raw2 == null || raw2.trim() === "") {
    return null;
  }
  const parsed = parseRFC3339(raw2.trim());
  if (!parsed) {
    throw new SchemaError(`wall_time_utc: parsing time ${JSON.stringify(raw2.trim())} as "2006-01-02T15:04:05Z07:00": cannot parse`);
  }
  return formatRFC3339(parsed);
}
__name(normalizeWallClock, "normalizeWallClock");
function prepare(event) {
  const wall = normalizeWallClock(event.wall_time_utc);
  return {
    ...event,
    schema_version: event.schema_version === "" ? SCHEMA_VERSION : event.schema_version,
    wall_time_utc: wall,
    values: event.values ?? {}
  };
}
__name(prepare, "prepare");
function validate(event) {
  if (event.schema_version !== SCHEMA_VERSION) {
    throw new SchemaError(`schema_version must be ${SCHEMA_VERSION}`);
  }
  if (!token(event.event_id) || !token(event.device_id) || !token(event.session_id)) {
    throw new SchemaError("event_id, device_id, and session_id must be path-safe tokens");
  }
  if (!token(event.sensor_address) || !token(event.sensor_kind)) {
    throw new SchemaError("sensor_address and sensor_kind must be path-safe tokens");
  }
  if (event.sensor_model.length > 80 || event.unit.length > 16 || event.unit === "") {
    throw new SchemaError("unit is required and model/unit lengths are limited");
  }
  if (event.monotonic_us < 0) {
    throw new SchemaError("monotonic_us must be >= 0");
  }
  if (!oneOf(event.clock_state, CLOCKS)) {
    throw new SchemaError("clock_state is invalid");
  }
  if (!oneOf(event.operating_state, OPS)) {
    throw new SchemaError("operating_state is invalid");
  }
  if (!oneOf(event.sensor_kind, KINDS)) {
    throw new SchemaError("sensor_kind is invalid");
  }
  if (!oneOf(event.measurement_type, TYPES2)) {
    throw new SchemaError("measurement_type is invalid");
  }
  const timed = event.clock_state === "NTP_SYNCED" || event.clock_state === "HOLDOVER";
  if (timed && event.wall_time_utc == null) {
    throw new SchemaError("wall_time_utc is required when the clock is NTP_SYNCED or HOLDOVER");
  }
  if (!timed && event.wall_time_utc != null) {
    throw new SchemaError("wall_time_utc must be null when the clock is UNSET or INVALID");
  }
  if (event.wall_time_utc != null && !parseRFC3339(event.wall_time_utc)) {
    throw new SchemaError("wall_time_utc: invalid RFC3339 timestamp");
  }
  if (event.values == null) {
    throw new SchemaError("values is required");
  }
}
__name(validate, "validate");
function canonicalJSON(event) {
  validate(event);
  const values = encode(event.values, true);
  const parts = [
    ["clock_state", jsonString(event.clock_state)],
    ["device_id", jsonString(event.device_id)],
    ["event_id", jsonString(event.event_id)],
    ["measurement_type", jsonString(event.measurement_type)],
    ["monotonic_us", String(Math.trunc(event.monotonic_us))],
    ["operating_state", jsonString(event.operating_state)],
    ["schema_version", jsonString(event.schema_version)],
    ["sensor_address", jsonString(event.sensor_address)],
    ["sensor_kind", jsonString(event.sensor_kind)],
    ["sensor_model", jsonString(event.sensor_model)],
    ["session_id", jsonString(event.session_id)],
    ["unit", jsonString(event.unit)],
    ["values", values],
    ["wall_time_utc", event.wall_time_utc == null ? "null" : jsonString(event.wall_time_utc)]
  ];
  let out = "{";
  parts.forEach((part, index) => {
    if (index > 0) {
      out += ",";
    }
    out += jsonString(part[0]) + ":" + part[1];
  });
  out += "}";
  return out;
}
__name(canonicalJSON, "canonicalJSON");
async function payloadHash(event) {
  const canonical = canonicalJSON(event);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const bytes = new Uint8Array(digest);
  let hash = "";
  for (const byte of bytes) {
    hash += byte.toString(16).padStart(2, "0");
  }
  return { hash, canonical };
}
__name(payloadHash, "payloadHash");

// src/http.ts
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS"
};
var SESSION_TTL_MS2 = 12 * 60 * 60 * 1e3;
var MAX_BODY = 1 << 20;
var TOKEN_NOTE = "Store this token on the collector. It is not shown again.";
var app = new Hono3();
app.use("*", async (c, next) => {
  if (c.req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  const declared = c.req.header("content-length");
  const maxBody = new URL(c.req.url).pathname === "/api/v1/doctor/credentials" ? 3 * 1024 * 1024 : MAX_BODY;
  if (declared && Number(declared) > maxBody) {
    return json(413, { error: "request body too large" });
  }
  await next();
});
app.get("/health", async (c) => {
  try {
    await ping(c.env.DB);
  } catch {
    return json(503, { status: "degraded" });
  }
  return json(200, { status: "ok", time: formatRFC3339(/* @__PURE__ */ new Date()) });
});
app.get("/ready", async (c) => {
  try {
    if (await ready(c.env.DB)) {
      return json(200, { status: "ready" });
    }
  } catch {
  }
  return json(503, { status: "not_ready" });
});
app.all("/", (c) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    return text("Method Not Allowed\n", 405, { Allow: "GET" });
  }
  const locale = matchLocale(c.req.header("accept-language"));
  const headers = {
    ...CORS,
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache",
    "Content-Language": locale,
    Vary: "Accept-Language"
  };
  if (c.req.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  return new Response(localizedAdminPage(locale), { status: 200, headers });
});
var registerHits = /* @__PURE__ */ new Map();
var REGISTER_PRUNE_AT = 1e3;
function allowRegister(ip, now = Date.now()) {
  if (registerHits.size >= REGISTER_PRUNE_AT) {
    for (const [key, hits] of registerHits) {
      if (!hits.some((at) => now - at < 6e4)) registerHits.delete(key);
    }
  }
  const recent = (registerHits.get(ip) ?? []).filter((at) => now - at < 6e4);
  if (recent.length >= 5) {
    registerHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  registerHits.set(ip, recent);
  return true;
}
__name(allowRegister, "allowRegister");
app.post("/api/v1/auth/register", async (c) => {
  const ip = c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for") || "local";
  if (!allowRegister(ip)) {
    return json(429, { error: "too many registrations" }, { "Retry-After": "60" });
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const role = appRole(field(body.value, "role"));
  if (!role) return json(400, { error: "role is not allowed" });
  const password = field(body.value, "password");
  if (password !== "" && password.length < 8) return json(400, { error: "password must be at least 8 characters" });
  const proof = await googleProof(c.env, body.value);
  if (!proof || proof.ticket !== "" && field(body.value, "verifier") === "") return json(403, { error: "google sign-in is required for a new account" });
  const typed = field(body.value, "email");
  if (typed !== "" && normalizeGoogleEmail(typed).email !== proof.identity.email) return json(400, { error: "email does not match the google account" });
  if (await accountOf(c.env.DB, proof.identity) !== "new") return json(409, { error: "email already registered" });
  if (proof.ticket !== "" && !await spendTicket(c.env.DB, proof.ticket)) return json(401, { error: "google sign-in expired" });
  try {
    const id = await registerGoogle(c.env.DB, proof.identity, displayName(field(body.value, "display_name"), proof.identity.email), role, password);
    if (id === "conflict") return json(409, { error: "email already registered" });
    return await clientSession(c.env.DB, id, 201);
  } catch (err) {
    return failure(err, "register failed");
  }
});
function field(body, name) {
  const value = body[name];
  return typeof value === "string" ? value : "";
}
__name(field, "field");
async function googleProof(env, body) {
  const ticket = field(body, "ticket");
  if (ticket !== "") {
    const identity2 = await readTicket(env.DB, ticket, field(body, "verifier"));
    return identity2 ? { identity: identity2, ticket } : null;
  }
  const token2 = field(body, "id_token");
  if (token2 === "") return null;
  const settings = await readGoogle(env.DB);
  const identity = settings.google_login_enabled ? await verifyIDToken(token2, settings) : null;
  return identity ? { identity, ticket: "" } : null;
}
__name(googleProof, "googleProof");
async function clientSession(db, id, status = 200) {
  const session = await openAppSession(db, id, SESSION_TTL_MS2);
  if (!session) return json(403, { error: "account is disabled" });
  const user = publicUser(session.user);
  return json(status, {
    token: session.token,
    username: session.user.username ?? "",
    email: user.email,
    display_name: session.user.display_name,
    role: session.user.role,
    roles: session.user.roles ?? [session.user.role],
    audience: "client",
    user
  });
}
__name(clientSession, "clientSession");
async function googleSignIn(c) {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const proof = await googleProof(c.env, body.value);
  if (!proof) return json(401, { error: field(body.value, "ticket") !== "" ? "google sign-in expired" : "google id token is not accepted" });
  const account = await accountOf(c.env.DB, proof.identity);
  if (typeof account === "string") return json(404, { error: "account not bound", email: proof.identity.email, account_exists: account === "unlinked" });
  if (proof.ticket !== "" && !await spendTicket(c.env.DB, proof.ticket)) return json(401, { error: "google sign-in expired" });
  return clientSession(c.env.DB, account.id);
}
__name(googleSignIn, "googleSignIn");
app.post("/api/v1/auth/google/finish", googleSignIn);
app.post("/api/v1/auth/google", googleSignIn);
app.post("/api/v1/auth/google/bind", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const typed = field(body.value, "username");
  const account = normalizeGoogleEmail(typed).email ?? loginAccountName(typed);
  const password = field(body.value, "password");
  const attempt = await guardLogin(c, "client", account, password);
  if (attempt instanceof Response) return attempt;
  const proof = await googleProof(c.env, body.value);
  if (!proof) return json(401, { error: "google sign-in expired" });
  const id = await linkGoogle(c.env.DB, account, password, proof.identity);
  if (id === "missing") return json(401, { error: "invalid credentials" });
  await attempt.succeed();
  if (id === "conflict") return json(409, { error: "email already registered" });
  if (proof.ticket !== "" && !await spendTicket(c.env.DB, proof.ticket)) return json(401, { error: "google sign-in expired" });
  return clientSession(c.env.DB, id);
});
app.post("/api/v1/admin/login", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const emailRaw = typeof body.value.email === "string" ? body.value.email.trim() : "";
  if (emailRaw !== "") return json(400, { error: "client sign-in is separate" });
  const username = typeof body.value.username === "string" ? body.value.username.trim() : "";
  const password = typeof body.value.password === "string" ? body.value.password : "";
  const attempt = await guardLogin(c, "console", username, password);
  if (attempt instanceof Response) return attempt;
  try {
    await ensureAdmin(c.env);
  } catch (err) {
    console.log(JSON.stringify({ level: "error", msg: "bootstrap failed", err: String(err) }));
  }
  const session = await login(c.env.DB, username, password, SESSION_TTL_MS2);
  if (session) {
    await attempt.succeed();
    return json(200, { token: session.token, role: session.user.role, username: session.user.username, audience: "console" });
  }
  const normalized = normalizeGoogleEmail(username);
  if (!normalized.email) return json(401, { error: "invalid credentials" });
  const appSession = await loginAppUser(c.env.DB, normalized.email, password, SESSION_TTL_MS2);
  const roles = appSession?.user.roles?.length ? appSession.user.roles : appSession ? [appSession.user.role] : [];
  if (!appSession || !roles.includes("admin")) return json(401, { error: "invalid credentials" });
  await attempt.succeed();
  return json(200, { token: appSession.token, role: "admin", roles, username: normalized.email, audience: "console" });
});
app.post("/api/v1/auth/login", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const username = typeof body.value.username === "string" ? body.value.username.trim() : "";
  const emailRaw = typeof body.value.email === "string" ? body.value.email : "";
  const password = typeof body.value.password === "string" ? body.value.password : "";
  if (username !== "" && emailRaw.trim() === "") {
    const attempt2 = await guardLogin(c, "client", loginAccountName(username), password);
    if (attempt2 instanceof Response) return attempt2;
    const named = await loginAppUserByUsername(c.env.DB, username, password, SESSION_TTL_MS2);
    if (named) {
      await attempt2.succeed();
      const user = publicUser(named.user);
      return json(200, {
        token: named.token,
        username: named.user.username || username,
        email: user.email,
        display_name: named.user.display_name,
        role: named.user.role,
        roles: named.user.roles ?? [named.user.role],
        audience: "client",
        user
      });
    }
    const staff = await c.env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
    if (staff) return json(400, { error: "console sign-in is separate" });
    return json(401, { error: "invalid credentials" });
  }
  if (username !== "") return json(400, { error: "console sign-in is separate" });
  const normalized = normalizeGoogleEmail(emailRaw);
  if (!normalized.email) return json(400, { error: normalized.error ?? "email is required" });
  const attempt = await guardLogin(c, "client", normalized.email, password);
  if (attempt instanceof Response) return attempt;
  const session = await loginAppUser(c.env.DB, normalized.email, password, SESSION_TTL_MS2);
  if (!session) return json(401, { error: "invalid credentials" });
  await attempt.succeed();
  return json(200, {
    token: session.token,
    email: session.user.email,
    display_name: session.user.display_name,
    role: session.user.role,
    audience: "client",
    user: publicUser(session.user)
  });
});
app.post("/api/v1/auth/logout", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  await endSession(c.env.DB, bearer(c.req.raw), body.value.all === true);
  return json(200, { status: "signed out" });
});
app.get("/api/v1/auth/me", async (c) => {
  const token2 = bearer(c.req.raw);
  if (!token2) return json(401, { error: "login required" });
  const account = await appUserByToken(c.env.DB, token2);
  if (account) return json(200, { ...publicUser(account), audience: "client" });
  const staff = await userByToken(c.env.DB, token2);
  if (!staff) return json(401, { error: "login required" });
  return json(200, { id: staff.id, username: staff.username, display_name: staff.username, role: staff.role, audience: "console" });
});
app.put("/api/v1/doctor/profile", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const specialty = String(body.value.specialty ?? "");
  const hospital = String(body.value.hospital ?? "");
  const bio = String(body.value.bio ?? "");
  const years = Number(body.value.years_experience ?? 0);
  const problem = checkProfile(specialty, hospital, bio, years);
  if (problem) return json(400, { error: problem });
  const profile = await saveProfile(c.env.DB, actor.id, specialty.trim(), hospital.trim(), bio.trim(), years);
  return json(200, { profile });
});
app.get("/api/v1/doctor/profile", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const profile = await loadProfile(c.env.DB, actor.id, false);
  return json(200, { profile: profile ?? { user_id: actor.id, verification_status: "unverified", review_note: "" } });
});
app.post("/api/v1/doctor/credentials", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw, 3 * 1024 * 1024);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const number = String(body.value.license_number ?? "").trim();
  const fileName = String(body.value.license_file_name ?? "").trim();
  const mime = String(body.value.license_mime_type ?? "").trim().toLowerCase();
  const data = String(body.value.license_data_base64 ?? "");
  if (!number || !fileName) return json(400, { error: "license number and file are required" });
  const problem = checkLicense(mime, data);
  if (problem) return json(400, { error: problem });
  const profile = await saveCredential(c.env.DB, actor.id, number, fileName, mime, data.trim());
  return json(200, { profile });
});
app.get("/api/v1/doctor/patients", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { patients: await doctorPatients(c.env.DB, actor.id) });
});
app.post("/api/v1/doctor/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const name = String(body.value.medication_name ?? "");
  const dosage = String(body.value.dosage ?? "");
  const frequency = String(body.value.frequency ?? "");
  const instructions = String(body.value.instructions ?? "");
  const days = Number(body.value.duration_days ?? 0);
  const problem = checkRx(name, dosage, frequency, instructions, days);
  if (problem) return json(400, { error: problem });
  const patientID = Number(body.value.patient_user_id ?? 0);
  const created = await createPrescription(c.env.DB, actor.id, patientID, name, dosage, frequency, instructions, days, String(body.value.reference_event_id ?? ""), String(body.value.reference_note ?? ""));
  if (created.error === "unapproved") return json(403, { error: "credential review is required before prescribing" });
  if (created.error === "unlinked") return json(403, { error: "patient has not selected this doctor" });
  const rows = await listPrescriptions(c.env.DB, "p.id = ?", created.id);
  return json(201, { prescription: rows[0] });
});
app.get("/api/v1/doctor/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const patientID = Number(c.req.query("patient_user_id") ?? "0");
  const rows = await listPrescriptions(c.env.DB, "p.doctor_user_id = ? AND (? = 0 OR p.patient_user_id = ?)", actor.id, patientID, patientID);
  return json(200, { prescriptions: rows });
});
app.get("/api/v1/doctors", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "50") || 50));
  const offset = Math.max(0, Number(c.req.query("offset") ?? "0") || 0);
  const doctors = await searchDoctors(c.env.DB, "approved", "", c.req.query("specialty") ?? "", c.req.query("q") ?? "", true, limit, offset);
  return json(200, { doctors });
});
app.post("/api/v1/patient/select-doctor", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const doctorID = Number(body.value.doctor_user_id ?? 0);
  const ok = await selectDoctor(c.env.DB, actor.id, doctorID);
  if (!ok) return json(403, { error: "doctor is not approved" });
  return json(200, { doctor: await selectedDoctor(c.env.DB, actor.id) });
});
app.get("/api/v1/patient/doctor", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { doctor: await selectedDoctor(c.env.DB, actor.id) });
});
app.get("/api/v1/patient/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const day = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return json(200, {
    prescriptions: await listPrescriptions(c.env.DB, "p.patient_user_id = ?", actor.id),
    intakes: await todayIntakes(c.env.DB, actor.id, day)
  });
});
app.post("/api/v1/patient/devices/:device_id/bind", async (c) => {
  const actor = await requireClinical(c.env.DB, bearer(c.req.raw));
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const proof = typeof body.value.device_token === "string" ? body.value.device_token.trim() : "";
  const bound = await bindOwn(c.env.DB, actor.id, c.req.param("device_id"), proof);
  if (bound === "missing") return json(404, { error: "device not found" });
  if (bound === "forbidden") return json(403, { error: "device authorization required" });
  return json(200, { status: "bound" });
});
app.delete("/api/v1/patient/devices/:device_id/bind", async (c) => {
  const actor = await requireClinical(c.env.DB, bearer(c.req.raw));
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const done = await unbindOwn(c.env.DB, actor.id, c.req.param("device_id"));
  if (done === "forbidden") return json(403, { error: "device is not yours" });
  return json(200, { status: "unbound" });
});
app.post("/api/v1/patient/caregivers", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const care = await linkCaregiver(c.env.DB, actor.id, String(body.value.email ?? "").trim().toLowerCase());
  if (!care) return json(404, { error: "caregiver not found" });
  return json(200, { caregiver: care });
});
app.delete("/api/v1/patient/caregivers/:caregiver_user_id", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const removed = await unlinkCaregiver(c.env.DB, actor.id, Number(c.req.param("caregiver_user_id")));
  if (!removed) return json(404, { error: "caregiver not found" });
  return json(200, { status: "removed" });
});
app.get("/api/v1/patient/caregivers", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { caregivers: await patientCaregivers(c.env.DB, actor.id) });
});
app.get("/api/v1/caregiver/patients", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "caregiver");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { patients: await caregiverPatients(c.env.DB, actor.id) });
});
app.get("/api/v1/caregiver/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "caregiver");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const patientID = Number(c.req.query("patient_user_id") ?? "0");
  if (!await caregiverLinked(c.env.DB, actor.id, patientID)) return json(403, { error: "patient is not linked" });
  const day = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return json(200, {
    prescriptions: await listPrescriptions(c.env.DB, "p.patient_user_id = ?", patientID),
    intakes: await todayIntakes(c.env.DB, patientID, day)
  });
});
app.get("/api/v1/doctor/patients/:patient_user_id/metrics", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const patientID = Number(c.req.param("patient_user_id"));
  if (!Number.isInteger(patientID) || patientID <= 0) return json(400, { error: "patient_user_id is invalid" });
  if (await doctorCanSee(c.env.DB, actor.id, patientID) !== "ok") return json(403, { error: "patient metrics are not available" });
  const limit = Number(c.req.query("limit") ?? "50");
  return json(200, {
    patient_user_id: patientID,
    metrics: await patientMetrics(c.env.DB, patientID, c.req.query("type") ?? "", c.req.query("from") ?? "", c.req.query("to") ?? "", limit),
    note: "out_of_range is a display hint, not a clinical diagnosis"
  });
});
app.post("/api/v1/prescriptions/:id/intake", async (c) => {
  const token2 = bearer(c.req.raw);
  const actor = await requireRole(c.env.DB, token2, "patient");
  const care = actor === "403" ? await requireRole(c.env.DB, token2, "caregiver") : actor;
  const user = actor !== "401" && actor !== "403" ? actor : care;
  if (user === "401") return json(401, { error: "login required" });
  if (user === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const scheduled = String(body.value.scheduled_time ?? "").trim() || (/* @__PURE__ */ new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const status = String(body.value.status ?? "taken");
  const saved = await recordIntake(c.env.DB, Number(c.req.param("id")), user.id, user.role, scheduled, status, String(body.value.note ?? "").trim());
  if (saved.error === "missing") return json(404, { error: "prescription not found" });
  if (saved.error === "forbidden") return json(403, { error: "intake is not allowed" });
  if (saved.error === "status") return json(400, { error: "status must be taken, skipped, or missed" });
  return json(200, { intake: saved.intake });
});
app.get("/api/v1/doctor/prescriptions/:id/intakes", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const rows = await prescriptionIntakes(c.env.DB, Number(c.req.param("id")), actor.id);
  if (rows.error === "missing") return json(404, { error: "prescription not found" });
  if (rows.error === "forbidden") return json(403, { error: "prescription is not yours" });
  return json(200, { intakes: rows.intakes });
});
app.get("/api/v1/auth/google/config", async (c) => {
  const settings = await readGoogle(c.env.DB);
  return json(200, {
    enabled: settings.google_login_enabled,
    google_web_client_id: settings.google_web_client_id,
    google_android_client_id: settings.google_android_client_id,
    google_ios_client_id: settings.google_ios_client_id,
    google_redirect_uri: settings.google_redirect_uri,
    google_start_path: "/google/start"
  });
});
var APP_COOKIE = "app_oauth";
var appRedirect = /* @__PURE__ */ __name((settings) => settings.google_redirect_uri.trim() || "https://health.zzjteacher.com/google/callback", "appRedirect");
app.get("/google/start", async (c) => {
  const challenge = c.req.query("challenge") ?? "";
  const state = c.req.query("state") ?? "";
  if (!/^[0-9a-f]{64}$/.test(challenge) || !/^[0-9a-f]{16,64}$/.test(state)) return googleCallbackPage("This sign-in link is not complete.", "");
  const settings = await readGoogle(c.env.DB);
  if (!settings.google_login_enabled || settings.google_web_client_id === "") return googleCallbackPage("Google sign-in is off.", "");
  const here = new URL(c.req.url);
  const back = new URL(appRedirect(settings));
  if (back.host !== here.host) return Response.redirect(`${back.origin}/google/start${here.search}`, 302);
  const secret = randomToken();
  return new Response(null, {
    status: 302,
    headers: {
      Location: await authorizeURL(settings.google_web_client_id, appRedirect(settings), secret),
      "Cache-Control": "no-store",
      "Set-Cookie": setCookie(c.req.raw, APP_COOKIE, `${secret}.${challenge}.${state}`, "/google", "Lax", 600)
    }
  });
});
app.get("/google/callback", async (c) => {
  const code = c.req.query("code") ?? "";
  const returned = c.req.query("state") ?? "";
  if (c.req.query("error") || code === "") return googleCallbackPage("Google sign-in was cancelled.", "");
  const settings = await readGoogle(c.env.DB);
  if (!settings.google_login_enabled) return googleCallbackPage("Google sign-in is off.", "");
  const [secret, challenge, state] = cookie(c.req.raw, APP_COOKIE).split(".");
  const current = await stateMatches(secret, returned);
  const identity = await exchangeCode(settings, appRedirect(settings), code, current ? secret : void 0);
  if (!identity) return googleCallbackPage("Google sign-in was not accepted.", "");
  const ticket = await createTicket(c.env.DB, identity, current ? challenge : "");
  const link = `bylwapp://auth?ticket=${ticket}&state=${encodeURIComponent(current ? state : returned)}`;
  return googleCallbackPage("Returning to the app.", link, setCookie(c.req.raw, APP_COOKIE, "", "/google", "Lax", 0));
});
app.get("/api/v1/devices/me", async (c) => {
  const deviceID = await devicePrincipal(c);
  if (deviceID instanceof Response) {
    return deviceID;
  }
  return json(200, { device_id: deviceID });
});
app.post("/api/v1/devices/register", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const requested = typeof body.value.device_id === "string" ? body.value.device_id.trim() : "";
  const deviceID = requested === "" ? `phone-${crypto.randomUUID().replaceAll("-", "")}` : requested;
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(deviceID)) {
    return json(400, { error: "device_id must be a path-safe token" });
  }
  const nameRaw = typeof body.value.name === "string" ? body.value.name.trim() : "";
  const name = nameRaw === "" ? "bylwapp" : nameRaw.slice(0, 80);
  try {
    const proof = typeof body.value.device_token === "string" ? body.value.device_token.trim() : "";
    const issued = await registerCollector(c.env.DB, deviceID, name, await registrar(c), proof);
    if ("error" in issued) {
      return issued.error === "login" ? json(401, { error: "sign-in or device token required" }) : json(403, { error: "device authorization required" });
    }
    return json(201, { token: issued.token, device_id: issued.device_id, note: TOKEN_NOTE });
  } catch (err) {
    return failure(err, "register failed");
  }
});
app.post("/api/v1/devices/pair", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const code = typeof body.value.code === "string" ? body.value.code.trim() : "";
  if (!/^\d{6}$/.test(code)) {
    return json(400, { error: "pairing code rejected" });
  }
  let issued;
  try {
    const attempt = await startPairing(c.env.DB, clientIP(c.req.raw));
    if (attempt.retryAfter > 0) return tooMany(attempt.retryAfter);
    issued = await redeemPairingCode(c.env.DB, code);
    if (issued) await attempt.succeed();
  } catch (err) {
    return failure(err, "pairing failed");
  }
  if (!issued) {
    return json(400, { error: "pairing code rejected" });
  }
  return json(201, { token: issued.token, device_id: issued.device_id, note: TOKEN_NOTE });
});
app.post("/api/v1/devices/:device_id/events", async (c) => {
  const deviceID = await devicePrincipal(c);
  if (deviceID instanceof Response) {
    return deviceID;
  }
  if (c.req.param("device_id") !== deviceID) {
    return json(403, {
      error: "device token does not match the path",
      device_id: deviceID
    });
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const parsed = parseEvent(body.value.event);
  if (!parsed.ok) {
    return json(400, { error: parsed.error });
  }
  let event;
  try {
    event = prepare(parsed.event);
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : "invalid event" });
  }
  if (event.device_id !== deviceID) {
    return json(400, { error: "event.device_id does not match the path" });
  }
  let hashed;
  try {
    hashed = await payloadHash(event);
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : "invalid event" });
  }
  const presented = typeof body.value.payload_hash === "string" ? body.value.payload_hash : "";
  if (presented.trim().toLowerCase() !== hashed.hash.toLowerCase()) {
    return json(400, { error: "payload_hash does not match the canonical event" });
  }
  try {
    const outcome = await ingest(c.env.DB, event, hashed.hash, hashed.canonical);
    const status = outcome.result === "stored" ? 201 : outcome.result === "duplicate" ? 200 : 409;
    return json(status, {
      result: outcome.result,
      event_id: event.event_id,
      payload_hash: outcome.payload_hash,
      server_received_at: outcome.server_received_at
    });
  } catch (err) {
    return failure(err, "ingest failed");
  }
});
app.get("/api/v1/devices/:device_id/events/:event_id", async (c) => {
  const deviceID = c.req.param("device_id");
  const user = await userIfAny(c);
  if (user) {
    if (user.role !== "admin" && user.role !== "caregiver") {
      return json(403, { error: "forbidden" });
    }
  } else {
    const tokenDevice = await devicePrincipal(c);
    if (tokenDevice instanceof Response) {
      return tokenDevice;
    }
    if (tokenDevice !== deviceID) {
      return json(403, { error: "device token does not match the path" });
    }
  }
  const item = await getEvent(c.env.DB, deviceID, c.req.param("event_id"));
  if (!item) {
    return json(404, { error: "not found" });
  }
  return json(200, {
    result: "stored",
    event: new Raw(item.canonical_json),
    payload_hash: item.payload_hash,
    server_received_at: item.server_received_at
  });
});
app.get("/api/v1/dashboard/events", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await listEvents(c.env.DB, 100, c.req.query("owner") ?? "");
  const ages = await ownerAges(c.env.DB, items);
  return json(200, {
    note: "\u6700\u8FD1 100 \u6761\u662F\u53EF\u89C1\u6027\u89C6\u56FE\uFF0C\u4E0D\u662F\u4E22\u5931\u6E05\u5355\uFF0C\u4E5F\u4E0D\u662F\u8BBA\u6587\u7B2C\u56DB\u7AE0\u7684\u7ED3\u679C\u3002",
    events: items.map((row) => assessedEventJSON(row, ages.get(row.owner_user_id ?? 0) ?? 0))
  });
});
var deviceCache = /* @__PURE__ */ new Map();
app.get("/api/v1/dashboard/devices", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const staleMs = staleAfter(c.env);
  const cached = deviceCache.get(String(staleMs));
  if (cached && Date.now() - cached.at < 3 * 60 * 1e3) {
    return new Response(cached.body, { headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  }
  const items = await deviceStatuses(c.env.DB, staleMs);
  const body = jsonBody(items.map(deviceStatusJSON));
  deviceCache.set(String(staleMs), { at: Date.now(), body });
  return new Response(body, { headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
});
app.get("/api/v1/dashboard/conflicts", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await conflicts(c.env.DB, 100);
  return json(200, items.map(conflictJSON));
});
app.get("/api/v1/dashboard/series", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const kind = c.req.query("type") ?? "";
  if (kind === "") {
    return json(400, { error: "type is required" });
  }
  const points = await series(c.env.DB, c.req.query("device_id") ?? "", kind, 100);
  return json(200, points.map(seriesJSON));
});
app.get("/api/v1/exports/events.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await listAllEvents(c.env.DB);
  return attachment(
    jsonBody({
      note: "Raw server receipt log. Not a Chapter 4 result.",
      events: items.map(storedEventJSON)
    }),
    "application/json; charset=utf-8",
    "events.json"
  );
});
app.get("/api/v1/exports/events.csv", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await listAllEvents(c.env.DB);
  let body = csvLine([
    "server_received_at",
    "device_id",
    "event_id",
    "payload_hash",
    "measurement_type",
    "unit",
    "sensor_address",
    "sensor_kind",
    "sensor_model",
    "monotonic_us",
    "wall_time_utc",
    "clock_state",
    "operating_state",
    "values_json"
  ]);
  for (const item of items) {
    const event = JSON.parse(item.canonical_json);
    body += csvLine([
      item.server_received_at,
      event.device_id,
      event.event_id,
      item.payload_hash,
      event.measurement_type,
      event.unit,
      event.sensor_address,
      event.sensor_kind,
      event.sensor_model,
      String(event.monotonic_us),
      event.wall_time_utc ?? "",
      event.clock_state,
      event.operating_state,
      encode(event.values)
    ]);
  }
  return attachment(body, "text/csv; charset=utf-8", "events.csv");
});
app.get("/api/v1/exports/reconciliation.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const tally = await counts(c.env.DB);
  const rows = await conflicts(c.env.DB, 500);
  return json(200, {
    note: "Server-side receipt reconciliation. Duplicate and conflict counts are ingest attempts. This file does not estimate data loss and is not a Chapter 4 result.",
    counts: {
      stored_events: tally.stored,
      duplicate_acks: tally.duplicates,
      conflicts: tally.conflicts
    },
    conflicts: rows.map(conflictJSON)
  });
});
app.get("/api/v1/exports/rq1.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq1JSON(report.rq1));
});
app.get("/api/v1/exports/rq2.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq2JSON(report.rq2));
});
app.get("/api/v1/exports/rq3.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq3JSON(report.rq3));
});
app.get("/api/v1/exports/rq4.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq4JSON(report.rq4));
});
app.get("/api/v1/ground-truth", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const rows = await listGroundTruth(c.env.DB);
  return json(200, rows.map(groundTruthJSON));
});
app.post("/api/v1/ground-truth", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const parsed = parseGroundTruth(body.value);
  if (!parsed.ok) {
    return json(parsed.status, { error: parsed.error });
  }
  try {
    await addGroundTruth(c.env.DB, parsed.row);
  } catch {
    return json(400, { error: "could not save ground truth" });
  }
  return json(201, { status: "stored" });
});
app.post("/api/v1/ground-truth/import", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const text2 = await readText(c.req.raw);
  if (!text2.ok) {
    return json(400, { error: "invalid CSV" });
  }
  const rows = parseCSV(text2.value);
  if (!rows) {
    return json(400, { error: "invalid CSV" });
  }
  const batch = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (i === 0 && row.length > 0 && row[0] === "device_id") {
      continue;
    }
    if (row.length < 6) {
      continue;
    }
    const observed = parseRFC3339(row[4]);
    if (!observed) {
      return json(400, { error: "observed_at must be RFC3339" });
    }
    batch.push({
      device_id: row[0],
      match_key: row[1],
      reference_type: row[2],
      reference_value: row[3],
      observed_at: formatRFC3339(observed),
      observer: row[5],
      notes: row.length > 6 ? row[6] : ""
    });
  }
  try {
    await addGroundTruthRows(c.env.DB, batch);
  } catch (err) {
    const transient = failure(err, "could not import a row");
    return transient.status === 503 ? transient : json(400, { error: "could not import a row" });
  }
  return json(201, { imported: batch.length });
});
app.get("/api/v1/admin/settings/google-oauth", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  return json(200, publicGoogle(await readGoogle(c.env.DB)));
});
app.put("/api/v1/admin/settings/google-oauth", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const secret = String(body.value.google_client_secret ?? "");
  const saved = await saveGoogle(
    c.env.DB,
    {
      google_login_enabled: body.value.google_login_enabled === true,
      google_web_client_id: String(body.value.google_web_client_id ?? ""),
      google_android_client_id: String(body.value.google_android_client_id ?? ""),
      google_ios_client_id: String(body.value.google_ios_client_id ?? ""),
      google_redirect_uri: String(body.value.google_redirect_uri ?? ""),
      has_client_secret: false,
      client_secret_mask: "",
      secret
    },
    secret.trim() === ""
  );
  return json(200, saved);
});
app.get("/api/v1/admin/doctors", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "50") || 50));
  const offset = Math.max(0, Number(c.req.query("offset") ?? "0") || 0);
  const doctors = await searchDoctors(c.env.DB, c.req.query("status") ?? "", (c.req.query("email") ?? "").trim(), "", "", false, limit, offset);
  return json(200, { doctors });
});
app.get("/api/v1/admin/doctors/:user_id/credential", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const profile = await loadProfile(c.env.DB, Number(c.req.param("user_id")), true);
  if (!profile) return json(404, { error: "doctor not found" });
  return json(200, { credential: profile });
});
app.post("/api/v1/admin/doctors/:user_id/review", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const decision = String(body.value.decision ?? "");
  if (decision !== "approved" && decision !== "rejected") return json(400, { error: "decision must be approved or rejected" });
  const staff = await userByToken(c.env.DB, bearer(c.req.raw));
  const profile = await reviewDoctor(c.env.DB, Number(c.req.param("user_id")), staff?.id ?? 0, decision, String(body.value.review_note ?? "").trim());
  if (!profile) return json(404, { error: "doctor not found" });
  return json(200, { profile });
});
app.get("/api/v1/admin/prescriptions", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const email = (c.req.query("email") ?? "").trim();
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "50") || 50));
  const offset = Math.max(0, Number(c.req.query("offset") ?? "0") || 0);
  const rows = await listPrescriptions(c.env.DB, "(? = '' OR d.email LIKE ? ESCAPE '\\' OR pat.email LIKE ? ESCAPE '\\')", email, email ? `%${email.toLowerCase()}%` : "%", email ? `%${email.toLowerCase()}%` : "%");
  return json(200, { prescriptions: rows.slice(offset, offset + limit) });
});
app.get("/api/v1/admin/users/by-email", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const normalized = normalizeGoogleEmail(c.req.query("email") ?? "");
  if (!normalized.email) return json(400, { error: normalized.error });
  const account = await appUserByEmail(c.env.DB, normalized.email);
  if (!account) return json(404, { error: "user not found" });
  return json(200, { user: publicUser(account) });
});
app.get("/api/v1/admin/users", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const email = (c.req.query("email") ?? "").trim();
  const roleRaw = (c.req.query("role") ?? "").trim();
  if (roleRaw !== "" && roleRaw !== "admin" && !appRole(roleRaw)) return json(400, { error: "role is not allowed" });
  const kind = (c.req.query("kind") ?? "").trim();
  const limitRaw = Number(c.req.query("limit") ?? "50");
  const offsetRaw = Number(c.req.query("offset") ?? "0");
  const limit = !Number.isInteger(limitRaw) || limitRaw <= 0 || limitRaw > 100 ? 50 : limitRaw;
  const offset = !Number.isInteger(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;
  const users2 = await searchManaged(c.env.DB, email, roleRaw, kind, limit, offset);
  return json(200, { users: users2, limit, offset });
});
app.post("/api/v1/admin/devices/:device_id/owner", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const kind = String(body.value.kind ?? "");
  let ownerID = Number(body.value.id ?? 0);
  if (kind === "console") {
    const link = await c.env.DB.prepare("SELECT app_user_id FROM account_links WHERE console_user_id = ?").bind(ownerID).first();
    if (!link) return json(400, { error: "account has no app profile" });
    ownerID = link.app_user_id;
  } else if (kind !== "client" || !Number.isInteger(ownerID) || ownerID <= 0) {
    return json(400, { error: "account is required" });
  }
  const account = await c.env.DB.prepare("SELECT id FROM app_users WHERE id = ?").bind(ownerID).first();
  if (!account) return json(404, { error: "account not found" });
  const bound = await changeOwner(c.env.DB, await staffActor(c), c.req.param("device_id"), ownerID);
  if (bound === "missing") return json(404, { error: "device not found" });
  return json(200, { status: "bound" });
});
app.post("/api/v1/admin/accounts", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const roles = Array.isArray(body.value.roles) ? body.value.roles.map((role) => String(role)) : [];
  if (await isPublishedPassword(c.env, String(body.value.password ?? ""))) return json(400, { error: "password was published, choose another" });
  const saved = await createManaged(
    c.env.DB,
    String(body.value.kind ?? ""),
    String(body.value.username ?? ""),
    String(body.value.email ?? ""),
    String(body.value.display_name ?? ""),
    roles,
    String(body.value.password ?? "")
  );
  if (saved.error === "email") return json(400, { error: "email must be a Gmail address" });
  if (saved.error === "username") return json(400, { error: "username must be 1-80 letters, digits, dots, underscores, or hyphens" });
  if (saved.error === "password") return json(400, { error: "password must be at least 6 characters" });
  if (saved.error === "rejected" || saved.error === "missing") return json(409, { error: "account update was rejected" });
  return json(201, { account: saved.account });
});
app.post("/api/v1/admin/accounts/:kind/:id/status", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const saved = await setStatus(c.env.DB, c.req.param("kind"), Number(c.req.param("id")), String(body.value.status ?? "").trim());
  if (saved.error === "missing") return json(404, { error: "account not found" });
  if (saved.error === "rejected") return json(409, { error: "account update was rejected" });
  if (saved.account?.status !== "active") await endAccountSessions(c.env.DB, c.req.param("kind"), Number(c.req.param("id")));
  return json(200, { account: saved.account });
});
app.put("/api/v1/admin/accounts/:kind/:id", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const roles = Array.isArray(body.value.roles) ? body.value.roles.map((role) => String(role)) : [];
  const email = Object.prototype.hasOwnProperty.call(body.value, "email") ? String(body.value.email ?? "") : void 0;
  const username = Object.prototype.hasOwnProperty.call(body.value, "username") ? String(body.value.username ?? "") : void 0;
  const password = typeof body.value.password === "string" ? body.value.password : "";
  if (await isPublishedPassword(c.env, password)) return json(400, { error: "password was published, choose another" });
  const hasAge = Object.prototype.hasOwnProperty.call(body.value, "age_years");
  const hasSex = Object.prototype.hasOwnProperty.call(body.value, "sex");
  if (hasAge) {
    const age = Number(body.value.age_years);
    if (!Number.isInteger(age) || age < 0 || age > 130) return json(400, { error: "profile is invalid" });
  }
  if (hasSex && !["", "female", "male", "unspecified"].includes(String(body.value.sex ?? "").trim())) {
    return json(400, { error: "profile is invalid" });
  }
  const saved = await updateManaged(c.env.DB, c.req.param("kind"), Number(c.req.param("id")), email, username, roles, password);
  if (saved.error === "missing") return json(404, { error: "account not found" });
  if (saved.error === "email") return json(400, { error: "email must be a Gmail address" });
  if (saved.error === "username") return json(400, { error: "username must be 1-80 letters, digits, dots, underscores, or hyphens" });
  if (saved.error === "password") return json(400, { error: "password must be at least 6 characters" });
  if (saved.error === "rejected") return json(409, { error: "account update was rejected" });
  if (c.req.param("kind") === "client" && saved.account && (Object.prototype.hasOwnProperty.call(body.value, "age_years") || Object.prototype.hasOwnProperty.call(body.value, "sex"))) {
    const age = Object.prototype.hasOwnProperty.call(body.value, "age_years") ? Number(body.value.age_years) : Number(saved.account.age_years ?? 0);
    const sex = Object.prototype.hasOwnProperty.call(body.value, "sex") ? String(body.value.sex ?? "").trim() : String(saved.account.sex ?? "");
    const profileError = await savePatientProfile(c.env.DB, saved.account.id, age, sex);
    if (profileError) return json(400, { error: "profile is invalid" });
    saved.account.age_years = age;
    saved.account.sex = sex;
  }
  return json(200, { account: saved.account });
});
app.post("/api/v1/admin/users", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const password = typeof body.value.password === "string" ? body.value.password : "";
  const username = typeof body.value.username === "string" ? body.value.username : "";
  const role = typeof body.value.role === "string" ? body.value.role : "";
  if (password.length < 8) {
    return json(400, { error: "password must be at least 8 characters" });
  }
  try {
    await createUser(c.env.DB, username.trim(), password, role);
  } catch {
    return json(400, { error: "could not create user" });
  }
  return json(201, { username, role });
});
app.post("/api/v1/admin/devices", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const deviceID = typeof body.value.device_id === "string" ? body.value.device_id : "";
  const name = typeof body.value.name === "string" ? body.value.name : "";
  try {
    await upsertDevice(c.env.DB, deviceID.trim(), name.trim());
  } catch {
    return json(400, { error: "could not save device" });
  }
  return json(201, { device_id: deviceID, name });
});
app.post("/api/v1/admin/devices/:device_id/tokens", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const token2 = await issueDeviceToken(c.env.DB, c.req.param("device_id"));
  if (!token2) {
    return json(404, { error: "device not found" });
  }
  await auditStatement(c.env.DB, await staffActor(c), "device.token.issue", "device", c.req.param("device_id"), null).run();
  return json(201, { token: token2, note: TOKEN_NOTE });
});
app.delete("/api/v1/admin/devices/:device_id/tokens", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const revoked = await revokeTokens(c.env.DB, await staffActor(c), c.req.param("device_id"));
  if (revoked === null) return json(404, { error: "device not found" });
  return json(200, { revoked });
});
app.post("/api/v1/admin/devices/:device_id/pairing-codes", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const deviceID = c.req.param("device_id");
  try {
    const issued = await issuePairingCode(c.env.DB, deviceID);
    if (!issued) {
      return json(404, { error: "device not found" });
    }
    return json(201, { code: issued.code, device_id: deviceID, expires_at: issued.expires_at, ttl_seconds: 600 });
  } catch (err) {
    return failure(err, "pairing code failed");
  }
});
mountH5(app, { readJSON, guardLogin });
app.notFound(() => text("404 page not found\n", 404));
app.onError((err) => failure(err, "internal error"));
var http_default = app;
var TRANSIENT = /overloaded|database is locked|SQLITE_BUSY|timed? ?out|network connection lost|connection reset|internal error; reference/i;
function failure(err, msg) {
  const detail = err instanceof Error ? err.message : String(err);
  if (TRANSIENT.test(detail)) {
    console.log(JSON.stringify({ level: "warn", msg: "transient storage failure", context: msg, err: detail }));
    return json(503, { error: "server busy" }, { "Retry-After": "1" });
  }
  console.log(JSON.stringify({ level: "error", msg, err: detail }));
  return json(500, { error: msg });
}
__name(failure, "failure");
function json(status, value, extra) {
  return new Response(jsonBody(value), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra }
  });
}
__name(json, "json");
function text(body, status, extra) {
  return new Response(body, {
    status,
    headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", ...extra }
  });
}
__name(text, "text");
function attachment(body, contentType, filename) {
  return new Response(body, {
    status: 200,
    headers: {
      ...CORS,
      "Cache-Control": "no-store",
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${filename}"`
    }
  });
}
__name(attachment, "attachment");
function bearer(request) {
  const value = request.headers.get("Authorization") ?? "";
  const prefix = "Bearer ";
  if (!value.startsWith(prefix)) {
    return "";
  }
  return value.slice(prefix.length).trim();
}
__name(bearer, "bearer");
async function readText(request, max = MAX_BODY) {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > max) {
    return { ok: false };
  }
  const textBody = await request.text();
  if (textBody.length > max) {
    return { ok: false };
  }
  return { ok: true, value: textBody };
}
__name(readText, "readText");
async function readJSON(request, max = MAX_BODY) {
  const textBody = await readText(request, max);
  if (!textBody.ok) {
    return { ok: false };
  }
  if (textBody.value.trim() === "") {
    return { ok: true, value: {} };
  }
  try {
    const parsed = JSON.parse(textBody.value);
    if (parsed === null) {
      return { ok: true, value: {} };
    }
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false };
  }
}
__name(readJSON, "readJSON");
async function userIfAny(c) {
  const token2 = bearer(c.req.raw);
  if (!token2) {
    return null;
  }
  const user = await userByToken(c.env.DB, token2);
  if (user) return { role: user.role };
  const account = await appUserByToken(c.env.DB, token2);
  const roles = account?.roles?.length ? account.roles : account ? [account.role] : [];
  return account && roles.includes("admin") ? { role: "admin" } : null;
}
__name(userIfAny, "userIfAny");
async function requireUser(c) {
  const user = await userIfAny(c);
  if (!user) {
    return json(401, { error: "login required" });
  }
  if (user.role !== "admin" && user.role !== "caregiver") {
    return json(403, { error: "forbidden" });
  }
  return user;
}
__name(requireUser, "requireUser");
async function staffActor(c) {
  const token2 = bearer(c.req.raw);
  const staff = await userByToken(c.env.DB, token2);
  if (staff) return { kind: "console", id: staff.id };
  const account = await appUserByToken(c.env.DB, token2);
  return { kind: "client", id: account?.id ?? 0 };
}
__name(staffActor, "staffActor");
async function registrar(c) {
  const token2 = bearer(c.req.raw);
  if (!token2) return null;
  const staff = await userByToken(c.env.DB, token2);
  if (staff) return staff.role === "admin" || staff.role === "caregiver" ? { kind: "console", id: staff.id, role: staff.role } : null;
  const account = await appUserByToken(c.env.DB, token2);
  return account ? { kind: "client", id: account.id, role: account.role } : null;
}
__name(registrar, "registrar");
function tooMany(retryAfter) {
  return json(429, { error: "too many attempts" }, { "Retry-After": String(retryAfter) });
}
__name(tooMany, "tooMany");
async function guardLogin(c, kind, account, password) {
  const attempt = await startLogin(c.env.DB, kind, account, clientIP(c.req.raw));
  if (attempt.retryAfter > 0) return tooMany(attempt.retryAfter);
  if (await isPublishedPassword(c.env, password)) return json(403, { error: "password must be reset by an administrator" });
  return attempt;
}
__name(guardLogin, "guardLogin");
async function requireAdmin(c) {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  if (user.role !== "admin") {
    return json(403, { error: "admin required" });
  }
  return user;
}
__name(requireAdmin, "requireAdmin");
async function devicePrincipal(c) {
  const token2 = bearer(c.req.raw);
  if (!token2) {
    return json(401, { error: "device token required" });
  }
  const deviceID = await deviceByToken(c.env.DB, token2);
  if (!deviceID) {
    return json(401, { error: "device token rejected" });
  }
  return deviceID;
}
__name(devicePrincipal, "devicePrincipal");
function staleAfter(env) {
  if (!env.STALE_AFTER) {
    return DEFAULT_STALE_MS;
  }
  return parseDuration(env.STALE_AFTER) ?? DEFAULT_STALE_MS;
}
__name(staleAfter, "staleAfter");
function optionalString(value) {
  if (value === void 0 || value === null) {
    return "";
  }
  return typeof value === "string" ? value : null;
}
__name(optionalString, "optionalString");
function parseEvent(raw2) {
  if (!raw2 || typeof raw2 !== "object" || Array.isArray(raw2)) {
    return { ok: false, error: "invalid JSON" };
  }
  const source = raw2;
  const eventID = optionalString(source.event_id);
  const deviceID = optionalString(source.device_id);
  const sessionID = optionalString(source.session_id);
  const sensorAddress = optionalString(source.sensor_address);
  const sensorKind = optionalString(source.sensor_kind);
  const sensorModel = optionalString(source.sensor_model);
  const measurementType = optionalString(source.measurement_type);
  const unit = optionalString(source.unit);
  const clockState = optionalString(source.clock_state);
  const operatingState = optionalString(source.operating_state);
  const schemaVersion = optionalString(source.schema_version);
  if (eventID === null || deviceID === null || sessionID === null || sensorAddress === null || sensorKind === null || sensorModel === null || measurementType === null || unit === null || clockState === null || operatingState === null || schemaVersion === null) {
    return { ok: false, error: "invalid JSON" };
  }
  let monotonic = 0;
  if (source.monotonic_us !== void 0 && source.monotonic_us !== null) {
    if (typeof source.monotonic_us !== "number" || !Number.isInteger(source.monotonic_us)) {
      return { ok: false, error: "invalid JSON" };
    }
    monotonic = source.monotonic_us;
  }
  let wall = null;
  if (source.wall_time_utc !== void 0 && source.wall_time_utc !== null) {
    if (typeof source.wall_time_utc !== "string") {
      return { ok: false, error: "invalid JSON" };
    }
    wall = source.wall_time_utc;
  }
  let values = {};
  if (source.values !== void 0 && source.values !== null) {
    if (typeof source.values !== "object" || Array.isArray(source.values)) {
      return { ok: false, error: "invalid JSON" };
    }
    values = source.values;
  }
  return {
    ok: true,
    event: {
      schema_version: schemaVersion,
      event_id: eventID,
      device_id: deviceID,
      session_id: sessionID,
      sensor_address: sensorAddress,
      sensor_kind: sensorKind,
      sensor_model: sensorModel,
      measurement_type: measurementType,
      unit,
      monotonic_us: monotonic,
      wall_time_utc: wall,
      clock_state: clockState,
      operating_state: operatingState,
      values
    }
  };
}
__name(parseEvent, "parseEvent");
function parseGroundTruth(body) {
  const deviceID = optionalString(body.device_id);
  const matchKey = optionalString(body.match_key);
  const referenceType = optionalString(body.reference_type);
  const referenceValue = optionalString(body.reference_value);
  const observer = optionalString(body.observer);
  const notes = optionalString(body.notes);
  if (deviceID === null || matchKey === null || referenceType === null || referenceValue === null || observer === null || notes === null) {
    return { ok: false, status: 400, error: "invalid JSON" };
  }
  let observed = formatRFC3339(/* @__PURE__ */ new Date());
  if (body.observed_at !== void 0 && body.observed_at !== null && body.observed_at !== "") {
    if (typeof body.observed_at !== "string") {
      return { ok: false, status: 400, error: "invalid JSON" };
    }
    if (body.observed_at !== "0001-01-01T00:00:00Z") {
      const parsed = parseRFC3339(body.observed_at);
      if (!parsed) {
        return { ok: false, status: 400, error: "invalid JSON" };
      }
      observed = formatRFC3339(parsed);
    }
  }
  if (deviceID === "" || matchKey === "" || referenceType === "" || observer === "") {
    return { ok: false, status: 400, error: "device_id, match_key, reference_type, and observer are required" };
  }
  return {
    ok: true,
    row: {
      device_id: deviceID,
      match_key: matchKey,
      reference_type: referenceType,
      reference_value: referenceValue,
      observed_at: observed,
      observer,
      notes
    }
  };
}
__name(parseGroundTruth, "parseGroundTruth");
function parseCSV(text2) {
  const rows = [];
  let row = [];
  let field2 = "";
  let quoted = false;
  for (let i = 0; i < text2.length; i++) {
    const ch = text2[i];
    if (quoted) {
      if (ch === '"') {
        if (text2[i + 1] === '"') {
          field2 += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field2 += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(field2);
      field2 = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text2[i + 1] === "\n") {
        i++;
      }
      row.push(field2);
      rows.push(row);
      row = [];
      field2 = "";
      continue;
    }
    field2 += ch;
  }
  if (quoted) {
    return null;
  }
  if (field2.length > 0 || row.length > 0) {
    row.push(field2);
    rows.push(row);
  }
  return rows;
}
__name(parseCSV, "parseCSV");
function storedEventJSON(row) {
  return new Ordered(storedEventFields(row, JSON.parse(row.canonical_json)));
}
__name(storedEventJSON, "storedEventJSON");
function assessedEventJSON(row, ageYears) {
  const event = JSON.parse(row.canonical_json);
  const fields = storedEventFields(row, event);
  fields.push(["out_of_date", outOfDate(event.wall_time_utc ?? row.server_received_at)]);
  const assessment = evaluate(event.measurement_type, event.unit, event.values, ageYears, event.sensor_kind);
  if (assessment) fields.push(["assessment", new Ordered(Object.entries(assessment))]);
  return new Ordered(fields);
}
__name(assessedEventJSON, "assessedEventJSON");
function storedEventFields(row, event) {
  const fields = [
    ["event", eventStruct(event)],
    ["payload_hash", row.payload_hash],
    ["canonical_json", row.canonical_json],
    ["server_received_at", row.server_received_at]
  ];
  if (row.owner_username) fields.push(["owner_username", row.owner_username]);
  if (row.owner_name) fields.push(["owner_name", row.owner_name]);
  return fields;
}
__name(storedEventFields, "storedEventFields");
function eventStruct(event) {
  return new Ordered([
    ["schema_version", event.schema_version],
    ["event_id", event.event_id],
    ["device_id", event.device_id],
    ["session_id", event.session_id],
    ["sensor_address", event.sensor_address],
    ["sensor_kind", event.sensor_kind],
    ["sensor_model", event.sensor_model],
    ["measurement_type", event.measurement_type],
    ["unit", event.unit],
    ["monotonic_us", event.monotonic_us],
    ["wall_time_utc", event.wall_time_utc],
    ["clock_state", event.clock_state],
    ["operating_state", event.operating_state],
    ["values", event.values]
  ]);
}
__name(eventStruct, "eventStruct");
function rateJSON(rate) {
  const entries = [
    ["status", rate.status],
    ["value", rate.value],
    ["numerator", rate.numerator],
    ["denominator", rate.denominator]
  ];
  if (rate.reason) {
    entries.push(["reason", rate.reason]);
  }
  return new Ordered(entries);
}
__name(rateJSON, "rateJSON");
function rq1JSON(report) {
  return new Ordered([
    ["note", report.note],
    ["device_journal", report.device_journal],
    ["observer", report.observer],
    ["ack_rate", rateJSON(report.ack_rate)],
    ["miss_rate", rateJSON(report.miss_rate)],
    ["delivery_rate", rateJSON(report.delivery_rate)]
  ]);
}
__name(rq1JSON, "rq1JSON");
function rq2JSON(report) {
  return new Ordered([
    ["note", report.note],
    ["confusion", report.confusion],
    ["unmatched_ground_truth", report.unmatched_ground_truth],
    ["recall", rateJSON(report.recall)],
    ["specificity", rateJSON(report.specificity)]
  ]);
}
__name(rq2JSON, "rq2JSON");
function rq3JSON(report) {
  return new Ordered([
    ["note", report.note],
    ["stored_events", report.stored_events],
    ["duplicate_acks", report.duplicate_acks],
    ["conflicts", report.conflicts],
    ["duplicate_attempt_rate", rateJSON(report.duplicate_attempt_rate)],
    ["pending_on_server", report.pending_on_server]
  ]);
}
__name(rq3JSON, "rq3JSON");
function susJSON(item) {
  const entries = [
    ["device_id", item.device_id],
    ["match_key", item.match_key],
    ["score", item.score],
    ["status", item.status]
  ];
  if (item.reason) {
    entries.push(["reason", item.reason]);
  }
  return new Ordered(entries);
}
__name(susJSON, "susJSON");
function rq4JSON(report) {
  return new Ordered([
    ["note", report.note],
    ["task_dispositions", report.task_dispositions],
    ["sus", report.sus.map(susJSON)]
  ]);
}
__name(rq4JSON, "rq4JSON");
async function reports(db) {
  const found = await evidence(db);
  const tally = await counts(db);
  return {
    rq1: summarizeRQ1(found.events, found.ledger),
    rq2: summarizeRQ2(found.events, found.ledger),
    rq3: summarizeRQ3(tally.stored, tally.duplicates, tally.conflicts),
    rq4: summarizeRQ4(found.events)
  };
}
__name(reports, "reports");
var reportFlight = null;
function loadReports(db) {
  if (!reportFlight) {
    reportFlight = reports(db).finally(() => {
      reportFlight = null;
    });
  }
  return reportFlight;
}
__name(loadReports, "loadReports");
function googleCallbackPage(message, link, spent = "") {
  const nonce = randomToken();
  const href = link ? `<p><a href="${link.replaceAll("&", "&amp;")}">Open the app</a></p><script nonce="${nonce}">location.replace(${JSON.stringify(link)})<\/script>` : "";
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff"
  });
  if (spent) headers.append("Set-Cookie", spent);
  return new Response(`<!DOCTYPE html><html lang="en"><meta name="viewport" content="width=device-width"><title>healthApp</title><body><p>${message}</p>${href}</body></html>`, { headers });
}
__name(googleCallbackPage, "googleCallbackPage");

// src/index.ts
var index_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/download/healthApp.apk") {
      return androidPackage(env);
    }
    if (isH5Page(request.method, url.pathname)) return h5Page(request, env);
    if (request.method !== "OPTIONS") {
      try {
        await ensureSchema(env.DB, demoPassword(env));
      } catch (err) {
        if (isReadLimit(err)) {
          console.log(JSON.stringify({ level: "warn", msg: "d1 read limit", err: String(err) }));
          if (request.method === "GET" && url.pathname === "/") return http_default.fetch(request, env, ctx);
          return new Response(JSON.stringify({ error: "d1 read limit" }), {
            status: 503,
            headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": "60" }
          });
        }
        console.log(JSON.stringify({ level: "error", msg: "schema guard failed", err: String(err) }));
        return new Response(JSON.stringify({ error: "schema unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": "1" }
        });
      }
    }
    return http_default.fetch(request, env, ctx);
  }
};
async function androidPackage(env) {
  const missing = new Response(JSON.stringify({ error: "download unavailable" }), {
    status: 404,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
  if (!env.ASSETS) return missing;
  const asset = await env.ASSETS.fetch(new Request("https://assets.local/download/healthApp.apk"));
  if (asset.status === 404) return missing;
  const headers = new Headers(asset.headers);
  headers.set("Content-Type", "application/vnd.android.package-archive");
  headers.set("Content-Disposition", 'attachment; filename="healthApp.apk"');
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(asset.body, { status: asset.status, headers });
}
__name(androidPackage, "androidPackage");
export {
  index_default as default
};
//# sourceMappingURL=index.js.map
