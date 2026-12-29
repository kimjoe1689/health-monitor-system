import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown, token = "", ip = "203.0.113.190") {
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

describe("demo account without a Gmail", () => {
  it("saves age and sex when the page sends the unbound placeholder back", async () => {
    const login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" }, "", "203.0.113.201");
    expect(login.status, login.text).toBe(200);
    const admin = (login.json as { token: string }).token;
    const list = await call("GET", "/api/v1/admin/users?email=patient2", undefined, admin, "203.0.113.201");
    expect(list.status, list.text).toBe(200);
    const row = (list.json as { users: { kind: string; id: number; username: string; email: string; roles: string[] }[] }).users
      .find((user) => user.kind === "client" && user.username === "patient2");
    expect(row, list.text).toBeTruthy();
    // The list must not show the stored placeholder as if it were a bound Gmail.
    expect(row!.email).toBe("");
    // An older open page still sends it back with the form.
    const saved = await call("PUT", `/api/v1/admin/accounts/client/${row!.id}`, {
      email: "patient2@local.invalid", username: "patient2", roles: row!.roles, age_years: 80, sex: "male",
    }, admin, "203.0.113.201");
    expect(saved.status, saved.text).toBe(200);
    expect(saved.json.account.age_years).toBe(80);
    expect(saved.json.account.sex).toBe("male");
    const blank = await call("PUT", `/api/v1/admin/accounts/client/${row!.id}`, {
      email: "", username: "patient2", roles: row!.roles, age_years: 81, sex: "male",
    }, admin, "203.0.113.201");
    expect(blank.status, blank.text).toBe(200);
    expect(blank.json.account.age_years).toBe(81);
    const patient = await call("POST", "/api/v1/auth/login", { username: "patient2", password: "qwe123" }, "", "203.0.113.202");
    expect(patient.status, patient.text).toBe(200);
  });

  it("rejects a bad age before changing the account", async () => {
    const login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" }, "", "203.0.113.203");
    const admin = (login.json as { token: string }).token;
    const list = await call("GET", "/api/v1/admin/users?email=patient1", undefined, admin, "203.0.113.203");
    const row = (list.json as { users: { kind: string; id: number; username: string; roles: string[] }[] }).users
      .find((user) => user.kind === "client" && user.username === "patient1");
    const bad = await call("PUT", `/api/v1/admin/accounts/client/${row!.id}`, {
      username: "patient1-renamed", roles: row!.roles, age_years: 200,
    }, admin, "203.0.113.203");
    expect(bad.status, bad.text).toBe(400);
    expect(bad.json.error).toBe("profile is invalid");
    const after = await call("GET", "/api/v1/admin/users?email=patient1", undefined, admin, "203.0.113.203");
    expect(after.text).not.toContain("patient1-renamed");
  });

  it("returns the saved profile for an account past the first hundred", async () => {
    const login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" }, "", "203.0.113.204");
    const admin = (login.json as { token: string }).token;
    let lastID = 0;
    for (let i = 0; i < 105; i++) {
      const created = await call("POST", "/api/v1/admin/accounts", {
        kind: "client", username: `bulk-${i}`, email: `bulk.${i}@gmail.com`, display_name: `Bulk ${i}`, roles: ["patient"], password: "Bulk-pass-1",
      }, admin, "203.0.113.204");
      expect(created.status, created.text).toBe(201);
      lastID = created.json.account.id;
    }
    const saved = await call("PUT", `/api/v1/admin/accounts/client/${lastID}`, { roles: ["patient"], age_years: 70, sex: "female" }, admin, "203.0.113.204");
    expect(saved.status, saved.text).toBe(200);
    expect(saved.json.account.id).toBe(lastID);
    expect(saved.json.account.age_years).toBe(70);
  }, 30_000);
});
