import { hashPassword } from "./crypto";
import { appUserById, normalizeGoogleEmail, searchAppUsers, type AppUser } from "./accounts";
import { unlinkIfAddressChanges } from "./google";
import { visibleEmail } from "./test-accounts";
import { endAccountSessions } from "./security";
import { nowNano } from "./time";

export type ManagedAccount = {
  kind: "console" | "client";
  id: number;
  username: string;
  email: string;
  display_name: string;
  role: string;
  roles: string[];
  status: string;
  created_at: string;
  last_login_at: string | null;
  age_years?: number;
  sex?: string;
};

const ALLOWED = new Set(["admin", "caregiver", "patient", "doctor"]);

export function cleanRoles(kind: string, roles: string[]): string[] | null {
  const allowed = kind === "console" || kind === "client" ? ALLOWED : null;
  if (!allowed) return null;
  const out: string[] = [];
  for (const role of roles) {
    const value = role.trim();
    if (!value || out.includes(value)) continue;
    if (!allowed.has(value)) return null;
    out.push(value);
  }
  return out.length ? out : null;
}

function primary(kind: string, roles: string[]): string {
  const prefer = kind === "console" ? ["admin", "caregiver", "doctor", "patient"] : ["patient", "doctor", "caregiver", "admin"];
  return prefer.find((role) => roles.includes(role)) ?? roles[0];
}

function mustLink(roles: string[]): boolean {
  return roles.some((role) => role === "patient" || role === "doctor");
}

function wantsLink(roles: string[], email: string): boolean {
  return mustLink(roles) || (email !== "" && roles.includes("caregiver"));
}

export async function searchManaged(db: D1Database, email: string, role: string, kind: string, limit: number, offset: number): Promise<ManagedAccount[]> {
  const needle = email.trim().toLowerCase();
  const out: ManagedAccount[] = [];
  if (kind === "" || kind === "console") {
    const rows = await db
      .prepare(
        `SELECT id, username, COALESCE(email, '') AS email, role, created_at, COALESCE(status, 'active') AS status FROM users
         WHERE (? = '' OR instr(lower(COALESCE(email, '')), ?) > 0 OR instr(lower(username), ?) > 0)
           AND (? = '' OR role = ? OR id IN (SELECT account_id FROM account_roles WHERE account_kind = 'console' AND role = ?))
         ORDER BY id`,
      )
      .bind(needle, needle, needle, role, role, role)
      .all<{ id: number; username: string; email: string; role: string; created_at: string; status: string }>();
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
        last_login_at: null,
      });
    }
  }
  if (kind === "" || kind === "client") {
    const users = await searchAppUsers(db, needle, role, 100, 0);
    for (const user of users) out.push(clientAccount(user));
  }
  const page = out.slice(offset, offset + limit);
  await attachProfiles(db, page);
  return page;
}

export async function savePatientProfile(
  db: D1Database,
  id: number,
  age: number,
  sex: string,
): Promise<"age" | "sex" | undefined> {
  if (!Number.isInteger(age) || age < 0 || age > 130) return "age";
  if (!["", "female", "male", "unspecified"].includes(sex)) return "sex";
  await db
    .prepare(
      `INSERT INTO patient_profiles(app_user_id, age_years, sex) VALUES (?, ?, ?)
       ON CONFLICT(app_user_id) DO UPDATE SET age_years = excluded.age_years, sex = excluded.sex`,
    )
    .bind(id, age, sex)
    .run();
  return undefined;
}

async function attachProfiles(db: D1Database, accounts: ManagedAccount[]): Promise<void> {
  const ids = accounts.filter((item) => item.kind === "client").map((item) => item.id);
  if (!ids.length) return;
  const rows = await db
    .prepare(`SELECT app_user_id, age_years, sex FROM patient_profiles WHERE app_user_id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ app_user_id: number; age_years: number; sex: string }>();
  const found = new Map(rows.results.map((row) => [row.app_user_id, row]));
  for (const account of accounts) {
    const row = found.get(account.id);
    if (!row || account.kind !== "client") continue;
    account.age_years = Number(row.age_years) || 0;
    account.sex = row.sex || "";
  }
}

function validAccountUsername(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,80}$/.test(value);
}

// Looks one client account up by id. Scanning a search page missed every
// account past the first 100, which dropped the saved age and sex.
async function managedClientById(db: D1Database, id: number): Promise<ManagedAccount | undefined> {
  const user = await appUserById(db, id);
  if (!user) return undefined;
  const account = clientAccount(user);
  await attachProfiles(db, [account]);
  return account;
}

function clientAccount(user: AppUser): ManagedAccount {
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
    last_login_at: user.last_login_at,
  };
}

export async function createManaged(
  db: D1Database,
  kind: string,
  username: string,
  email: string,
  displayName: string,
  roles: string[],
  password: string,
): Promise<{ error?: "missing" | "rejected" | "email" | "password" | "username"; account?: ManagedAccount }> {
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
    const createdAt = nowNano();
    const roleSQL = clean.map(() => "SELECT ? AS role").join(" UNION ALL ");
    try {
      const inserted = await db.batch([
        db
          .prepare("INSERT INTO users(username, password_hash, role, created_at, email, status) VALUES (?, ?, ?, ?, ?, 'active')")
          .bind(username, await hashPassword(password), primary(kind, clean), createdAt, bound || null),
        db
          .prepare(
            `INSERT INTO account_roles(account_kind, account_id, role)
             SELECT 'console', users.id, picked.role FROM users JOIN (${roleSQL}) picked WHERE users.username = ?`,
          )
          .bind(...clean, username),
      ]);
      const id = Number(inserted[0]?.meta?.last_row_id ?? 0);
      if (!id || Number(inserted[1]?.meta?.changes ?? 0) !== clean.length) return { error: "missing" };
      const linkError = await ensureConsoleLink(db, id, bound, displayName || username, password, clean);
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
          created_at: createdAt,
          last_login_at: null,
        },
      };
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return { error: "rejected" };
      throw err;
    }
  }
  if (kind !== "client") return { error: "missing" };
  if (!bound) return { error: "email" };
  if (username && !validAccountUsername(username)) return { error: "username" };
  const name = (displayName.trim() || bound.split("@")[0]).slice(0, 80);
  const createdAt = nowNano();
  const roleSQL = clean.map(() => "SELECT ? AS role").join(" UNION ALL ");
  try {
    const inserted = await db.batch([
      db
        .prepare(`INSERT INTO app_users(email, username, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
          VALUES (?, ?, 'google_email', ?, ?, ?, 'active', ?, ?)`)
        .bind(bound, username || null, name, primary(kind, clean), await hashPassword(password), createdAt, createdAt),
      db
        .prepare(
          `INSERT INTO account_roles(account_kind, account_id, role)
           SELECT 'client', app_users.id, picked.role FROM app_users JOIN (${roleSQL}) picked WHERE app_users.email = ?`,
        )
        .bind(...clean, bound),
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
        last_login_at: null,
      },
    };
  } catch (err) {
    if (String(err).toLowerCase().includes("unique")) return { error: "rejected" };
    throw err;
  }
}

export async function updateManaged(
  db: D1Database,
  kind: string,
  id: number,
  email: string | undefined,
  username: string | undefined,
  roles: string[],
  password: string,
): Promise<{ error?: "missing" | "rejected" | "email" | "password" | "username"; account?: ManagedAccount }> {
  const clean = cleanRoles(kind, roles);
  if (!clean) return { error: "rejected" };
  if (password && password.length < 6) return { error: "password" };
  // The admin list hides the placeholder that stands for an unbound email.
  // A page that still sends it back means "leave the email as it is".
  if (email !== undefined && email.trim() !== "" && visibleEmail(email.trim()) === "") email = undefined;
  let bound = "";
  if (email !== undefined) {
    bound = email.trim();
    if (bound) {
      const normalized = normalizeGoogleEmail(bound);
      if (!normalized.email) return { error: "email" };
      bound = normalized.email;
    } else if (kind === "client") {
      email = undefined;
      bound = "";
    }
  }
  if (kind === "console") {
    const row = await db.prepare("SELECT id, role FROM users WHERE id = ?").bind(id).first<{ id: number; role: string }>();
    if (!row) return { error: "missing" };
    if (!clean.includes("admin")) {
      const others = await db
        .prepare("SELECT COUNT(1) AS n FROM account_roles WHERE account_kind = 'console' AND role = 'admin' AND account_id <> ?")
        .bind(id)
        .first<{ n: number }>();
      const self = await db
        .prepare("SELECT COUNT(1) AS n FROM account_roles WHERE account_kind = 'console' AND role = 'admin' AND account_id = ?")
        .bind(id)
        .first<{ n: number }>();
      if ((Number(self?.n ?? 0) > 0 || row.role === "admin") && Number(others?.n ?? 0) === 0) return { error: "rejected" };
    }
    const current = await db.prepare("SELECT username, COALESCE(email, '') AS email FROM users WHERE id = ?").bind(id).first<{ username: string; email: string }>();
    if (!current) return { error: "missing" };
    let nextUsername = current.username;
    if (username !== undefined) {
      nextUsername = username.trim();
      if (!validAccountUsername(nextUsername)) return { error: "username" };
      const taken = await usernameTaken(db, nextUsername, id, 0);
      if (taken) return { error: "rejected" };
      await db.prepare("UPDATE users SET username = ? WHERE id = ?").bind(nextUsername, id).run();
    }
    const effective = email !== undefined ? bound : current.email;
    if (mustLink(clean) && !effective) return { error: "email" };
    if (bound) {
      const takenConsole = await db.prepare("SELECT id FROM users WHERE email = ? AND id <> ?").bind(bound, id).first();
      const takenClient = await db
        .prepare("SELECT id FROM app_users WHERE email = ? AND id NOT IN (SELECT app_user_id FROM account_links WHERE console_user_id = ?)")
        .bind(bound, id)
        .first();
      if (takenConsole || takenClient) return { error: "rejected" };
    }
    const next = primary(kind, clean);
    if (email !== undefined) {
      await db.prepare("UPDATE users SET email = ?, role = ? WHERE id = ?").bind(bound || null, next, id).run();
    } else {
      await db.prepare("UPDATE users SET role = ? WHERE id = ?").bind(next, id).run();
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
  if (username !== undefined) {
    const nextUsername = username.trim();
    if (nextUsername && !validAccountUsername(nextUsername)) return { error: "username" };
    if (nextUsername && (await usernameTaken(db, nextUsername, 0, id))) return { error: "rejected" };
    try {
      await db.prepare("UPDATE app_users SET username = ? WHERE id = ?").bind(nextUsername || null, id).run();
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return { error: "rejected" };
      throw err;
    }
  }
  const next = primary(kind, clean);
  const now = nowNano();
  if (email !== undefined) {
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
      db.prepare("UPDATE users SET password_hash = ? WHERE id = (SELECT console_user_id FROM account_links WHERE app_user_id = ?)").bind(hash, id),
    ]);
    await endAccountSessions(db, "client", id);
  }
  await replaceRoles(db, kind, id, clean);
  return { account: await managedClientById(db, id) };
}

async function ensureConsoleLink(
  db: D1Database,
  consoleID: number,
  email: string,
  displayName: string,
  password: string,
  roles: string[],
): Promise<"email" | "rejected" | undefined> {
  const link = await db.prepare("SELECT app_user_id AS id FROM account_links WHERE console_user_id = ?").bind(consoleID).first<{ id: number }>();
  if (!wantsLink(roles, email) && !link) return undefined;
  if (mustLink(roles) && !email) return "email";
  const next = ["patient", "doctor", "caregiver"].find((role) => roles.includes(role));
  if (!next) {
    if (!link) return undefined;
    await replaceRoles(db, "client", link.id, roles);
    return undefined;
  }
  if (!link) {
    const existing = password
      ? await hashPassword(password)
      : (await db.prepare("SELECT password_hash AS hash FROM users WHERE id = ?").bind(consoleID).first<{ hash: string }>())?.hash;
    if (!existing) return "rejected";
    const name = (displayName.trim() || email.split("@")[0]).slice(0, 80);
    const now = nowNano();
    const roleSQL = roles.map(() => "SELECT ? AS role").join(" UNION ALL ");
    try {
      const inserted = await db.batch([
        db
          .prepare(`INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
            VALUES (?, 'google_email', ?, ?, ?, 'active', ?, ?)`)
          .bind(email, name, next, existing, now, now),
        db
          .prepare(
            `INSERT INTO account_roles(account_kind, account_id, role)
             SELECT 'client', app_users.id, picked.role FROM app_users JOIN (${roleSQL}) picked WHERE app_users.email = ?`,
          )
          .bind(...roles, email),
        db.prepare("INSERT INTO account_links(console_user_id, app_user_id) SELECT ?, id FROM app_users WHERE email = ?").bind(consoleID, email),
      ]);
      if (Number(inserted[1]?.meta?.changes ?? 0) !== roles.length || Number(inserted[2]?.meta?.changes ?? 0) !== 1) return "rejected";
    } catch (err) {
      if (String(err).toLowerCase().includes("unique")) return "rejected";
      throw err;
    }
    return undefined;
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
  return undefined;
}

async function usernameTaken(db: D1Database, name: string, consoleID: number, clientID: number): Promise<boolean> {
  const staff = await db.prepare("SELECT id FROM users WHERE username = ? AND id <> ?").bind(name, consoleID).first();
  if (staff) return true;
  const app = await db.prepare("SELECT id FROM app_users WHERE username = ? AND id <> ?").bind(name, clientID).first();
  return Boolean(app);
}

async function replaceRoles(db: D1Database, kind: string, id: number, roles: string[]): Promise<void> {
  await db.prepare("DELETE FROM account_roles WHERE account_kind = ? AND account_id = ?").bind(kind, id).run();
  for (const role of roles) {
    await db.prepare("INSERT INTO account_roles(account_kind, account_id, role) VALUES (?, ?, ?)").bind(kind, id, role).run();
  }
}

export async function setStatus(
  db: D1Database,
  kind: string,
  id: number,
  status: string,
): Promise<{ error?: "missing" | "rejected"; account?: ManagedAccount }> {
  if (kind !== "console" && kind !== "client") return { error: "missing" };
  if (status !== "active" && status !== "disabled") return { error: "rejected" };
  if (kind === "client") {
    // A linked account is one person: the console side is switched too, and first, as it may refuse.
    const link = await db.prepare("SELECT console_user_id AS id FROM account_links WHERE app_user_id = ?").bind(id).first<{ id: number }>();
    if (link) {
      const linked = await setStatus(db, "console", link.id, status);
      return linked.error ? linked : { account: await managedClientById(db, id) };
    }
    const updated = await db.prepare("UPDATE app_users SET status = ?, updated_at = ? WHERE id = ?").bind(status, nowNano(), id).run();
    if (Number(updated.meta?.changes ?? 0) !== 1) return { error: "missing" };
    return { account: await managedClientById(db, id) };
  }
  const updated = await db
    .prepare(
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
         )`,
    )
    .bind(status, id)
    .run();
  if (Number(updated.meta?.changes ?? 0) === 1) {
    await db
      .prepare("UPDATE app_users SET status = ?, updated_at = ? WHERE id IN (SELECT app_user_id FROM account_links WHERE console_user_id = ?)")
      .bind(status, nowNano(), id)
      .run();
    const accounts = await searchManaged(db, "", "", "console", 100, 0);
    return { account: accounts.find((item) => item.id === id) };
  }
  const exists = await db.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
  return { error: exists ? "rejected" : "missing" };
}

async function roleNames(db: D1Database, kind: string, id: number): Promise<string[]> {
  const rows = await db.prepare("SELECT role FROM account_roles WHERE account_kind = ? AND account_id = ? ORDER BY role").bind(kind, id).all<{ role: string }>();
  return rows.results.map((row) => row.role);
}
