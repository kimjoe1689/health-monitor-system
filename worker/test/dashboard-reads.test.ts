import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { deviceStatuses, listEvents } from "../src/store";
import { person, upload, call } from "./helpers";

/** Counts what D1 would bill. */
function counting(db: D1Database): { db: D1Database; read: () => number } {
  let rows = 0;
  const wrap = (s: D1PreparedStatement): unknown => ({
    bind: (...values: unknown[]) => wrap(s.bind(...values)),
    all: async () => {
      const result = await s.all();
      rows += result.meta.rows_read;
      return result;
    },
    first: async () => {
      const result = await s.all();
      rows += result.meta.rows_read;
      return result.results[0] ?? null;
    },
  });
  return { db: { prepare: (sql: string) => wrap(db.prepare(sql)) } as unknown as D1Database, read: () => rows };
}

describe("the dashboard and the daily row limit of D1", () => {
  it("keeps device numbers right without reading every reading again", async () => {
    const owner = await person("rows.owner", "patient");
    const device = "rows-phone-1";
    const { token } = (await call("POST", "/api/v1/devices/register", { device_id: device, name: "Rows" }, owner.token)).json;
    await upload(device, token, "rows-1");
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
       INSERT INTO events(device_id, event_id, payload_hash, canonical_json, server_received_at, measurement_type, unit, sensor_address, sensor_kind, sensor_model, monotonic_us, clock_state, operating_state, values_json)
       SELECT ?, 'old-' || i, 'h', '{}', '2026-01-01T00:00:00.' || printf('%06d', i) || 'Z', 'heart_rate', 'bpm', '', '', '', 1, 'NTP_SYNCED', 'OLD', '{}' FROM n`,
    ).bind(device).run();
    const { db, read } = counting(env.DB);
    const mine = async () => (await deviceStatuses(db, 60_000)).find((d) => d.device_id === device)!;
    const first = await mine();
    expect(first.event_count).toBe(2001);
    expect(first.operating_state).toBe("NOMINAL");
    expect(first.stale).toBe(false);
    await upload(device, token, "rows-2");
    await upload(device, token, "rows-2");
    const before = read();
    const second = await mine();
    expect(second.event_count).toBe(2002);
    expect(second.duplicate_acks).toBe(1);
    expect(read() - before).toBeLessThan(200);

    const one = counting(env.DB);
    expect((await listEvents(one.db, 100, "nobody.here")).length).toBe(0);
    expect(one.read()).toBeLessThan(200);
  });
});
