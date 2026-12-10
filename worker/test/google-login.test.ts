import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://bylw-api.zzjteacher.com";

async function call(method: string, path: string, body?: unknown) {
  const headers = new Headers({ "cf-connecting-ip": "203.0.113.44" });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await SELF.fetch(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) : null };
}

describe("google account chooser callback", () => {
  it("returns to the app after Google chooses an account", async () => {
    const page = await SELF.fetch(origin + "/google/callback?code=test-code&state=state-1");
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain("bylwapp://auth?ticket=");
    expect(html).toContain("state=state-1");
    const ticket = /ticket=([^&"]+)/.exec(html)?.[1];
    expect(ticket).toBeTruthy();
    const finished = await call("POST", "/api/v1/auth/google/finish", { ticket });
    expect(finished.status).toBe(404);
    expect(finished.text).toContain("account not bound");
    expect(finished.text).toContain("doctor.one@gmail.com");
    const bound = await call("POST", "/api/v1/auth/google/bind", {
      ticket,
      username: "doctor1",
      password: "qwe123",
    });
    expect(bound.status, bound.text).toBe(200);
    expect(bound.text).toContain("doctor.one@gmail.com");
  });
});
