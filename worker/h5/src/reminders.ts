import { api, query, type Intake, type Medication } from "./api";
import { h, toast } from "./dom";
import { t } from "./i18n";
import { todayAt } from "./zone";

let timer = 0;
let patient = 0;
/** Doses already announced, as patient and moment, so tomorrow's is a new one. */
const shown = new Set<string>();
let times: { rx: number; time: string; zone: string; end: number }[] = [];
let recorded = new Set<string>();
let known = 0;

/** Browsers slow a hidden page down and stop it on a locked phone, so a dose is still announced a little late. */
const LATE_MS = 15 * 60_000;

export function setTimes(patientId: number, medications: Medication[], intakes: Intake[]): void {
  known = patientId;
  times = medications.filter((m) => m.status === "active").flatMap((m) => m.reminders.map((r) => ({ rx: m.id, time: r.time, zone: r.zone, end: Date.parse(m.ends_at) })));
  recorded = new Set(intakes.map((i) => `${i.prescription_id}|${Date.parse(i.scheduled_time)}`));
}

export function startReminders(patientId: number): void {
  if (timer && patient === patientId) return;
  if (known !== patientId) times = [];
  clearInterval(timer);
  patient = patientId;
  timer = window.setInterval(check, 15_000);
  document.addEventListener("visibilitychange", check);
  // Home and Medications have just loaded the list.
  if (known === patientId) return;
  void api<{ medications: Medication[]; intakes: Intake[] }>("GET", `/medications${query({ patient_id: patientId })}`).then((d) => {
    if (patient === patientId) setTimes(patientId, d.medications, d.intakes);
  }, () => {});
}

export function stopReminders(): void {
  clearInterval(timer);
  document.removeEventListener("visibilitychange", check);
  timer = 0;
  patient = 0;
  known = 0;
  times = [];
  shown.clear();
}

function check(): void {
  const now = Date.now();
  const due = times.find((item) => {
    const at = todayAt(item.time, item.zone, now).getTime();
    return at <= now && now - at < LATE_MS && at <= item.end && !recorded.has(`${item.rx}|${at}`) && !shown.has(`${patient}|${at}`);
  });
  if (!due) return;
  shown.add(`${patient}|${todayAt(due.time, due.zone, now).getTime()}`);
  // No medicine name: a notification can be read by anyone near the phone.
  const text = t("med.due", { time: due.time });
  toast(text);
  document.getElementById("due")?.remove();
  document.getElementById("main")?.prepend(h("p", { class: "notice", id: "due", role: "alert" }, text));
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(t("app.name"), { body: text, tag: "h5-medication" });
    } catch {
      // Android Chrome only allows this from a service worker. The note on the page still shows.
    }
  }
}
