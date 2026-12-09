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

describe("account administration", () => {
  it("lists console admins and lets one account hold two app roles", async () => {
    const login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    expect(login.status, login.text).toBe(200);
    const admin = (login.json as { token: string }).token;
    const list = await call("GET", "/api/v1/admin/users?role=admin", undefined, admin);
    expect(list.status, list.text).toBe(200);
    expect(list.text).toContain("console");
    const users = (list.json as { users: { kind: string; id: number }[] }).users;
    const consoleID = users.find((user) => user.kind === "console")?.id;
    expect(consoleID).toBeTruthy();
    const created = await call("POST", "/api/v1/auth/register", {
      email: "multi.worker@gmail.com", password: "patient-pass", role: "patient", display_name: "Pat",
    }, "", "203.0.113.191");
    expect(created.status, created.text).toBe(201);
    const all = await call("GET", "/api/v1/admin/users?email=multi.worker", undefined, admin);
    const clientID = (all.json as { users: { id: number; kind: string }[] }).users.find((user) => user.kind === "client")?.id;
    const updated = await call("PUT", `/api/v1/admin/accounts/client/${clientID}`, { roles: ["patient", "doctor"] }, admin);
    expect(updated.status, updated.text).toBe(200);
    expect(updated.text).toContain("doctor");
    const bound = await call("PUT", `/api/v1/admin/accounts/console/${consoleID}`, {
      email: "console.bind@gmail.com", roles: ["admin"], password: "Admin-pass-99",
    }, admin);
    expect(bound.status, bound.text).toBe(200);
    expect(bound.text).toContain("console.bind@gmail.com");
    const again = await call("POST", "/api/v1/admin/login", { username: "admin", password: "Admin-pass-99" });
    expect(again.status, again.text).toBe(200);
    const token = (again.json as { token: string }).token;
    const createdConsole = await call("POST", "/api/v1/admin/accounts", {
      kind: "console", username: "desk-admin", roles: ["admin", "caregiver"], password: "Desk-pass-99",
    }, token);
    expect(createdConsole.status, createdConsole.text).toBe(201);
    expect(createdConsole.text).toContain("caregiver");
    const createdClient = await call("POST", "/api/v1/admin/accounts", {
      kind: "client", email: "new.multi@gmail.com", display_name: "New", roles: ["patient", "doctor"], password: "Patient-pass-1",
    }, token);
    expect(createdClient.status, createdClient.text).toBe(201);
    const clientLogin = await call("POST", "/api/v1/auth/login", { email: "new.multi@gmail.com", password: "Patient-pass-1" });
    expect(clientLogin.status, clientLogin.text).toBe(200);
    const client = (clientLogin.json as { token: string }).token;
    expect((await call("GET", "/api/v1/patient/prescriptions", undefined, client)).status).toBe(200);
    expect((await call("GET", "/api/v1/doctor/profile", undefined, client)).status).toBe(200);
    expect(createdConsole.text).toContain(`"status":"active"`);
    expect(createdClient.text).toContain(`"status":"active"`);
    const deskID = (createdConsole.json as { account: { id: number } }).account.id;
    const newID = (createdClient.json as { account: { id: number } }).account.id;
    const disabled = await call("POST", `/api/v1/admin/accounts/console/${deskID}/status`, { status: "disabled" }, token);
    expect(disabled.status, disabled.text).toBe(200);
    expect((await call("POST", "/api/v1/admin/login", { username: "desk-admin", password: "Desk-pass-99" })).status).toBe(401);
    const admins = await call("GET", "/api/v1/admin/users?role=admin", undefined, token);
    const self = (admins.json as { users: { id: number; username: string }[] }).users.find((user) => user.username === "admin");
    expect((await call("POST", `/api/v1/admin/accounts/console/${self?.id}/status`, { status: "disabled" }, token)).status).toBe(409);
    expect((await call("POST", `/api/v1/admin/accounts/console/${deskID}/status`, { status: "active" }, token)).status).toBe(200);
    expect((await call("POST", `/api/v1/admin/accounts/client/${newID}/status`, { status: "disabled" }, token)).status).toBe(200);
    expect((await call("POST", "/api/v1/auth/login", { email: "new.multi@gmail.com", password: "Patient-pass-1" })).status).toBe(401);
    expect((await call("GET", "/api/v1/patient/prescriptions", undefined, client)).status).toBe(401);
  });
});
