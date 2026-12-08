// Package web serves the embedded admin page.
//
// index.html is the single source for the admin console. The 13 locale
// bundles under locales/ are inlined into it as one JSON block, so the page
// needs no CDN or extra request. worker/scripts/build-admin-page.mjs builds
// the Worker's copy from the same files with the same rules as Page.
package web

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
)

//go:embed index.html collector.js locales/*.json
var assets embed.FS

// Locales lists the supported languages in menu order. en is the fallback.
var Locales = []string{"zh-CN", "zh-TW", "en", "es", "fr", "de", "ja", "ko", "pt", "ru", "ar", "hi", "fil"}

// Fallback is used when Accept-Language names nothing supported.
const Fallback = "en"

const (
	placeholder          = "<!--I18N-->"
	collectorPlaceholder = "<!--COLLECTOR-->"
	htmlOpen             = `<html lang="en" dir="ltr">`
)

var (
	compose  sync.Once
	page     []byte
	composed error
)

// Dictionaries loads every locale bundle.
func Dictionaries() (map[string]map[string]string, error) {
	out := make(map[string]map[string]string, len(Locales))
	for _, code := range Locales {
		raw, err := assets.ReadFile("locales/" + code + ".json")
		if err != nil {
			return nil, fmt.Errorf("locale %s: %w", code, err)
		}
		dict := map[string]string{}
		if err := json.Unmarshal(raw, &dict); err != nil {
			return nil, fmt.Errorf("locale %s: %w", code, err)
		}
		out[code] = dict
	}
	return out, nil
}

// Page returns the composed admin page with lang="en" dir="ltr".
func Page() ([]byte, error) {
	compose.Do(func() { page, composed = build() })
	return page, composed
}

func build() ([]byte, error) {
	tmpl, err := assets.ReadFile("index.html")
	if err != nil {
		return nil, err
	}
	dicts, err := Dictionaries()
	if err != nil {
		return nil, err
	}
	// encoding/json sorts map keys and escapes <, >, & so the block cannot
	// close its own <script>. The Worker build mirrors both rules.
	body, err := json.Marshal(dicts)
	if err != nil {
		return nil, err
	}
	block := `<script id="i18n-data" type="application/json">` + string(body) + `</script>`
	script, err := Script()
	if err != nil {
		return nil, err
	}
	inline := `<script>` + strings.ReplaceAll(string(script), "</script>", "<\\/script>") + `</script>`
	tmpl = bytes.ReplaceAll(tmpl, []byte("\r\n"), []byte("\n"))
	if bytes.Count(tmpl, []byte(placeholder)) != 1 || bytes.Count(tmpl, []byte(htmlOpen)) != 1 || bytes.Count(tmpl, []byte(collectorPlaceholder)) != 1 {
		return nil, fmt.Errorf("index.html must contain %s, %s, and %s exactly once", placeholder, collectorPlaceholder, htmlOpen)
	}
	tmpl = bytes.Replace(tmpl, []byte(placeholder), []byte(block), 1)
	return bytes.Replace(tmpl, []byte(collectorPlaceholder), []byte(inline), 1), nil
}

// Localize sets the initial lang and dir on the composed page.
func Localize(page []byte, locale string) []byte {
	dir := "ltr"
	if IsRTL(locale) {
		dir = "rtl"
	}
	open := fmt.Sprintf(`<html lang="%s" dir="%s">`, locale, dir)
	return bytes.Replace(page, []byte(htmlOpen), []byte(open), 1)
}

// IsRTL reports whether the locale is written right to left.
func IsRTL(locale string) bool { return locale == "ar" }

// MatchLocale picks the best supported locale from an Accept-Language
// header, honouring q-values. Chinese script and region tags map to zh-CN or
// zh-TW, tl maps to fil, and other regional tags fall back to their base
// language. Unsupported or empty headers yield Fallback.
func MatchLocale(header string) string {
	type pref struct {
		tag   string
		q     float64
		order int
	}
	var prefs []pref
	for i, part := range strings.Split(header, ",") {
		fields := strings.Split(strings.TrimSpace(part), ";")
		tag := strings.TrimSpace(fields[0])
		if tag == "" || tag == "*" {
			continue
		}
		q := 1.0
		for _, param := range fields[1:] {
			param = strings.TrimSpace(param)
			if strings.HasPrefix(param, "q=") {
				if v, err := strconv.ParseFloat(param[2:], 64); err == nil {
					q = v
				}
			}
		}
		if q <= 0 {
			continue
		}
		prefs = append(prefs, pref{tag: tag, q: q, order: i})
	}
	sort.SliceStable(prefs, func(a, b int) bool { return prefs[a].q > prefs[b].q })
	for _, p := range prefs {
		if code := matchTag(p.tag); code != "" {
			return code
		}
	}
	return Fallback
}

func matchTag(tag string) string {
	lower := strings.ToLower(strings.ReplaceAll(tag, "_", "-"))
	for _, code := range Locales {
		if strings.ToLower(code) == lower {
			return code
		}
	}
	parts := strings.Split(lower, "-")
	switch parts[0] {
	case "zh":
		for _, sub := range parts[1:] {
			switch sub {
			case "hant", "tw", "hk", "mo":
				return "zh-TW"
			}
		}
		return "zh-CN"
	case "tl", "fil":
		return "fil"
	}
	for _, code := range Locales {
		if strings.ToLower(code) == parts[0] {
			return code
		}
	}
	return ""
}

// Script is the Bluetooth collector used by the admin page.
func Script() ([]byte, error) {
	raw, err := assets.ReadFile("collector.js")
	if err != nil {
		return nil, err
	}
	return bytes.ReplaceAll(raw, []byte("\r\n"), []byte("\n")), nil
}

// Handler serves the admin UI in the language Accept-Language asks for.
// The page script prefers a language saved in localStorage.
func Handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		body, err := Page()
		if err != nil {
			http.Error(w, "admin page missing", http.StatusInternalServerError)
			return
		}
		locale := MatchLocale(r.Header.Get("Accept-Language"))
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Language", locale)
		w.Header().Set("Vary", "Accept-Language")
		if r.Method == http.MethodHead {
			return
		}
		_, _ = w.Write(Localize(body, locale))
	}
}
