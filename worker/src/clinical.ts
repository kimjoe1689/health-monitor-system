import { appUserByToken, withRoles, type AppUser } from "./accounts";
import { userByToken } from "./store";
import { auditStatement } from "./security";
import { nowNano } from "./time";

const MAX_LICENSE = 2 * 1024 * 1024;
const MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

export function checkLicense(mime: string, data: string): string | null {
  if (!MIME.has(mime.toLowerCase())) return "license file type is not allowed";
  const raw = data.trim();
  if (!raw || raw.length > Math.ceil(MAX_LICENSE / 3) * 4 + 4) return "license file is larger than 2MB";
  let bytes = 0;
  try {
    bytes = atob(raw).length;
  } catch {
    return "license file type is not allowed";
  }
  if (bytes === 0 || bytes > MAX_LICENSE) return "license file is larger than 2MB";
  return null;
}

export function checkProfile(specialty: string, hospital: string, bio: string, years: number): string | null {
  if (!specialty.trim() || specialty.length > 120 || hospital.length > 120 || bio.length > 2000 || years < 0 || years > 80) {
    return "profile fields are invalid";
  }
  return null;
}

export function checkRx(name: string, dosage: string, frequency: string, instructions: string, days: number): string | null {
  if (!name.trim() || name.length > 160 || !dosage.trim() || dosage.length > 80 || !frequency.trim() || frequency.length > 80 || instructions.length > 2000 || days < 1 || days > 365) {
    return "prescription fields are invalid";
  }
  return null;
}

type Profile = Record<string, unknown>;

const publicCols = `p.user_id, u.email, u.display_name, p.specialty, p.hospital, p.years_experience, p.bio,
  p.license_number, p.license_file_name, p.license_mime_type, '' AS license_data_base64,
  p.verification_status, p.review_note, p.reviewed_by, p.reviewed_at, p.updated_at`;

function mapProfile(row: Record<string, unknown> | null, license = ""): Profile | null {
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
    updated_at: row.updated_at,
  };
}

export async function requireClinical(db: D1Database, token: string): Promise<{ id: number; role: string } | "401" | "403"> {
  if (!token) return "401";
  let denied: "401" | "403" = "403";
  for (const role of ["patient", "doctor", "caregiver"]) {
    const actor = await requireRole(db, token, role);
    if (actor !== "401" && actor !== "403") return actor;
    if (actor === "401") denied = "401";
  }
  return denied;
}

export async function requireRole(db: D1Database, token: string, role: string): Promise<{ id: number; role: string } | "401" | "403"> {
  if (!token) return "401";
  const user = await appUserByToken(db, token);
  if (user) {
    const roles = user.roles?.length ? user.roles : [user.role];
    if (!roles.includes(role)) return "403";
    return { id: user.id, role: user.role };
  }
  const staff = await userByToken(db, token);
  if (!staff) return "401";
  const names = await db.prepare("SELECT role FROM account_roles WHERE account_kind = 'console' AND account_id = ?").bind(staff.id).all<{ role: string }>();
  if (!names.results.some((item) => item.role === role)) return "401";
  const link = await db.prepare("SELECT app_user_id FROM account_links WHERE console_user_id = ?").bind(staff.id).first<{ app_user_id: number }>();
  if (!link) return "401";
  const row = await db
    .prepare("SELECT id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at FROM app_users WHERE id = ?")
    .bind(link.app_user_id)
    .first<Omit<AppUser, "device_count" | "roles">>();
  const linked = await withRoles(db, row ? { ...row, device_count: 0 } : null);
  const linkedRoles = linked?.roles?.length ? linked.roles : linked ? [linked.role] : [];
  if (!linked || linked.status !== "active" || !linkedRoles.includes(role)) return "401";
  return { id: linked.id, role: linked.role };
}

export async function saveProfile(db: D1Database, userID: number, specialty: string, hospital: string, bio: string, years: number): Promise<Profile> {
  const now = nowNano();
  const updated = await db
    .prepare("UPDATE doctor_profiles SET specialty = ?, hospital = ?, years_experience = ?, bio = ?, updated_at = ? WHERE user_id = ?")
    .bind(specialty, hospital, years, bio, now, userID)
    .run();
  if ((updated.meta.changes ?? 0) === 0) {
    await db
      .prepare("INSERT INTO doctor_profiles(user_id, specialty, hospital, years_experience, bio, verification_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'unverified', ?, ?)")
      .bind(userID, specialty, hospital, years, bio, now, now)
      .run();
  }
  return (await loadProfile(db, userID, false))!;
}

export async function saveCredential(db: D1Database, userID: number, number: string, fileName: string, mime: string, data: string): Promise<Profile> {
  const now = nowNano();
  const updated = await db
    .prepare(`UPDATE doctor_profiles SET license_number = ?, license_file_name = ?, license_mime_type = ?, license_data_base64 = ?,
      verification_status = 'pending', review_note = '', reviewed_by = NULL, reviewed_at = NULL, updated_at = ? WHERE user_id = ?`)
    .bind(number, fileName, mime, data, now, userID)
    .run();
  if ((updated.meta.changes ?? 0) === 0) {
    await db
      .prepare(`INSERT INTO doctor_profiles(user_id, license_number, license_file_name, license_mime_type, license_data_base64, verification_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`)
      .bind(userID, number, fileName, mime, data, now, now)
      .run();
  }
  return (await loadProfile(db, userID, false))!;
}

export async function reviewDoctor(db: D1Database, userID: number, reviewer: number, decision: string, note: string): Promise<Profile | null> {
  const now = nowNano();
  const updated = await db
    .prepare("UPDATE doctor_profiles SET verification_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE user_id = ?")
    .bind(decision, note, reviewer, now, now, userID)
    .run();
  if ((updated.meta.changes ?? 0) === 0) return null;
  return loadProfile(db, userID, false);
}

export async function loadProfile(db: D1Database, userID: number, withLicense: boolean): Promise<Profile | null> {
  const row = await db
    .prepare(`SELECT ${publicCols.replace("'' AS license_data_base64", withLicense ? "p.license_data_base64" : "'' AS license_data_base64")}
      FROM doctor_profiles p JOIN app_users u ON u.id = p.user_id WHERE p.user_id = ?`)
    .bind(userID)
    .first<Record<string, unknown>>();
  return mapProfile(row, withLicense ? String(row?.license_data_base64 ?? "") : "");
}

export async function searchDoctors(db: D1Database, status: string, email: string, specialty: string, q: string, publicOnly: boolean, limit: number, offset: number): Promise<Profile[]> {
  const statusQ = publicOnly ? "approved" : status === "all" ? "" : status;
  const rows = await db
    .prepare(`SELECT ${publicCols} FROM doctor_profiles p JOIN app_users u ON u.id = p.user_id
      WHERE (u.role = 'doctor' OR u.id IN (SELECT account_id FROM account_roles WHERE account_kind = 'client' AND role = 'doctor'))
        AND (?1 = '' OR p.verification_status = ?1)
        AND (?2 = '' OR u.email LIKE ?3 ESCAPE '\\')
        AND (?4 = '' OR p.specialty LIKE ?5 ESCAPE '\\')
        AND (?6 = '' OR u.display_name LIKE ?7 ESCAPE '\\' OR p.hospital LIKE ?7 ESCAPE '\\')
      ORDER BY p.updated_at DESC LIMIT ?8 OFFSET ?9`)
    .bind(statusQ, email, like(email), specialty, like(specialty), q, like(q), limit, offset)
    .all<Record<string, unknown>>();
  return rows.results.map((row) => {
    const profile = mapProfile(row)!;
    if (publicOnly) {
      profile.email = "";
      profile.license_number = "";
      profile.review_note = "";
    }
    return profile;
  });
}

export async function selectDoctor(db: D1Database, patientID: number, doctorID: number): Promise<boolean> {
  const doctor = await db
    .prepare(`SELECT CASE WHEN u.role = 'doctor' OR EXISTS (
        SELECT 1 FROM account_roles r WHERE r.account_kind = 'client' AND r.account_id = u.id AND r.role = 'doctor'
      ) THEN 'doctor' ELSE u.role END AS role, COALESCE(p.verification_status, '') AS status
      FROM app_users u LEFT JOIN doctor_profiles p ON p.user_id = u.id WHERE u.id = ?`)
    .bind(doctorID)
    .first<{ role: string; status: string }>();
  if (!doctor || doctor.role !== "doctor" || doctor.status !== "approved") return false;
  const now = nowNano();
  await db.batch([
    db
      .prepare(`INSERT INTO patient_doctor_links(patient_user_id, doctor_user_id, status, created_at, updated_at)
        VALUES (?, ?, 'active', ?, ?)
        ON CONFLICT(patient_user_id) DO UPDATE SET doctor_user_id = excluded.doctor_user_id, status = 'active', updated_at = excluded.updated_at`)
      .bind(patientID, doctorID, now, now),
    auditStatement(db, { kind: "client", id: patientID }, "doctor.select", "user", String(doctorID), patientID),
  ]);
  return true;
}

export async function selectedDoctor(db: D1Database, patientID: number): Promise<Profile | null> {
  const row = await db
    .prepare(`SELECT ${publicCols} FROM patient_doctor_links l
      JOIN doctor_profiles p ON p.user_id = l.doctor_user_id
      JOIN app_users u ON u.id = p.user_id
      WHERE l.patient_user_id = ? AND l.status = 'active'`)
    .bind(patientID)
    .first<Record<string, unknown>>();
  const profile = mapProfile(row);
  if (profile) profile.license_number = "";
  return profile;
}

export async function doctorPatients(db: D1Database, doctorID: number): Promise<Record<string, unknown>[]> {
  const rows = await db
    .prepare(`SELECT u.id, u.email, u.display_name, u.role, u.auth_provider, u.status, u.created_at, u.last_login_at
      FROM patient_doctor_links l JOIN app_users u ON u.id = l.patient_user_id
      WHERE l.doctor_user_id = ? AND l.status = 'active' ORDER BY u.id`)
    .bind(doctorID)
    .all<Record<string, unknown>>();
  return rows.results.map((row) => ({ ...row, device_count: 0 }));
}

export async function createPrescription(db: D1Database, doctorID: number, patientID: number, name: string, dosage: string, frequency: string, instructions: string, days: number, refEvent = "", refNote = ""): Promise<{ error?: "unapproved" | "unlinked"; id?: number }> {
  const status = await db.prepare("SELECT verification_status FROM doctor_profiles WHERE user_id = ?").bind(doctorID).first<{ verification_status: string }>();
  if (!status || status.verification_status !== "approved") return { error: "unapproved" };
  const link = await db
    .prepare("SELECT COUNT(1) AS n FROM patient_doctor_links WHERE doctor_user_id = ? AND patient_user_id = ? AND status = 'active'")
    .bind(doctorID, patientID)
    .first<{ n: number }>();
  if (!link || Number(link.n) === 0) return { error: "unlinked" };
  const now = nowNano();
  const inserted = await db
    .prepare(`INSERT INTO prescriptions(doctor_user_id, patient_user_id, medication_name, dosage, frequency, duration_days, instructions, status, created_at, updated_at, reference_event_id, reference_note)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`)
    .bind(doctorID, patientID, name.trim(), dosage.trim(), frequency.trim(), days, instructions, now, now, refEvent, refNote)
    .run();
  return { id: Number(inserted.meta.last_row_id) };
}

const rxSelect = `p.id, p.doctor_user_id, p.patient_user_id, d.display_name AS doctor_name, COALESCE(dp.specialty, '') AS specialty,
  pat.display_name AS patient_name, pat.email AS patient_email, p.medication_name, p.dosage, p.frequency, p.duration_days, p.instructions, p.status, p.created_at`;

export async function listPrescriptions(db: D1Database, where: string, ...binds: unknown[]): Promise<Record<string, unknown>[]> {
  const rows = await db
    .prepare(`SELECT ${rxSelect} FROM prescriptions p
      JOIN app_users d ON d.id = p.doctor_user_id
      JOIN app_users pat ON pat.id = p.patient_user_id
      LEFT JOIN doctor_profiles dp ON dp.user_id = d.id
      WHERE ${where} ORDER BY p.id DESC`)
    .bind(...binds)
    .all<Record<string, unknown>>();
  return rows.results;
}

function like(value: string): string {
  if (!value.trim()) return "%";
  return `%${value.toLowerCase().replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
}
