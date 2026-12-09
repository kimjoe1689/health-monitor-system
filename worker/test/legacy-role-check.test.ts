import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://bylw-api.zzjteacher.com";

describe("legacy role check", () => {
  it("keeps serving when users.role still only allows admin and caregiver", async () => {
    await env.DB.prepare(
      `CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'caregiver')),
        created_at TEXT NOT NULL
      )`,
    ).run();
    const response = await SELF.fetch(origin + "/health");
    const text = await response.text();
    expect(response.status, text).not.toBe(503);
    expect(text).not.toContain("schema unavailable");
  });
});
