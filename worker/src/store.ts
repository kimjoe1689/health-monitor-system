import { hashPassword, randomPairingCode, randomToken, sha256Hex, verifyPassword } from "./crypto";
import { encode, Ordered } from "./json";
import type { EventView, LedgerRow } from "./metrics";
import type { MeasureEvent } from "./schema";
import { nowNano, parseGoTime } from "./time";

export interface UserRow {
  id: number;
  username: string;
  role: string;
}

export interface IngestOutcome {
  result: "stored" | "duplicate" | "conflict";
  payload_hash: string;
  server_received_at: string;
}

export interface StoredRow {
  canonical_json: string;
  payload_hash: string;
  server_received_at: string;
  owner_user_id?: number | null;
  owner_username?: string;
  owner_name?: string;
}

export interface DeviceStatus {
  device_id: string;
  name: string;
  last_received_at: string | null;
  stale: boolean;
  operating_state: string;
  sensor_address: string;
  sensor_kind: string;
  sensor_model: string;
  open_conflicts: number;
  duplicate_acks: number;
  event_count: number;
}

export interface ConflictRow {
  device_id: string;
  event_id: string;
  stored_hash: string;
  presented_hash: string;
  at: string;
}

export interface SeriesPoint {
  at: string;
  value: number;
  label: string;
}

export interface GroundTruth {
  id: number;
  device_id: string;
  match_key: string;
  reference_type: string;
  reference_value: string;
  observed_at: string;
  observer: string;
  notes: string;
}

function num(value: unknown): number {
  return typeof value === "number" ? value : Number(value ?? 0);
}

export async function ping(db: D1Database): Promise<void> {
  await db.prepare("SELECT 1 AS ok").first();
}

export async function countUsers(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(1) AS n FROM users").first<{ n: number }>();
  return num(row?.n);
}

export async function ensureAdmin(env: { DB: D1Database; BOOTSTRAP_ADMIN_USER?: string; BOOTSTRAP_ADMIN_PASSWORD?: string }): Promise<void> {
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

export async function createUser(db: D1Database, username: string, password: string, role: string): Promise<void> {
  if (role !== "admin" && role !== "caregiver") {
    throw new Error("invalid role");
  }
  const passwordHash = await hashPassword(password);
  await db
    .prepare("INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, ?)")
    .bind(username, passwordHash, role, nowNano())
    .run();
  const created = await db.prepare("SELECT id FROM users WHERE username = ?").bind(username).first<{ id: number }>();
  if (created) {
    await db.prepare("INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('console', ?, ?)").bind(created.id, role).run();
  }
}

export async function login(
  db: D1Database,
  username: string,
  password: string,
  ttlMs: number,
): Promise<{ token: string; user: UserRow } | null> {
  const row = await db
    .prepare("SELECT id, username, role, password_hash, COALESCE(status, 'active') AS status FROM users WHERE username = ?")
    .bind(username)
    .first<{ id: number; username: string; role: string; password_hash: string; status: string }>();
  if (!row || row.status !== "active" || !(await verifyPassword(password, row.password_hash))) {
    return null;
  }
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db
    .prepare("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(tokenHash, row.id, expires)
    .run();
  return { token, user: { id: row.id, username: row.username, role: row.role } };
}

export async function userByToken(db: D1Database, token: string): Promise<UserRow | null> {
  const row = await db
    .prepare(
      `SELECT u.id AS id, u.username AS username, u.role AS role, s.expires_at AS expires_at, COALESCE(u.status, 'active') AS status
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .bind(await sha256Hex(token))
    .first<{ id: number; username: string; role: string; expires_at: string; status: string }>();
  if (!row || row.status !== "active") {
    return null;
  }
  const exp = parseGoTime(row.expires_at);
  if (!exp || Date.now() > exp.getTime()) {
    return null;
  }
  const roles = await db.prepare("SELECT role FROM account_roles WHERE account_kind = 'console' AND account_id = ?").bind(row.id).all<{ role: string }>();
  const names = roles.results.map((item) => item.role);
  const role = ["admin", "caregiver", "doctor", "patient"].find((item) => names.includes(item)) ?? row.role;
  return { id: row.id, username: row.username, role };
}

export async function upsertDevice(db: D1Database, id: string, name: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO devices(device_id, name, created_at) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET name = excluded.name`,
    )
    .bind(id, name, nowNano())
    .run();
}

export async function issueDeviceToken(db: D1Database, deviceID: string): Promise<string | null> {
  const token = randomToken();
  const inserted = await db
    .prepare(
      `INSERT INTO device_tokens(token_hash, device_id, created_at)
       SELECT ?1, device_id, ?2 FROM devices WHERE device_id = ?3`,
    )
    .bind(await sha256Hex(token), nowNano(), deviceID)
    .run();
  return num(inserted.meta?.changes) === 1 ? token : null;
}

export async function deviceByToken(db: D1Database, token: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT device_id, revoked_at FROM device_tokens WHERE token_hash = ?")
    .bind(await sha256Hex(token))
    .first<{ device_id: string; revoked_at: string | null }>();
  if (!row || row.revoked_at) {
    return null;
  }
  return row.device_id;
}

export async function issuePairingCode(db: D1Database, deviceID: string): Promise<{ code: string; expires_at: string } | null> {
  const created = nowNano();
  const expires = nowNano(new Date(Date.now() + 10 * 60 * 1000));
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomPairingCode();
    const inserted = await db
      .prepare(
        `INSERT INTO pairing_codes(code, device_id, expires_at, created_at)
         SELECT ?1, device_id, ?2, ?3 FROM devices WHERE device_id = ?4
         ON CONFLICT(code) DO NOTHING`,
      )
      .bind(code, expires, created, deviceID)
      .run();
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

// Marking the code used and inserting the token run in one batch. The insert
// only fires when this request's UPDATE changed the row, so concurrent
// redeems of one code cannot both get a token.
export async function redeemPairingCode(db: D1Database, code: string): Promise<{ token: string; device_id: string } | null> {
  const row = await db
    .prepare("SELECT device_id, expires_at, used_at FROM pairing_codes WHERE code = ?")
    .bind(code)
    .first<{ device_id: string; expires_at: string; used_at: string | null }>();
  if (!row || row.used_at) {
    return null;
  }
  const exp = parseGoTime(row.expires_at);
  if (!exp || Date.now() > exp.getTime()) {
    return null;
  }
  const token = randomToken();
  const usedAt = nowNano();
  const [, inserted] = await db.batch([
    db.prepare("UPDATE pairing_codes SET used_at = ?1 WHERE code = ?2 AND used_at IS NULL").bind(usedAt, code),
    db
      .prepare(
        `INSERT INTO device_tokens(token_hash, device_id, created_at)
         SELECT ?1, device_id, ?2 FROM pairing_codes WHERE code = ?3 AND changes() = 1`,
      )
      .bind(await sha256Hex(token), usedAt, code),
  ]);
  if (num(inserted.meta?.changes) !== 1) {
    return null;
  }
  return { token, device_id: row.device_id };
}

// One atomic batch: insert-if-absent, then log 'stored' when the insert
// changed a row, otherwise log duplicate/conflict against the kept receipt.
// Concurrent submissions of one event_id therefore never fail or double-store.
export async function ingest(db: D1Database, event: MeasureEvent, hash: string, canonical: string): Promise<IngestOutcome> {
  const received = nowNano();
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO events(device_id, event_id, payload_hash, canonical_json, server_received_at,
          measurement_type, unit, sensor_address, sensor_kind, sensor_model, monotonic_us,
          wall_time_utc, clock_state, operating_state, values_json, owner_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT owner_user_id FROM devices WHERE device_id = ?))
         ON CONFLICT(device_id, event_id) DO NOTHING`,
      )
      .bind(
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
        event.device_id,
      ),
    db
      .prepare(
        `INSERT INTO ingest_log(device_id, event_id, result, presented_hash, stored_hash, at)
         SELECT ?1, ?2, 'stored', ?3, ?3, ?4 WHERE changes() = 1`,
      )
      .bind(event.device_id, event.event_id, hash, received),
    db
      .prepare(
        `INSERT INTO ingest_log(device_id, event_id, result, presented_hash, stored_hash, at)
         SELECT device_id, event_id, CASE WHEN payload_hash = ?3 THEN 'duplicate' ELSE 'conflict' END, ?3, payload_hash, ?4
         FROM events WHERE device_id = ?1 AND event_id = ?2 AND changes() = 0`,
      )
      .bind(event.device_id, event.event_id, hash, received),
    db
      .prepare("SELECT payload_hash, server_received_at FROM events WHERE device_id = ? AND event_id = ?")
      .bind(event.device_id, event.event_id),
  ]);
  const kept = (results[3].results as Array<{ payload_hash: string; server_received_at: string }>)[0];
  if (!kept) {
    throw new Error("ingest: event missing after insert");
  }
  if (num(results[0].meta?.changes) === 1) {
    return { result: "stored", payload_hash: hash, server_received_at: kept.server_received_at };
  }
  return {
    result: kept.payload_hash === hash ? "duplicate" : "conflict",
    payload_hash: kept.payload_hash,
    server_received_at: kept.server_received_at,
  };
}

export async function getEvent(db: D1Database, deviceID: string, eventID: string): Promise<StoredRow | null> {
  return db
    .prepare("SELECT canonical_json, payload_hash, server_received_at FROM events WHERE device_id = ? AND event_id = ?")
    .bind(deviceID, eventID)
    .first<StoredRow>();
}

export async function listEvents(db: D1Database, limit: number, owner = ""): Promise<StoredRow[]> {
  const capped = limit <= 0 || limit > 500 ? 100 : limit;
  const name = owner.trim().toLowerCase();
  // Limit before joining so an empty owner filter reads the newest rows, not the whole table.
  const rows = name
    ? await db
        .prepare(
          `SELECT e.canonical_json, e.payload_hash, e.server_received_at, e.owner_user_id,
                  u.username AS owner_username, COALESCE(u.display_name, '') AS owner_name
           FROM app_users u
           CROSS JOIN events e ON e.owner_user_id = u.id
           WHERE lower(u.username) = ?
           ORDER BY e.server_received_at DESC, e.event_id DESC
           LIMIT ?`,
        )
        .bind(name, capped)
        .all<StoredRow>()
    : await db
        .prepare(
          `SELECT e.canonical_json, e.payload_hash, e.server_received_at, e.owner_user_id,
                  COALESCE(u.username, '') AS owner_username, COALESCE(u.display_name, '') AS owner_name
           FROM (
             SELECT canonical_json, payload_hash, server_received_at, owner_user_id, event_id
             FROM events
             ORDER BY server_received_at DESC, event_id DESC
             LIMIT ?
           ) e
           LEFT JOIN app_users u ON u.id = e.owner_user_id
           ORDER BY e.server_received_at DESC, e.event_id DESC`,
        )
        .bind(capped)
        .all<StoredRow>();
  return rows.results;
}

/** Ages of the people in these rows, one row read for each person. Unknown ages are left out. */
export async function ownerAges(db: D1Database, rows: StoredRow[]): Promise<Map<number, number>> {
  const ids = [...new Set(rows.flatMap((row) => (row.owner_user_id ? [row.owner_user_id] : [])))];
  if (ids.length === 0) return new Map();
  const found = await db
    .prepare(`SELECT app_user_id, age_years FROM patient_profiles WHERE app_user_id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ app_user_id: number; age_years: number }>();
  return new Map(found.results.map((row) => [row.app_user_id, num(row.age_years)]));
}

export async function listAllEvents(db: D1Database): Promise<StoredRow[]> {
  const rows = await db
    .prepare(
      `SELECT canonical_json, payload_hash, server_received_at
       FROM events ORDER BY server_received_at ASC, event_id ASC`,
    )
    .all<StoredRow>();
  return rows.results;
}

const counted = new WeakMap<D1Database, { upTo: number; byDevice: Map<string, number> }>();

/** Readings are only ever added, so each call counts the rows that came after the last one. */
async function eventCounts(db: D1Database): Promise<Map<string, number>> {
  const newest = num((await db.prepare("SELECT MAX(rowid) AS n FROM events").first<{ n: number | null }>())?.n ?? 0);
  const known = counted.get(db);
  const from = known && known.upTo <= newest ? known : { upTo: 0, byDevice: new Map<string, number>() };
  if (from.upTo === newest) return from.byDevice;
  const added = await db
    .prepare("SELECT device_id, COUNT(1) AS n FROM events WHERE rowid > ? AND rowid <= ? GROUP BY +device_id")
    .bind(from.upTo, newest)
    .all<{ device_id: string; n: number }>();
  const byDevice = new Map(from.byDevice);
  for (const row of added.results) byDevice.set(row.device_id, (byDevice.get(row.device_id) ?? 0) + num(row.n));
  counted.set(db, { upTo: newest, byDevice });
  return byDevice;
}

export async function deviceStatuses(db: D1Database, staleMs: number): Promise<DeviceStatus[]> {
  const devices = await db.prepare("SELECT device_id, name FROM devices ORDER BY device_id").all<{ device_id: string; name: string }>();
  // D1 bills every row read. The indexes find the newest reading of each device and its log counts directly.
  const latest = await db
    .prepare(
      `SELECT e.device_id, e.server_received_at, e.operating_state, e.sensor_address, e.sensor_kind, e.sensor_model
       FROM devices d JOIN events e ON e.rowid = (
         SELECT rowid FROM events WHERE device_id = d.device_id ORDER BY server_received_at DESC, event_id DESC LIMIT 1
       )`,
    )
    .all<{
      device_id: string;
      server_received_at: string;
      operating_state: string;
      sensor_address: string;
      sensor_kind: string;
      sensor_model: string;
    }>();
  const logs = await db
    .prepare(
      `SELECT l.device_id, l.result, COUNT(1) AS n
       FROM devices d JOIN ingest_log l ON l.device_id = d.device_id AND l.result IN ('conflict', 'duplicate')
       GROUP BY l.device_id, l.result`,
    )
    .all<{ device_id: string; result: string; n: number }>();
  const stored = await eventCounts(db);
  const byDevice = new Map(latest.results.map((row) => [row.device_id, row]));
  const conflicts = new Map<string, number>();
  const duplicates = new Map<string, number>();
  for (const row of logs.results) {
    const bucket = row.result === "conflict" ? conflicts : duplicates;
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
      open_conflicts: conflicts.get(device.device_id) ?? 0,
      duplicate_acks: duplicates.get(device.device_id) ?? 0,
      event_count: stored.get(device.device_id) ?? 0,
    };
  });
}

export function deviceStatusJSON(status: DeviceStatus): Ordered {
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
    ["event_count", status.event_count],
  ]);
}

export async function conflicts(db: D1Database, limit: number): Promise<ConflictRow[]> {
  const capped = limit <= 0 ? 100 : limit;
  const rows = await db
    .prepare(
      `SELECT device_id, event_id, stored_hash, presented_hash, at
       FROM ingest_log WHERE result = 'conflict' ORDER BY id DESC LIMIT ?`,
    )
    .bind(capped)
    .all<ConflictRow>();
  return rows.results;
}

export function conflictJSON(row: ConflictRow): Ordered {
  return new Ordered([
    ["device_id", row.device_id],
    ["event_id", row.event_id],
    ["stored_hash", row.stored_hash],
    ["presented_hash", row.presented_hash],
    ["at", row.at],
  ]);
}

function seriesValue(kind: string, values: Record<string, unknown>): { value: number; label: string } {
  const asFloat = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  switch (kind) {
    case "blood_pressure":
      return { value: asFloat(values.systolic), label: "systolic" };
    case "heart_rate":
      return { value: asFloat(values.bpm), label: "bpm" };
    case "spo2":
      return { value: asFloat(values.spo2), label: "spo2" };
    case "temperature":
      return { value: asFloat(values.celsius), label: "celsius" };
    case "steps":
      return { value: asFloat(values.steps), label: "steps" };
    case "stress":
      return { value: asFloat(values.stress), label: "stress" };
    case "hrv":
      return { value: asFloat(values.hrv_ms), label: "hrv_ms" };
    default:
      return { value: 0, label: "" };
  }
}

export async function series(db: D1Database, deviceID: string, measurementType: string, limit: number): Promise<SeriesPoint[]> {
  const capped = limit <= 0 || limit > 500 ? 100 : limit;
  const query = deviceID
    ? `SELECT server_received_at, values_json, measurement_type FROM events WHERE measurement_type = ? AND device_id = ? ORDER BY server_received_at DESC LIMIT ?`
    : `SELECT server_received_at, values_json, measurement_type FROM events WHERE measurement_type = ? ORDER BY server_received_at DESC LIMIT ?`;
  const stmt = deviceID
    ? db.prepare(query).bind(measurementType, deviceID, capped)
    : db.prepare(query).bind(measurementType, capped);
  const rows = await stmt.all<{ server_received_at: string; values_json: string; measurement_type: string }>();
  return rows.results.map((row) => {
    let payload: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.values_json) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = {};
    }
    const point = seriesValue(row.measurement_type, payload);
    return { at: row.server_received_at, value: point.value, label: point.label };
  });
}

export function seriesJSON(point: SeriesPoint): Ordered {
  return new Ordered([
    ["at", point.at],
    ["value", point.value],
    ["label", point.label],
  ]);
}

export async function counts(db: D1Database): Promise<{ stored: number; duplicates: number; conflicts: number }> {
  const stored = num((await db.prepare("SELECT COUNT(1) AS n FROM events").first<{ n: number }>())?.n);
  const duplicates = num(
    (await db.prepare("SELECT COUNT(1) AS n FROM ingest_log WHERE result = 'duplicate'").first<{ n: number }>())?.n,
  );
  const conflictCount = num(
    (await db.prepare("SELECT COUNT(1) AS n FROM ingest_log WHERE result = 'conflict'").first<{ n: number }>())?.n,
  );
  return { stored, duplicates, conflicts: conflictCount };
}

export async function addGroundTruth(
  db: D1Database,
  row: Omit<GroundTruth, "id"> & { observed_at: string },
): Promise<void> {
  await addGroundTruthRows(db, [row]);
}

// All rows commit together or not at all.
export async function addGroundTruthRows(
  db: D1Database,
  rows: Array<Omit<GroundTruth, "id"> & { observed_at: string }>,
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const at = nowNano();
  await db.batch(
    rows.map((row) =>
      db
        .prepare(
          `INSERT INTO ground_truth(device_id, match_key, reference_type, reference_value, observed_at, observer, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(row.device_id, row.match_key, row.reference_type, row.reference_value, row.observed_at, row.observer, row.notes, at),
    ),
  );
}

export async function ready(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT COUNT(1) AS n FROM sqlite_master
       WHERE type = 'table' AND name IN ('events', 'ingest_log', 'device_tokens', 'pairing_codes', 'app_users', 'doctor_profiles', 'patient_doctor_links', 'prescriptions', 'system_settings', 'patient_caregiver_links', 'prescription_intakes', 'device_owners', 'account_roles')`,
    )
    .first<{ n: number }>();
  return num(row?.n) === 13;
}

export async function listGroundTruth(db: D1Database): Promise<GroundTruth[]> {
  const rows = await db
    .prepare(
      `SELECT id, device_id, match_key, reference_type, reference_value, observed_at, observer, notes
       FROM ground_truth ORDER BY id`,
    )
    .all<GroundTruth>();
  return rows.results;
}

export function groundTruthJSON(row: GroundTruth): Ordered {
  return new Ordered([
    ["id", row.id],
    ["device_id", row.device_id],
    ["match_key", row.match_key],
    ["reference_type", row.reference_type],
    ["reference_value", row.reference_value],
    ["observed_at", row.observed_at],
    ["observer", row.observer],
    ["notes", row.notes],
  ]);
}

export async function evidence(db: D1Database): Promise<{ events: EventView[]; ledger: LedgerRow[] }> {
  const rows = await db
    .prepare("SELECT device_id, measurement_type, monotonic_us, values_json FROM events ORDER BY rowid")
    .all<{ device_id: string; measurement_type: string; monotonic_us: number; values_json: string }>();
  const events: EventView[] = rows.results.map((row) => {
    let values: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.values_json) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        values = parsed as Record<string, unknown>;
      }
    } catch {
      values = {};
    }
    return {
      device_id: row.device_id,
      measurement_type: row.measurement_type,
      monotonic_us: num(row.monotonic_us),
      values,
    };
  });
  const ledgerRows = await listGroundTruth(db);
  const ledger = ledgerRows.map((row) => ({
    device_id: row.device_id,
    match_key: row.match_key,
    reference_type: row.reference_type,
    reference_value: row.reference_value,
  }));
  return { events, ledger };
}
