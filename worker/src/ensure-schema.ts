import { ENSURE_SQL } from "./ensure-sql";
import { seedTestAccounts } from "./test-accounts";

const pending = new WeakMap<D1Database, Promise<void>>();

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

async function apply(db: D1Database): Promise<void> {
  let failed: unknown = null;
  for (const statement of statements(ENSURE_SQL)) {
    try {
      await db.prepare(statement).run();
    } catch (err) {
      if (benign(err)) continue;
      console.log(JSON.stringify({ level: "error", msg: "ensureSchema statement failed", statement: statement.slice(0, 120), err: String(err) }));
      failed = err;
    }
  }
  // A database that already serves traffic must stay up if one additive
  // statement is rejected. A brand-new database still fails closed.
  if (failed && !(await coreTablesReady(db))) throw failed;
  if (await coreTablesReady(db)) {
    try {
      await seedTestAccounts(db);
    } catch (err) {
      console.log(JSON.stringify({ level: "error", msg: "test accounts were not seeded", err: String(err) }));
    }
  }
}

/** One shared promise per database so concurrent first requests do not race DDL. */
export function ensureSchema(db: D1Database): Promise<void> {
  let job = pending.get(db);
  if (!job) {
    job = apply(db).catch((err) => {
      pending.delete(db);
      throw err;
    });
    pending.set(db, job);
  }
  return job;
}
