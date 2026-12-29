import { api, ApiError } from "./api";
import { h } from "./dom";
import { t, type Key } from "./i18n";
import { settingsControls } from "./settings";

const ERRORS: Record<string, Key> = {
  expired: "login.expired",
  out: "login.out",
  google: "login.googleFailed",
  google_off: "login.googleOff",
  google_unbound: "login.googleUnbound",
  role: "login.role",
};

function reason(error: unknown): string {
  if (!(error instanceof ApiError)) return t("error.server");
  if (error.status === 0) return t("error.network");
  if (error.status === 401) return t("login.bad");
  if (error.status === 429) return t("error.busy", { n: Math.max(1, Math.ceil(error.retryAfter / 60)) });
  if (error.status === 403) return t(error.code.includes("reset") ? "login.reset" : "login.role");
  return t("error.server");
}

export async function loginPage(done: () => void, redraw: () => void): Promise<Node> {
  const google = await api<{ google: boolean }>("GET", "/config").then((c) => c.google, () => false);
  const code = new URLSearchParams(location.search).get("error") ?? "";
  const note = h("p", { class: code === "out" ? "notice" : "alert", role: "alert", id: "login-note", hidden: !(code in ERRORS) }, code in ERRORS ? t(ERRORS[code]) : "");
  const account = h("input", { id: "account", name: "username", autocomplete: "username", autocapitalize: "none", spellcheck: "false", required: true });
  const password = h("input", { id: "password", name: "password", type: "password", autocomplete: "current-password", required: true });
  const reveal = h("button", { type: "button", class: "button plain", "aria-pressed": "false", onclick: () => {
    const open = password.type === "password";
    password.type = open ? "text" : "password";
    reveal.setAttribute("aria-pressed", String(open));
    reveal.textContent = t(open ? "login.hide" : "login.show");
  } }, t("login.show"));
  const submit = h("button", { type: "submit", class: "button wide" }, t("login.submit"));
  const fail = (text: string) => {
    note.className = "alert";
    note.textContent = text;
    note.hidden = false;
  };
  const form = h(
    "form",
    {
      novalidate: true,
      onsubmit: async (event: Event) => {
        event.preventDefault();
        if (!account.value.trim() || !password.value) return fail(t("login.missing"));
        submit.disabled = true;
        submit.textContent = t("login.busy");
        try {
          await api("POST", "/login", { account: account.value.trim(), password: password.value });
          password.value = "";
          done();
        } catch (error) {
          fail(reason(error));
          submit.disabled = false;
          submit.textContent = t("login.submit");
        }
      },
    },
    h("label", { for: "account" }, t("login.account"), account),
    h("label", { for: "password" }, t("login.password"), password),
    reveal,
    submit,
  );
  return h(
    "div",
    { class: "stack" },
    h("div", null, h("h1", { tabindex: "-1" }, t("login.title")), h("p", { class: "muted" }, t("app.tagline"))),
    note,
    h("section", { class: "card" }, form, google && h("a", { class: "button plain wide", href: "/h5/google/start" }, t("login.google")), h("p", { class: "muted" }, t("login.hint"))),
    h("section", { class: "card urgent" }, h("h2", null, t("help.emergencyTitle")), h("p", null, t("help.emergency"))),
    h("section", { class: "card" }, settingsControls(redraw)),
  );
}
