package web

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"sort"
	"strings"
	"testing"
)

var placeholderRE = regexp.MustCompile(`\{([a-zA-Z]+)(?:\s*,\s*plural\b|\})`)

func placeholders(s string) []string {
	matches := placeholderRE.FindAllStringSubmatch(s, -1)
	seen := map[string]bool{}
	var found []string
	for _, m := range matches {
		if !seen[m[1]] {
			seen[m[1]] = true
			found = append(found, m[1])
		}
	}
	sort.Strings(found)
	return found
}

func TestLocalesComplete(t *testing.T) {
	if len(Locales) != 13 {
		t.Fatalf("got %d locales, want 13", len(Locales))
	}
	dicts, err := Dictionaries()
	if err != nil {
		t.Fatal(err)
	}
	ref := dicts[Fallback]
	if len(ref) == 0 {
		t.Fatal("fallback locale is empty")
	}
	for _, code := range Locales {
		dict := dicts[code]
		for key, want := range ref {
			got, ok := dict[key]
			if !ok {
				t.Errorf("%s: missing %q", code, key)
				continue
			}
			if strings.TrimSpace(got) == "" {
				t.Errorf("%s: %q is empty", code, key)
			}
			if a, b := placeholders(want), placeholders(got); strings.Join(a, ",") != strings.Join(b, ",") {
				t.Errorf("%s: %q placeholders %v, want %v", code, key, b, a)
			}
		}
		for key := range dict {
			if _, ok := ref[key]; !ok {
				t.Errorf("%s: extra key %q", code, key)
			}
		}
	}
}

func TestLocaleNamesDistinct(t *testing.T) {
	dicts, err := Dictionaries()
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]string{}
	for _, code := range Locales {
		name := dicts[code]["lang.name"]
		if prev, dup := seen[name]; dup {
			t.Errorf("%s and %s share the menu name %q", prev, code, name)
		}
		seen[name] = code
	}
}

// Every key the template asks for must exist, or the page shows raw keys.
func TestTemplateKeysExist(t *testing.T) {
	raw, err := assets.ReadFile("index.html")
	if err != nil {
		t.Fatal(err)
	}
	html := string(raw)
	dicts, err := Dictionaries()
	if err != nil {
		t.Fatal(err)
	}
	ref := dicts[Fallback]
	want := map[string]bool{}
	for _, m := range regexp.MustCompile(`data-i18n="([^"]+)"`).FindAllStringSubmatch(html, -1) {
		want[m[1]] = true
	}
	for _, m := range regexp.MustCompile(`data-i18n-attr="([^"]+)"`).FindAllStringSubmatch(html, -1) {
		for _, pair := range strings.Split(m[1], ";") {
			if _, key, ok := strings.Cut(pair, ":"); ok {
				want[strings.TrimSpace(key)] = true
			}
		}
	}
	for _, m := range regexp.MustCompile(`"([a-z]+\.[A-Za-z0-9_]+)"`).FindAllStringSubmatch(html, -1) {
		if _, ok := ref[m[1]]; ok || !strings.HasSuffix(m[1], ".json") && !strings.HasSuffix(m[1], ".csv") {
			want[m[1]] = true
		}
	}
	for _, family := range []struct{ prefix, list string }{
		{"type.", "TYPES"}, {"kind.", "KINDS"}, {"op.", "OPS"}, {"task.", "TASKS"}, {"series.", "PREFER"},
	} {
		m := regexp.MustCompile(`var ` + family.list + ` = \[([^\]]*)\]`).FindStringSubmatch(html)
		if m == nil {
			t.Fatalf("index.html has no %s list", family.list)
		}
		for _, item := range regexp.MustCompile(`"([^"]+)"`).FindAllStringSubmatch(m[1], -1) {
			want[family.prefix+item[1]] = true
		}
	}
	if len(want) < 150 {
		t.Fatalf("only found %d template keys; the scan is broken", len(want))
	}
	for key := range want {
		if _, ok := ref[key]; !ok {
			t.Errorf("index.html uses %q but en.json lacks it", key)
		}
	}
}

func TestPageInlinesAllLocales(t *testing.T) {
	page, err := Page()
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`<script id="i18n-data" type="application/json">(.*?)</script>`).FindSubmatch(page)
	if m == nil {
		t.Fatal("page has no i18n-data block")
	}
	var dicts map[string]map[string]string
	if err := json.Unmarshal(m[1], &dicts); err != nil {
		t.Fatal(err)
	}
	if len(dicts) != len(Locales) {
		t.Fatalf("inlined %d locales, want %d", len(dicts), len(Locales))
	}
	if strings.Contains(string(page), placeholder) {
		t.Fatal("placeholder left in page")
	}
	if strings.Contains(string(page), "cdn.") || strings.Contains(string(page), "<script src=") {
		t.Fatal("page must not load external assets")
	}
}

func TestMatchLocale(t *testing.T) {
	raw, err := os.ReadFile("testdata/accept_language.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct{ Header, Want string }
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		if got := MatchLocale(tc.Header); got != tc.Want {
			t.Errorf("MatchLocale(%q) = %q, want %q", tc.Header, got, tc.Want)
		}
	}
}

func TestHandlerSetsLangAndDir(t *testing.T) {
	cases := []struct{ header, open, lang string }{
		{"ar-SA", `<html lang="ar" dir="rtl">`, "ar"},
		{"zh-TW", `<html lang="zh-TW" dir="ltr">`, "zh-TW"},
		{"sw", `<html lang="en" dir="ltr">`, "en"},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set("Accept-Language", tc.header)
		rec := httptest.NewRecorder()
		Handler()(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: status %d", tc.header, rec.Code)
		}
		body := rec.Body.String()
		if !strings.Contains(body, tc.open) {
			t.Errorf("%s: page does not open with %s", tc.header, tc.open)
		}
		if got := rec.Header().Get("Content-Language"); got != tc.lang {
			t.Errorf("%s: Content-Language %q, want %q", tc.header, got, tc.lang)
		}
		if rec.Header().Get("Vary") != "Accept-Language" {
			t.Errorf("%s: missing Vary", tc.header)
		}
	}
}

func TestHandlerHeadAndMethod(t *testing.T) {
	rec := httptest.NewRecorder()
	Handler()(rec, httptest.NewRequest(http.MethodHead, "/", nil))
	if rec.Code != http.StatusOK || rec.Body.Len() != 0 {
		t.Fatalf("HEAD: %d with %d bytes", rec.Code, rec.Body.Len())
	}
	rec = httptest.NewRecorder()
	Handler()(rec, httptest.NewRequest(http.MethodPost, "/", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST: %d", rec.Code)
	}
}

func TestOnlyArabicIsRTL(t *testing.T) {
	for _, code := range Locales {
		if IsRTL(code) != (code == "ar") {
			t.Errorf("IsRTL(%s) = %v", code, IsRTL(code))
		}
	}
}

func TestCollectorScript(t *testing.T) {
	body, err := Script()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(body, []byte("createSyncQueue")) || !bytes.Contains(body, []byte("parseHeartRate")) {
		t.Fatal("collector.js is missing the bluetooth helpers")
	}
	page, err := Page()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(page, []byte("createSyncQueue")) || !bytes.Contains(page, []byte("nav.collect")) || bytes.Contains(page, []byte("<script src=")) {
		t.Fatal("admin page does not inline the bluetooth collector")
	}
}

func TestDemoAccountNamesFollowLocale(t *testing.T) {
	page, err := Page()
	if err != nil {
		t.Fatal(err)
	}
	for _, needle := range []string{"function accountName", "医生1", "看护者2", "accountName(user)", "/download/healthApp.apk", "login.download", "filter-account", "records.summary"} {
		if !bytes.Contains(page, []byte(needle)) {
			t.Fatalf("admin page missing %s", needle)
		}
	}
}

// The Worker serves a generated copy of this page; it must stay in sync.
func TestWorkerAdminPageInSync(t *testing.T) {
	raw, err := os.ReadFile("../../../worker/src/admin-page.ts")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`(?s)export const ADMIN_HTML: string = (".*?");\s*$`).FindSubmatch(raw)
	if m == nil {
		t.Fatal("admin-page.ts has no ADMIN_HTML literal; run npm run build:admin in worker/")
	}
	var workerPage string
	if err := json.Unmarshal(m[1], &workerPage); err != nil {
		t.Fatal(err)
	}
	page, err := Page()
	if err != nil {
		t.Fatal(err)
	}
	if workerPage != string(page) {
		t.Fatal("worker/src/admin-page.ts is stale; run npm run build:admin in worker/")
	}
	locales := regexp.MustCompile(`export const ADMIN_LOCALES = (\[[^\]]*\])`).FindSubmatch(raw)
	if locales == nil {
		t.Fatal("admin-page.ts has no ADMIN_LOCALES")
	}
	var list []string
	if err := json.Unmarshal(locales[1], &list); err != nil {
		t.Fatal(err)
	}
	if strings.Join(list, ",") != strings.Join(Locales, ",") {
		t.Fatalf("worker locales %v, want %v", list, Locales)
	}
}

func TestI18nLayoutAndTypographyGuidelines(t *testing.T) {
	raw, err := assets.ReadFile("index.html")
	if err != nil {
		t.Fatal(err)
	}
	html := string(raw)
	styleMatch := regexp.MustCompile(`(?s)<style>(.*?)</style>`).FindStringSubmatch(html)
	if styleMatch == nil {
		t.Fatal("missing <style> block")
	}
	css := styleMatch[1]

	// No physical directional CSS properties.
	for _, bad := range []string{
		"margin-left:", "margin-right:", "padding-left:", "padding-right:",
		"border-left:", "border-right:", "text-align: left", "text-align: right",
	} {
		if strings.Contains(css, bad) {
			t.Errorf("index.html CSS still uses physical directional property %q", bad)
		}
	}
	// Required responsive, RTL, and language-specific typography rules.
	for _, want := range []string{
		"overflow-wrap: break-word",
		"hyphens: auto",
		"text-overflow: ellipsis",
		`:lang(ko)`,
		"word-break: keep-all",
		`:lang(hi)`,
		"line-height: 1.7",
		`:lang(zh-CN)`,
		`:lang(zh-TW)`,
		`:lang(ja)`,
		`[dir="rtl"] .rtl-flip`,
		"scaleX(-1)",
		"Intl.PluralRules",
		"Intl.NumberFormat",
		"Intl.DateTimeFormat",
		"Intl.RelativeTimeFormat",
		"<bdi",
	} {
		if !strings.Contains(html, want) {
			t.Errorf("index.html missing required i18n rule %q", want)
		}
	}

	// French punctuation: :, ?, !, ; must be preceded by U+00A0 when spaced.
	dicts, err := Dictionaries()
	if err != nil {
		t.Fatal(err)
	}
	frBad := regexp.MustCompile(` [?!;:]`)
	for key, val := range dicts["fr"] {
		if frBad.MatchString(val) {
			t.Errorf("fr %q has regular space before punctuation instead of \\u00A0: %q", key, val)
		}
	}
	for _, want := range []string{
		`type === "gesture"`,
		`type === "raw_event"`,
		`value.gesture`,
		`value.raw_event`,
	} {
		if !strings.Contains(html, want) {
			t.Errorf("index.html does not format ring events via %q", want)
		}
	}
	for _, key := range []string{"type.raw_event", "type.gesture", "value.gesture", "value.raw_event", "value.raw_label", "value.raw_hex"} {
		if _, ok := dicts["en"][key]; !ok {
			t.Errorf("en.json missing %q", key)
		}
	}

	// Plural rules for ru and ar must include their CLDR categories.
	for _, key := range []string{"chart.points", "pager.label"} {
		for _, cat := range []string{"one{", "few{", "many{", "other{"} {
			if !strings.Contains(dicts["ru"][key], cat) {
				t.Errorf("ru %q missing plural category %s", key, cat)
			}
		}
		for _, cat := range []string{"zero{", "one{", "two{", "few{", "many{", "other{"} {
			if !strings.Contains(dicts["ar"][key], cat) {
				t.Errorf("ar %q missing plural category %s", key, cat)
			}
		}
	}
}
