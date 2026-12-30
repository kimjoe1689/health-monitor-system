// Response times of a local Worker with synthetic data. Not a statement about the live site.
//   node e2e/server.mjs        (in another terminal, starts with an empty database)
//   npx esbuild e2e/perf.ts --bundle --platform=node --format=esm | node --input-type=module -
import { ADMIN, BASE, PASSWORD, PEOPLE } from "./data.mjs";
import seed, { addPhone, login, post, sendReading } from "./seed";

const READINGS = 2000;
const rows: Record<string, string | number>[] = [];

async function measure(name: string, count: number, concurrency: number, call: (i: number) => Promise<unknown>): Promise<void> {
  const times: number[] = [];
  let next = 0;
  let failed = 0;
  const begin = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < count) {
      const i = next++;
      const start = performance.now();
      try {
        await call(i);
        times.push(performance.now() - start);
      } catch {
        failed += 1;
      }
    }
  }));
  const seconds = (performance.now() - begin) / 1000;
  times.sort((a, b) => a - b);
  const at = (p: number) => (times.length ? Number(times[Math.max(0, Math.ceil(p * times.length) - 1)].toFixed(1)) : "none");
  rows.push({ name, requests: count, concurrency, failed, median_ms: at(0.5), p95_ms: at(0.95), max_ms: at(1), per_second: Number((times.length / seconds).toFixed(1)) });
}

const get = (path: string, headers: Record<string, string>) => async () => {
  const res = await fetch(BASE + path, { headers });
  await res.arrayBuffer();
  if (res.status !== 200) throw new Error(`${path}: ${res.status}`);
};

await seed();
const user = await login(PEOPLE.patient.username);
const staff = { Authorization: `Bearer ${(await post("/api/v1/admin/login", ADMIN)).token}` };
// The web client has its own session, kept in a cookie.
const web = await fetch(`${BASE}/api/v1/h5/login`, { method: "POST", headers: { "Content-Type": "application/json", "X-H5-Client": "1" }, body: JSON.stringify({ account: PEOPLE.patient.username, password: PASSWORD }) });
if (!web.ok) throw new Error(`H5 sign-in: ${web.status}`);
const person = { Cookie: web.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
const phone = await addPhone(user);
const now = Date.now();
let sent = 0;
const ingest = async (): Promise<void> => {
  const i = sent++;
  const at = now - i * 600_000;
  if (i % 2) await sendReading(phone.device, phone.token, `perf-${i}`, at, "heart_rate", { bpm: 60 + (i % 45) });
  else await sendReading(phone.device, phone.token, `perf-${i}`, at, "blood_pressure", { systolic: 110 + (i % 60), diastolic: 70 + (i % 25), pulse: 72 });
};
// The first calls compile code and are not counted.
for (let i = 0; i < 20; i += 1) await ingest();
await measure("ingest", 400, 1, ingest);
await measure("ingest", READINGS - 420, 10, ingest);
for (const [name, path, headers] of [
  ["history (H5 records)", "/api/v1/h5/records", person],
  ["overview (H5)", "/api/v1/h5/overview", person],
  ["dashboard events", "/api/v1/dashboard/events", staff],
  ["dashboard devices", "/api/v1/dashboard/devices", staff],
] as const) {
  const call = get(path, headers);
  for (let i = 0; i < 10; i += 1) await call();
  await measure(name, 200, 1, call);
  await measure(name, 200, 10, call);
}
console.log(JSON.stringify({ at: new Date().toISOString(), base: BASE, stored_readings: READINGS + 56, rows }, null, 2));
console.table(rows);
process.exit(0);
