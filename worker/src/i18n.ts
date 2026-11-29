// Mirrors server/internal/web (MatchLocale, Localize). Both sides are tested
// against server/internal/web/testdata/accept_language.json.
import { ADMIN_HTML, ADMIN_LOCALES } from "./admin-page";

export type Locale = (typeof ADMIN_LOCALES)[number];

export const FALLBACK_LOCALE: Locale = "en";
const HTML_OPEN = '<html lang="en" dir="ltr">';

export function isRTL(locale: string): boolean {
  return locale === "ar";
}

export function matchLocale(header: string | null | undefined): Locale {
  const prefs: { tag: string; q: number }[] = [];
  for (const part of (header ?? "").split(",")) {
    const fields = part.trim().split(";");
    const tag = fields[0].trim();
    if (tag === "" || tag === "*") continue;
    let q = 1;
    for (const raw of fields.slice(1)) {
      const param = raw.trim();
      if (param.startsWith("q=")) {
        const value = param.slice(2);
        if (value !== "" && !Number.isNaN(Number(value))) q = Number(value);
      }
    }
    if (q <= 0) continue;
    prefs.push({ tag, q });
  }
  prefs.sort((a, b) => b.q - a.q);
  for (const pref of prefs) {
    const code = matchTag(pref.tag);
    if (code) return code;
  }
  return FALLBACK_LOCALE;
}

function matchTag(tag: string): Locale | "" {
  const lower = tag.replace(/_/g, "-").toLowerCase();
  const exact = ADMIN_LOCALES.find((code) => code.toLowerCase() === lower);
  if (exact) return exact;
  const parts = lower.split("-");
  if (parts[0] === "zh") {
    return parts.slice(1).some((sub) => sub === "hant" || sub === "tw" || sub === "hk" || sub === "mo") ? "zh-TW" : "zh-CN";
  }
  if (parts[0] === "tl" || parts[0] === "fil") return "fil";
  return ADMIN_LOCALES.find((code) => code.toLowerCase() === parts[0]) ?? "";
}

export function localizedAdminPage(locale: Locale): string {
  const dir = isRTL(locale) ? "rtl" : "ltr";
  return ADMIN_HTML.replace(HTML_OPEN, `<html lang="${locale}" dir="${dir}">`);
}
