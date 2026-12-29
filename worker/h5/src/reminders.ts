import { api, query, type Medication } from "./api";
import { h, toast } from "./dom";
import { t } from "./i18n";

let timer = 0;
let patient = 0;
let shown = "";
let times: string[] = [];
let known = 0;

const localTime = (at = new Date()) => `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;

export function setTimes(patientId: number, medications: Medication[]): void {
  known = patientId;
  times = medications.filter((m) => m.status === "active").flatMap((m) => m.reminders.map((r) => r.time));
}

export function startReminders(patientId: number): void {
  if (timer && patient === patientId) return;
  if (known !== patientId) times = [];
  clearInterval(timer);
  patient = patientId;
  timer = window.setInterval(check, 15_000);
  // Home and Medications have just loaded the list.
  if (known === patientId) return;
  void api<{ medications: Medication[] }>("GET", `/medications${query({ patient_id: patientId })}`).then((d) => {
    if (patient === patientId) setTimes(patientId, d.medications);
  }, () => {});
}

export function stopReminders(): void {
  clearInterval(timer);
  timer = 0;
  patient = 0;
  known = 0;
  times = [];
}

function check(): void {
  const now = localTime();
  if (now === shown || !times.includes(now)) return;
  shown = now;
  // No medicine name: a notification can be read by anyone near the phone.
  const text = t("med.due", { time: now });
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
