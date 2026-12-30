import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { idToken } from "./google-fake";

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
      id_token: await idToken("multi.worker@gmail.com"), password: "patient-pass", role: "patient", display_name: "Pat",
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
    const roles = ["admin", "doctor", "patient", "caregiver"];
    const mixed = await call("POST", "/api/v1/admin/accounts", {
      kind: "console", username: "mix-admin", email: "mix.admin@gmail.com", display_name: "Mix", roles, password: "Mix-pass-99",
    }, token);
    expect(mixed.status, mixed.text).toBe(201);
    for (const role of roles) expect(mixed.text).toContain(role);
    const listed = await call("GET", "/api/v1/admin/users?email=mix.admin@gmail.com", undefined, token);
    const listedUsers = (listed.json as { users: { kind: string }[] }).users;
    expect(listedUsers).toHaveLength(1);
    expect(listedUsers[0]?.kind).toBe("console");
    const mixLogin = await call("POST", "/api/v1/admin/login", { username: "mix-admin", password: "Mix-pass-99" });
    expect(mixLogin.status, mixLogin.text).toBe(200);
    const mixToken = (mixLogin.json as { token: string }).token;
    expect((await call("GET", "/api/v1/patient/prescriptions", undefined, mixToken)).status).toBe(200);
    expect((await call("GET", "/api/v1/doctor/profile", undefined, mixToken)).status).toBe(200);
    expect((await call("POST", "/api/v1/auth/login", { email: "mix.admin@gmail.com", password: "Mix-pass-99" })).status).toBe(200);
    const clientAll = await call("POST", "/api/v1/admin/accounts", {
      kind: "client", email: "all.roles@gmail.com", display_name: "All", roles, password: "All-pass-99",
    }, token);
    expect(clientAll.status, clientAll.text).toBe(201);
    const asConsole = await call("POST", "/api/v1/admin/login", { username: "all.roles@gmail.com", password: "All-pass-99" });
    expect(asConsole.status, asConsole.text).toBe(200);
    expect((asConsole.json as { audience: string }).audience).toBe("console");
    const asToken = (asConsole.json as { token: string }).token;
    expect((await call("GET", "/api/v1/admin/users", undefined, asToken)).status).toBe(200);
    const appLogin = await call("POST", "/api/v1/auth/login", { email: "all.roles@gmail.com", password: "All-pass-99" });
    expect(appLogin.status, appLogin.text).toBe(200);
    const appToken = (appLogin.json as { token: string }).token;
    expect((await call("GET", "/api/v1/patient/prescriptions", undefined, appToken)).status).toBe(200);
    expect((await call("GET", "/api/v1/doctor/profile", undefined, appToken)).status).toBe(200);
    const missingEmail = await call("POST", "/api/v1/admin/accounts", {
      kind: "console", username: "doc-only", roles: ["doctor"], password: "Doctor-pass-1",
    }, token);
    expect(missingEmail.status, missingEmail.text).toBe(400);
  });

  it("saves a six-character password and keeps an unbound client email", async () => {
    let login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    if (login.status !== 200) login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "Admin-pass-99" });
    expect(login.status, login.text).toBe(200);
    const admin = (login.json as { token: string }).token;
    const users = await call("GET", "/api/v1/admin/users", undefined, admin);
    expect(users.status, users.text).toBe(200);
    const created = await call("POST", "/api/v1/admin/accounts", {
      kind: "console", username: "desk2", roles: ["caregiver"], password: "qwe123",
    }, admin);
    expect(created.status, created.text).toBe(201);
    const consoleID = (created.json as { account: { id: number } }).account.id;
    const saved = await call("PUT", `/api/v1/admin/accounts/console/${consoleID}`, {
      email: "", roles: ["caregiver"], password: "qwe123",
    }, admin);
    expect(saved.status, saved.text).toBe(200);
    expect((await call("POST", "/api/v1/admin/login", { username: "desk2", password: "qwe123" })).status).toBe(200);
    const tooShort = await call("PUT", `/api/v1/admin/accounts/console/${consoleID}`, {
      email: "", roles: ["caregiver"], password: "abc12",
    }, admin);
    expect(tooShort.status, tooShort.text).toBe(400);
    const patient = (users.json as { users: { kind: string; id: number; display_name: string }[] }).users.find((user) => user.display_name === "病人1");
    const kept = await call("PUT", `/api/v1/admin/accounts/client/${patient?.id}`, {
      email: "", roles: ["patient"], password: "qwe123",
    }, admin);
    expect(kept.status, kept.text).toBe(200);
    expect((await call("POST", "/api/v1/auth/login", { username: "patient1", password: "qwe123" })).status).toBe(200);
  });

  it("lists usernames and lets an edit change one", async () => {
    let login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    if (login.status !== 200) login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "Admin-pass-99" });
    expect(login.status, login.text).toBe(200);
    const admin = (login.json as { token: string }).token;
    const users = await call("GET", "/api/v1/admin/users", undefined, admin);
    expect(users.status, users.text).toBe(200);
    const rows = (users.json as { users: { kind: string; id: number; username: string }[] }).users;
    expect(rows.find((user) => user.username === "doctor1")?.kind).toBe("client");
    expect(rows.find((user) => user.username === "admin")?.kind).toBe("console");
    const doctor = rows.find((user) => user.username === "doctor1");
    const renamed = await call("PUT", `/api/v1/admin/accounts/client/${doctor?.id}`, {
      username: "doctor1b", roles: ["doctor"], email: "",
    }, admin);
    expect(renamed.status, renamed.text).toBe(200);
    expect(renamed.text).toContain(`"username":"doctor1b"`);
    expect((await call("POST", "/api/v1/auth/login", { username: "doctor1b", password: "qwe123" })).status).toBe(200);
    const clash = await call("PUT", `/api/v1/admin/accounts/client/${doctor?.id}`, {
      username: "admin", roles: ["doctor"], email: "",
    }, admin);
    expect(clash.status, clash.text).toBe(409);
    const bad = await call("PUT", `/api/v1/admin/accounts/client/${doctor?.id}`, {
      username: "bad name", roles: ["doctor"], email: "",
    }, admin);
    expect(bad.status, bad.text).toBe(400);
  });
});
