import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { idToken } from "./google-fake";
import { payloadHash, prepare, type MeasureEvent } from "../src/schema";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown, token = "", ip = "203.0.113.120") {
  const headers = new Headers({ "cf-connecting-ip": ip });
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

async function register(email: string, role: string, name: string, ip: string) {
  const created = await call("POST", "/api/v1/auth/register", {
    id_token: await idToken(email), password: "patient-pass", role, display_name: name,
  }, "", ip);
  expect(created.status, created.text).toBe(201);
  const login = await call("POST", "/api/v1/auth/login", { email, password: "patient-pass" });
  expect(login.status, login.text).toBe(200);
  const body = login.json as { token: string; user: { id: number } };
  return { token: body.token, id: body.user.id };
}

describe("monitor, google settings, and dose check-in", () => {
  it("lists registered users and masks the google client secret", async () => {
    await register("ada.worker@gmail.com", "patient", "Ada", "203.0.113.121");
    const adminLogin = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    expect(adminLogin.status, adminLogin.text).toBe(200);
    const admin = (adminLogin.json as { token: string }).token;
    const list = await call("GET", "/api/v1/admin/users?email=ada.worker&role=patient", undefined, admin);
    expect(list.status, list.text).toBe(200);
    expect(list.text).toContain("ada.worker@gmail.com");
    const secret = "super-secret-value";
    const saved = await call("PUT", "/api/v1/admin/settings/google-oauth", {
      google_login_enabled: true,
      google_web_client_id: "web-id",
      google_android_client_id: "android-id",
      google_ios_client_id: "ios-id",
      google_redirect_uri: "https://example.test/oauth",
      google_client_secret: secret,
    }, admin);
    expect(saved.status, saved.text).toBe(200);
    expect(saved.text).not.toContain(secret);
    expect(saved.text).toContain("has_client_secret");
    const kept = await call("PUT", "/api/v1/admin/settings/google-oauth", {
      google_login_enabled: true,
      google_web_client_id: "web-id",
      google_client_secret: "",
    }, admin);
    expect(kept.status, kept.text).toBe(200);
    expect(kept.text).not.toContain(secret);
    expect((kept.json as { has_client_secret: boolean }).has_client_secret).toBe(true);
    const pub = await call("GET", "/api/v1/auth/google/config");
    expect(pub.status).toBe(200);
    expect(pub.text).not.toContain(secret);
    expect(pub.text).not.toContain("https://example.test/oauth");
    expect(pub.text).toContain("google_redirect_uri");
    expect((pub.json as { enabled: boolean; google_web_client_id: string }).enabled).toBe(true);
    expect((pub.json as { google_web_client_id: string }).google_web_client_id).toBe("web-id");
  });

  it("lets an approved linked doctor read metrics and keeps dose check-in idempotent", async () => {
    const doctor = await register("doc.worker@gmail.com", "doctor", "Dr Ada", "203.0.113.131");
    const patient = await register("pat.worker@gmail.com", "patient", "Pat", "203.0.113.132");
    const care = await register("care.worker@gmail.com", "caregiver", "Care", "203.0.113.133");
    const png = btoa("png");
    expect((await call("POST", "/api/v1/doctor/credentials", {
      license_number: "LIC-W", license_file_name: "lic.png", license_mime_type: "image/png", license_data_base64: png,
    }, doctor.token)).status).toBe(200);
    expect((await call("GET", `/api/v1/doctor/patients/${patient.id}/metrics`, undefined, doctor.token)).status).toBe(403);
    const adminLogin = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    const admin = (adminLogin.json as { token: string }).token;
    expect((await call("POST", `/api/v1/admin/doctors/${doctor.id}/review`, { decision: "approved" }, admin)).status).toBe(200);
    expect((await call("GET", `/api/v1/doctor/patients/${patient.id}/metrics`, undefined, doctor.token)).status).toBe(403);
    expect((await call("POST", "/api/v1/patient/select-doctor", { doctor_user_id: doctor.id }, patient.token)).status).toBe(200);

    const registered = await call("POST", "/api/v1/devices/register", { device_id: "ring-worker", name: "ring" }, patient.token);
    expect(registered.status, registered.text).toBe(201);
    const deviceToken = (registered.json as { token: string }).token;
    const event = prepare({
      schema_version: "",
      event_id: "evt-worker",
      device_id: "ring-worker",
      session_id: "sess-worker",
      sensor_address: "AA-BB-CC-DD-EE-09",
      sensor_kind: "blood_pressure",
      sensor_model: "Yuwell YE680B",
      measurement_type: "blood_pressure",
      unit: "mmHg",
      monotonic_us: 1000,
      wall_time_utc: "2026-12-05T08:15:09Z",
      clock_state: "NTP_SYNCED",
      operating_state: "NOMINAL",
      values: { systolic: 180, diastolic: 110, pulse: 72 },
    } satisfies MeasureEvent);
    const hashed = await payloadHash(event);
    const stored = await call("POST", "/api/v1/devices/ring-worker/events", { event, payload_hash: hashed.hash }, deviceToken);
    expect(stored.status, stored.text).toBe(201);
    expect((await call("POST", "/api/v1/patient/devices/ring-worker/bind", undefined, patient.token)).status).toBe(200);
    const metrics = await call("GET", `/api/v1/doctor/patients/${patient.id}/metrics?type=blood_pressure`, undefined, doctor.token);
    expect(metrics.status, metrics.text).toBe(200);
    expect((metrics.json as { metrics: unknown[] }).metrics[0]).toMatchObject({ out_of_range: true, out_of_date: true, assessment: { status: "prompt_assessment", reference_range: "90–134 / 60–84 mmHg" } });

    const rx = await call("POST", "/api/v1/doctor/prescriptions", {
      patient_user_id: patient.id, medication_name: "Aspirin", dosage: "100 mg", frequency: "daily", duration_days: 7,
      reference_event_id: "evt-worker", reference_note: "blood_pressure",
    }, doctor.token);
    expect(rx.status, rx.text).toBe(201);
    const rxID = (rx.json as { prescription: { id: number } }).prescription.id;
    expect((await call("POST", "/api/v1/patient/caregivers", { email: "care.worker@gmail.com" }, patient.token)).status).toBe(200);
    const mine = await call("GET", "/api/v1/patient/caregivers", undefined, patient.token);
    expect(mine.text).toContain("care.worker@gmail.com");
    const patients = await call("GET", "/api/v1/caregiver/patients", undefined, care.token);
    expect(patients.text).toContain("pat.worker@gmail.com");
    const seen = await call("GET", `/api/v1/caregiver/prescriptions?patient_user_id=${patient.id}`, undefined, care.token);
    expect(seen.status, seen.text).toBe(200);
    expect(seen.text).toContain("Aspirin");

    const slot = "2026-12-05T08:00:00Z";
    const marks = await Promise.all([0, 1, 2, 3].map((i) => call("POST", `/api/v1/prescriptions/${rxID}/intake`, {
      scheduled_time: slot, status: "taken", note: "on time",
    }, i % 2 === 0 ? patient.token : care.token)));
    const ids = marks.map((mark) => {
      expect(mark.status, mark.text).toBe(200);
      return (mark.json as { intake: { id: number } }).intake.id;
    });
    expect(new Set(ids).size).toBe(1);
    // A day in UTC starts at 08:00 in Manila. The time asked for decides, not the date.
    const doses = async (path: string, token: string) => (await call("GET", path, undefined, token)).json as { intakes: unknown[] };
    const about = `/api/v1/caregiver/prescriptions?patient_user_id=${patient.id}`;
    expect((await doses("/api/v1/patient/prescriptions", patient.token)).intakes, "released apps still get the UTC day").toHaveLength(0);
    for (const [path, token] of [["/api/v1/patient/prescriptions?", patient.token], [`${about}&`, care.token]] as const) {
      expect((await doses(`${path}since=2026-12-05T08:00:00Z`, token)).intakes).toHaveLength(1);
      expect((await doses(`${path}since=2026-12-05T16:00:00%2B08:00`, token)).intakes).toHaveLength(1);
      expect((await doses(`${path}since=2026-12-05T08:01:00Z`, token)).intakes).toHaveLength(0);
      expect((await call("GET", `${path}since=yesterday`, undefined, token)).status).toBe(400);
    }
    expect((await call("POST", `/api/v1/prescriptions/${rxID}/intake`, { scheduled_time: "this morning" }, patient.token)).status).toBe(400);
    const take = (body: Record<string, string>) => call("POST", `/api/v1/prescriptions/${rxID}/intake`, body, patient.token);
    expect((await take({ scheduled_time: new Date(Date.now() + 25 * 3600_000).toISOString() })).status, "a day ahead").toBe(400);
    for (const same of ["2026-12-05T16:00:00+08:00", "2026-12-05T08:00:41Z"]) expect((await take({ scheduled_time: same })).json.intake.id, same).toBe(ids[0]);
    const later = await take({ scheduled_time: "2026-12-05T20:00:00Z" });
    expect(later.json.intake.id, "a second dose on the same day").not.toBe(ids[0]);
    expect((await take({})).json.intake.scheduled_time, "no time means this minute").toMatch(/:00Z$/);
    const log = await call("GET", `/api/v1/doctor/prescriptions/${rxID}/intakes`, undefined, doctor.token);
    expect(log.status, log.text).toBe(200);
    expect(log.text).toContain("taken");
  });
});
