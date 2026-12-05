import { appUserByEmail, publicUser, type AppUser } from "./accounts";
import { nowNano } from "./time";

export type GoogleSettings = {
  google_login_enabled: boolean;
  google_web_client_id: string;
  google_android_client_id: string;
  google_ios_client_id: string;
  google_redirect_uri: string;
  has_client_secret: boolean;
  client_secret_mask: string;
};

const KEYS = [
  "google_login_enabled",
  "google_web_client_id",
  "google_android_client_id",
  "google_ios_client_id",
  "google_redirect_uri",
  "google_client_secret",
] as const;

function maskSecret(secret: string): string {
  if (!secret) return "";
  if (secret.length <= 4) return "****";
  return `••••${secret.slice(-4)}`;
}

export async function readGoogle(db: D1Database): Promise<GoogleSettings & { secret: string }> {
  const rows = await db.prepare("SELECT key, value FROM system_settings").all<{ key: string; value: string }>();
  const values: Record<string, string> = {};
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
    secret,
  };
}

export function publicGoogle(settings: GoogleSettings): GoogleSettings {
  return {
    google_login_enabled: settings.google_login_enabled,
    google_web_client_id: settings.google_web_client_id,
    google_android_client_id: settings.google_android_client_id,
    google_ios_client_id: settings.google_ios_client_id,
    google_redirect_uri: settings.google_redirect_uri,
    has_client_secret: settings.has_client_secret,
    client_secret_mask: settings.client_secret_mask,
  };
}

export async function saveGoogle(
  db: D1Database,
  next: GoogleSettings & { secret?: string },
  keepSecret: boolean,
): Promise<GoogleSettings> {
  const current = await readGoogle(db);
  const secret = keepSecret ? current.secret : (next.secret ?? "");
  const pairs: Record<string, string> = {
    google_login_enabled: next.google_login_enabled ? "true" : "false",
    google_web_client_id: next.google_web_client_id.trim(),
    google_android_client_id: next.google_android_client_id.trim(),
    google_ios_client_id: next.google_ios_client_id.trim(),
    google_redirect_uri: next.google_redirect_uri.trim(),
    google_client_secret: secret,
  };
  const now = nowNano();
  for (const key of KEYS) {
    await db
      .prepare(`INSERT INTO system_settings(key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(key, pairs[key], now)
      .run();
  }
  const saved = await readGoogle(db);
  return publicGoogle(saved);
}

export async function bindDevice(db: D1Database, patientID: number, deviceID: string): Promise<"missing" | "ok"> {
  const device = await db.prepare("SELECT COUNT(1) AS n FROM devices WHERE device_id = ?").bind(deviceID).first<{ n: number }>();
  if (!device || Number(device.n) === 0) return "missing";
  const now = nowNano();
  await db.prepare("UPDATE devices SET owner_user_id = ? WHERE device_id = ?").bind(patientID, deviceID).run();
  await db.prepare("UPDATE events SET owner_user_id = ? WHERE device_id = ?").bind(patientID, deviceID).run();
  await db
    .prepare(`INSERT INTO device_owners(device_id, patient_user_id, created_at) VALUES (?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET patient_user_id = excluded.patient_user_id`)
    .bind(deviceID, patientID, now)
    .run();
  return "ok";
}

const USER_COLS = "id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at";

async function users(db: D1Database, sql: string, id: number): Promise<AppUser[]> {
  const rows = await db.prepare(sql).bind(id).all<Omit<AppUser, "device_count">>();
  return rows.results.map((row) => publicUser({ ...row, device_count: 0 }));
}

export async function linkCaregiver(db: D1Database, patientID: number, email: string): Promise<AppUser | null> {
  const care = await appUserByEmail(db, email);
  if (!care || care.role !== "caregiver") return null;
  const now = nowNano();
  await db
    .prepare(`INSERT INTO patient_caregiver_links(patient_user_id, caregiver_user_id, status, created_at, updated_at)
      VALUES (?, ?, 'active', ?, ?)
      ON CONFLICT(patient_user_id, caregiver_user_id) DO UPDATE SET status = 'active', updated_at = excluded.updated_at`)
    .bind(patientID, care.id, now, now)
    .run();
  return publicUser(care);
}

export async function unlinkCaregiver(db: D1Database, patientID: number, caregiverID: number): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM patient_caregiver_links WHERE patient_user_id = ? AND caregiver_user_id = ?")
    .bind(patientID, caregiverID)
    .run();
  return Number(result.meta.changes ?? 0) > 0;
}

export function patientCaregivers(db: D1Database, patientID: number): Promise<AppUser[]> {
  return users(
    db,
    `SELECT ${USER_COLS} FROM app_users WHERE id IN (
      SELECT caregiver_user_id FROM patient_caregiver_links WHERE patient_user_id = ? AND status = 'active') ORDER BY id`,
    patientID,
  );
}

export function caregiverPatients(db: D1Database, caregiverID: number): Promise<AppUser[]> {
  return users(
    db,
    `SELECT ${USER_COLS} FROM app_users WHERE id IN (
      SELECT patient_user_id FROM patient_caregiver_links WHERE caregiver_user_id = ? AND status = 'active') ORDER BY id`,
    caregiverID,
  );
}

export async function caregiverLinked(db: D1Database, caregiverID: number, patientID: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT COUNT(1) AS n FROM patient_caregiver_links WHERE caregiver_user_id = ? AND patient_user_id = ? AND status = 'active'")
    .bind(caregiverID, patientID)
    .first<{ n: number }>();
  return Number(row?.n ?? 0) > 0;
}

export async function doctorCanSee(db: D1Database, doctorID: number, patientID: number): Promise<"ok" | "forbidden"> {
  const status = await db.prepare("SELECT verification_status FROM doctor_profiles WHERE user_id = ?").bind(doctorID).first<{ verification_status: string }>();
  if (!status || status.verification_status !== "approved") return "forbidden";
  const link = await db
    .prepare("SELECT COUNT(1) AS n FROM patient_doctor_links WHERE doctor_user_id = ? AND patient_user_id = ? AND status = 'active'")
    .bind(doctorID, patientID)
    .first<{ n: number }>();
  return Number(link?.n ?? 0) > 0 ? "ok" : "forbidden";
}

function numberValue(values: Record<string, unknown>, key: string): number | null {
  const value = values[key];
  return typeof value === "number" ? value : null;
}

function outOfRange(kind: string, values: Record<string, unknown>): boolean {
  if (kind === "heart_rate") {
    const bpm = numberValue(values, "bpm");
    return bpm !== null && (bpm < 50 || bpm > 100);
  }
  if (kind === "blood_pressure") {
    const sys = numberValue(values, "systolic");
    const dia = numberValue(values, "diastolic");
    return (sys !== null && (sys < 90 || sys > 140)) || (dia !== null && (dia < 60 || dia > 90));
  }
  if (kind === "spo2") {
    const spo2 = numberValue(values, "spo2");
    return spo2 !== null && spo2 < 95;
  }
  if (kind === "temperature") {
    const celsius = numberValue(values, "celsius");
    return celsius !== null && (celsius < 36 || celsius > 37.5);
  }
  return false;
}

export async function patientMetrics(db: D1Database, patientID: number, kind: string, from: string, to: string, limit: number): Promise<Record<string, unknown>[]> {
  const cap = limit > 0 && limit <= 200 ? limit : 50;
  const rows = await db
    .prepare(`SELECT e.device_id, e.event_id, e.measurement_type, e.values_json, e.server_received_at
      FROM events e JOIN device_owners o ON o.device_id = e.device_id
      WHERE o.patient_user_id = ?
        AND (? = '' OR e.measurement_type = ?)
        AND (? = '' OR e.server_received_at >= ?)
        AND (? = '' OR e.server_received_at <= ?)
      ORDER BY e.server_received_at DESC LIMIT ?`)
    .bind(patientID, kind, kind, from, from, to, to, cap)
    .all<{ device_id: string; event_id: string; measurement_type: string; values_json: string; server_received_at: string }>();
  return rows.results.map((row) => {
    let values: Record<string, unknown> = {};
    try {
      values = JSON.parse(row.values_json) as Record<string, unknown>;
    } catch {
      values = {};
    }
    return {
      device_id: row.device_id,
      event_id: row.event_id,
      measurement_type: row.measurement_type,
      server_received_at: row.server_received_at,
      values,
      out_of_range: outOfRange(row.measurement_type, values),
    };
  });
}

export type Intake = {
  id: number;
  prescription_id: number;
  patient_user_id: number;
  scheduled_time: string;
  taken_at: string | null;
  confirmed_by_user_id: number | null;
  confirmed_by_role: string;
  status: string;
  note: string;
};

export async function recordIntake(
  db: D1Database,
  prescriptionID: number,
  actorID: number,
  role: string,
  scheduled: string,
  status: string,
  note: string,
): Promise<{ error?: "missing" | "forbidden" | "status"; intake?: Intake }> {
  if (status !== "taken" && status !== "skipped" && status !== "missed") return { error: "status" };
  const rx = await db.prepare("SELECT patient_user_id FROM prescriptions WHERE id = ?").bind(prescriptionID).first<{ patient_user_id: number }>();
  if (!rx) return { error: "missing" };
  let allowed = actorID === rx.patient_user_id;
  if (!allowed && role === "caregiver") allowed = await caregiverLinked(db, actorID, rx.patient_user_id);
  if (!allowed) return { error: "forbidden" };
  const existing = await db
    .prepare("SELECT id FROM prescription_intakes WHERE prescription_id = ? AND scheduled_time = ?")
    .bind(prescriptionID, scheduled)
    .first<{ id: number }>();
  if (existing) {
    const intake = await intakeByID(db, existing.id);
    return intake ? { intake } : { error: "missing" };
  }
  const now = nowNano();
  try {
    const inserted = await db
      .prepare(`INSERT INTO prescription_intakes(prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(prescriptionID, rx.patient_user_id, scheduled, now, actorID, role, status, note, now)
      .run();
    const intake = await intakeByID(db, Number(inserted.meta.last_row_id));
    return intake ? { intake } : { error: "missing" };
  } catch (err) {
    if (!String(err).toLowerCase().includes("unique")) throw err;
    const again = await db
      .prepare("SELECT id FROM prescription_intakes WHERE prescription_id = ? AND scheduled_time = ?")
      .bind(prescriptionID, scheduled)
      .first<{ id: number }>();
    if (!again) throw err;
    const intake = await intakeByID(db, again.id);
    return intake ? { intake } : { error: "missing" };
  }
}

export async function prescriptionIntakes(db: D1Database, prescriptionID: number, doctorID: number): Promise<{ error?: "missing" | "forbidden"; intakes?: Intake[] }> {
  const rx = await db.prepare("SELECT doctor_user_id FROM prescriptions WHERE id = ?").bind(prescriptionID).first<{ doctor_user_id: number }>();
  if (!rx) return { error: "missing" };
  if (rx.doctor_user_id !== doctorID) return { error: "forbidden" };
  const rows = await db
    .prepare(`SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
      FROM prescription_intakes WHERE prescription_id = ? ORDER BY scheduled_time`)
    .bind(prescriptionID)
    .all<Intake>();
  return { intakes: rows.results };
}

export async function todayIntakes(db: D1Database, patientID: number, day: string): Promise<Intake[]> {
  const rows = await db
    .prepare(`SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
      FROM prescription_intakes WHERE patient_user_id = ? AND scheduled_time LIKE ? ORDER BY scheduled_time`)
    .bind(patientID, `${day}%`)
    .all<Intake>();
  return rows.results;
}

async function intakeByID(db: D1Database, id: number): Promise<Intake | null> {
  return db
    .prepare(`SELECT id, prescription_id, patient_user_id, scheduled_time, taken_at, confirmed_by_user_id, confirmed_by_role, status, note
      FROM prescription_intakes WHERE id = ?`)
    .bind(id)
    .first<Intake>();
}
