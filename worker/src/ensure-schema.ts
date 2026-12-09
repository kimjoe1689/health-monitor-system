import { ENSURE_SQL } from "./ensure-sql";
import { WIDEN_ROLE_SQL } from "./widen-role-sql";

const pending = new WeakMap<D1Database, Promise<void>>();

function statements(sql: string): string[] {
  return sql
    .split(/;\s*(?:\n|$)/)
    .map((part) => part.replace(/--[^\n]*/g, "").trim())
    .filter((part) => part.length > 0);
}

function benign(err: unknown): boolean {
  const text = String(err).toLowerCase();
  return text.includes("duplicate column") || text.includes("already exists");
}

async function widenRoles(db: D1Database): Promise<void> {
  const row = await db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").first<{ sql: string }>();
  if (row?.sql?.includes("'patient'")) return;
  await db.exec(WIDEN_ROLE_SQL);
}

async function apply(db: D1Database): Promise<void> {
  for (const statement of statements(ENSURE_SQL)) {
    try {
      await db.prepare(statement).run();
    } catch (err) {
      if (!benign(err)) {
        console.log(JSON.stringify({ level: "error", msg: "ensureSchema failed", statement: statement.slice(0, 120), err: String(err) }));
        throw err;
      }
    }
  }
  await widenRoles(db);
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
