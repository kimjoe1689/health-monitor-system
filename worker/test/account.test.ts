import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { idToken } from "./google-fake";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown, token = "", ip = "203.0.113.10") {
  const headers = new Headers({ "cf-connecting-ip": ip });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await SELF.fetch(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null, headers: response.headers };
}

async function adminToken() {
  const login = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
  expect(login.status).toBe(200);
  return (login.json as { token: string }).token;
}

describe("google mail accounts", () => {
  it("rejects a non-gmail address and an admin role", async () => {
    const mail = await call("POST", "/api/v1/auth/register", {
      id_token: await idToken("ada@example.com"),
      password: "patient-pass",
      role: "patient",
    }, "", "203.0.113.21");
    expect(mail.status).toBe(403);
    const role = await call("POST", "/api/v1/auth/register", {
      id_token: await idToken("ada@gmail.com"),
      password: "patient-pass",
      role: "admin",
    }, "", "203.0.113.22");
    expect(role.status).toBe(400);
    expect(role.text).not.toContain("password_hash");
  });

  it("registers, logs in, and lets only an admin search by email", async () => {
    const created = await call("POST", "/api/v1/auth/register", {
      id_token: await idToken("Ada@Gmail.com"),
      email: "  Ada@Gmail.com ",
      password: "patient-pass",
      role: "patient",
      display_name: "Ada Lovelace",
    }, "", "203.0.113.23");
    expect(created.status).toBe(201);
    expect(created.text).not.toContain("password_hash");
    const again = await call("POST", "/api/v1/auth/register", {
      id_token: await idToken("ada@gmail.com"),
      password: "patient-pass",
      role: "doctor",
    }, "", "203.0.113.24");
    expect(again.status).toBe(409);

    const login = await call("POST", "/api/v1/auth/login", { email: "ADA@gmail.com", password: "patient-pass" });
    expect(login.status).toBe(200);
    const token = (login.json as { token: string; role: string }).token;
    expect((login.json as { role: string }).role).toBe("patient");
    const me = await call("GET", "/api/v1/auth/me", undefined, token);
    expect(me.status).toBe(200);
    expect((me.json as { email: string }).email).toBe("ada@gmail.com");

    const anon = await call("GET", "/api/v1/admin/users?email=ada");
    expect(anon.status).toBe(401);
    const admin = await adminToken();
    const careCreate = await call("POST", "/api/v1/admin/users", { username: "care-mail", password: "care-pass-1", role: "caregiver" }, admin);
    expect(careCreate.status).toBe(201);
    const careLogin = await call("POST", "/api/v1/admin/login", { username: "care-mail", password: "care-pass-1" });
    const care = (careLogin.json as { token: string }).token;
    const forbidden = await call("GET", "/api/v1/admin/users?email=ada", undefined, care);
    expect(forbidden.status).toBe(403);

    const list = await call("GET", "/api/v1/admin/users?email=ADA&role=patient", undefined, admin);
    expect(list.status).toBe(200);
    const users = (list.json as { users: { email: string }[] }).users;
    expect(users.map((user) => user.email)).toContain("ada@gmail.com");
    const one = await call("GET", "/api/v1/admin/users/by-email?email=ada@gmail.com", undefined, admin);
    expect(one.status).toBe(200);
    expect((one.json as { user: { display_name: string } }).user.display_name).toBe("Ada Lovelace");
    const missing = await call("GET", "/api/v1/admin/users/by-email?email=missing@gmail.com", undefined, admin);
    expect(missing.status).toBe(404);
  });

  it("rate limits registrations from one address", async () => {
    let limited = false;
    for (let i = 0; i < 6; i++) {
      const res = await call("POST", "/api/v1/auth/register", {
        id_token: await idToken(`limit${i}@gmail.com`),
        password: "patient-pass",
        role: "patient",
      }, "", "203.0.113.99");
      if (res.status === 429) {
        limited = true;
        expect(res.headers.get("retry-after")).toBe("60");
      }
    }
    expect(limited).toBe(true);
  });
});
