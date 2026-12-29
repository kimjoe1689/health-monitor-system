// API and page shell of the patient and caregiver web client at /h5/.
//
// The browser never sees a session token: sign-in puts it in an HttpOnly,
// SameSite=Strict cookie that is only sent to /api/v1/h5. The session itself is
// a normal app session, so expiry, sign-out and disabling work as everywhere else.
import type { Hono } from "hono";
import {
  appUserByEmail,
  appUserByToken,
  loginAccountName,
  loginAppUser,
  loginAppUserByUsername,
  loginAppUserByVerifiedEmail,
  normalizeGoogleEmail,
  publicUser,
  type AppUser,
} from "./accounts";
import { listPrescriptions, selectedDoctor } from "./clinical";
import { randomToken } from "./crypto";
import { csvLine } from "./json";
import {
  caregiverLinked,
  caregiverPatients,
  linkCaregiver,
  patientCaregivers,
  readGoogle,
  recordIntake,
  unlinkCaregiver,
} from "./monitor";
import { unbindOwn } from "./ownership";
import { evaluate, outOfDate, outOfRange } from "./rules";
import { auditStatement, endSession, type Attempt } from "./security";
import { formatRFC3339, nowNano, parseRFC3339 } from "./time";

const COOKIE = "h5_session";
const STATE_COOKIE = "h5_oauth";
const API = "/api/v1/h5";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** Readings a patient can make sense of. Study and device-state events stay out. */
const TYPES = ["blood_pressure", "heart_rate", "spo2", "temperature", "steps"];
const LATE_MS = 10 * 60 * 1000;
const EXPORT_LIMIT = 5000;
const MAX_REMINDERS = 6;

export const PAGE_HEADERS: Record<string, string> = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

type Deps = {
  readJSON: (request: Request) => Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }>;
  guardLogin: (c: { env: Env; req: { raw: Request } }, kind: "client" | "console", account: string, password: string) => Promise<Attempt | Response>;
  exchangeGoogleCode: (settings: { google_web_client_id: string; google_redirect_uri: string; secret: string }, code: string) => Promise<string>;
};

type Ctx = { env: Env; req: { raw: Request; query: (name: string) => string | undefined; param: (name: string) => string | undefined } };
type Me = { user: AppUser; roles: string[]; token: string };
type Subject = { id: number; role: "patient" | "caregiver" };

function reply(status: number, value: unknown, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra },
  });
}

function cookie(request: Request, name: string): string {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return "";
}

function setCookie(request: Request, name: string, value: string, path: string, sameSite: "Strict" | "Lax", maxAge: number): string {
  // Plain http is only ever a local run; browsers drop Secure cookies there.
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=${path}; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`;
}

const sessionCookie = (request: Request, token: string) => setCookie(request, COOKIE, token, API, "Strict", SESSION_TTL_MS / 1000);
const clearCookie = (request: Request) => setCookie(request, COOKIE, "", API, "Strict", 0);

function rolesOf(user: AppUser): string[] {
  return user.roles?.length ? user.roles : [user.role];
}

function allowedHere(user: AppUser): boolean {
  const roles = rolesOf(user);
  return roles.includes("patient") || roles.includes("caregiver");
}

function person(user: AppUser): Record<string, unknown> {
  const shown = publicUser(user);
  return { id: shown.id, display_name: shown.display_name, email: shown.email, username: shown.username ?? "" };
}

function validZone(zone: string): boolean {
  try {
    return zone !== "" && zone.length <= 64 && Boolean(new Intl.DateTimeFormat("en", { timeZone: zone }));
  } catch {
    return false;
  }
}

/** When the prescribed days are over, in ms. Nothing in the system closes a prescription by itself. */
function courseEnd(row: { created_at: string; duration_days: number }): number {
  return Date.parse(row.created_at) + Number(row.duration_days) * 24 * 60 * 60 * 1000;
}

/** Local parts of the clock the reading carries, or the receipt time when it had none. */
const TIME = "COALESCE(e.wall_time_utc, e.server_received_at)";

type EventRow = {
  device_id: string;
  event_id: string;
  measurement_type: string;
  unit: string;
  sensor_model: string;
  wall_time_utc: string | null;
  server_received_at: string;
  values_json: string;
  at: string;
  age_years: number | null;
};

/** The age is one row for each query, not one for each reading. The first argument is the patient. */
const COLS = `e.device_id, e.event_id, e.measurement_type, e.unit, e.sensor_model, e.wall_time_utc, e.server_received_at, e.values_json, ${TIME} AS at, (SELECT age_years FROM patient_profiles WHERE app_user_id = ?) AS age_years`;

function record(row: EventRow): Record<string, unknown> {
  let values: Record<string, unknown> = {};
  try {
    values = JSON.parse(row.values_json) as Record<string, unknown>;
  } catch {
    values = {};
  }
  const measured = row.wall_time_utc ? Date.parse(row.wall_time_utc) : NaN;
  const received = Date.parse(row.server_received_at);
  const assessment = evaluate(row.measurement_type, row.unit, values, row.age_years ?? 0);
  return {
    id: `${row.device_id}/${row.event_id}`,
    type: row.measurement_type,
    unit: row.unit,
    values,
    model: row.sensor_model,
    device_id: row.device_id,
    /** null when the collector clock was not trustworthy; the page then says so. */
    measured_at: row.wall_time_utc,
    received_at: row.server_received_at,
    uploaded_late: Number.isFinite(measured) && received - measured > LATE_MS,
    /** null when the reading was not compared with a range, for example steps or a cuff that reports kPa. */
    out_of_range: assessment === null || assessment.severity === null ? null : outOfRange(assessment),
    out_of_date: outOfDate(row.wall_time_utc ?? row.server_received_at),
    assessment,
  };
}

function csvCell(value: string): string {
  // A cell that starts like a formula would run in a spreadsheet.
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function range(c: Ctx): { type: string; from: string; to: string } | { error: string } {
  const type = c.req.query("type") ?? "";
  if (type !== "" && !TYPES.includes(type)) return { error: "type is not supported" };
  const bounds: string[] = [];
  for (const name of ["from", "to"]) {
    const raw = c.req.query(name) ?? "";
    const at = raw === "" ? null : parseRFC3339(raw);
    if (raw !== "" && !at) return { error: `${name} must be RFC3339` };
    bounds.push(at ? formatRFC3339(at) : "");
  }
  return { type, from: bounds[0], to: bounds[1] };
}

/** Same text as the partial indexes in migration 0014, or SQLite will not use them. */
const VITALS = "e.measurement_type IN ('blood_pressure', 'heart_rate', 'spo2', 'temperature', 'steps')";
const NEWEST = "ORDER BY at DESC, e.device_id DESC, e.event_id DESC";

/** Newest readings first. Only conditions in use are written, so each query can follow an index. */
function readings(db: D1Database, patientID: number, f: { type?: string; from?: string; to?: string; before?: string[] }, limit: number): D1PreparedStatement {
  const where = ["e.owner_user_id = ?", VITALS];
  const args: unknown[] = [patientID];
  const add = (sql: string, ...values: string[]) => {
    where.push(sql);
    args.push(...values);
  };
  if (f.type) add("e.measurement_type = ?", f.type);
  if (f.from) add(`${TIME} >= ?`, f.from);
  if (f.to) add(`${TIME} < ?`, f.to);
  if (f.before) add(`(${TIME}, e.device_id, e.event_id) < (?, ?, ?)`, ...f.before);
  return db.prepare(`SELECT ${COLS} FROM events e WHERE ${where.join(" AND ")} ${NEWEST} LIMIT ?`).bind(patientID, ...args, limit);
}

export function mountH5(app: Hono<{ Bindings: Env }>, deps: Deps): void {
  async function me(c: Ctx): Promise<Me | Response> {
    const token = cookie(c.req.raw, COOKIE);
    const user = token ? await appUserByToken(c.env.DB, token) : null;
    if (!user || !allowedHere(user)) return reply(401, { error: "login required" }, token ? { "Set-Cookie": clearCookie(c.req.raw) } : undefined);
    return { user, roles: rolesOf(user), token };
  }

  /** The patient a request is about. Checked against the link table every time. */
  async function subject(c: Ctx, who: Me, raw = c.req.query("patient_id") ?? ""): Promise<Subject | Response> {
    const id = raw === "" ? who.user.id : Number(raw);
    if (!Number.isInteger(id) || id <= 0) return reply(400, { error: "patient_id is invalid" });
    if (id === who.user.id && who.roles.includes("patient")) return { id, role: "patient" };
    if (id !== who.user.id && who.roles.includes("caregiver") && (await caregiverLinked(c.env.DB, who.user.id, id))) return { id, role: "caregiver" };
    return reply(403, { error: "patient is not linked" });
  }

  async function self(c: Ctx): Promise<Me | Response> {
    const who = await me(c);
    if (who instanceof Response) return who;
    return who.roles.includes("patient") ? who : reply(403, { error: "role required" });
  }

  async function rx(c: Ctx, who: Me): Promise<{ id: number; subject: Subject; end: number } | Response> {
    const id = Number(c.req.param("rx"));
    const row = await c.env.DB.prepare("SELECT patient_user_id, status, created_at, duration_days FROM prescriptions WHERE id = ?").bind(id).first<{ patient_user_id: number; status: string; created_at: string; duration_days: number }>();
    // Someone else's prescription looks the same as one that does not exist.
    if (!row) return reply(404, { error: "prescription not found" });
    const about = await subject(c, who, String(row.patient_user_id));
    if (about instanceof Response) return reply(404, { error: "prescription not found" });
    if (row.status !== "active") return reply(409, { error: "prescription is not active" });
    return { id, subject: about, end: courseEnd(row) };
  }

  // Cookies ride along on their own, so every write needs a header a foreign page cannot send.
  app.use(`${API}/*`, async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      if (c.req.header("x-h5-client") !== "1" || (origin && origin !== new URL(c.req.url).origin)) {
        return reply(403, { error: "request was not sent by this site" });
      }
    }
    await next();
  });

  app.post(`${API}/login`, async (c) => {
    const body = await deps.readJSON(c.req.raw);
    if (!body.ok) return reply(400, { error: "invalid JSON" });
    const account = typeof body.value.account === "string" ? body.value.account.trim() : "";
    const password = typeof body.value.password === "string" ? body.value.password : "";
    if (account === "" || password === "") return reply(400, { error: "account and password are required" });
    const mail = account.includes("@") ? normalizeGoogleEmail(account).email : undefined;
    if (account.includes("@") && !mail) return reply(401, { error: "invalid credentials" });
    const attempt = await deps.guardLogin(c, "client", mail ?? loginAccountName(account), password);
    if (attempt instanceof Response) return reply(attempt.status, await attempt.json(), attempt.headers.has("retry-after") ? { "Retry-After": attempt.headers.get("retry-after")! } : undefined);
    const session = mail
      ? await loginAppUser(c.env.DB, mail, password, SESSION_TTL_MS)
      : await loginAppUserByUsername(c.env.DB, account, password, SESSION_TTL_MS);
    if (!session) return reply(401, { error: "invalid credentials" });
    await attempt.succeed();
    if (!allowedHere(session.user)) {
      await endSession(c.env.DB, session.token, false);
      return reply(403, { error: "patients and caregivers only" });
    }
    return reply(200, { user: person(session.user), roles: rolesOf(session.user) }, { "Set-Cookie": sessionCookie(c.req.raw, session.token) });
  });

  app.post(`${API}/logout`, async (c) => {
    const body = await deps.readJSON(c.req.raw);
    await endSession(c.env.DB, cookie(c.req.raw, COOKIE), body.ok && body.value.all === true);
    return reply(200, { status: "signed out" }, { "Set-Cookie": clearCookie(c.req.raw) });
  });

  app.get(`${API}/config`, async (c) => {
    const google = await readGoogle(c.env.DB);
    return reply(200, { google: google.google_login_enabled && google.google_web_client_id !== "" && google.has_client_secret });
  });

  app.get(`${API}/me`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const patient = who.roles.includes("patient");
    const [cared, profile, doctor, login] = await Promise.all([
      who.roles.includes("caregiver") ? caregiverPatients(c.env.DB, who.user.id) : Promise.resolve([]),
      patient ? c.env.DB.prepare("SELECT age_years, sex FROM patient_profiles WHERE app_user_id = ?").bind(who.user.id).first<{ age_years: number; sex: string }>() : null,
      patient ? selectedDoctor(c.env.DB, who.user.id) : null,
      c.env.DB.prepare("SELECT COALESCE(username, '') AS username FROM app_users WHERE id = ?").bind(who.user.id).first<{ username: string }>(),
    ]);
    return reply(200, {
      user: { ...person(who.user), username: login?.username ?? "" },
      roles: who.roles,
      people: [
        ...(patient ? [{ id: who.user.id, display_name: who.user.display_name, relation: "self" }] : []),
        ...cared.filter((p) => p.id !== who.user.id).map((p) => ({ id: p.id, display_name: p.display_name, relation: "caregiver" })),
      ],
      profile: { age_years: profile?.age_years || null, sex: profile?.sex || null },
      doctor: doctor ? { display_name: doctor.display_name, specialty: doctor.specialty, hospital: doctor.hospital } : null,
    });
  });

  app.get(`${API}/overview`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const db = c.env.DB;
    const latest = await db.batch<EventRow>(TYPES.map((type) => readings(db, about.id, { type }, 1)));
    const last = await db.prepare("SELECT server_received_at AS at FROM events WHERE owner_user_id = ? ORDER BY server_received_at DESC LIMIT 1").bind(about.id).first<{ at: string }>();
    return reply(200, {
      server_time: nowNano(),
      last_received_at: last?.at ?? null,
      latest: latest.flatMap((result) => result.results.map(record)),
    });
  });

  app.get(`${API}/records`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const f = range(c);
    if ("error" in f) return reply(400, f);
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? "20") || 20));
    const [at, device, event] = (c.req.query("cursor") ?? "||").split("|");
    if (at && !parseRFC3339(at)) return reply(400, { error: "cursor is invalid" });
    const before = at ? [at, device ?? "", event ?? ""] : undefined;
    const rows = await readings(c.env.DB, about.id, { ...f, before }, limit + 1).all<EventRow>();
    const page = rows.results.slice(0, limit);
    const end = page.at(-1);
    return reply(200, {
      records: page.map(record),
      next_cursor: rows.results.length > limit && end ? `${end.at}|${end.device_id}|${end.event_id}` : null,
    });
  });

  app.get(`${API}/trends`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const f = range(c);
    if ("error" in f) return reply(400, f);
    if (f.type === "") return reply(400, { error: "type is required" });
    const rows = await readings(c.env.DB, about.id, f, 301).all<EventRow>();
    // The chart does not show a status, and 300 assessments would be most of the answer.
    const point = (row: EventRow) => ({ ...record(row), assessment: undefined });
    return reply(200, { points: rows.results.slice(0, 300).reverse().map(point), truncated: rows.results.length > 300 });
  });

  app.get(`${API}/export.csv`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const f = range(c);
    if ("error" in f) return reply(400, f);
    const found = (await readings(c.env.DB, about.id, f, EXPORT_LIMIT + 1).all<EventRow>()).results;
    const rows = found.slice(0, EXPORT_LIMIT);
    // The name says it when the file is not the whole history.
    const name = found.length > EXPORT_LIMIT ? `health-records-newest-${EXPORT_LIMIT}-only.csv` : "health-records.csv";
    await auditStatement(c.env.DB, { kind: "client", id: who.user.id }, "record.export", "user", String(about.id), about.id, `rows=${rows.length}`).run();
    let out = csvLine(["measured_at_utc", "received_at_utc", "type", "values_json", "unit", "sensor_model", "collector_id"]);
    for (const row of rows) {
      out += csvLine([row.wall_time_utc ?? "", row.server_received_at, row.measurement_type, row.values_json, row.unit, row.sensor_model, row.device_id].map(csvCell));
    }
    return new Response(out, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  });

  app.get(`${API}/medications`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const since = c.req.query("since") ?? "";
    const from = since === "" ? new Date(Date.now() - 24 * 60 * 60 * 1000) : parseRFC3339(since);
    if (!from) return reply(400, { error: "since must be RFC3339" });
    const [list, reminders, intakes] = await Promise.all([
      listPrescriptions(c.env.DB, "p.patient_user_id = ?", about.id),
      c.env.DB.prepare("SELECT id, prescription_id, time_local, time_zone FROM medication_reminders WHERE patient_user_id = ? ORDER BY time_local").bind(about.id).all<{ id: number; prescription_id: number; time_local: string; time_zone: string }>(),
      c.env.DB.prepare(
        `SELECT id, prescription_id, scheduled_time, taken_at, confirmed_by_role, status, note FROM prescription_intakes
         WHERE patient_user_id = ? AND scheduled_time >= ? ORDER BY scheduled_time DESC LIMIT 200`,
      ).bind(about.id, formatRFC3339(from)).all<Record<string, unknown>>(),
    ]);
    return reply(200, {
      medications: (list as (Record<string, unknown> & { created_at: string; duration_days: number })[]).map((row) => ({
        id: row.id,
        name: row.medication_name,
        dosage: row.dosage,
        frequency: row.frequency,
        duration_days: row.duration_days,
        instructions: row.instructions,
        status: row.status === "active" && courseEnd(row) <= Date.now() ? "ended" : row.status,
        ends_at: new Date(courseEnd(row)).toISOString(),
        doctor_name: row.doctor_name,
        created_at: row.created_at,
        reminders: reminders.results.filter((r) => r.prescription_id === row.id).map((r) => ({ id: r.id, time: r.time_local, zone: r.time_zone })),
      })),
      intakes: intakes.results,
    });
  });

  app.post(`${API}/medications/:rx/intakes`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const target = await rx(c, who);
    if (target instanceof Response) return target;
    const body = await deps.readJSON(c.req.raw);
    if (!body.ok) return reply(400, { error: "invalid JSON" });
    const status = body.value.status;
    // "Missed" is a judgement about a schedule. This client only records what a person did.
    if (status !== "taken" && status !== "skipped") return reply(400, { error: "status must be taken or skipped" });
    const at = parseRFC3339(String(body.value.scheduled_time ?? ""));
    if (!at || at.getTime() < Date.now() - 48 * 3600_000 || at.getTime() > Date.now() + 24 * 3600_000) return reply(400, { error: "scheduled_time is out of range" });
    // The last doses can still be written down after the course is over.
    if (at.getTime() > target.end) return reply(409, { error: "course has ended" });
    const note = String(body.value.note ?? "").trim().slice(0, 200);
    const saved = await recordIntake(c.env.DB, target.id, who.user.id, target.subject.role, formatRFC3339(at), status, note);
    if (saved.error) return reply(saved.error === "missing" ? 404 : 403, { error: "intake was not saved" });
    return reply(200, { intake: saved.intake });
  });

  app.post(`${API}/medications/:rx/reminders`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const target = await rx(c, who);
    if (target instanceof Response) return target;
    const body = await deps.readJSON(c.req.raw);
    const time = body.ok ? String(body.value.time ?? "") : "";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return reply(400, { error: "time must be HH:MM" });
    const zone = body.ok ? String(body.value.zone ?? "") : "";
    if (!validZone(zone)) return reply(400, { error: "zone must be an IANA time zone" });
    if (target.end <= Date.now()) return reply(409, { error: "course has ended" });
    const made = await c.env.DB.prepare(
      `INSERT INTO medication_reminders(prescription_id, patient_user_id, time_local, time_zone, created_by_user_id, created_at)
       SELECT ?1, ?2, ?3, ?6, ?4, ?5 WHERE (SELECT COUNT(1) FROM medication_reminders WHERE prescription_id = ?1) < ${MAX_REMINDERS}
       ON CONFLICT(prescription_id, time_local) DO NOTHING`,
    ).bind(target.id, target.subject.id, time, who.user.id, nowNano(), zone).run();
    const row = await c.env.DB.prepare("SELECT id, time_local AS time, time_zone AS zone FROM medication_reminders WHERE prescription_id = ? AND time_local = ?").bind(target.id, time).first();
    if (!row) return reply(409, { error: "too many reminder times" });
    return reply(Number(made.meta.changes ?? 0) === 1 ? 201 : 200, { reminder: row });
  });

  app.delete(`${API}/reminders/:id`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const id = Number(c.req.param("id"));
    const row = await c.env.DB.prepare("SELECT patient_user_id FROM medication_reminders WHERE id = ?").bind(id).first<{ patient_user_id: number }>();
    const about = row ? await subject(c, who, String(row.patient_user_id)) : null;
    if (!about || about instanceof Response) return reply(404, { error: "reminder not found" });
    await c.env.DB.prepare("DELETE FROM medication_reminders WHERE id = ?").bind(id).run();
    return reply(200, { status: "removed" });
  });

  app.get(`${API}/devices`, async (c) => {
    const who = await me(c);
    if (who instanceof Response) return who;
    const about = await subject(c, who);
    if (about instanceof Response) return about;
    const rows = await c.env.DB.prepare(
      `SELECT d.device_id, d.name, d.created_at,
         EXISTS (SELECT 1 FROM device_tokens t WHERE t.device_id = d.device_id AND t.revoked_at IS NULL) AS authorised,
         (SELECT MAX(e.server_received_at) FROM events e WHERE e.device_id = d.device_id AND e.owner_user_id = ?1) AS last_received_at
       FROM devices d WHERE d.owner_user_id = ?1 ORDER BY last_received_at IS NULL, last_received_at DESC, d.device_id`,
    ).bind(about.id).all<Record<string, unknown>>();
    const models = await c.env.DB.prepare(
      `SELECT device_id, sensor_model AS model, sensor_kind AS kind, MAX(server_received_at) AS last_received_at
       FROM (SELECT e.device_id, e.sensor_address, e.sensor_model, e.sensor_kind, e.server_received_at, ${TIME} AS at
             FROM events e WHERE e.owner_user_id = ? AND ${VITALS} ${NEWEST} LIMIT 2000)
       GROUP BY device_id, sensor_address, sensor_model, sensor_kind ORDER BY last_received_at DESC LIMIT 100`,
    ).bind(about.id).all<Record<string, unknown>>();
    return reply(200, {
      collectors: rows.results.map((row) => ({
        id: row.device_id,
        name: row.name,
        added_at: row.created_at,
        authorised: Number(row.authorised) === 1,
        last_received_at: row.last_received_at,
        sensors: models.results.filter((m) => m.device_id === row.device_id).map((m) => ({ model: m.model, kind: m.kind, last_received_at: m.last_received_at })),
      })),
    });
  });

  app.post(`${API}/devices/:id/unbind`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    const done = await unbindOwn(c.env.DB, who.user.id, c.req.param("id"));
    return done === "ok" ? reply(200, { status: "unbound" }) : reply(404, { error: "device not found" });
  });

  app.get(`${API}/caregivers`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    return reply(200, { caregivers: (await patientCaregivers(c.env.DB, who.user.id)).map(person) });
  });

  app.post(`${API}/caregivers`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    const body = await deps.readJSON(c.req.raw);
    if (!body.ok) return reply(400, { error: "invalid JSON" });
    const account = String(body.value.account ?? "").trim();
    let email = account.toLowerCase();
    if (!account.includes("@")) {
      const row = await c.env.DB.prepare("SELECT email FROM app_users WHERE username = ? AND status = 'active'").bind(loginAccountName(account)).first<{ email: string }>();
      email = row?.email ?? "";
    }
    const care = email ? await linkCaregiver(c.env.DB, who.user.id, email) : null;
    if (!care) return reply(404, { error: "caregiver not found" });
    return reply(200, { caregiver: person(care) });
  });

  app.delete(`${API}/caregivers/:id`, async (c) => {
    const who = await self(c);
    if (who instanceof Response) return who;
    const removed = await unlinkCaregiver(c.env.DB, who.user.id, Number(c.req.param("id")));
    return removed ? reply(200, { status: "removed" }) : reply(404, { error: "caregiver not found" });
  });

  app.all(`${API}/*`, () => reply(404, { error: "not found" }));

  // Google sign-in for the browser. healthApp keeps /google/callback and its bylwapp:// link.
  const redirectURI = (request: Request) => `${new URL(request.url).origin}/h5/google/callback`;

  app.get("/h5/google/start", async (c) => {
    const google = await readGoogle(c.env.DB);
    if (!google.google_login_enabled || google.google_web_client_id === "") return toLogin("google_off");
    const state = randomToken();
    const target = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    target.search = new URLSearchParams({
      client_id: google.google_web_client_id,
      redirect_uri: redirectURI(c.req.raw),
      response_type: "code",
      scope: "openid email",
      prompt: "select_account",
      state,
    }).toString();
    return new Response(null, {
      status: 302,
      headers: { Location: target.toString(), "Cache-Control": "no-store", "Set-Cookie": setCookie(c.req.raw, STATE_COOKIE, state, "/h5/google", "Lax", 600) },
    });
  });

  app.get("/h5/google/callback", async (c) => {
    const expected = cookie(c.req.raw, STATE_COOKIE);
    const spent = setCookie(c.req.raw, STATE_COOKIE, "", "/h5/google", "Lax", 0);
    // Without the state this browser was given, someone could sign it in to their own account.
    if (expected === "" || c.req.query("state") !== expected) return toLogin("google", [spent]);
    const code = c.req.query("code") ?? "";
    if (code === "") return toLogin("google", [spent]);
    const google = await readGoogle(c.env.DB);
    if (!google.google_login_enabled) return toLogin("google_off", [spent]);
    const email = c.env.TEST_MIGRATIONS && code === "test-code" ? "h5.google@gmail.com" : await deps.exchangeGoogleCode({ ...google, google_redirect_uri: redirectURI(c.req.raw) }, code);
    if (!email) return toLogin("google", [spent]);
    const user = await appUserByEmail(c.env.DB, email);
    if (!user) return toLogin("google_unbound", [spent]);
    if (!allowedHere(user)) return toLogin("role", [spent]);
    const session = await loginAppUserByVerifiedEmail(c.env.DB, email, SESSION_TTL_MS);
    if (!session) return toLogin("google", [spent]);
    return redirect("/h5/home", [spent, sessionCookie(c.req.raw, session.token)]);
  });
}

function toLogin(error: string, cookies: string[] = []): Response {
  return redirect(`/h5/login?error=${error}`, cookies);
}

function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const item of cookies) headers.append("Set-Cookie", item);
  return new Response(null, { status: 302, headers });
}

/** True for page addresses. Files under /h5/ are served by the asset binding before the Worker runs. */
export function isH5Page(method: string, pathname: string): boolean {
  return (method === "GET" || method === "HEAD") && (pathname === "/h5" || pathname.startsWith("/h5/")) && !pathname.startsWith("/h5/google/");
}

export async function h5Page(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/h5") return redirect("/h5/", []);
  // A missing script must not come back as the page.
  const wanted = /\.[a-z0-9]+$/i.test(url.pathname);
  const asset = env.ASSETS && !wanted ? await env.ASSETS.fetch(new Request("https://assets.local/h5/index.html")) : null;
  if (!asset || asset.status !== 200) return new Response("404 page not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(request.method === "HEAD" ? null : asset.body, { status: 200, headers: PAGE_HEADERS });
}
