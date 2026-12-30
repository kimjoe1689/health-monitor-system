// Rehearses the database upgrade and the way back on local D1 with made-up data.
// Never talks to Cloudflare: every wrangler call has --local.
//   node scripts/rehearse-upgrade.mjs [first new migration, default 0013] [events, default 20000]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getPlatformProxy } from "wrangler";

const first = process.argv[2] ?? "0013";
const events = Number(process.argv[3] ?? 20_000);
const work = mkdtempSync(join(tmpdir(), "bylw-upgrade-"));
const [live, restored, backup] = [join(work, "live"), join(work, "restored"), join(work, "backup.sql")];
for (const dir of [live, restored]) {
  mkdirSync(join(dir, "src"), { recursive: true });
  copyFileSync("wrangler.toml", join(dir, "wrangler.toml"));
}
const files = readdirSync("migrations").filter((name) => name.endsWith(".sql")).sort();
const statements = (names) =>
  names.flatMap((name) => readFileSync(join("migrations", name), "utf8").split(/;\s*(?:\r?\n|$)/).map((part) => part.replace(/--[^\n]*/g, "").trim()).filter(Boolean));
const before = statements(files.filter((name) => name < first));
const added = statements(files.filter((name) => name >= first));

async function withDB(dir, use) {
  const proxy = await getPlatformProxy({ configPath: join(dir, "wrangler.toml"), persist: { path: join(dir, ".wrangler", "state", "v3") } });
  try {
    return await use(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}
const wrangler = (dir, ...args) => execFileSync(process.execPath, [resolve("node_modules", "wrangler", "bin", "wrangler.js"), "d1", ...args, "--local"], { cwd: dir, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
const all = async (db, sql) => (await db.prepare(sql).all()).results;
const schema = async (db) => Object.fromEntries((await all(db, "SELECT type || ' ' || name AS k, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY k")).map((r) => [r.k, r.sql.replace(/\s+/g, " ")]));

/** Row count and hash of every table. */
async function content(db, only) {
  const out = {};
  for (const key of Object.keys(await schema(db)).filter((k) => k.startsWith("table "))) {
    const table = key.slice(6);
    if (only && !(table in only)) continue;
    const hash = createHash("sha256");
    let rows = 0;
    for (let from = 0; ; from += 5000) {
      const page = await all(db, `SELECT * FROM "${table}" ORDER BY rowid LIMIT 5000 OFFSET ${from}`);
      for (const row of page) hash.update(JSON.stringify(row));
      rows += page.length;
      if (page.length < 5000) break;
    }
    out[table] = `${rows} ${hash.digest("hex").slice(0, 16)}`;
  }
  return out;
}
/** What the Worker does after each start: everything again. Answers with the cost. */
async function runAgain(db, list) {
  const cost = { already_there: 0, rows_read: 0, rows_written: 0 };
  for (const sql of list) {
    try {
      const { meta } = await db.prepare(sql).run();
      cost.rows_read += meta.rows_read ?? 0;
      cost.rows_written += meta.rows_written ?? 0;
    } catch (err) {
      if (!/already exists|duplicate column/i.test(String(err))) throw err;
      cost.already_there += 1;
    }
  }
  return cost;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const result = { synthetic_events: events, new_migrations: files.filter((name) => name >= first) };
const old = await withDB(live, async (db) => {
  for (const sql of before) await db.prepare(sql).run();
  const at = "2026-12-01T00:00:00Z";
  await db.batch([
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60) INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, created_at, updated_at) SELECT 'synthetic' || i || '@gmail.com', 'google_email', 'Synthetic ' || i, CASE WHEN i % 10 = 0 THEN 'doctor' WHEN i % 5 = 0 THEN 'caregiver' ELSE 'patient' END, 'x', '${at}', '${at}' FROM n`),
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40) INSERT INTO devices(device_id, name, created_at, owner_user_id) SELECT 'dev-' || i, 'synthetic', '${at}', i FROM n`),
    db.prepare(`INSERT INTO device_tokens(token_hash, device_id, created_at) SELECT 'hash-' || device_id, device_id, '${at}' FROM devices`),
    db.prepare(`INSERT INTO app_sessions(token_hash, app_user_id, expires_at) SELECT 'session-' || id, id, '2027-12-01T00:00:00Z' FROM app_users`),
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${events}) INSERT INTO events(device_id, event_id, payload_hash, canonical_json, server_received_at, measurement_type, unit, sensor_address, sensor_kind, sensor_model, monotonic_us, wall_time_utc, clock_state, operating_state, values_json, owner_user_id)
      SELECT 'dev-' || (i % 40 + 1), 'e-' || i, 'h' || i, '{"synthetic":' || i || '}', strftime('%Y-%m-%dT%H:%M:%SZ', 1764547200 + i * 60, 'unixepoch'), CASE i % 4 WHEN 0 THEN 'blood_pressure' WHEN 1 THEN 'heart_rate' WHEN 2 THEN 'spo2' ELSE 'temperature' END, 'u', 'addr', 'ring', 'Synthetic', i, NULL, 'NTP_SYNCED', 'NOMINAL', '{"bpm":70}', i % 40 + 1 FROM n`),
  ]);
  // The Worker in use has done this at each start, so its own backfills are part of the state before the upgrade.
  await runAgain(db, before);
  return { schema: await schema(db), content: await content(db) };
});

wrangler(live, "export", "bylwapp", "--output", backup);
result.backup_bytes = statSync(backup).size;

await withDB(live, async (db) => {
  const cost = { rows_read: 0, rows_written: 0, ms: 0 };
  for (const sql of added) {
    const { meta } = await db.prepare(sql).run();
    cost.rows_read += meta.rows_read ?? 0;
    cost.rows_written += meta.rows_written ?? 0;
    cost.ms += meta.duration ?? 0;
  }
  result.upgrade_cost = cost;
  const next = await schema(db);
  result.schema_added = Object.keys(next).filter((key) => !(key in old.schema));
  result.schema_changed_or_removed = Object.keys(old.schema).filter((key) => next[key] !== old.schema[key]);
  result.old_rows_unchanged = same(await content(db, old.content), old.content);
  const again = await runAgain(db, [...before, ...added]);
  result.second_run = { ...again, schema_same: same(await schema(db), next), old_rows_unchanged: same(await content(db, old.content), old.content) };
});

wrangler(restored, "execute", "bylwapp", "--file", backup, "--yes");
result.restored_from_backup = await withDB(restored, async (db) => ({ schema_same: same(await schema(db), old.schema), rows_same: same(await content(db), old.content) }));
result.rows = old.content;
rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify(result, null, 2));
const ok = result.schema_changed_or_removed.length === 0 && result.old_rows_unchanged && result.second_run.schema_same && result.second_run.old_rows_unchanged && result.restored_from_backup.schema_same && result.restored_from_backup.rows_same;
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
