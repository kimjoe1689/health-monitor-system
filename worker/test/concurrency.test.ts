import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { allowRegister, failure } from "../src/http";
import { payloadHash, prepare, type MeasureEvent } from "../src/schema";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown, token = "") {
  const headers = new Headers();
  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await SELF.fetch(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

function sample(eventID: string, monotonic = 1000): MeasureEvent {
  return prepare({
    schema_version: "",
    event_id: eventID,
    device_id: "phone-1",
    session_id: "sess-1",
    sensor_address: "AA-BB-CC-DD-EE-01",
    sensor_kind: "heart_rate",
    sensor_model: "H303",
    measurement_type: "heart_rate",
    unit: "bpm",
    monotonic_us: monotonic,
    wall_time_utc: "2026-11-27T08:15:09Z",
    clock_state: "NTP_SYNCED",
    operating_state: "NOMINAL",
    values: { bpm: 72 },
  });
}

function tally(statuses: number[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const status of statuses) {
    out[status] = (out[status] ?? 0) + 1;
  }
  return out;
}

async function count(sql: string): Promise<number> {
  const row = await env.DB.prepare(sql).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

let admin = "";
let device = "";

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM ingest_log"),
    env.DB.prepare("DELETE FROM events"),
    env.DB.prepare("DELETE FROM pairing_codes"),
    env.DB.prepare("DELETE FROM device_tokens"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM devices"),
    env.DB.prepare("DELETE FROM users"),
  ]);
  const login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
  admin = login.json?.token as string;
  await call("POST", "/api/v1/admin/devices", { device_id: "phone-1", name: "phone" }, admin);
  const issued = await call("POST", "/api/v1/admin/devices/phone-1/tokens", {}, admin);
  device = issued.json?.token as string;
});

describe("D1 concurrency and idempotency", () => {
  it("stores one copy when the same event arrives concurrently", async () => {
    const event = sample("evt-race");
    const { hash } = await payloadHash(event);
    const workers = 32;
    const results = await Promise.all(
      Array.from({ length: workers }, () => call("POST", "/api/v1/devices/phone-1/events", { event, payload_hash: hash }, device)),
    );
    const statuses = tally(results.map((r) => r.status));
    expect(statuses).toEqual({ 201: 1, 200: workers - 1 });
    const firstAt = results.find((r) => r.status === 201)?.json?.server_received_at;
    for (const r of results) {
      expect(r.json?.server_received_at).toBe(firstAt);
      expect(r.json?.payload_hash).toBe(hash);
    }
    expect(await count("SELECT COUNT(1) AS n FROM events")).toBe(1);
    expect(await count("SELECT COUNT(1) AS n FROM ingest_log WHERE result = 'stored'")).toBe(1);
    expect(await count("SELECT COUNT(1) AS n FROM ingest_log WHERE result = 'duplicate'")).toBe(workers - 1);
  });

  it("stores every distinct event under concurrency", async () => {
    const n = 40;
    const bodies = await Promise.all(
      Array.from({ length: n }, async (_, i) => {
        const event = sample(`evt-${String(i).padStart(3, "0")}`, i);
        return { event, payload_hash: (await payloadHash(event)).hash };
      }),
    );
    const results = await Promise.all(bodies.map((body) => call("POST", "/api/v1/devices/phone-1/events", body, device)));
    expect(tally(results.map((r) => r.status))).toEqual({ 201: n });
    expect(await count("SELECT COUNT(1) AS n FROM events")).toBe(n);
  });

  it("keeps the first receipt when conflicting payloads race", async () => {
    const bodies = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        const event = sample("evt-contested", 1000 + (i % 3));
        return { event, payload_hash: (await payloadHash(event)).hash };
      }),
    );
    const results = await Promise.all(bodies.map((body) => call("POST", "/api/v1/devices/phone-1/events", body, device)));
    const statuses = tally(results.map((r) => r.status));
    expect(statuses[201]).toBe(1);
    expect((statuses[200] ?? 0) + (statuses[409] ?? 0)).toBe(11);
    const winner = results.find((r) => r.status === 201)?.json?.payload_hash;
    const read = await call("GET", "/api/v1/devices/phone-1/events/evt-contested", undefined, device);
    expect(read.json?.payload_hash).toBe(winner);
    expect(await count("SELECT COUNT(1) AS n FROM events")).toBe(1);
    expect(await count("SELECT COUNT(1) AS n FROM ingest_log")).toBe(12);
  });

  it("redeems a pairing code exactly once under concurrency", async () => {
    const issued = await call("POST", "/api/v1/admin/devices/phone-1/pairing-codes", {}, admin);
    const code = issued.json?.code as string;
    const results = await Promise.all(Array.from({ length: 12 }, () => call("POST", "/api/v1/devices/pair", { code })));
    expect(tally(results.map((r) => r.status))).toEqual({ 201: 1, 400: 11 });
  });

  it("issues a token only for a known device", async () => {
    const missing = await call("POST", "/api/v1/admin/devices/nope/tokens", {}, admin);
    expect(missing.status).toBe(404);
    expect(await count("SELECT COUNT(1) AS n FROM device_tokens WHERE device_id = 'nope'")).toBe(0);
  });

  it("reports readiness and rejects oversized bodies", async () => {
    const ready = await call("GET", "/ready");
    expect(ready.status).toBe(200);
    expect(ready.json?.status).toBe("ready");
    const big = await SELF.fetch(origin + "/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": String((1 << 20) + 1) },
      body: "x".repeat((1 << 20) + 1),
    });
    expect(big.status).toBe(413);
  });

  it("maps transient D1 failures to a retryable 503", async () => {
    const busy = failure(new Error("D1_ERROR: Network connection lost."), "ingest failed");
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("1");
    expect(await busy.json()).toEqual({ error: "server busy" });
    const bug = failure(new Error("UNIQUE constraint failed"), "ingest failed");
    expect(bug.status).toBe(500);
    expect(await bug.json()).toEqual({ error: "ingest failed" });
  });
});

describe("register rate limit", () => {
  it("limits one address and forgets idle ones", () => {
    const start = 1_000_000_000_000;
    for (let i = 0; i < 5; i++) expect(allowRegister("203.0.113.7", start)).toBe(true);
    expect(allowRegister("203.0.113.7", start)).toBe(false);
    expect(allowRegister("203.0.113.7", start + 61_000)).toBe(true);
    for (let i = 0; i < 1100; i++) allowRegister(`198.51.100.${i}`, start);
    // Two minutes later every earlier address is idle and is pruned on the next call.
    expect(allowRegister("192.0.2.1", start + 120_000)).toBe(true);
    expect(allowRegister("198.51.100.1", start + 120_000)).toBe(true);
  });
});
