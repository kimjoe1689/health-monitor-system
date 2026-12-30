import { hashPassword, sha256Hex } from "./crypto";
import { nowNano } from "./time";

/** SHA-256 of the password this public repository used to ship. It is refused outside a demo environment. */
const PUBLISHED_PASSWORD_SHA256 = "18138372fad4b94533cd4881f03dc6c69296dd897234e0cee83f727e2e6b1f63";

type DemoEnv = { SEED_DEMO_ACCOUNTS?: string; DEMO_ACCOUNT_PASSWORD?: string };

/** Demo accounts exist only where someone asked for them and chose the password. */
export function demoPassword(env: DemoEnv): string {
  const password = env.DEMO_ACCOUNT_PASSWORD ?? "";
  return env.SEED_DEMO_ACCOUNTS === "true" && password.length >= 6 ? password : "";
}

export async function isPublishedPassword(env: DemoEnv, password: string): Promise<boolean> {
  if (demoPassword(env) !== "") return false;
  return (await sha256Hex(password)) === PUBLISHED_PASSWORD_SHA256;
}

const ACCOUNTS = [
  { username: "doctor1", name: "医生1", role: "doctor" },
  { username: "doctor2", name: "医生2", role: "doctor" },
  { username: "patient1", name: "病人1", role: "patient" },
  { username: "patient2", name: "病人2", role: "patient" },
  { username: "caregiver1", name: "看护者1", role: "caregiver" },
  { username: "caregiver2", name: "看护者2", role: "caregiver" },
] as const;

const PAIRS = [
  ["patient1", "doctor1", "caregiver1"],
  ["patient2", "doctor2", "caregiver2"],
] as const;

export function visibleEmail(email: string): string {
  return email.toLowerCase().endsWith("@local.invalid") ? "" : email;
}

/** Idempotent demo accounts. Email stays unbound; sign in with the username. */
export async function seedTestAccounts(db: D1Database, password: string): Promise<void> {
  const hash = await hashPassword(password);
  for (const account of ACCOUNTS) {
    const existing = await db.prepare("SELECT id FROM app_users WHERE username = ?").bind(account.username).first<{ id: number }>();
    if (!existing) {
      const now = nowNano();
      await db
        .prepare(
          `INSERT INTO app_users(email, username, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
           VALUES (?, ?, 'google_email', ?, ?, ?, 'active', ?, ?)`,
        )
        .bind(`${account.username}@local.invalid`, account.username, account.name, account.role, hash, now, now)
        .run();
      const created = await db.prepare("SELECT id FROM app_users WHERE username = ?").bind(account.username).first<{ id: number }>();
      if (created) {
        await db
          .prepare("INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('client', ?, ?)")
          .bind(created.id, account.role)
          .run();
        if (account.role === "doctor") {
          await db
            .prepare(
              `INSERT OR IGNORE INTO doctor_profiles(user_id, specialty, hospital, verification_status, created_at, updated_at)
               VALUES (?, '全科', '测试医院', 'approved', ?, ?)`,
            )
            .bind(created.id, now, now)
            .run();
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
    await db
      .prepare(
        `INSERT INTO patient_doctor_links(patient_user_id, doctor_user_id, status, created_at, updated_at)
         VALUES (?, ?, 'active', ?, ?)
         ON CONFLICT(patient_user_id) DO NOTHING`,
      )
      .bind(patientID, doctorID, now, now)
      .run();
    await db
      .prepare(
        `INSERT OR IGNORE INTO patient_caregiver_links(patient_user_id, caregiver_user_id, status, created_at, updated_at)
         VALUES (?, ?, 'active', ?, ?)`,
      )
      .bind(patientID, caregiverID, now, now)
      .run();
  }
}

async function idOf(db: D1Database, username: string): Promise<number | null> {
  const row = await db.prepare("SELECT id FROM app_users WHERE username = ?").bind(username).first<{ id: number }>();
  return row?.id ?? null;
}
