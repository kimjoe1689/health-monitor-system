import { ENSURE_SQL } from "./ensure-sql";
import { seedTestAccounts } from "./test-accounts";

const pending = new WeakMap<D1Database, Promise<void>>();
const readLimitUntil = new WeakMap<D1Database, number>();

export class D1ReadLimit extends Error {
  constructor(message = "d1 read limit") {
    super(message);
    this.name = "D1ReadLimit";
  }
}

export function isReadLimit(err: unknown): boolean {
  if (err instanceof D1ReadLimit) return true;
  const text = String(err).toLowerCase();
  return text.includes("row read limit") || text.includes("read quota") || text.includes("exceeded d1");
}

function statements(sql: string): string[] {
  return sql
    .split(/;\s*(?:\n|$)/)
    .map((part) => part.replace(/--[^\n]*/g, "").trim())
    .filter((part) => part.length > 0);
}

function benign(err: unknown): boolean {
  const text = String(err).toLowerCase();
  return text.includes("duplicate column") || text.includes("already exists") || text.includes("duplicate index");
}

async function coreTablesReady(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare("SELECT COUNT(1) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'events', 'app_users')")
    .first<{ n: number }>();
  return Number(row?.n ?? 0) === 3;
}

async function apply(db: D1Database, demo: string): Promise<void> {
  let failed: unknown = null;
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
  // A database that already serves traffic must stay up if one additive
  // statement is rejected. A brand-new database still fails closed.
  let ready = false;
  try {
    ready = await coreTablesReady(db);
  } catch (err) {
    if (isReadLimit(err)) throw new D1ReadLimit(String(err));
    throw err;
  }
  if (failed && !ready) throw failed;
  if (ready && demo !== "") {
    try {
      await seedTestAccounts(db, demo);
    } catch (err) {
      if (isReadLimit(err)) throw new D1ReadLimit(String(err));
      console.log(JSON.stringify({ level: "error", msg: "test accounts were not seeded", err: String(err) }));
    }
  }
}

/** One shared promise per database so concurrent first requests do not race DDL. */
export function ensureSchema(db: D1Database, demo = ""): Promise<void> {
  const paused = readLimitUntil.get(db) ?? 0;
  if (paused > Date.now()) return Promise.reject(new D1ReadLimit());
  let job = pending.get(db);
  if (!job) {
    job = apply(db, demo).catch((err) => {
      pending.delete(db);
      if (isReadLimit(err)) readLimitUntil.set(db, Date.now() + 60_000);
      throw err;
    });
    pending.set(db, job);
  }
  return job;
}
