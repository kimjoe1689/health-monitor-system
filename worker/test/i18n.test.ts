import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ADMIN_HTML, ADMIN_LOCALES } from "../src/admin-page";
import { FALLBACK_LOCALE, isRTL, localizedAdminPage, matchLocale } from "../src/i18n";

const origin = "https://bylw-api.zzjteacher.com";

function inlined(html: string): Record<string, Record<string, string>> {
  const match = html.match(/<script id="i18n-data" type="application\/json">(.*?)<\/script>/s);
  expect(match, "page has no i18n-data block").not.toBeNull();
  return JSON.parse(match![1]);
}

function placeholders(text: string): string {
  const seen = new Set<string>();
  for (const m of text.matchAll(/\{([a-zA-Z]+)(?:\s*,\s*plural\b|\})/g)) {
    seen.add(m[1]);
  }
  return [...seen].sort().join(",");
}

describe("admin page locales", () => {
  it("ships all 13 locales with identical, non-empty keys and placeholders", () => {
    expect(ADMIN_LOCALES).toHaveLength(13);
    const dicts = inlined(ADMIN_HTML);
    expect(Object.keys(dicts).sort()).toEqual([...ADMIN_LOCALES].sort());
    const ref = dicts[FALLBACK_LOCALE];
    const keys = Object.keys(ref).sort();
    expect(keys.length).toBeGreaterThan(150);
    for (const code of ADMIN_LOCALES) {
      const dict = dicts[code];
      expect(Object.keys(dict).sort(), code).toEqual(keys);
      for (const key of keys) {
        expect(dict[key].trim(), `${code} ${key}`).not.toBe("");
        expect(placeholders(dict[key]), `${code} ${key}`).toBe(placeholders(ref[key]));
      }
    }
  });

  it("matches the locale files in server/internal/web", () => {
    expect(inlined(ADMIN_HTML)).toEqual(env.TEST_LOCALE_FILES);
  });

  it("loads nothing from a CDN", () => {
    expect(ADMIN_HTML).not.toMatch(/<script[^>]+src=/);
    expect(ADMIN_HTML).not.toMatch(/<link[^>]+stylesheet/);
  });
});

describe("Accept-Language matching", () => {
  it("agrees with the Go server on the shared fixture", () => {
    const cases = env.TEST_ACCEPT_LANGUAGE ?? [];
    expect(cases.length).toBeGreaterThan(20);
    for (const { header, want } of cases) {
      expect(matchLocale(header), header).toBe(want);
    }
  });

  it("falls back to en without a header", () => {
    expect(matchLocale(null)).toBe("en");
    expect(matchLocale(undefined)).toBe("en");
  });

  it("marks only Arabic as right to left", () => {
    for (const code of ADMIN_LOCALES) {
      expect(isRTL(code), code).toBe(code === "ar");
      const open = localizedAdminPage(code).match(/<html[^>]*>/)![0];
      expect(open).toBe(`<html lang="${code}" dir="${code === "ar" ? "rtl" : "ltr"}">`);
    }
  });
});

describe("GET /", () => {
  it.each([
    ["ar-EG,ar;q=0.9", "ar", "rtl"],
    ["zh-HK", "zh-TW", "ltr"],
    ["ja;q=0.3, fr", "fr", "ltr"],
    ["sw-KE", "en", "ltr"],
  ])("serves %s as %s (%s)", async (header, lang, dir) => {
    const res = await SELF.fetch(origin + "/", { headers: { "Accept-Language": header } });
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-language")).toBe(lang);
    expect(res.headers.get("vary")).toBe("Accept-Language");
    expect(body).toContain(`<html lang="${lang}" dir="${dir}">`);
  });

  it("answers HEAD with headers only", async () => {
    const res = await SELF.fetch(origin + "/", { method: "HEAD", headers: { "Accept-Language": "ko" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-language")).toBe("ko");
    expect(await res.text()).toBe("");
  });
});
