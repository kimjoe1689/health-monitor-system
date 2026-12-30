import { SELF } from "cloudflare:test";
import { expect } from "vitest";
import { idToken } from "./google-fake";
import { payloadHash, prepare, type MeasureEvent } from "../src/schema";

export const origin = "https://bylw-api.zzjteacher.com";

export type Reply = { status: number; text: string; json: any; headers: Headers };

export async function call(
  method: string,
  path: string,
  body?: unknown,
  token = "",
  extra: Record<string, string> = {},
): Promise<Reply> {
  const headers = new Headers({ "cf-connecting-ip": "203.0.113.250", ...extra });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await SELF.fetch(origin + path, {
    method,
    headers,
    redirect: "manual",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const isJSON = (response.headers.get("content-type") ?? "").includes("json");
  return { status: response.status, text, json: isJSON && text ? JSON.parse(text) : null, headers: response.headers };
}

let ipSeed = 0;
export function nextIP(): string {
  ipSeed += 1;
  return `198.51.100.${ipSeed % 250}`;
}

export async function admin(): Promise<string> {
  const res = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
  expect(res.status, res.text).toBe(200);
  return res.json.token;
}

export type Person = { id: number; token: string; email: string };

export async function person(name: string, role: string): Promise<Person> {
  const email = `${name}@gmail.com`;
  const password = "synthetic-pass-1";
  const created = await call("POST", "/api/v1/auth/register", { id_token: await idToken(email), password, role, display_name: name }, "", {
    "cf-connecting-ip": nextIP(),
  });
  expect(created.status, created.text).toBe(201);
  const login = await call("POST", "/api/v1/auth/login", { email, password });
  expect(login.status, login.text).toBe(200);
  return { id: created.json.user.id, token: login.json.token, email };
}

export async function upload(
  device: string,
  token: string,
  eventID: string,
  overrides: Partial<MeasureEvent> = {},
): Promise<Reply> {
  const event = prepare({
    schema_version: "",
    event_id: eventID,
    device_id: device,
    session_id: "sess-sec",
    sensor_address: "AA-BB-CC-DD-EE-77",
    sensor_kind: "blood_pressure",
    sensor_model: "Synthetic BP",
    measurement_type: "blood_pressure",
    unit: "mmHg",
    monotonic_us: 1000,
    wall_time_utc: "2026-12-20T08:15:09Z",
    clock_state: "NTP_SYNCED",
    operating_state: "NOMINAL",
    values: { systolic: 128, diastolic: 82, pulse: 70 },
    ...overrides,
  } satisfies MeasureEvent);
  const hashed = await payloadHash(event);
  return call("POST", `/api/v1/devices/${device}/events`, { event, payload_hash: hashed.hash }, token);
}

/** Registers a collector as a signed-in user, the way healthApp does. */
export async function collector(device: string, userToken: string): Promise<string> {
  const res = await call("POST", "/api/v1/devices/register", { device_id: device, name: "synthetic" }, userToken);
  expect(res.status, res.text).toBe(201);
  return res.json.token;
}
