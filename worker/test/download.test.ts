import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const origin = "https://bylw-api.zzjteacher.com";

describe("android download", () => {
  it("serves the Android package linked from the console", async () => {
    const found = await SELF.fetch(origin + "/download/healthApp.apk");
    expect(found.status).toBe(200);
    expect(found.headers.get("content-type")).toContain("vnd.android.package-archive");
    expect(found.headers.get("content-disposition")).toContain('filename="healthApp.apk"');
    const bytes = new Uint8Array(await found.arrayBuffer());
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
});
