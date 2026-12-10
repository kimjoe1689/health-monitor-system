import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://bylw-api.zzjteacher.com";

async function login(username: string) {
  const response = await SELF.fetch(origin + "/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password: "qwe123" }),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

describe("demo role accounts", () => {
  it("signs in without an email and links each patient to one doctor and one caregiver", async () => {
    const doctor = await login("doctor1");
    expect(doctor.status, doctor.text).toBe(200);
    expect(doctor.json.audience).toBe("client");
    expect(doctor.json.role).toBe("doctor");
    expect(doctor.json.email).toBe("");
    const patient = await login("patient1");
    expect(patient.status, patient.text).toBe(200);
    expect(patient.json.role).toBe("patient");
    const caregiver = await login("caregiver1");
    expect(caregiver.status, caregiver.text).toBe(200);
    expect(caregiver.json.role).toBe("caregiver");
    expect((await login("doctor2")).json.role).toBe("doctor");
    expect((await login("patient2")).json.role).toBe("patient");
    expect((await login("caregiver2")).json.role).toBe("caregiver");

    const patients = await SELF.fetch(origin + "/api/v1/doctor/patients", {
      headers: { Authorization: `Bearer ${doctor.json.token}` },
    });
    const patientText = await patients.text();
    expect(patients.status, patientText).toBe(200);
    expect(patientText).toContain("病人1");

    const cared = await SELF.fetch(origin + "/api/v1/caregiver/patients", {
      headers: { Authorization: `Bearer ${caregiver.json.token}` },
    });
    const caredText = await cared.text();
    expect(cared.status, caredText).toBe(200);
    expect(caredText).toContain("病人1");
  });
});
