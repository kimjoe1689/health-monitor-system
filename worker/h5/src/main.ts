import { api, ApiError, type Me } from "./api";
import { h, icon, toast } from "./dom";
import { setLocale, t, type Key } from "./i18n";
import { loginPage } from "./login";
import { devicesPage, helpPage, historyPage, homePage, medicationsPage, monitoringPage, profilePage } from "./pages";
import { startReminders, stopReminders } from "./reminders";
import { applySettings, state, type Page } from "./state";

const PAGES: Record<string, { title: Key; tab: string; render: Page }> = {
  home: { title: "nav.home", tab: "home", render: homePage },
  monitoring: { title: "nav.monitoring", tab: "monitoring", render: monitoringPage },
  history: { title: "nav.history", tab: "history", render: historyPage },
  medications: { title: "nav.medications", tab: "medications", render: medicationsPage },
  profile: { title: "nav.profile", tab: "profile", render: profilePage },
  devices: { title: "dev.title", tab: "profile", render: devicesPage },
  help: { title: "help.title", tab: "profile", render: helpPage },
};
const TABS = ["home", "monitoring", "history", "medications", "profile"] as const;
/** Pages that are about one patient, so the person picker belongs on them. */
const ABOUT_PATIENT = ["home", "monitoring", "history", "medications", "devices"];

const root = document.getElementById("root")!;
let visit = 0;
/** Whose data is on the page now. */
let drawn = 0;

function pageName(): string {
  return location.pathname.replace(/^\/h5\/?/, "").replace(/\/$/, "") || "home";
}

function go(path: string, replace = false): void {
  history[replace ? "replaceState" : "pushState"](null, "", path);
  void show(true);
}

function signedOut(error: string): void {
  state.me = null;
  state.patientId = 0;
  stopReminders();
  // The next page needs the network first. Nobody's readings may wait on the screen for it.
  blank();
  go(`/h5/login${error ? `?error=${error}` : ""}`, true);
}

function frame(content: Node, signedIn: boolean, tab = ""): void {
  root.replaceChildren(
    h("a", { class: "skip-link", href: "#main" }, t("skip")),
    h("header", { class: "topbar" }, h("div", null, icon("monitoring"), t("app.name"))),
    h("p", { class: "notice", id: "offline", role: "status", hidden: navigator.onLine }, t("offline")),
    h("main", { id: "main", class: signedIn ? null : "signed-out", tabindex: "-1" }, content),
    ...(signedIn
      ? [
          h(
            "nav",
            { class: "tabs", "aria-label": t("nav.label") },
            h("ul", null, ...TABS.map((name) => h("li", null, h("a", { href: `/h5/${name}`, "aria-current": name === tab ? "page" : null }, icon(name), t(`nav.${name}`))))),
          ),
        ]
      : []),
  );
}

function blank(): void {
  drawn = 0;
  frame(h("p", { class: "muted", role: "status" }, t("loading")), false);
}

function personPicker(me: Me): HTMLElement | null {
  const label = (id: number) => {
    const p = me.people.find((item) => item.id === id);
    return p ? (p.relation === "self" ? t("person.self", { name: p.display_name }) : p.display_name) : "";
  };
  const viewing = me.people.find((p) => p.id === state.patientId);
  if (!viewing || (me.people.length === 1 && viewing.relation === "self")) return null;
  const pick = h("select", { id: "person", onchange: () => { state.patientId = Number(pick.value); void show(false); } }, ...me.people.map((p) => h("option", { value: p.id, selected: p.id === state.patientId }, label(p.id))));
  return h("section", { class: "card viewer" }, h("label", { for: "person" }, t("person.viewing"), pick), viewing.relation === "caregiver" && h("p", { class: "muted" }, t("person.caregiver")));
}

function problem(error: unknown, retry: () => void): HTMLElement {
  const network = error instanceof ApiError && error.status === 0;
  return h(
    "section",
    { class: "card", role: "alert" },
    h("h2", null, t("error.title")),
    h("p", null, t(network ? "error.network" : "error.server")),
    h("button", { type: "button", class: "button", onclick: retry }, t("retry")),
  );
}

async function show(focus: boolean): Promise<void> {
  const mine = ++visit;
  state.leave?.();
  state.leave = null;
  const name = pageName();
  if (name === "login") {
    document.title = `${t("login.title")} · ${t("app.name")}`;
    if (drawn) blank();
    const form = await loginPage(() => { state.me = null; go("/h5/home", true); }, () => void show(false));
    if (mine !== visit) return;
    frame(form, false);
    if (focus) document.querySelector<HTMLElement>("h1")?.focus();
    return;
  }
  const page = PAGES[name];
  if (!page) return go("/h5/home", true);
  document.title = `${t(page.title)} · ${t("app.name")}`;
  const body = h("div", { class: "stack" }, h("p", { class: "muted", role: "status" }, t("loading")));
  if (drawn !== state.patientId) blank();
  else if (!root.querySelector("nav")) frame(h("p", { class: "muted", role: "status" }, t("loading")), false);
  try {
    // Asked again on every visit: a caregiver link can be removed at any time.
    if (!state.me || name === "home" || name === "profile") state.me = await api<Me>("GET", "/me");
    if (mine !== visit) return;
    const me = state.me;
    if (!me.people.some((p) => p.id === state.patientId)) state.patientId = me.people[0]?.id ?? 0;
    const title = h("h1", { tabindex: "-1" }, t(page.title));
    const picker = ABOUT_PATIENT.includes(name) ? personPicker(me) : null;
    frame(h("div", { class: "stack" }, title, picker, body), true, page.tab);
    drawn = state.patientId;
    if (focus) {
      scrollTo(0, 0);
      title.focus();
    }
    if (ABOUT_PATIENT.includes(name) && state.patientId === 0) {
      body.replaceChildren(h("p", { class: "empty" }, t("person.none")));
      return;
    }
    const content = await page.render({ me, patientId: state.patientId, reload: () => void show(false), signedOut, stale: () => mine !== visit });
    if (mine !== visit) return;
    body.replaceChildren(content);
    if (state.patientId) startReminders(state.patientId);
  } catch (error) {
    if (mine !== visit) return;
    if (error instanceof ApiError && error.status === 401) return signedOut("expired");
    if (error instanceof ApiError && error.status === 403 && state.me) {
      // The link to this patient was removed while the page was open.
      state.me = null;
      state.patientId = 0;
    }
    const box = problem(error, () => void show(false));
    if (body.isConnected) body.replaceChildren(box);
    else frame(box, state.me !== null, page.tab);
  }
}

document.addEventListener("click", (event) => {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || link.hasAttribute("download") || url.hash || !/^\/h5\/[a-z]*$/.test(url.pathname)) return;
  event.preventDefault();
  go(url.pathname);
});
addEventListener("popstate", () => void show(true));
addEventListener("offline", () => document.getElementById("offline")?.removeAttribute("hidden"));
addEventListener("online", () => {
  document.getElementById("offline")?.setAttribute("hidden", "");
  toast(t("online"));
  if (pageName() !== "login") void show(false);
});
// A page brought back from the browser cache may show another person's session.
addEventListener("pageshow", (event) => {
  if (event.persisted) {
    blank();
    state.me = null;
    void show(false);
  }
});

setLocale(state.locale);
applySettings();
void show(false);
