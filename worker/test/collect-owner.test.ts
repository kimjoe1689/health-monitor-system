import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { idToken } from "./google-fake";
import { payloadHash, prepare } from "../src/schema";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown, token = "") {
  const headers = new Headers({ "cf-connecting-ip": "203.0.113.77" });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await SELF.fetch(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

describe("collected readings keep the account", () => {
  it("stores the account chosen in the console and the account signed in on the client", async () => {
    const login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    expect(login.status, login.text).toBe(200);
    const admin = (login.json as { token: string }).token;
    const users = await call("GET", "/api/v1/admin/users", undefined, admin);
    const doctor = (users.json as { users: { kind: string; id: number; username: string }[] }).users.find((user) => user.username === "doctor1");
    expect(doctor?.kind).toBe("client");
    const made = await call("POST", "/api/v1/admin/devices", { device_id: "web-own", name: "web" }, admin);
    expect(made.status, made.text).toBe(201);
    const issued = await call("POST", "/api/v1/admin/devices/web-own/tokens", {}, admin);
    expect(issued.status, issued.text).toBe(201);
    const deviceToken = (issued.json as { token: string }).token;
    const assigned = await call("POST", "/api/v1/admin/devices/web-own/owner", { kind: "client", id: doctor?.id }, admin);
    expect(assigned.status, assigned.text).toBe(200);
    const event = prepare({
      schema_version: "",
      event_id: "evt-own",
      device_id: "web-own",
      session_id: "sess-own",
      sensor_address: "AA-BB-CC-DD-EE-11",
      sensor_kind: "heart_rate",
      sensor_model: "Magene H303",
      measurement_type: "heart_rate",
      unit: "bpm",
      monotonic_us: 1000,
      wall_time_utc: "2026-12-10T09:00:00Z",
      clock_state: "NTP_SYNCED",
      operating_state: "NOMINAL",
      values: { bpm: 72 },
    });
    const hashed = await payloadHash(event);
    const stored = await call("POST", "/api/v1/devices/web-own/events", { event, payload_hash: hashed.hash }, deviceToken);
    expect(stored.status, stored.text).toBe(201);
    const rows = await call("GET", "/api/v1/dashboard/events", undefined, admin);
    expect(rows.status, rows.text).toBe(200);
    expect(rows.text).toContain(`"owner_username":"doctor1"`);
    const doctorLogin = await call("POST", "/api/v1/auth/login", { username: "doctor2", password: "qwe123" });
    expect(doctorLogin.status, doctorLogin.text).toBe(200);
    const doctorToken = (doctorLogin.json as { token: string }).token;
    const phoneMade = await call("POST", "/api/v1/admin/devices", { device_id: "phone-own", name: "phone" }, admin);
    expect(phoneMade.status, phoneMade.text).toBe(201);
    const phoneIssued = await call("POST", "/api/v1/admin/devices/phone-own/tokens", {}, admin);
    const phoneToken = (phoneIssued.json as { token: string }).token;
    expect((await call("POST", "/api/v1/patient/devices/phone-own/bind", { device_token: phoneToken }, doctorToken)).status).toBe(200);
    const phoneEvent = prepare({ ...event, event_id: "evt-phone", device_id: "phone-own" });
    const phoneHash = await payloadHash(phoneEvent);
    expect((await call("POST", "/api/v1/devices/phone-own/events", { event: phoneEvent, payload_hash: phoneHash.hash }, phoneToken)).status).toBe(201);
    const again = await call("GET", "/api/v1/dashboard/events", undefined, admin);
    expect(again.text).toContain(`"owner_username":"doctor2"`);
    const bound = await call("POST", "/api/v1/auth/google/bind", {
      username: "doctor1",
      password: "qwe123",
      id_token: await idToken("doctor.one@gmail.com"),
    });
    expect(bound.status, bound.text).toBe(200);
    expect(bound.text).toContain("doctor.one@gmail.com");
    const googleLogin = await call("POST", "/api/v1/auth/google", { id_token: await idToken("doctor.one@gmail.com") });
    expect(googleLogin.status, googleLogin.text).toBe(200);
    expect(googleLogin.text).toContain(`"audience":"client"`);
    const one = await call("GET", "/api/v1/dashboard/events?owner=doctor1", undefined, admin);
    expect(one.status, one.text).toBe(200);
    expect(one.text).toContain(`"owner_username":"doctor1"`);
    expect(one.text).not.toContain(`"owner_username":"doctor2"`);
  });
});
