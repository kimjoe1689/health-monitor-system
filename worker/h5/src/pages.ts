import { api, ApiError, BASE, query, type Account, type Collector, type Intake, type Medication, type Reading } from "./api";
import { trend, type Series } from "./chart";
import { confirmBox, h, icon, toast } from "./dom";
import { dateOnly, dateTime, serverText, t, timeOnly, word } from "./i18n";
import { setTimes } from "./reminders";
import { settingsControls } from "./settings";
import { every, type Context } from "./state";
import { dayStart, todayAt, ZONE } from "./zone";

const TYPES = ["blood_pressure", "heart_rate", "spo2", "temperature", "steps"] as const;
const DAY = 24 * 60 * 60 * 1000;

function complain(error: unknown, ctx?: Context): void {
  if (error instanceof ApiError && error.status === 401 && ctx) return ctx.signedOut("expired");
  toast(t(error instanceof ApiError && error.status === 0 ? "error.network" : "error.server"), "bad");
}

/** Buttons that write stay disabled until the server answers, so a double tap is one request. */
function action(label: string, kind: string, ctx: Context, run: () => Promise<void>, aria?: string): HTMLButtonElement {
  const button = h("button", { type: "button", class: `button ${kind}`, "aria-label": aria }, label);
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      complain(error, ctx);
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

function valueOf(reading: Reading): { main: string; unit: string; extra: string } {
  const n = (key: string) => (typeof reading.values[key] === "number" ? String(Math.round((reading.values[key] as number) * 10) / 10) : "–");
  switch (reading.type) {
    case "blood_pressure":
      return { main: `${n("systolic")}/${n("diastolic")}`, unit: reading.unit, extra: typeof reading.values.pulse === "number" ? t("value.pulse", { n: n("pulse") }) : "" };
    case "heart_rate":
      return { main: n("bpm"), unit: "bpm", extra: "" };
    case "spo2":
      return { main: n("spo2"), unit: "%", extra: "" };
    case "temperature":
      return { main: n("celsius"), unit: "°C", extra: "" };
    default:
      return { main: n(reading.type), unit: "", extra: "" };
  }
}

const tag = (kind: string, name: string, text: string) => h("span", { class: `tag ${kind}` }, icon(name), text);

function tags(reading: Reading, latest: boolean): Node | null {
  const a = reading.assessment;
  const list = [
    a && tag(a.color, a.icon, serverText(a.label_key)),
    latest && reading.out_of_date ? tag("", "clock", t("status.out_of_date")) : null,
    reading.clock_ahead ? tag("warn", "clock", t("tag.clockAhead")) : null,
    reading.uploaded_late ? tag("", "clock", t("tag.late")) : null,
  ].filter((item) => item !== null);
  return list.length ? h("p", { class: "tags" }, ...list) : null;
}

function fact(label: string, value: Node | string): HTMLElement {
  return h("div", null, h("dt", null, label), h("dd", null, value));
}

/** Shown on every page that shows a status. */
function rangeNote(): Node {
  return h("p", { class: "muted" }, `${t("reading.notDiagnosis")} ${t("reading.pending")} ${t("time.zone")}`);
}

function readingBody(reading: Reading, latest: boolean): Node[] {
  const value = valueOf(reading);
  return [
    h("p", { class: "value" }, value.main, value.unit ? h("small", null, ` ${value.unit}`) : null),
    ...(value.extra ? [h("p", null, value.extra)] : []),
    ...[tags(reading, latest)].filter((n) => n !== null),
    ...(latest && reading.assessment ? [h("p", null, serverText(reading.assessment.recommendation_key))] : []),
    h(
      "dl",
      { class: "facts" },
      reading.assessment?.reference_range ? fact(t("mon.range"), reading.assessment.reference_range) : null,
      reading.measured_at ? fact(t(reading.clock_ahead ? "mon.deviceClock" : "mon.measured"), dateTime(reading.measured_at)) : null,
      fact(t("mon.received"), dateTime(reading.received_at)),
      fact(t("mon.model"), reading.model || "–"),
    ),
    ...(reading.measured_at ? [] : [h("p", { class: "muted" }, t("mon.noClock"))]),
    ...(reading.clock_ahead ? [h("p", { class: "muted" }, t("mon.clockAhead"))] : []),
  ];
}

type Overview = { last_received_at: string | null; latest: Reading[] };
const overview = (ctx: Context) => api<Overview>("GET", `/overview${query({ patient_id: ctx.patientId })}`);
const received = (at: string | null) => (at ? t("home.lastReceived", { time: dateTime(at) }) : t("home.neverReceived"));

const isoSeconds = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, "Z");

type Meds = { medications: Medication[]; intakes: Intake[] };
async function medications(ctx: Context): Promise<Meds> {
  const data = await api<Meds>("GET", `/medications${query({ patient_id: ctx.patientId, since: isoSeconds(todayAt("00:00", ZONE, Date.now() - 7 * DAY)) })}`);
  setTimes(ctx.patientId, data.medications, data.intakes);
  return data;
}

type Slot = { medication: Medication; time: string; at: Date; intake: Intake | undefined };
function todaySlots(data: Meds): Slot[] {
  return data.medications
    .filter((m) => m.status === "active")
    .flatMap((medication) =>
      medication.reminders.map(({ time: clock, zone }) => {
        const at = todayAt(clock, zone);
        const time = zone === ZONE ? clock : `${clock} (${zone})`;
        const intake = data.intakes.find((i) => i.prescription_id === medication.id && Date.parse(i.scheduled_time) === at.getTime());
        return { medication, time, at, intake };
      }),
    )
    .filter((slot) => slot.at.getTime() <= Date.parse(slot.medication.ends_at))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

function intakeTag(intake: Intake | undefined): Node {
  if (!intake) return tag("", "clock", t("med.pending"));
  return tag(intake.status === "taken" ? "ok" : "warn", intake.status === "taken" ? "ok" : "skip", word("med", intake.status));
}

async function record(ctx: Context, medication: Medication, at: Date, status: "taken" | "skipped"): Promise<void> {
  const saved = await api<{ intake: Intake }>("POST", `/medications/${medication.id}/intakes`, { scheduled_time: isoSeconds(at), status });
  toast(saved.intake.status === status ? t("med.saved") : t("med.already", { status: word("med", saved.intake.status) }));
  ctx.reload();
}

const about = (label: string, medication: Medication, time = "") => `${label}: ${medication.name}${time ? `, ${time}` : ""}`;

function doseButtons(ctx: Context, medication: Medication, at: () => Date, time = ""): Node {
  return h(
    "div",
    { class: "row" },
    action(t("med.markTaken"), "", ctx, () => record(ctx, medication, at(), "taken"), about(t("med.markTaken"), medication, time)),
    action(t("med.markSkipped"), "plain", ctx, () => record(ctx, medication, at(), "skipped"), about(t("med.markSkipped"), medication, time)),
  );
}

export async function homePage(ctx: Context): Promise<Node> {
  const [data, meds] = await Promise.all([overview(ctx), medications(ctx)]);
  const slots = todaySlots(meds);
  return h(
    "div",
    { class: "stack" },
    h("p", null, t("home.hello", { name: ctx.me.user.display_name })),
    h(
      "section",
      { class: "card", "aria-labelledby": "latest" },
      h("h2", { id: "latest" }, t("home.latest")),
      data.latest.length === 0
        ? h("p", { class: "empty" }, t("empty"))
        : h("ul", { class: "items" }, ...data.latest.slice(0, 2).map((r) => h("li", null, h("h3", null, word("type", r.type)), h("p", { class: "value" }, valueOf(r).main, h("small", null, ` ${valueOf(r).unit}`)), tags(r, true), r.assessment?.severity ? h("p", null, serverText(r.assessment.recommendation_key)) : null, h("p", { class: "muted" }, dateTime(r.measured_at ?? r.received_at))))),
      data.latest.length > 0 && rangeNote(),
      h("p", { class: "muted" }, received(data.last_received_at)),
      h("a", { class: "button plain", href: "/h5/monitoring" }, t("home.openMonitoring")),
    ),
    h(
      "section",
      { class: "card", "aria-labelledby": "doses" },
      h("h2", { id: "doses" }, t("home.today")),
      meds.medications.length === 0
        ? h("p", { class: "empty" }, t("empty"))
        : slots.length === 0
          ? h("p", null, t("home.noTimes"))
          : h("ul", { class: "items" }, ...slots.map((slot) => h("li", null, h("h3", null, `${slot.time} · ${slot.medication.name}`), h("p", { class: "tags" }, intakeTag(slot.intake))))),
      h("a", { class: "button plain", href: "/h5/medications" }, t("home.openMeds")),
    ),
    h("p", null, h("a", { href: "/h5/help" }, t("help.emergencyTitle"))),
  );
}

export async function monitoringPage(ctx: Context): Promise<Node> {
  const cards = h("div", { class: "stack cards" });
  const checked = h("p", { class: "muted", role: "status" });
  const paint = (data: Overview) => {
    cards.replaceChildren(
      ...(data.latest.length === 0 ? [h("p", { class: "empty" }, t("empty"))] : data.latest.map((r) => h("section", { class: "card" }, h("h2", null, word("type", r.type)), ...readingBody(r, true)))),
    );
    checked.replaceChildren(received(data.last_received_at), h("br"), t("mon.checked", { time: timeOnly(Date.now()) }));
  };
  paint(await overview(ctx));
  const refresh = async () => {
    try {
      const data = await overview(ctx);
      if (!ctx.stale()) paint(data);
    } catch (error) {
      if (!ctx.stale()) complain(error, ctx);
    }
  };

  let days = 30;
  let asked = 0;
  const charts = h("div", { class: "stack" });
  const draw = async () => {
    const mine = ++asked;
    const get = (type: string) => api<{ points: Reading[]; truncated: boolean }>("GET", `/trends${query({ patient_id: ctx.patientId, type, from: isoSeconds(new Date(Date.now() - days * DAY)) })}`);
    const bp: Series[] = [{ key: "systolic", label: t("series.systolic"), tone: 1 }, { key: "diastolic", label: t("series.diastolic"), tone: 2 }];
    const hr: Series[] = [{ key: "bpm", label: t("type.heart_rate"), tone: 1 }];
    const [a, b] = await Promise.all([get("blood_pressure"), get("heart_rate")]);
    if (mine !== asked) return;
    charts.replaceChildren(
      ...([["blood_pressure", "mmHg", a, bp], ["heart_rate", "bpm", b, hr]] as const).map(([type, unit, data, series]) =>
        h("section", { class: "card" }, h("h3", null, `${word("type", type)} (${unit})`), trend(type, data.points.filter((p) => type !== "blood_pressure" || p.unit === unit), series), data.truncated && h("p", { class: "muted" }, t("chart.cut"))),
      ),
    );
  };
  await draw();
  const period = h("select", { id: "period", onchange: () => { days = Number(period.value); draw().catch((e: unknown) => complain(e, ctx)); } }, ...([7, 30, 90] as const).map((n) => h("option", { value: n, selected: n === days }, t(`days.${n}`))));
  if (!ctx.stale()) every(30_000, () => void refresh());
  return h(
    "div",
    { class: "stack" },
    h("p", { class: "muted" }, t("mon.poll")),
    h("div", { class: "heading" }, checked, action(t("refresh"), "plain", ctx, refresh)),
    cards,
    rangeNote(),
    h("h2", null, t("mon.trends")),
    h("label", { for: "period" }, t("mon.period"), period),
    charts,
  );
}

export async function historyPage(ctx: Context): Promise<Node> {
  const type = h("select", { id: "type" }, h("option", { value: "" }, t("type.all")), ...TYPES.map((name) => h("option", { value: name }, t(`type.${name}`))));
  const from = h("input", { id: "from", type: "date" });
  const to = h("input", { id: "to", type: "date" });
  const note = h("p", { class: "alert", role: "alert", hidden: true }, t("hist.badRange"));
  const list = h("ul", { class: "items" });
  const count = h("p", { class: "muted", role: "status" });
  const holder = h("section", { class: "card" });
  const download = h("a", { class: "button plain", download: "health-records.csv" }, t("hist.export"));
  let asked = 0;
  let cursor: string | null = null;
  let filter: Record<string, string | number> = {};

  const more = action(t("hist.more"), "plain", ctx, () => load(false));
  async function load(fresh: boolean): Promise<void> {
    const mine = ++asked;
    const data = await api<{ records: Reading[]; next_cursor: string | null }>("GET", `/records${query({ ...filter, limit: 20, cursor: fresh ? "" : cursor })}`);
    // A newer request has been made, perhaps with another filter.
    if (mine !== asked) return;
    cursor = data.next_cursor;
    if (fresh) list.replaceChildren();
    list.append(...data.records.map((r) => h("li", null, h("h2", null, word("type", r.type)), ...readingBody(r, false))));
    more.hidden = cursor === null;
    count.textContent = t("hist.count", { n: list.childElementCount });
    holder.replaceChildren(...(list.childElementCount ? [count, list, more] : [h("p", { class: "empty" }, t("empty"))]));
    download.hidden = list.childElementCount === 0;
  }
  async function apply(): Promise<void> {
    note.hidden = !(from.value && to.value && from.value > to.value);
    if (!note.hidden) return;
    // The chosen days are Philippine days, and the To day is included.
    const edge = (value: string, add: number) => (value ? isoSeconds(dayStart(value, ZONE, add)) : "");
    filter = { patient_id: ctx.patientId, type: type.value, from: edge(from.value, 0), to: edge(to.value, 1) };
    download.setAttribute("href", `${BASE}/export.csv${query(filter)}`);
    await load(true);
  }
  await apply();
  const submit = h("button", { type: "submit", class: "button" }, t("hist.apply"));
  const run = () => apply().catch((e: unknown) => complain(e, ctx));
  return h(
    "div",
    { class: "stack" },
    h(
      "form",
      { class: "card", onsubmit: (event: Event) => { event.preventDefault(); void run(); } },
      h("label", { for: "type" }, t("hist.type"), type),
      h("div", { class: "two" }, h("label", { for: "from" }, t("hist.from"), from), h("label", { for: "to" }, t("hist.to"), to)),
      note,
      h("div", { class: "row" }, submit, h("button", { type: "button", class: "button plain", onclick: () => { type.value = from.value = to.value = ""; void run(); } }, t("hist.clear"))),
    ),
    holder,
    download,
    h("p", { class: "muted" }, t("hist.exportNote")),
    rangeNote(),
  );
}

function notifyCard(redraw: () => void): Node {
  const permission = "Notification" in window ? Notification.permission : "none";
  const text = { granted: "med.notifyOn", default: "med.notifyOff", denied: "med.notifyBlocked", none: "med.notifyNone" } as const;
  return h(
    "section",
    { class: "card" },
    h("h2", null, t("med.notify")),
    h("p", null, t(text[permission])),
    permission === "default" && h("button", { type: "button", class: "button plain", onclick: () => void Notification.requestPermission().then(redraw) }, t("med.notifyEnable")),
  );
}

function medicationCard(ctx: Context, m: Medication): Node {
  const active = m.status === "active";
  let tapped = 0;
  const input = h("input", { type: "time", class: "time-input", id: `time-${m.id}`, required: true });
  return h(
    "section",
    { class: "card" },
    h("div", { class: "heading" }, h("h3", null, m.name), h("span", { class: `tag ${active ? "ok" : ""}` }, icon(active ? "ok" : "clock"), word("med.status", m.status))),
    h(
      "dl",
      { class: "facts" },
      fact(t("med.dosage"), m.dosage),
      fact(t("med.frequency"), m.frequency),
      fact(t("med.duration"), t("med.days", { n: m.duration_days, date: dateOnly(m.created_at) })),
      m.instructions ? fact(t("med.instructions"), m.instructions) : null,
      fact(t("med.doctor"), m.doctor_name),
    ),
    h("h4", { class: "label" }, t("med.reminders")),
    m.reminders.length === 0
      ? h("p", { class: "muted" }, t("med.noReminders"))
      : h(
          "div",
          { class: "row" },
          ...m.reminders.map((r) =>
            h("span", { class: "chip" }, r.zone === ZONE ? r.time : `${r.time} (${r.zone})`, h("button", { type: "button", "aria-label": about(t("med.remove", { time: r.time }), m), onclick: () => void api("DELETE", `/reminders/${r.id}`).then(ctx.reload, (e: unknown) => complain(e, ctx)) }, "×")),
          ),
        ),
    active &&
      h(
        "div",
        { class: "row end" },
        h("label", { for: `time-${m.id}` }, t("med.addTime"), input),
        action(t("med.add"), "plain", ctx, async () => {
          if (!input.value) return input.focus();
          try {
            await api("POST", `/medications/${m.id}/reminders`, { time: input.value.slice(0, 5), zone: ctx.patientId === ctx.me.user.id ? ZONE : (m.reminders[0]?.zone ?? ZONE) });
            ctx.reload();
          } catch (error) {
            if (error instanceof ApiError && error.status === 409) toast(t("med.tooMany"), "bad");
            else throw error;
          }
        }, about(t("med.addTime"), m)),
      ),
    m.status === "ended" && h("p", null, t("med.endedNote")),
    active &&
      h("details", null, h("summary", null, t("med.recordNow")), doseButtons(ctx, m, () => {
        // Whole minutes, so a repeated tap is the same dose. A try without an answer may have been saved:
        // the next try keeps its minute. A saved dose draws the page again, which starts afresh.
        if (Date.now() - tapped > 10 * 60_000) tapped = Math.floor(Date.now() / 60_000) * 60_000;
        return new Date(tapped);
      })),
  );
}

export async function medicationsPage(ctx: Context): Promise<Node> {
  const data = await medications(ctx);
  if (data.medications.length === 0) return h("div", { class: "stack" }, h("p", { class: "empty" }, t("empty")), h("p", { class: "muted" }, t("med.readonly")));
  const slots = todaySlots(data);
  const names = new Map(data.medications.map((m) => [m.id, m.name]));
  return h(
    "div",
    { class: "stack" },
    h(
      "section",
      { class: "card", "aria-labelledby": "today" },
      h("h2", { id: "today" }, t("med.today")),
      slots.length === 0
        ? h("p", null, t("home.noTimes"))
        : h("ul", { class: "items" }, ...slots.map((slot) => h("li", null, h("h3", null, `${slot.time} · ${slot.medication.name}`), h("p", { class: "tags" }, intakeTag(slot.intake)), slot.intake ? null : doseButtons(ctx, slot.medication, () => slot.at, slot.time)))),
    ),
    h("h2", null, t("med.list")),
    h("p", { class: "muted" }, `${t("med.readonly")} ${t("time.zone")}`),
    ...data.medications.map((m) => medicationCard(ctx, m)),
    h(
      "section",
      { class: "card", "aria-labelledby": "log" },
      h("h2", { id: "log" }, t("med.log")),
      data.intakes.length === 0
        ? h("p", { class: "empty" }, t("empty"))
        : h("ul", { class: "items" }, ...data.intakes.map((i) => h("li", null, h("h3", null, names.get(i.prescription_id) ?? ""), h("p", { class: "tags" }, intakeTag(i)), h("p", { class: "muted" }, `${dateTime(i.scheduled_time)}, ${word("med.by", i.confirmed_by_role)}`)))),
    ),
    notifyCard(ctx.reload),
  );
}

export async function devicesPage(ctx: Context): Promise<Node> {
  const { collectors } = await api<{ collectors: Collector[] }>("GET", `/devices${query({ patient_id: ctx.patientId })}`);
  const own = ctx.me.people.some((p) => p.id === ctx.patientId && p.relation === "self");
  const remove = async (id: string) => {
    if (!(await confirmBox(t("dev.unbindTitle"), t("dev.unbindText"), t("dev.unbind"), t("cancel")))) return;
    await api("POST", `/devices/${encodeURIComponent(id)}/unbind`);
    toast(t("dev.removed"));
    ctx.reload();
  };
  return h(
    "div",
    { class: "stack" },
    h("p", null, t("dev.intro")),
    h("h2", null, t("dev.collectors")),
    collectors.length === 0
      ? h("p", { class: "empty" }, t("empty"))
      : h(
          "div",
          { class: "stack" },
          ...collectors.map((c) =>
            h(
              "section",
              { class: "card" },
              h("h3", null, c.name),
              h("p", { class: "muted small" }, c.id),
              h("p", { class: "tags" }, c.authorised ? tag("ok", "ok", t("dev.authorised")) : tag("warn", "alert", t("dev.notAuthorised"))),
              h("dl", { class: "facts" }, fact(t("dev.lastSync"), c.last_received_at ? dateTime(c.last_received_at) : t("dev.never")), c.sensors.length ? fact(t("dev.sensors"), h("ul", null, ...c.sensors.map((s) => h("li", null, `${s.model} (${dateTime(s.last_received_at)})`)))) : null),
              own && h("div", { class: "row" }, action(t("dev.unbind"), "danger", ctx, () => remove(c.id), `${t("dev.unbind")}: ${c.name}`)),
            ),
          ),
        ),
    h("p", { class: "muted" }, t("dev.syncNote")),
    own
      ? h("section", { class: "card" }, h("h2", null, t("dev.add")), h("p", null, t("dev.addHow")), h("a", { class: "button plain", href: "/download/healthApp.apk", download: true }, t("dev.app")))
      : h("p", { class: "muted" }, t("dev.readonly")),
  );
}

async function caregiverCard(ctx: Context): Promise<Node> {
  const { caregivers } = await api<{ caregivers: Account[] }>("GET", "/caregivers");
  const input = h("input", { id: "care-account", autocapitalize: "none", spellcheck: "false", autocomplete: "off" });
  const add = async () => {
    if (!input.value.trim()) return input.focus();
    try {
      await api("POST", "/caregivers", { account: input.value.trim() });
      toast(t("care.added"));
      ctx.reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) toast(t("care.missing"), "bad");
      else complain(error, ctx);
    }
  };
  const remove = async (c: Account) => {
    if (!(await confirmBox(t("care.removeTitle", { name: c.display_name }), t("care.removeText"), t("care.remove"), t("cancel")))) return;
    await api("DELETE", `/caregivers/${c.id}`);
    toast(t("care.removed"));
    ctx.reload();
  };
  return h(
    "section",
    { class: "card" },
    h("h2", null, t("care.title")),
    h("p", { class: "muted" }, t("care.note")),
    caregivers.length === 0
      ? h("p", { class: "empty" }, t("care.none"))
      : h("ul", { class: "items" }, ...caregivers.map((c) => h("li", null, h("div", { class: "heading" }, h("h3", null, c.display_name), action(t("care.remove"), "danger", ctx, () => remove(c), `${t("care.remove")}: ${c.display_name}`))))),
    h("form", { onsubmit: (event: Event) => { event.preventDefault(); void add(); } }, h("label", { for: "care-account" }, t("care.account"), input), h("button", { type: "submit", class: "button plain" }, t("care.add"))),
  );
}

export async function profilePage(ctx: Context): Promise<Node> {
  const { user, roles, profile, doctor } = ctx.me;
  const patient = roles.includes("patient");
  const out = async (all: boolean) => {
    await api("POST", "/logout", { all });
    ctx.signedOut("out");
  };
  return h(
    "div",
    { class: "stack" },
    h(
      "section",
      { class: "card" },
      h("h2", null, t("pro.account")),
      h(
        "dl",
        { class: "facts" },
        fact(t("pro.name"), user.display_name),
        user.username ? fact(t("pro.username"), user.username) : null,
        user.email ? fact(t("pro.email"), user.email) : null,
        fact(t("pro.role"), roles.map((r) => word("role", r)).join(", ")),
        patient ? fact(t("pro.age"), profile.age_years ? String(profile.age_years) : t("pro.unset")) : null,
        patient ? fact(t("pro.sex"), profile.sex ? word("pro.sex", profile.sex) : t("pro.unset")) : null,
        patient ? fact(t("pro.doctor"), doctor ? [doctor.display_name, doctor.specialty, doctor.hospital].filter(Boolean).join(", ") : t("pro.noDoctor")) : null,
      ),
    ),
    h("section", { class: "card" }, h("a", { class: "button plain wide", href: "/h5/devices" }, t("set.devices")), h("a", { class: "button plain wide", href: "/h5/help" }, t("set.help"))),
    patient ? await caregiverCard(ctx) : null,
    h("section", { class: "card" }, h("h2", null, t("set.title")), settingsControls(ctx.reload)),
    h("section", { class: "card" }, h("h2", null, t("privacy.title")), h("p", null, t("privacy.text"))),
    h("section", { class: "card" }, action(t("out.button"), "wide", ctx, () => out(false)), action(t("out.all"), "plain wide", ctx, () => out(true))),
  );
}

export async function helpPage(): Promise<Node> {
  return h(
    "div",
    { class: "stack" },
    h("section", { class: "card urgent" }, h("h2", null, t("help.emergencyTitle")), h("p", null, t("help.emergency"))),
    ...([1, 2, 3, 4, 5, 6] as const).map((n) => h("details", { class: "faq", open: n === 1 }, h("summary", null, t(`help.q${n}`)), h("p", null, t(`help.a${n}`)))),
    h("section", { class: "card" }, h("h2", null, t("privacy.title")), h("p", null, t("privacy.text"))),
  );
}
