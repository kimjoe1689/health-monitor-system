import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { chooseAccount, idToken, setGoogle } from "./google-fake";
import { admin, call, collector, nextIP, origin, person, upload, type Person, type Reply } from "./helpers";

const A = "/api/v1/h5";
const PASSWORD = "synthetic-pass-1";

/** Calls the way the page does: session cookie, no bearer token. */
async function web(method: string, path: string, cookie = "", body?: unknown, extra: Record<string, string> = {}): Promise<Reply> {
  return call(method, A + path, body, "", { "x-h5-client": "1", ...(cookie ? { cookie } : {}), ...extra });
}
const cookieOf = (res: Reply) => (res.headers.get("set-cookie") ?? "").split(";")[0];

async function signIn(email: string): Promise<string> {
  const res = await web("POST", "/login", "", { account: email, password: PASSWORD }, { "cf-connecting-ip": nextIP() });
  expect(res.status, res.text).toBe(200);
  return cookieOf(res);
}

const iso = (ms: number) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const minute = (ms: number) => iso(ms).replace(/:\d\dZ$/, ":00Z");

let patient: Person, other: Person, care: Person, doctor: Person;
let pc = "", oc = "", cc = "";
let device = "";
let rx = 0;

beforeAll(async () => {
  [patient, other, care, doctor] = [await person("h5.patient", "patient"), await person("h5.other", "patient"), await person("h5.care", "caregiver"), await person("h5.doctor", "doctor")];
  await call("POST", "/api/v1/doctor/credentials", { license_number: "LIC-H5", license_file_name: "l.png", license_mime_type: "image/png", license_data_base64: btoa("png") }, doctor.token);
  expect((await call("POST", `/api/v1/admin/doctors/${doctor.id}/review`, { decision: "approved" }, await admin())).status).toBe(200);
  expect((await call("POST", "/api/v1/patient/select-doctor", { doctor_user_id: doctor.id }, patient.token)).status).toBe(200);
  const made = await call("POST", "/api/v1/doctor/prescriptions", { patient_user_id: patient.id, medication_name: "Synthetic Tablet", dosage: "5 mg", frequency: "Once a day after breakfast", duration_days: 30, instructions: "Take with water" }, doctor.token);
  expect(made.status, made.text).toBe(201);
  rx = (made.json.prescription ?? made.json).id;
  device = await collector("h5-dev-1", patient.token);
  pc = await signIn(patient.email);
  oc = await signIn(other.email);
  cc = await signIn(care.email);
  const linked = await web("POST", "/caregivers", pc, { account: care.email });
  expect(linked.status, linked.text).toBe(200);
}, 30_000);

describe("H5 session", () => {
  it("keeps the token in an HttpOnly cookie and out of the body", async () => {
    const res = await web("POST", "/login", "", { account: patient.email, password: PASSWORD }, { "cf-connecting-ip": nextIP() });
    const set = res.headers.get("set-cookie") ?? "";
    for (const part of ["HttpOnly", "SameSite=Strict", "Secure", "Path=/api/v1/h5", "Max-Age=43200"]) expect(set).toContain(part);
    expect(res.text).not.toContain(cookieOf(res).split("=")[1]);
    expect(res.text).not.toContain("token");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects a wrong password, a doctor, a missing cookie and a bearer token", async () => {
    expect((await web("POST", "/login", "", { account: patient.email, password: "wrong-pass" }, { "cf-connecting-ip": nextIP() })).status).toBe(401);
    const doc = await web("POST", "/login", "", { account: doctor.email, password: PASSWORD }, { "cf-connecting-ip": nextIP() });
    expect(doc.status).toBe(403);
    expect(doc.headers.get("set-cookie")).toBeNull();
    expect((await web("GET", "/me")).status).toBe(401);
    expect((await call("GET", `${A}/me`, undefined, patient.token)).status, "the cookie is the only credential here").toBe(401);
    expect((await call("GET", "/api/v1/auth/me", undefined, "", { cookie: pc })).status, "the cookie means nothing elsewhere").toBe(401);
  });

  it("limits password guesses", async () => {
    const ip = nextIP();
    let status = 0;
    let retry: string | null = null;
    for (let i = 0; i < 12 && status !== 429; i += 1) {
      const res = await web("POST", "/login", "", { account: "h5.nobody@gmail.com", password: `guess-${i}` }, { "cf-connecting-ip": ip });
      status = res.status;
      retry = res.headers.get("retry-after");
    }
    expect(status).toBe(429);
    expect(Number(retry)).toBeGreaterThan(0);
  });

  it("refuses writes that a foreign page could send", async () => {
    const body = { time: "08:00", zone: ZONE };
    expect((await call("POST", `${A}/medications/${rx}/reminders`, body, "", { cookie: pc })).status, "no client header").toBe(403);
    expect((await web("POST", `/medications/${rx}/reminders`, pc, body, { origin: "https://evil.example" })).status, "foreign origin").toBe(403);
    const pre = await SELF.fetch(`${origin}${A}/me`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "GET", "access-control-request-headers": "x-h5-client" } });
    expect(pre.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("ends one session, all sessions, expired and disabled sessions on the server", async () => {
    const user = await person("h5.sessions", "patient");
    const [a, b, c] = [await signIn(user.email), await signIn(user.email), await signIn(user.email)];
    const out = await web("POST", "/logout", a, {});
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await web("GET", "/me", a)).status, "signed out").toBe(401);
    expect((await web("GET", "/me", b)).status, "other session stays").toBe(200);
    await web("POST", "/logout", b, { all: true });
    expect((await web("GET", "/me", c)).status, "all sessions").toBe(401);
    expect((await call("GET", "/api/v1/auth/me", undefined, user.token)).status, "healthApp session too").toBe(401);
    const d = await signIn(user.email);
    await env.DB.prepare("UPDATE app_sessions SET expires_at = '2026-01-01T00:00:00Z' WHERE app_user_id = ?").bind(user.id).run();
    expect((await web("GET", "/me", d)).status, "expired").toBe(401);
    const e = await signIn(user.email);
    await env.DB.prepare("UPDATE app_users SET status = 'disabled' WHERE id = ?").bind(user.id).run();
    expect((await web("GET", "/me", e)).status, "disabled").toBe(401);
  });
});

describe("H5 access to patients", () => {
  const reads = ["/overview", "/records", "/trends?type=heart_rate", "/export.csv", "/medications", "/devices"];
  const about = (path: string, id: number) => `${path}${path.includes("?") ? "&" : "?"}patient_id=${id}`;

  it("lets the patient and a linked caregiver in, and nobody else", async () => {
    for (const path of reads) {
      expect((await web("GET", path, pc)).status, `self ${path}`).toBe(200);
      expect((await web("GET", about(path, patient.id), cc)).status, `caregiver ${path}`).toBe(200);
      expect((await web("GET", about(path, patient.id), oc)).status, `other patient ${path}`).toBe(403);
      expect((await web("GET", about(path, other.id), cc)).status, `caregiver of someone else ${path}`).toBe(403);
      expect((await web("GET", about(path, patient.id))).status, `signed out ${path}`).toBe(401);
    }
    expect((await web("GET", "/overview", cc)).status, "a caregiver has no readings of their own here").toBe(403);
    expect((await web("GET", "/overview?patient_id=1%20OR%201=1", pc)).status).toBe(400);
  });

  it("keeps patient-only actions from caregivers", async () => {
    expect((await web("GET", "/caregivers", cc)).status).toBe(403);
    expect((await web("POST", "/devices/h5-dev-1/unbind", cc, {})).status).toBe(403);
  });

  it("stops a caregiver at once when the patient removes them", async () => {
    const helper = await person("h5.helper", "caregiver");
    const hc = await signIn(helper.email);
    expect((await web("POST", "/caregivers", pc, { account: helper.email })).status).toBe(200);
    expect((await web("GET", `/overview?patient_id=${patient.id}`, hc)).status).toBe(200);
    expect((await web("DELETE", `/caregivers/${helper.id}`, pc)).status).toBe(200);
    expect((await web("GET", `/overview?patient_id=${patient.id}`, hc)).status).toBe(403);
    expect((await web("POST", "/caregivers", pc, { account: "h5.nobody.here" })).status).toBe(404);
  });
});

describe("H5 readings", () => {
  it("says there is nothing when there is nothing", async () => {
    expect((await web("GET", "/overview", oc)).json).toMatchObject({ last_received_at: null, latest: [] });
    expect((await web("GET", "/records", oc)).json).toEqual({ records: [], next_cursor: null });
    expect((await web("GET", "/trends?type=heart_rate", oc)).json.points).toEqual([]);
  });

  it("shows an upload from the collector with both times and honest labels", async () => {
    const now = iso(-60_000);
    expect((await upload("h5-dev-1", device, "h5-bp-old", { wall_time_utc: iso(-3 * 86400_000), values: { systolic: 150, diastolic: 95, pulse: 80 } })).status).toBe(201);
    expect((await upload("h5-dev-1", device, "h5-bp-now", { wall_time_utc: now })).status).toBe(201);
    const view = (await web("GET", "/overview", pc)).json;
    expect(view.latest).toHaveLength(1);
    expect(view.latest[0]).toMatchObject({ type: "blood_pressure", measured_at: now, uploaded_late: false, out_of_range: false, values: { systolic: 128, diastolic: 82 } });
    const list = (await web("GET", "/records?type=blood_pressure", pc)).json.records;
    expect(list[1]).toMatchObject({ uploaded_late: true, out_of_range: true, out_of_date: true, assessment: { status: "needs_attention", reference_range: "90–134 / 60–84 mmHg" } });
    expect(view.latest[0]).toMatchObject({ out_of_date: false, assessment: { status: "within_range", review_status: "pending_medical_validation" } });
    // The chart needs no status, so trends stay small.
    expect((await web("GET", "/trends?type=blood_pressure", pc)).json.points[0]).not.toHaveProperty("assessment");
  });

  it("finds the newest readings through an index, however long the history is", async () => {
    const plan = async (extra: string) => {
      const rows = await env.DB.prepare(`EXPLAIN QUERY PLAN SELECT e.event_id, MIN(COALESCE(e.wall_time_utc, e.server_received_at), e.server_received_at) AS at FROM events e WHERE e.owner_user_id = 1 AND e.measurement_type IN ('blood_pressure', 'heart_rate', 'spo2', 'temperature', 'steps') ${extra} ORDER BY at DESC, e.device_id DESC, e.event_id DESC LIMIT 1`).all<{ detail: string }>();
      return rows.results.map((r) => r.detail).join("; ");
    };
    expect(await plan("AND e.measurement_type = 'heart_rate'")).toMatch(/idx_events_vitals_type/);
    expect(await plan("AND e.measurement_type = 'heart_rate'")).not.toContain("TEMP B-TREE");
    expect(await plan("")).toMatch(/idx_events_vitals_time/);
    expect(await plan("")).not.toContain("TEMP B-TREE");
  });

  it("does not let a clock that runs ahead keep one reading on top, and keeps both times", async () => {
    const user = await person("h5.ahead", "patient");
    const token = await collector("h5-dev-ahead", user.token);
    const cookie = await signIn(user.email);
    const send = async (id: string, wall: string | null, bpm: number) => {
      const res = await upload("h5-dev-ahead", token, id, { measurement_type: "heart_rate", sensor_kind: "heart_rate", unit: "bpm", wall_time_utc: wall, ...(wall ? {} : { clock_state: "UNSET" }), values: { bpm } });
      expect(res.status, res.text).toBe(201);
      // Receipt times are in milliseconds. Two in the same one would have no order.
      await new Promise((done) => setTimeout(done, 5));
    };
    const ahead = iso(365 * 86400_000);
    await send("a-year-ahead", ahead, 61);
    await send("a-small-difference", iso(4 * 60_000), 62);
    await send("over-the-tolerance", iso(6 * 60_000), 63);
    await send("yesterday", iso(-86400_000 + 60_000), 64);
    await send("no-clock", null, 65);
    const list = (await web("GET", "/records", cookie)).json.records;
    expect(list.map((r: { values: { bpm: number } }) => r.values.bpm)).toEqual([65, 63, 62, 61, 64]);
    expect(list.map((r: { clock_ahead: boolean }) => r.clock_ahead)).toEqual([false, true, false, true, false]);
    expect(list[3], "the device time is not changed").toMatchObject({ measured_at: ahead, at: list[3].received_at, uploaded_late: false, out_of_date: false });
    const stored = await env.DB.prepare("SELECT wall_time_utc, server_received_at FROM events WHERE event_id = 'a-year-ahead'").first<{ wall_time_utc: string; server_received_at: string }>();
    expect(stored!.wall_time_utc).toBe(ahead);
    expect(Math.abs(Date.parse(stored!.server_received_at) - Date.now())).toBeLessThan(60_000);
    // Two days later the reading is old, whatever its device said.
    await env.DB.prepare("UPDATE events SET server_received_at = ? WHERE event_id = 'a-year-ahead'").bind(iso(-2 * 86400_000)).run();
    const old = (await web("GET", "/records", cookie)).json.records.at(-1);
    expect(old).toMatchObject({ values: { bpm: 61 }, out_of_date: true, clock_ahead: true });
    // A period that ends today does not lose it, and the chart stays in time order.
    expect((await web("GET", `/records?to=${iso(0)}`, cookie)).json.records).toHaveLength(5);
    const points = (await web("GET", "/trends?type=heart_rate", cookie)).json.points.map((p: { at: string }) => Date.parse(p.at));
    expect(points).toEqual([...points].sort((x, y) => x - y));
    expect(Math.max(...points)).toBeLessThanOrEqual(Date.now());
  });

  it("does not judge a kPa reading by the mmHg range", async () => {
    const user = await person("h5.kpa", "patient");
    const token = await collector("h5-dev-kpa", user.token);
    expect((await upload("h5-dev-kpa", token, "h5-kpa", { unit: "kPa", wall_time_utc: iso(-60_000), values: { systolic: 16.5, diastolic: 10.6 } })).status).toBe(201);
    expect((await web("GET", "/overview", await signIn(user.email))).json.latest[0]).toMatchObject({ unit: "kPa", out_of_range: null, assessment: { status: "not_rated", reason: "unit" } });
  });

  it("filters, pages without gaps and draws trends in time order", async () => {
    for (let i = 0; i < 7; i += 1) {
      const res = await upload("h5-dev-1", device, `h5-hr-${i}`, { measurement_type: "heart_rate", sensor_kind: "heart_rate", unit: "bpm", wall_time_utc: iso(-(i + 1) * 86400_000), values: { bpm: 70 + i } });
      expect(res.status, res.text).toBe(201);
    }
    const seen: number[] = [];
    let cursor = "";
    for (let page = 0; page < 5; page += 1) {
      const res = await web("GET", `/records?type=heart_rate&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, pc);
      seen.push(...res.json.records.map((r: { values: { bpm: number } }) => r.values.bpm));
      cursor = res.json.next_cursor ?? "";
      if (!cursor) break;
    }
    expect(seen).toEqual([70, 71, 72, 73, 74, 75, 76]);
    const ranged = await web("GET", `/records?type=heart_rate&from=${iso(-3.5 * 86400_000)}&to=${iso(-1.5 * 86400_000)}`, pc);
    expect(ranged.json.records.map((r: { values: { bpm: number } }) => r.values.bpm)).toEqual([71, 72]);
    const trend = await web("GET", `/trends?type=heart_rate&from=${iso(-30 * 86400_000)}`, pc);
    expect(trend.json.points.map((r: { values: { bpm: number } }) => r.values.bpm)).toEqual([76, 75, 74, 73, 72, 71, 70]);
    for (const bad of ["type=visit", "from=yesterday", "cursor=x|y|z"]) expect((await web("GET", `/records?${bad}`, pc)).status, bad).toBe(400);
  });

  it("exports only the asked-for patient and leaves an audit row", async () => {
    const res = await web("GET", `/export.csv?patient_id=${patient.id}&type=heart_rate`, cc);
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(res.text.trim().split("\n")).toHaveLength(8);
    const row = await env.DB.prepare("SELECT actor_id, patient_user_id FROM access_audit WHERE action = 'record.export' ORDER BY id DESC LIMIT 1").first();
    expect(row).toMatchObject({ actor_id: care.id, patient_user_id: patient.id });
  });
});

const ZONE = "Asia/Manila";

describe("H5 medications", () => {
  it("keeps the doctor's wording and assumes no time", async () => {
    const { medications } = (await web("GET", "/medications", pc)).json;
    expect(medications).toHaveLength(1);
    expect(medications[0]).toMatchObject({ name: "Synthetic Tablet", frequency: "Once a day after breakfast", reminders: [], status: "active" });
  });

  it("stores reminder times without touching the prescription", async () => {
    const before = await env.DB.prepare("SELECT * FROM prescriptions WHERE id = ?").bind(rx).first();
    const made = await web("POST", `/medications/${rx}/reminders`, pc, { time: "08:00", zone: ZONE });
    expect(made.status, made.text).toBe(201);
    expect((await web("POST", `/medications/${rx}/reminders`, cc, { time: "08:00", zone: ZONE })).status, "same time again").toBe(200);
    for (const time of ["8:00", "24:00", "", "08:00:00"]) expect((await web("POST", `/medications/${rx}/reminders`, pc, { time, zone: ZONE })).status, time).toBe(400);
    for (const hour of ["09", "10", "11", "12", "13"]) expect((await web("POST", `/medications/${rx}/reminders`, pc, { time: `${hour}:00`, zone: ZONE })).status).toBe(201);
    expect((await web("POST", `/medications/${rx}/reminders`, pc, { time: "14:00", zone: ZONE })).status, "seventh").toBe(409);
    expect((await web("DELETE", `/reminders/${made.json.reminder.id}`, oc)).status, "other patient").toBe(404);
    expect((await web("DELETE", `/reminders/${made.json.reminder.id}`, pc)).status).toBe(200);
    expect(await env.DB.prepare("SELECT * FROM prescriptions WHERE id = ?").bind(rx).first()).toEqual(before);
  });

  it("records taken or skipped once, never missed", async () => {
    const at = minute(-3600_000);
    const first = await web("POST", `/medications/${rx}/intakes`, cc, { scheduled_time: at, status: "taken" });
    expect(first.status, first.text).toBe(200);
    expect(first.json.intake).toMatchObject({ status: "taken", confirmed_by_role: "caregiver" });
    const again = await web("POST", `/medications/${rx}/intakes`, pc, { scheduled_time: at, status: "skipped" });
    expect(again.json.intake).toMatchObject({ id: first.json.intake.id, status: "taken" });
    expect((await web("POST", `/medications/${rx}/intakes`, pc, { scheduled_time: at, status: "missed" })).status).toBe(400);
    expect((await web("POST", `/medications/${rx}/intakes`, pc, { scheduled_time: iso(-72 * 3600_000), status: "taken" })).status).toBe(400);
    expect((await web("POST", `/medications/${rx}/intakes`, oc, { scheduled_time: at, status: "taken" })).status).toBe(404);
    const seen = await call("GET", `/api/v1/doctor/prescriptions/${rx}/intakes`, undefined, doctor.token);
    expect(seen.json.intakes, "the doctor sees the same record").toHaveLength(1);
  });

  it("keeps doses of other times and other medicines apart, and one dose once", async () => {
    const made = await call("POST", "/api/v1/doctor/prescriptions", { patient_user_id: patient.id, medication_name: "Synthetic Capsule", dosage: "1", frequency: "Twice a day", duration_days: 30 }, doctor.token);
    const second = (made.json.prescription ?? made.json).id as number;
    const take = (id: number, scheduled_time: string) => web("POST", `/medications/${id}/intakes`, pc, { scheduled_time, status: "taken" });
    const [morning, evening] = [minute(-10 * 3600_000), minute(-2 * 3600_000)];
    const manila = new Date(Date.parse(morning) + 8 * 3600_000).toISOString().replace(/\.\d{3}Z$/, "+08:00");
    const all = await Promise.all([
      ...[morning, morning, manila, morning.replace(/:00Z$/, ":42Z"), morning.replace("Z", ".000Z")].map((at) => take(second, at)),
      take(second, evening),
      take(rx, morning),
    ]);
    for (const res of all) expect(res.status, res.text).toBe(200);
    const ids = all.map((res) => res.json.intake.id as number);
    expect(new Set(ids.slice(0, 5)).size, "the same dose, sent five times in four ways").toBe(1);
    expect(new Set(ids).size, "another time and another medicine are other doses").toBe(3);
    const rows = await env.DB.prepare("SELECT scheduled_time FROM prescription_intakes WHERE prescription_id = ? ORDER BY scheduled_time").bind(second).all<{ scheduled_time: string }>();
    expect(rows.results.map((r) => r.scheduled_time)).toEqual([morning, evening]);
    expect((await take(second, iso(25 * 3600_000))).status, "a day ahead").toBe(400);
    await env.DB.batch([env.DB.prepare("DELETE FROM prescription_intakes WHERE prescription_id = ?").bind(second), env.DB.prepare("DELETE FROM prescriptions WHERE id = ?").bind(second)]);
  });

  it("needs a real time zone and gives it back", async () => {
    for (const zone of ["", "Mars/Base", "x".repeat(80)]) expect((await web("POST", `/medications/${rx}/reminders`, pc, { time: "07:00", zone })).status, zone).toBe(400);
    const made = await web("POST", `/medications/${rx}/reminders`, cc, { time: "07:00", zone: ZONE });
    expect([200, 201, 409]).toContain(made.status);
    const { medications } = (await web("GET", "/medications", pc)).json;
    for (const r of medications[0].reminders) expect(r.zone).toBe(ZONE);
  });

  it("ends a course after the prescribed days", async () => {
    const kept = await env.DB.prepare("SELECT created_at FROM prescriptions WHERE id = ?").bind(rx).first<{ created_at: string }>();
    await env.DB.prepare("UPDATE prescriptions SET created_at = ? WHERE id = ?").bind(iso(-30 * 24 * 3600_000 - 3600_000), rx).run();
    expect((await web("GET", "/medications", pc)).json.medications[0].status).toBe("ended");
    expect((await web("POST", `/medications/${rx}/reminders`, pc, { time: "06:00", zone: ZONE })).status).toBe(409);
    expect((await web("POST", `/medications/${rx}/intakes`, pc, { scheduled_time: minute(0), status: "taken" })).status, "after the end").toBe(409);
    expect((await web("POST", `/medications/${rx}/intakes`, pc, { scheduled_time: minute(-7200_000), status: "taken" })).status, "last dose, written down late").toBe(200);
    await env.DB.prepare("UPDATE prescriptions SET created_at = ? WHERE id = ?").bind(kept!.created_at, rx).run();
  });

  it("does not accept doses for a stopped prescription", async () => {
    await env.DB.prepare("UPDATE prescriptions SET status = 'cancelled' WHERE id = ?").bind(rx).run();
    expect((await web("POST", `/medications/${rx}/intakes`, pc, { scheduled_time: minute(0), status: "taken" })).status).toBe(409);
    await env.DB.prepare("UPDATE prescriptions SET status = 'active' WHERE id = ?").bind(rx).run();
  });
});

describe("H5 devices", () => {
  it("lists the phone that signed in, shows its upload, and keeps history after removal", async () => {
    const user = await person("h5.pairing", "patient");
    const uc = await signIn(user.email);
    const id = "h5-own-phone";
    const phone = await collector(id, user.token);
    expect((await upload(id, phone, "h5-pair-1", { wall_time_utc: iso(-30_000) })).status).toBe(201);
    const list = (await web("GET", "/devices", uc)).json.collectors;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, authorised: true, sensors: [{ model: "Synthetic BP" }] });
    expect((await web("POST", `/devices/${id}/unbind`, oc, {})).status).toBe(404);
    expect((await web("POST", `/devices/${id}/unbind`, uc, {})).status).toBe(200);
    expect((await web("GET", "/devices", uc)).json.collectors).toEqual([]);
    expect((await web("GET", "/records", uc)).json.records).toHaveLength(1);
    expect((await upload(id, phone, "h5-pair-2")).status, "token ended with the binding").toBe(401);
  });
});

describe("H5 Google sign-in", () => {
  const go = (path: string, cookie = "") => call("GET", path, undefined, "", cookie ? { cookie } : {});

  it("uses its own callback, checks state and leaves healthApp's flow alone", async () => {
    await setGoogle("google_login_enabled", "false");
    expect((await go("/h5/google/start")).headers.get("location")).toBe("/h5/login?error=google_off");
    await idToken("h5.google@gmail.com"); // turns Google sign-in on
    const start = await go("/h5/google/start");
    const target = new URL(start.headers.get("location") ?? "", origin);
    expect(target.host).toBe("accounts.google.com");
    expect(target.searchParams.get("redirect_uri")).toBe(`${origin}/h5/google/callback`);
    const state = target.searchParams.get("state")!;
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    const code = () => chooseAccount("h5.google@gmail.com", target);
    const jar = cookieOf(start);
    expect(start.headers.get("set-cookie")).toContain("HttpOnly");
    expect((await go("/h5/google/callback?code=x&state=forged", jar)).headers.get("location")).toBe("/h5/login?error=google");
    expect((await go(`/h5/google/callback?code=${await code()}&state=${state}`)).headers.get("location"), "no cookie").toBe("/h5/login?error=google");
    expect((await go(`/h5/google/callback?code=${await code()}&state=${state}`, jar)).headers.get("location")).toBe("/h5/login?error=google_unbound");
    const wrongNonce = await chooseAccount("h5.google@gmail.com", target, { claims: { nonce: "other" } });
    expect((await go(`/h5/google/callback?code=${wrongNonce}&state=${state}`, jar)).headers.get("location")).toBe("/h5/login?error=google");
    await person("h5.google", "patient");
    const done = await go(`/h5/google/callback?code=${await code()}&state=${state}`, jar);
    expect(done.headers.get("location")).toBe("/h5/home");
    const session = /h5_session=[^;]+/.exec(done.headers.get("set-cookie") ?? "")?.[0] ?? "";
    expect((await web("GET", "/me", session)).json.user.email).toBe("h5.google@gmail.com");
  });
});
