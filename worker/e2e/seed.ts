// Fills the local database through the same public API that healthApp and the console use.
import { payloadHash, prepare, type MeasureEvent } from "../src/schema";
import { execFileSync } from "node:child_process";
import { ADMIN, BASE, PASSWORD, PEOPLE, STATE } from "./data.mjs";

export async function post(path: string, body: unknown, token = "", method = "POST"): Promise<any> {
  const res = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return JSON.parse(text);
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const SENSORS = {
  blood_pressure: { address: "00-00-00-00-00-01", model: "Demo BP Monitor", unit: "mmHg" },
  heart_rate: { address: "00-00-00-00-00-02", model: "Demo Heart Rate Strap", unit: "bpm" },
  spo2: { address: "00-00-00-00-00-03", model: "Demo Ring", unit: "%" },
  temperature: { address: "00-00-00-00-00-04", model: "Demo Ring", unit: "°C" },
};

/** What healthApp sends after a Bluetooth reading. */
export async function sendReading(device: string, token: string, id: string, at: number, kind: keyof typeof SENSORS, values: Record<string, number>): Promise<void> {
  const event = prepare({
    schema_version: "", event_id: id, device_id: device, session_id: "demo-session",
    sensor_address: SENSORS[kind].address, sensor_kind: kind === "spo2" || kind === "temperature" ? "ring" : kind, sensor_model: SENSORS[kind].model,
    measurement_type: kind, unit: SENSORS[kind].unit, monotonic_us: 1000,
    wall_time_utc: iso(at), clock_state: "NTP_SYNCED", operating_state: "NOMINAL", values,
  } satisfies MeasureEvent);
  await post(`/api/v1/devices/${device}/events`, { event, payload_hash: (await payloadHash(event)).hash }, token);
}

/** What healthApp does after sign-in: it registers this phone for the account. */
export async function addPhone(userToken: string): Promise<{ device: string; token: string }> {
  const device = `phone-${crypto.randomUUID()}`;
  const res = await post("/api/v1/devices/register", { device_id: device, name: "Demo phone (healthApp)" }, userToken);
  return { device, token: res.token };
}

export const login = async (account: string): Promise<string> => (await post("/api/v1/auth/login", { [account.includes("@") ? "email" : "username"]: account, password: PASSWORD })).token;

/** The Worker makes the demo accounts itself. Their names are only changed to English here. */
function english(): void {
  const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
  const sql = [
    ...Object.values(PEOPLE).map((p) => `UPDATE app_users SET display_name = ${quote(p.name)} WHERE username = ${quote(p.username)};`),
    "UPDATE app_users SET display_name = 'Demo Doctor B' WHERE username = 'doctor2';",
    "UPDATE app_users SET display_name = 'Demo Caregiver B' WHERE username = 'caregiver2';",
    "UPDATE doctor_profiles SET specialty = 'General medicine', hospital = 'Demo Hospital';",
  ].join(" ");
  execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "bylwapp", "--local", "--persist-to", STATE, "--command", sql], { stdio: "pipe", env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
}

export default async function seed(): Promise<void> {
  // The first request that is not a page creates the tables and the demo accounts.
  await fetch(`${BASE}/health`);
  english();
  const admin = (await post("/api/v1/admin/login", ADMIN)).token;
  const tokens: Record<string, string> = {};
  const ids: Record<string, number> = {};
  for (const key of ["patient", "doctor"] as const) {
    const session = await post("/api/v1/auth/login", { username: PEOPLE[key].username, password: PASSWORD });
    tokens[key] = session.token;
    ids[key] = session.user.id;
  }
  await post(`/api/v1/admin/accounts/client/${ids.patient}`, { roles: ["patient"], age_years: 72, sex: "female" }, admin, "PUT");
  const rx = (medication_name: string, dosage: string, frequency: string, instructions: string) =>
    post("/api/v1/doctor/prescriptions", { patient_user_id: ids.patient, medication_name, dosage, frequency, duration_days: 30, instructions }, tokens.doctor);
  await rx("Demo Medicine A", "1 tablet", "Once a day after breakfast", "Demonstration record only.");
  await rx("Demo Medicine B", "1 capsule", "Twice a day", "Demonstration record only.");
  const device = "demo-phone-1";
  const token = (await post("/api/v1/devices/register", { device_id: device, name: "Demo phone (healthApp)" }, tokens.patient)).token;
  const now = Date.now();
  const jobs: Promise<void>[] = [];
  for (let day = 0; day < 28; day += 1) {
    const at = now - day * 86_400_000 - 40 * 60_000;
    const wave = Math.round(6 * Math.sin(day / 3));
    jobs.push(sendReading(device, token, `demo-bp-${day}`, at, "blood_pressure", { systolic: day === 9 ? 146 : 126 + wave, diastolic: day === 9 ? 92 : 80 + Math.round(wave / 2), pulse: 70 + (day % 5) }));
    jobs.push(sendReading(device, token, `demo-hr-${day}`, at + 5 * 60_000, "heart_rate", { bpm: 71 + ((day * 3) % 11) }));
  }
  await Promise.all(jobs);
}

let staff = "";
/** Public registration is limited per address, so tests add people as the study staff do. */
export async function addPatient(email: string, name: string, role = "patient"): Promise<void> {
  staff ||= (await post("/api/v1/admin/login", ADMIN)).token;
  await post("/api/v1/admin/accounts", { kind: "client", email, display_name: name, roles: [role], password: PASSWORD }, staff);
}
