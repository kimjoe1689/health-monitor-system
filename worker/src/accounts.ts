import { randomToken, sha256Hex, verifyPassword } from "./crypto";
import { nowNano, parseGoTime } from "./time";

export type AppUser = {
  id: number;
  email: string;
  auth_provider: string;
  display_name: string;
  role: string;
  roles?: string[];
  status: string;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
  device_count: number;
  username?: string;
};

const COLS =
  "id, email, auth_provider, display_name, role, status, created_at, updated_at, last_login_at, COALESCE(username, '') AS username";

const GOOGLE = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@(gmail\.com|googlemail\.com)$/;

export function loginAccountName(raw: string): string {
  const compact = raw.trim().replace(/\s+/g, "").toLowerCase();
  if (/^(doctor|patient|caregiver)[12]$/.test(compact)) return compact;
  return raw.trim();
}

export function normalizeGoogleEmail(raw: string): { email?: string; error?: string } {
  const email = raw.trim().toLowerCase();
  if (!email) return { error: "email is required" };
  if (email.includes("..") || !GOOGLE.test(email)) return { error: "email must be a Gmail address" };
  return { email };
}

export function appRole(role: string): string | null {
  return role === "patient" || role === "doctor" || role === "caregiver" ? role : null;
}

export function displayName(name: string, email: string): string {
  const trimmed = name.trim() || email.split("@")[0];
  return trimmed.slice(0, 80);
}

export function publicUser(row: AppUser): AppUser {
  const email = row.email.toLowerCase().endsWith("@local.invalid") ? "" : row.email;
  return { ...row, email, device_count: row.device_count ?? 0 };
}

function mapUser(row: Omit<AppUser, "device_count"> | null): AppUser | null {
  if (!row) return null;
  return { ...row, device_count: 0 };
}

export async function loginAppUser(
  db: D1Database,
  email: string,
  password: string,
  ttlMs: number,
): Promise<{ token: string; user: AppUser } | null> {
  const row = await db
    .prepare("SELECT id, password_hash, status FROM app_users WHERE email = ?")
    .bind(email)
    .first<{ id: number; password_hash: string; status: string }>();
  if (!row || row.status !== "active" || !(await verifyPassword(password, row.password_hash))) {
    return null;
  }
  const token = randomToken();
  const now = nowNano();
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db.batch([
    db.prepare("UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(now, now, row.id),
    db.prepare("INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token), row.id, expires),
  ]);
  const user = await appUserByEmail(db, email);
  return user ? { token, user } : null;
}

export async function loginAppUserByUsername(
  db: D1Database,
  username: string,
  password: string,
  ttlMs: number,
): Promise<{ token: string; user: AppUser } | null> {
  const name = loginAccountName(username);
  const row = await db
    .prepare("SELECT id, email, password_hash, status FROM app_users WHERE username = ?")
    .bind(name)
    .first<{ id: number; email: string; password_hash: string; status: string }>();
  if (!row || row.status !== "active" || !(await verifyPassword(password, row.password_hash))) {
    return null;
  }
  const token = randomToken();
  const now = nowNano();
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db.batch([
    db.prepare("UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(now, now, row.id),
    db.prepare("INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token), row.id, expires),
  ]);
  const user = await appUserByEmail(db, row.email);
  return user ? { token, user: { ...user, username: name } } : null;
}

/** For callers that have already proved who is signing in. Null when the account is disabled. */
export async function openAppSession(db: D1Database, id: number, ttlMs: number): Promise<{ token: string; user: AppUser } | null> {
  const found = await appUserById(db, id);
  if (!found || found.status !== "active") return null;
  const token = randomToken();
  const now = nowNano();
  const expires = nowNano(new Date(Date.now() + ttlMs));
  await db.batch([
    db.prepare("UPDATE app_users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(now, now, id),
    db.prepare("INSERT INTO app_sessions(token_hash, app_user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256Hex(token), id, expires),
  ]);
  const user = await appUserById(db, id);
  return user ? { token, user } : null;
}

export async function appUserByToken(db: D1Database, token: string): Promise<AppUser | null> {
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.auth_provider, u.display_name, u.role, u.status, u.created_at, u.updated_at, u.last_login_at, s.expires_at
       FROM app_sessions s JOIN app_users u ON u.id = s.app_user_id
       WHERE s.token_hash = ?`,
    )
    .bind(await sha256Hex(token))
    .first<Omit<AppUser, "device_count"> & { expires_at: string }>();
  if (!row || row.status !== "active") return null;
  const expires = parseGoTime(row.expires_at);
  if (!expires || expires.getTime() <= Date.now()) return null;
  const { expires_at: _drop, ...user } = row;
  return withRoles(db, mapUser(user));
}

export async function appUserById(db: D1Database, id: number): Promise<AppUser | null> {
  const row = await db.prepare(`SELECT ${COLS} FROM app_users WHERE id = ?`).bind(id).first<Omit<AppUser, "device_count">>();
  return withRoles(db, mapUser(row));
}

export async function appUserByEmail(db: D1Database, email: string): Promise<AppUser | null> {
  const row = await db.prepare(`SELECT ${COLS} FROM app_users WHERE email = ?`).bind(email).first<Omit<AppUser, "device_count">>();
  return withRoles(db, mapUser(row));
}

export async function searchAppUsers(db: D1Database, email: string, role: string, limit: number, offset: number): Promise<AppUser[]> {
  const rows = await db
    .prepare(
      `SELECT ${COLS} FROM app_users
       WHERE (?1 = '' OR instr(lower(email), lower(?1)) > 0 OR instr(lower(COALESCE(username, '')), lower(?1)) > 0)
         AND id NOT IN (SELECT app_user_id FROM account_links)
         AND (?2 = '' OR role = ?2 OR id IN (SELECT account_id FROM account_roles WHERE account_kind = 'client' AND role = ?2))
       ORDER BY id LIMIT ?3 OFFSET ?4`,
    )
    .bind(email.trim().toLowerCase(), role, limit, offset)
    .all<Omit<AppUser, "device_count">>();
  const users = rows.results.map((row) => mapUser(row)!);
  return Promise.all(users.map((user) => withRoles(db, user))) as Promise<AppUser[]>;
}

export async function withRoles(db: D1Database, user: AppUser | null): Promise<AppUser | null> {
  if (!user) return null;
  const rows = await db.prepare("SELECT role FROM account_roles WHERE account_kind = 'client' AND account_id = ? ORDER BY role").bind(user.id).all<{ role: string }>();
  const roles = rows.results.map((row) => row.role);
  return { ...user, roles: roles.length ? roles : [user.role] };
}

export function isUniqueError(err: unknown): boolean {
  return String(err).toLowerCase().includes("unique");
}
