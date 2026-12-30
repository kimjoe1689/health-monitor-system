import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { network } from "../src/security";
import { chooseAccount } from "./google-fake";
import { admin, call, collector, nextIP, person, upload } from "./helpers";

async function linkedDoctor(name: string, patientToken: string): Promise<{ id: number; token: string }> {
  const doctor = await person(name, "doctor");
  await call("POST", "/api/v1/doctor/credentials", {
    license_number: "LIC-S", license_file_name: "lic.png", license_mime_type: "image/png", license_data_base64: btoa("png"),
  }, doctor.token);
  const review = await call("POST", `/api/v1/admin/doctors/${doctor.id}/review`, { decision: "approved" }, await admin());
  expect(review.status, review.text).toBe(200);
  const select = await call("POST", "/api/v1/patient/select-doctor", { doctor_user_id: doctor.id }, patientToken);
  expect(select.status, select.text).toBe(200);
  return doctor;
}

async function audits(action: string, subject: string): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(1) AS n FROM access_audit WHERE action = ? AND subject_id = ?").bind(action, subject).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

describe("P0-1 device registration", () => {
  it("does not hand out a token for an existing device to someone who only knows its id", async () => {
    const owner = await person("sec.owner1", "patient");
    const thief = await person("sec.thief1", "patient");
    await collector("sec-dev-1", owner.token);
    const anonymous = await call("POST", "/api/v1/devices/register", { device_id: "sec-dev-1", name: "x" });
    expect(anonymous.status, "anonymous re-registration").toBe(401);
    expect(anonymous.text).not.toContain("token\":");
    const other = await call("POST", "/api/v1/devices/register", { device_id: "sec-dev-1", name: "x" }, thief.token);
    expect(other.status, "another account re-registers").toBe(403);
    const name = await env.DB.prepare("SELECT name FROM devices WHERE device_id = 'sec-dev-1'").first<{ name: string }>();
    expect(name?.name).toBe("synthetic");
  });

  it("requires an authorised caller for a new device", async () => {
    const res = await call("POST", "/api/v1/devices/register", { device_id: "sec-dev-new", name: "x" });
    expect(res.status).toBe(401);
    expect(await env.DB.prepare("SELECT 1 FROM devices WHERE device_id = 'sec-dev-new'").first()).toBeNull();
  });

  it("rotates with the current token and lets the owner renew after a revoke", async () => {
    const owner = await person("sec.owner2", "patient");
    const first = await collector("sec-dev-2", owner.token);
    const rotated = await call("POST", "/api/v1/devices/register", { device_id: "sec-dev-2", device_token: first });
    expect(rotated.status, rotated.text).toBe(201);
    expect((await call("GET", "/api/v1/devices/me", undefined, first)).status, "old token").toBe(401);
    expect((await call("GET", "/api/v1/devices/me", undefined, rotated.json.token)).status, "new token").toBe(200);
    const revoked = await call("DELETE", "/api/v1/admin/devices/sec-dev-2/tokens", undefined, await admin());
    expect(revoked.status, revoked.text).toBe(200);
    expect((await call("GET", "/api/v1/devices/me", undefined, rotated.json.token)).status, "revoked token").toBe(401);
    expect((await call("POST", "/api/v1/devices/register", { device_id: "sec-dev-2", device_token: rotated.json.token })).status).toBe(401);
    const renewed = await collector("sec-dev-2", owner.token);
    expect((await upload("sec-dev-2", renewed, "evt-renewed")).status).toBe(201);
  });

  it("binds a token to one device", async () => {
    const owner = await person("sec.owner3", "patient");
    const a = await collector("sec-dev-3a", owner.token);
    await collector("sec-dev-3b", owner.token);
    expect((await upload("sec-dev-3b", a, "evt-cross")).status).toBe(403);
    expect((await call("POST", "/api/v1/devices/register", { device_id: "sec-dev-3b", device_token: a })).status).toBe(401);
  });

  it("limits guesses of a pairing code", async () => {
    const ip = { "cf-connecting-ip": nextIP() };
    const seen: number[] = [];
    for (let i = 0; i < 24; i++) seen.push((await call("POST", "/api/v1/devices/pair", { code: String(900000 + i) }, "", ip)).status);
    expect(seen).toContain(429);
  });
});

describe("P0-2 ownership", () => {
  it("refuses to bind a device without proof of possession and keeps history with the first owner", async () => {
    const first = await person("sec.first", "patient");
    const second = await person("sec.second", "patient");
    const token = await collector("sec-own-1", first.token);
    expect((await call("POST", "/api/v1/patient/devices/sec-own-1/bind", { device_token: token }, first.token)).status).toBe(200);
    expect((await upload("sec-own-1", token, "evt-first")).status).toBe(201);
    const stolen = await call("POST", "/api/v1/patient/devices/sec-own-1/bind", undefined, second.token);
    expect(stolen.status, "bind with the id only").toBe(403);

    const doctorOne = await linkedDoctor("sec.docone", first.token);
    const doctorTwo = await linkedDoctor("sec.doctwo", second.token);
    const moved = await call("POST", "/api/v1/patient/devices/sec-own-1/bind", { device_token: token }, second.token);
    expect(moved.status, moved.text).toBe(200);
    expect((await upload("sec-own-1", token, "evt-second")).status).toBe(201);
    const one = await call("GET", `/api/v1/doctor/patients/${first.id}/metrics`, undefined, doctorOne.token);
    expect(one.text).toContain("evt-first");
    expect(one.text).not.toContain("evt-second");
    const two = await call("GET", `/api/v1/doctor/patients/${second.id}/metrics`, undefined, doctorTwo.token);
    expect(two.text).toContain("evt-second");
    expect(two.text).not.toContain("evt-first");
    expect(await audits("device.transfer", "sec-own-1")).toBe(1);
  });

  it("keeps history in place when an administrator assigns a new owner", async () => {
    const first = await person("sec.adminfirst", "patient");
    const second = await person("sec.adminsecond", "patient");
    const token = await collector("sec-own-2", first.token);
    await upload("sec-own-2", token, "evt-a");
    const res = await call("POST", "/api/v1/admin/devices/sec-own-2/owner", { kind: "client", id: second.id }, await admin());
    expect(res.status, res.text).toBe(200);
    const row = await env.DB.prepare("SELECT owner_user_id AS o FROM events WHERE event_id = 'evt-a'").first<{ o: number }>();
    expect(row?.o).toBe(first.id);
  });

  it("ends earlier tokens and codes when the device goes to someone else", async () => {
    const a = await person("sec.moveda", "patient");
    const b = await person("sec.movedb", "patient");
    const staff = await admin();
    const token = await collector("sec-moved", a.token);
    const code = (await call("POST", "/api/v1/admin/devices/sec-moved/pairing-codes", {}, staff)).json.code as string;
    expect((await call("POST", "/api/v1/admin/devices/sec-moved/owner", { kind: "client", id: b.id }, staff)).status).toBe(200);
    expect((await call("POST", "/api/v1/patient/devices/sec-moved/bind", { device_token: token }, a.token)).status, "old owner takes it back").toBe(403);
    expect((await upload("sec-moved", token, "evt-late")).status).toBe(401);
    expect((await call("POST", "/api/v1/devices/pair", { code }, "", { "cf-connecting-ip": nextIP() })).status).toBe(400);

    const mine = await collector("sec-moved", b.token);
    const extra = (await call("POST", "/api/v1/admin/devices/sec-moved/tokens", {}, staff)).json.token as string;
    expect((await call("POST", "/api/v1/patient/devices/sec-moved/bind", { device_token: mine }, a.token)).status).toBe(200);
    expect((await call("GET", "/api/v1/devices/me", undefined, mine)).status, "the phone's own token").toBe(200);
    expect((await call("GET", "/api/v1/devices/me", undefined, extra)).status, "any other token").toBe(401);
  });

  it("claims readings only on the first binding, never after an unbind", async () => {
    const staff = await admin();
    const guest = await person("sec.guest", "patient");
    const next = await person("sec.next", "patient");
    await call("POST", "/api/v1/admin/devices", { device_id: "sec-own-3", name: "kiosk" }, staff);
    const token = (await call("POST", "/api/v1/admin/devices/sec-own-3/tokens", {}, staff)).json.token as string;
    await upload("sec-own-3", token, "evt-before");
    expect((await call("POST", "/api/v1/patient/devices/sec-own-3/bind", { device_token: token }, guest.token)).status).toBe(200);
    const owner = async (id: string) => (await env.DB.prepare("SELECT owner_user_id AS o FROM events WHERE event_id = ?").bind(id).first<{ o: number | null }>())?.o ?? null;
    expect(await owner("evt-before")).toBe(guest.id);
    expect((await call("DELETE", "/api/v1/patient/devices/sec-own-3/bind", undefined, next.token)).status, "unbind by a stranger").toBe(403);
    expect((await call("DELETE", "/api/v1/patient/devices/sec-own-3/bind", undefined, guest.token)).status).toBe(200);
    expect((await call("GET", "/api/v1/devices/me", undefined, token)).status, "unbind revokes the collector").toBe(401);
    const again = (await call("POST", "/api/v1/admin/devices/sec-own-3/tokens", {}, staff)).json.token as string;
    await upload("sec-own-3", again, "evt-between");
    expect((await call("POST", "/api/v1/patient/devices/sec-own-3/bind", { device_token: again }, next.token)).status).toBe(200);
    expect(await owner("evt-before")).toBe(guest.id);
    expect(await owner("evt-between")).toBeNull();
    expect(await audits("device.unbind", "sec-own-3")).toBe(1);
  });

  it("keeps other patients' prescriptions, intakes and caregivers apart", async () => {
    const a = await person("sec.pata", "patient");
    const b = await person("sec.patb", "patient");
    const care = await person("sec.carea", "caregiver");
    const doctor = await linkedDoctor("sec.docrx", a.token);
    const rx = await call("POST", "/api/v1/doctor/prescriptions", { patient_user_id: a.id, medication_name: "Synthetic", dosage: "1", frequency: "daily", duration_days: 3 }, doctor.token);
    expect(rx.status, rx.text).toBe(201);
    const id = rx.json.prescription.id;
    expect((await call("POST", `/api/v1/prescriptions/${id}/intake`, { status: "taken" }, b.token)).status).toBe(403);
    expect((await call("POST", `/api/v1/prescriptions/${id}/intake`, { status: "taken" }, care.token)).status).toBe(403);
    expect((await call("GET", `/api/v1/caregiver/prescriptions?patient_user_id=${a.id}`, undefined, care.token)).status).toBe(403);
    expect((await call("GET", `/api/v1/doctor/patients/${b.id}/metrics`, undefined, doctor.token)).status).toBe(403);
    expect((await call("POST", "/api/v1/patient/caregivers", { email: care.email }, a.token)).status).toBe(200);
    expect((await call("GET", `/api/v1/caregiver/prescriptions?patient_user_id=${a.id}`, undefined, care.token)).status).toBe(200);
    expect((await call("DELETE", `/api/v1/patient/caregivers/${care.id}`, undefined, a.token)).status).toBe(200);
    expect((await call("GET", `/api/v1/caregiver/prescriptions?patient_user_id=${a.id}`, undefined, care.token)).status).toBe(403);
    expect(await audits("caregiver.link", String(care.id))).toBe(1);
    expect(await audits("caregiver.unlink", String(care.id))).toBe(1);
  });

  it("closes the whole-database dashboard and exports to console accounts that are only doctor or patient", async () => {
    const staff = await admin();
    const made = await call("POST", "/api/v1/admin/accounts", { kind: "console", username: "sec-doc-only", roles: ["caregiver"], password: "Doctor-pass-1" }, staff);
    expect(made.status, made.text).toBe(201);
    await env.DB.prepare("UPDATE account_roles SET role = 'doctor' WHERE account_kind = 'console' AND account_id = ?").bind(made.json.account.id).run();
    const login = await call("POST", "/api/v1/admin/login", { username: "sec-doc-only", password: "Doctor-pass-1" });
    expect(login.status, login.text).toBe(200);
    for (const path of ["/api/v1/dashboard/events", "/api/v1/dashboard/series?type=blood_pressure", "/api/v1/exports/events.csv", "/api/v1/exports/events.json"]) {
      expect((await call("GET", path, undefined, login.json.token)).status, path).toBe(403);
      expect((await call("GET", path, undefined, staff)).status, path).toBe(200);
    }
  });
});

describe("P0-3 sign-in", () => {
  it("slows down password guessing and does not lock the account for another address", async () => {
    const user = await person("sec.brute", "patient");
    const ip = { "cf-connecting-ip": nextIP() };
    const seen: number[] = [];
    let retry = "";
    for (let i = 0; i < 12; i++) {
      const res = await call("POST", "/api/v1/auth/login", { email: user.email, password: `wrong-${i}` }, "", ip);
      seen.push(res.status);
      if (res.status === 429) retry = res.headers.get("retry-after") ?? "";
    }
    expect(seen.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(seen.at(-1)).toBe(429);
    expect(Number(retry)).toBeGreaterThan(0);
    expect((await call("POST", "/api/v1/auth/login", { email: user.email, password: "synthetic-pass-1" }, "", ip)).status, "still blocked").toBe(429);
    expect((await call("POST", "/api/v1/auth/login", { email: user.email, password: "synthetic-pass-1" }, "", { "cf-connecting-ip": nextIP() })).status).toBe(200);
  });

  it("does not lock out an address the owner has used", async () => {
    const user = await person("sec.locked", "patient");
    const login = (password: string, ip: string) => call("POST", "/api/v1/auth/login", { email: user.email, password }, "", { "cf-connecting-ip": ip });
    expect((await login("synthetic-pass-1", "203.0.113.7")).status).toBe(200);
    for (let i = 0; i < 105; i++) await login(`wrong-${i}`, `192.0.2.${i + 1}`);
    expect((await login("synthetic-pass-1", "192.0.2.200")).status, "a new address").toBe(429);
    expect((await login("synthetic-pass-1", "203.0.113.7")).status, "a known address").toBe(200);
  });

  it("treats one IPv6 network as one caller", async () => {
    expect(network("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(network("2001:0DB8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(network("::1")).toBe("0:0:0:0::/64");
    expect(network("192.0.2.7")).toBe("192.0.2.7");
    const seen: number[] = [];
    for (let i = 0; i < 25; i++) seen.push((await call("POST", "/api/v1/devices/pair", { code: String(800000 + i) }, "", { "cf-connecting-ip": `2001:db8:7:7::${i + 1}` })).status);
    expect(seen.filter((s) => s === 429)).toHaveLength(5);
  });

  it("limits pairing guesses from many addresses together", async () => {
    await env.DB.prepare("DELETE FROM login_attempts").run();
    const seen: number[] = [];
    for (let i = 0; i < 205; i++) seen.push((await call("POST", "/api/v1/devices/pair", { code: String(700000 + i) }, "", { "cf-connecting-ip": `100.64.0.${i + 1}` })).status);
    expect(seen.filter((s) => s === 429)).toHaveLength(5);
    await env.DB.prepare("DELETE FROM login_attempts").run();
  });

  it("switches both sides of a linked account together", async () => {
    const user = await person("sec.linked", "caregiver");
    const staff = await admin();
    const desk = await call("POST", "/api/v1/admin/accounts", { kind: "console", username: "sec-linked-desk", password: "synthetic-pass-3", roles: ["caregiver"] }, staff);
    expect(desk.status, desk.text).toBe(201);
    const deskID = (await env.DB.prepare("SELECT id FROM users WHERE username = 'sec-linked-desk'").first<{ id: number }>())!.id;
    await env.DB.prepare("DELETE FROM account_links WHERE console_user_id = ?").bind(deskID).run();
    await env.DB.prepare("INSERT INTO account_links(console_user_id, app_user_id) VALUES (?, ?)").bind(deskID, user.id).run();
    const enter = (password: string) => call("POST", "/api/v1/admin/login", { username: "sec-linked-desk", password }, "", { "cf-connecting-ip": nextIP() });
    expect((await enter("synthetic-pass-3")).status).toBe(200);
    expect((await call("POST", `/api/v1/admin/accounts/client/${user.id}/status`, { status: "disabled" }, staff)).status).toBe(200);
    expect((await enter("synthetic-pass-3")).status, "disabled on the console too").not.toBe(200);
    expect((await call("POST", `/api/v1/admin/accounts/client/${user.id}/status`, { status: "active" }, staff)).status).toBe(200);
    expect((await call("PUT", `/api/v1/admin/accounts/client/${user.id}`, { roles: ["caregiver"], password: "synthetic-pass-4" }, staff)).status).toBe(200);
    expect((await enter("synthetic-pass-3")).status, "old password").toBe(401);
    expect((await enter("synthetic-pass-4")).status).toBe(200);
  });

  it("counts parallel guesses", async () => {
    const user = await person("sec.parallel", "patient");
    const ip = { "cf-connecting-ip": nextIP() };
    const all = await Promise.all(Array.from({ length: 16 }, (_, i) => call("POST", "/api/v1/auth/login", { email: user.email, password: `wrong-${i}` }, "", ip)));
    expect(all.filter((r) => r.status === 401).length).toBeLessThanOrEqual(8);
    expect(all.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(8);
  });

  it("limits the console sign-in too", async () => {
    const ip = { "cf-connecting-ip": nextIP() };
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) seen.push((await call("POST", "/api/v1/admin/login", { username: "sec-nobody", password: `wrong-${i}` }, "", ip)).status);
    expect(seen.at(-1)).toBe(429);
  });

  it("invalidates a session on the server at sign-out", async () => {
    const user = await person("sec.logout", "patient");
    const second = (await call("POST", "/api/v1/auth/login", { email: user.email, password: "synthetic-pass-1" })).json.token as string;
    const third = (await call("POST", "/api/v1/auth/login", { email: user.email, password: "synthetic-pass-1" })).json.token as string;
    expect((await call("POST", "/api/v1/auth/logout", {}, user.token)).status).toBe(200);
    expect((await call("GET", "/api/v1/auth/me", undefined, user.token)).status).toBe(401);
    expect((await call("GET", "/api/v1/auth/me", undefined, second)).status).toBe(200);
    expect((await call("POST", "/api/v1/auth/logout", { all: true }, second)).status).toBe(200);
    expect((await call("GET", "/api/v1/auth/me", undefined, third)).status).toBe(401);
    const staff = await admin();
    expect((await call("POST", "/api/v1/auth/logout", {}, staff)).status).toBe(200);
    expect((await call("GET", "/api/v1/auth/me", undefined, staff)).status).toBe(401);
  });

  it("ends sessions when a password is reset and refuses expired ones", async () => {
    const user = await person("sec.reset", "patient");
    const res = await call("PUT", `/api/v1/admin/accounts/client/${user.id}`, { roles: ["patient"], password: "synthetic-pass-2" }, await admin());
    expect(res.status, res.text).toBe(200);
    expect((await call("GET", "/api/v1/auth/me", undefined, user.token)).status).toBe(401);
    const fresh = (await call("POST", "/api/v1/auth/login", { email: user.email, password: "synthetic-pass-2" })).json.token as string;
    await env.DB.prepare("UPDATE app_sessions SET expires_at = '2026-01-01T00:00:00Z' WHERE app_user_id = ?").bind(user.id).run();
    expect((await call("GET", "/api/v1/auth/me", undefined, fresh)).status).toBe(401);
  });

  it("accepts a Google ticket once", async () => {
    await person("doctor.one", "patient");
    const page = await call("GET", `/google/callback?state=s&code=${await chooseAccount("doctor.one@gmail.com")}`);
    const ticket = /ticket=([^&"]+)/.exec(page.text)?.[1];
    const all = await Promise.all([0, 1, 2].map(() => call("POST", "/api/v1/auth/google/finish", { ticket })));
    expect(all.filter((r) => r.status === 200).length).toBe(1);
    expect((await call("POST", "/api/v1/auth/google/finish", { ticket })).status).toBe(401);
  });

  it("marks API answers as not cacheable", async () => {
    const user = await person("sec.cache", "patient");
    expect((await call("GET", "/api/v1/patient/prescriptions", undefined, user.token)).headers.get("cache-control")).toBe("no-store");
  });
});
