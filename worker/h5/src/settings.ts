import { h } from "./dom";
import { setLocale, t } from "./i18n";
import { applySettings, keep, state } from "./state";

export function settingsControls(redraw: () => void): Node {
  const language = h("select", { id: "language", onchange: () => {
    state.locale = language.value;
    keep("h5_locale", language.value);
    setLocale(language.value);
    redraw();
  } }, h("option", { value: "en", lang: "en", selected: state.locale !== "zh-CN" }, "English"), h("option", { value: "zh-CN", lang: "zh-CN", selected: state.locale === "zh-CN" }, "简体中文"));
  const size = (value: "normal" | "large") => h("button", { type: "button", "aria-pressed": String(state.text === value), onclick: () => {
    state.text = value;
    keep("h5_text", value);
    applySettings();
    redraw();
  } }, t(`set.text.${value}`));
  return h(
    "div",
    { class: "stack" },
    h("label", { for: "language" }, t("set.language"), language),
    h("div", { class: "label", role: "group", "aria-labelledby": "text-size" }, h("span", { id: "text-size" }, t("set.text")), h("div", { class: "segments" }, size("normal"), size("large"))),
  );
}
