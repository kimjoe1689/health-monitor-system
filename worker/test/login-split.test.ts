import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { idToken } from "./google-fake";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown, token = "", ip = "203.0.113.180") {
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

describe("console and client sign-in", () => {
  it("keeps administrator and app accounts on different endpoints", async () => {
    const consoleLogin = await call("POST", "/api/v1/admin/login", { username: "admin", password: "admin-pass-1" });
    expect(consoleLogin.status, consoleLogin.text).toBe(200);
    expect((consoleLogin.json as { audience: string }).audience).toBe("console");
    expect(consoleLogin.text).not.toContain("password");

    const staffOnClient = await call("POST", "/api/v1/auth/login", { username: "admin", password: "admin-pass-1" });
    expect(staffOnClient.status).toBe(400);
    expect(staffOnClient.text).toContain("console sign-in is separate");

    const created = await call("POST", "/api/v1/auth/register", {
      id_token: await idToken("split.worker@gmail.com"), password: "patient-pass", role: "patient", display_name: "Pat",
    }, "", "203.0.113.181");
    expect(created.status, created.text).toBe(201);
    const client = await call("POST", "/api/v1/auth/login", { email: "split.worker@gmail.com", password: "patient-pass" });
    expect(client.status, client.text).toBe(200);
    expect((client.json as { audience: string }).audience).toBe("client");
    const onConsole = await call("POST", "/api/v1/admin/login", { email: "split.worker@gmail.com", password: "patient-pass" });
    expect(onConsole.status).toBe(400);
    expect(onConsole.text).toContain("client sign-in is separate");

    const token = (client.json as { token: string }).token;
    const adminUsers = await call("GET", "/api/v1/admin/users", undefined, token);
    expect(adminUsers.status).toBe(401);
    const staff = (consoleLogin.json as { token: string }).token;
    const rx = await call("GET", "/api/v1/patient/prescriptions", undefined, staff);
    expect(rx.status).toBe(401);
  });
});
