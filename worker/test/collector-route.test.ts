import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("collector script route", () => {
  it("serves the bluetooth helper to the browser", async () => {
    const page = await SELF.fetch("https://bylw-api.zzjteacher.com/");
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain("createSyncQueue");
    expect(html).toContain("parseBloodPressure");
    expect(html).toContain("nav.collect");
    expect(html).not.toContain("<script src=");
  });
});
