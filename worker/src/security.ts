import { sha256Hex } from "./crypto";
import { nowNano } from "./time";

const WINDOW_MS = 15 * 60 * 1000;

/** Wrong answers allowed per window. The pair limit is the tight one; the other two only stop spraying. */
const LIMITS = { pair: 8, account: 100, ip: 60 } as const;
const CODE_LIMIT = 20;
/** Wrong pairing codes from everyone together. A code has a million values and lives ten minutes. */
const CODE_LIMIT_ALL = 200;
/** An address that signed in to the account lately is not shut out by strangers guessing at it. */
const KNOWN_MS = 30 * 24 * 60 * 60 * 1000;

/** One IPv6 customer gets at least a /64, so the rest of the address says nothing about who is asking. */
export function network(address: string): string {
  const ip = address.trim().toLowerCase();
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(zeros).fill("0"), ...right].slice(0, 4);
  return `${groups.map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export function clientIP(request: Request): string {
  return network(request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "local");
}

export type Attempt = { retryAfter: number; succeed: () => Promise<void> };

// The attempt is counted before the password is checked, in one statement, so
// parallel guesses cannot slip past the limit.
async function hit(db: D1Database, bucket: string, now: number): Promise<{ failures: number; start: number }> {
  const row = await db
    .prepare(
      `INSERT INTO login_attempts(bucket, failures, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT(bucket) DO UPDATE SET
         failures = CASE WHEN window_start <= ?3 THEN 1 ELSE failures + 1 END,
         window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
       RETURNING failures, window_start`,
    )
    .bind(bucket, now, now - WINDOW_MS)
    .first<{ failures: number; window_start: number }>();
  return { failures: Number(row?.failures ?? 1), start: Number(row?.window_start ?? now) };
}

function wait(start: number, now: number): number {
  return Math.max(1, Math.ceil((start + WINDOW_MS - now) / 1000));
}

/** Buckets are hashed so the table holds neither account names nor addresses. */
export async function startLogin(db: D1Database, kind: string, account: string, ip: string): Promise<Attempt> {
  const now = Date.now();
  const name = account.trim().toLowerCase();
  const [pair, user, address, known] = await Promise.all([
    sha256Hex(`pair|${kind}|${name}|${ip}`),
    sha256Hex(`account|${kind}|${name}`),
    sha256Hex(`ip|${ip}`),
    sha256Hex(`known|${kind}|${name}|${ip}`),
  ]);
  const succeed = async () => {
    await db.batch([
      db
        .prepare("DELETE FROM login_attempts WHERE bucket = ?1 OR window_start < ?2 OR (failures > 0 AND window_start < ?3)")
        .bind(pair, now - KNOWN_MS, now - 24 * 60 * 60 * 1000),
      db
        .prepare("INSERT INTO login_attempts(bucket, failures, window_start) VALUES (?1, 0, ?2) ON CONFLICT(bucket) DO UPDATE SET window_start = ?2")
        .bind(known, now),
      db.prepare("UPDATE login_attempts SET failures = failures - 1 WHERE bucket IN (?, ?) AND failures > 0").bind(user, address),
    ]);
  };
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

export async function startPairing(db: D1Database, ip: string): Promise<Attempt> {
  const now = Date.now();
  const [bucket, everyone] = await Promise.all([sha256Hex(`code|${ip}`), sha256Hex("code")]);
  const succeed = async () => {
    await db.batch([
      db.prepare("DELETE FROM login_attempts WHERE bucket = ?").bind(bucket),
      db.prepare("UPDATE login_attempts SET failures = failures - 1 WHERE bucket = ? AND failures > 0").bind(everyone),
    ]);
  };
  const seen = await hit(db, bucket, now);
  // A caller over its own limit does not use up the shared one.
  if (seen.failures > CODE_LIMIT) return { retryAfter: wait(seen.start, now), succeed };
  const all = await hit(db, everyone, now);
  return { retryAfter: all.failures > CODE_LIMIT_ALL ? wait(all.start, now) : 0, succeed };
}

export type Actor = { kind: "client" | "console" | "device"; id: number };

export function auditStatement(
  db: D1Database,
  actor: Actor,
  action: string,
  subjectType: string,
  subjectID: string,
  patientID: number | null,
  detail = "",
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO access_audit(at, actor_kind, actor_id, action, subject_type, subject_id, patient_user_id, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(nowNano(), actor.kind, actor.id, action, subjectType, subjectID, patientID, detail);
}

/** Ends this session, or every session of the same account. Unknown tokens are not an error. */
export async function endSession(db: D1Database, token: string, all: boolean): Promise<void> {
  if (!token) return;
  const hash = await sha256Hex(token);
  if (all) {
    await db.batch([
      db.prepare("DELETE FROM app_sessions WHERE app_user_id = (SELECT app_user_id FROM app_sessions WHERE token_hash = ?)").bind(hash),
      db.prepare("DELETE FROM sessions WHERE user_id = (SELECT user_id FROM sessions WHERE token_hash = ?)").bind(hash),
    ]);
    return;
  }
  await db.batch([
    db.prepare("DELETE FROM app_sessions WHERE token_hash = ?").bind(hash),
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash),
  ]);
}

/** A new password or a disabled account must not leave old sessions working. */
export async function endAccountSessions(db: D1Database, kind: string, id: number): Promise<void> {
  if (kind === "console") {
    await db.batch([
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM app_sessions WHERE app_user_id = (SELECT app_user_id FROM account_links WHERE console_user_id = ?)").bind(id),
    ]);
    return;
  }
  await db.batch([
    db.prepare("DELETE FROM app_sessions WHERE app_user_id = ?").bind(id),
    db.prepare("DELETE FROM sessions WHERE user_id = (SELECT console_user_id FROM account_links WHERE app_user_id = ?)").bind(id),
  ]);
}
