import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { idToken } from "./google-fake";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown, token = "", ip = "203.0.113.80") {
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
  expect(created.status).toBe(201);
  const login = await call("POST", "/api/v1/auth/login", { email, password: "patient-pass" });
  expect(login.status).toBe(200);
  const body = login.json as { token: string; user: { id: number } };
  return { token: body.token, id: body.user.id };
}

describe("doctor review and prescriptions", () => {
  it("blocks prescribing until approval and a patient link exist", async () => {
    const doctor = await register("rxdoc@gmail.com", "doctor", "Dr Ada", "203.0.113.81");
    const patient = await register("rxpat@gmail.com", "patient", "Pat", "203.0.113.82");
    const png = btoa("png");
    const bad = await call("POST", "/api/v1/doctor/credentials", {
      license_number: "LIC-1", license_file_name: "a.txt", license_mime_type: "text/plain", license_data_base64: png,
    }, doctor.token);
    expect(bad.status).toBe(400);
    const cred = await call("POST", "/api/v1/doctor/credentials", {
      license_number: "LIC-1", license_file_name: "lic.png", license_mime_type: "image/png", license_data_base64: png,
    }, doctor.token);
    expect(cred.status).toBe(200);
    expect((cred.json as { profile: { verification_status: string } }).profile.verification_status).toBe("pending");
    await call("PUT", "/api/v1/doctor/profile", {
      specialty: "cardiology", hospital: "City Hospital", years_experience: 12, bio: "Heart",
    }, doctor.token);

    const adminLogin = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    const admin = (adminLogin.json as { token: string }).token;
    expect((await call("GET", "/api/v1/admin/doctors?status=pending", undefined, "")).status).toBe(401);
    const early = await call("POST", "/api/v1/patient/select-doctor", { doctor_user_id: doctor.id }, patient.token);
    expect(early.status).toBe(403);
    const before = await call("POST", "/api/v1/doctor/prescriptions", {
      patient_user_id: patient.id, medication_name: "Aspirin", dosage: "100 mg", frequency: "daily", duration_days: 7,
    }, doctor.token);
    expect(before.status).toBe(403);

    const review = await call("POST", `/api/v1/admin/doctors/${doctor.id}/review`, { decision: "approved", review_note: "ok" }, admin);
    expect(review.status).toBe(200);
    const again = await call("POST", `/api/v1/admin/doctors/${doctor.id}/review`, { decision: "approved", review_note: "ok" }, admin);
    expect(again.status).toBe(200);
    const picked = await call("POST", "/api/v1/patient/select-doctor", { doctor_user_id: doctor.id }, patient.token);
    expect(picked.status).toBe(200);
    expect((picked.json as { doctor: { license_data_base64?: string } }).doctor.license_data_base64 ?? "").toBe("");
    const other = await register("rxother@gmail.com", "patient", "Other", "203.0.113.83");
    const unlinked = await call("POST", "/api/v1/doctor/prescriptions", {
      patient_user_id: other.id, medication_name: "Aspirin", dosage: "100 mg", frequency: "daily", duration_days: 7,
    }, doctor.token);
    expect(unlinked.status).toBe(403);
    const rx = await call("POST", "/api/v1/doctor/prescriptions", {
      patient_user_id: patient.id, medication_name: "Aspirin", dosage: "100 mg", frequency: "twice daily", duration_days: 7, instructions: "after food",
    }, doctor.token);
    expect(rx.status).toBe(201);
    const mine = await call("GET", "/api/v1/patient/prescriptions", undefined, patient.token);
    expect(mine.status).toBe(200);
    expect(mine.text).toContain("Aspirin");
    expect(mine.text).toContain("Dr Ada");
  });
});
