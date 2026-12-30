import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://bylw-api.zzjteacher.com";

describe("empty D1 schema guard", () => {
  it("creates tables on first use and lists registered users", async () => {
    const login = await SELF.fetch(origin + "/api/v1/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "admin-pass-1" }),
    });
    const loginText = await login.text();
    expect(login.status, loginText).toBe(200);
    const token = (JSON.parse(loginText) as { token: string }).token;
    const list = await SELF.fetch(origin + "/api/v1/admin/users", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const text = await list.text();
    expect(list.status, text).toBe(200);
    expect(text).not.toContain("no such table");
    const users = (JSON.parse(text) as { users: { kind: string; username: string }[] }).users;
    expect(users.map((user) => user.username)).toContain("admin");
    expect(users.some((user) => user.kind === "console")).toBe(true);
  });

  it("creates no demo accounts and refuses the published password unless a demo was asked for", async () => {
    const signIn = (path: string, body: unknown) => SELF.fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const guess = await signIn("/api/v1/auth/login", { username: "patient1", password: "some-other-pass" });
    expect(guess.status).toBe(401);
    await guess.text();
    const published = await signIn("/api/v1/auth/login", { username: "patient1", password: "qwe123" });
    expect(published.status).toBe(403);
    expect(await published.text()).toContain("must be reset");
    const row = await env.DB.prepare("SELECT COUNT(1) AS n FROM app_users WHERE username IS NOT NULL").first<{ n: number }>();
    expect(Number(row?.n)).toBe(0);
  });
});
