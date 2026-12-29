import { Hono } from "hono";
import {
  checkLicense,
  checkProfile,
  checkRx,
  createPrescription,
  doctorPatients,
  listPrescriptions,
  loadProfile,
  requireClinical,
  requireRole,
  reviewDoctor,
  saveCredential,
  saveProfile,
  searchDoctors,
  selectDoctor,
  selectedDoctor,
} from "./clinical";
import {
  accountProvider,
  appRole,
  appUserByEmail,
  appUserByToken,
  displayName,
  isUniqueError,
  loginAccountName,
  loginAppUser,
  loginAppUserByUsername,
  loginAppUserByVerifiedEmail,
  bindGoogleToUsername,
  normalizeGoogleEmail,
  publicUser,
  registerAppUser,
} from "./accounts";
import { createManaged, savePatientProfile, searchManaged, setStatus, updateManaged } from "./account-admin";
import { localizedAdminPage, matchLocale } from "./i18n";
import { csvLine, encode, jsonBody, Ordered, Raw } from "./json";
import { summarizeRQ1, summarizeRQ2, summarizeRQ3, summarizeRQ4, type Rate, type RQ1, type RQ2, type RQ4, type SUSResult } from "./metrics";
import { evaluate, outOfDate } from "./rules";
import { payloadHash, prepare, type MeasureEvent } from "./schema";
import {
  addGroundTruth,
  addGroundTruthRows,
  conflictJSON,
  conflicts,
  counts,
  createUser,
  deviceByToken,
  deviceStatusJSON,
  deviceStatuses,
  ensureAdmin,
  evidence,
  getEvent,
  groundTruthJSON,
  ingest,
  issueDeviceToken,
  issuePairingCode,
  listAllEvents,
  listEvents,
  ownerAges,
  listGroundTruth,
  login,
  ping,
  ready,
  redeemPairingCode,
  series,
  seriesJSON,
  upsertDevice,
  userByToken,
  type StoredRow,
} from "./store";
import {
  caregiverLinked,
  caregiverPatients,
  doctorCanSee,
  linkCaregiver,
  patientCaregivers,
  patientMetrics,
  prescriptionIntakes,
  publicGoogle,
  readGoogle,
  recordIntake,
  saveGoogle,
  todayIntakes,
  unlinkCaregiver,
} from "./monitor";
import { DEFAULT_STALE_MS, formatRFC3339, nowNano, parseDuration, parseRFC3339 } from "./time";
import { randomToken } from "./crypto";
import { mountH5 } from "./h5";
import { bindOwn, changeOwner, registerCollector, revokeTokens, unbindOwn, type Registrar } from "./ownership";
import { auditStatement, clientIP, endAccountSessions, endSession, startLogin, startPairing, type Actor, type Attempt } from "./security";
import { isPublishedPassword } from "./test-accounts";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
};

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_BODY = 1 << 20;
const TOKEN_NOTE = "Store this token on the collector. It is not shown again.";

type AppEnv = {
  Bindings: Env;
};

const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  if (c.req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  const declared = c.req.header("content-length");
  const maxBody = new URL(c.req.url).pathname === "/api/v1/doctor/credentials" ? 3 * 1024 * 1024 : MAX_BODY;
  if (declared && Number(declared) > maxBody) {
    return json(413, { error: "request body too large" });
  }
  await next();
});

app.get("/health", async (c) => {
  try {
    await ping(c.env.DB);
  } catch {
    return json(503, { status: "degraded" });
  }
  return json(200, { status: "ok", time: formatRFC3339(new Date()) });
});

app.get("/ready", async (c) => {
  try {
    if (await ready(c.env.DB)) {
      return json(200, { status: "ready" });
    }
  } catch {
    // Falls through to not_ready.
  }
  return json(503, { status: "not_ready" });
});

app.all("/", (c) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    return text("Method Not Allowed\n", 405, { Allow: "GET" });
  }
  const locale = matchLocale(c.req.header("accept-language"));
  const headers: Record<string, string> = {
    ...CORS,
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache",
    "Content-Language": locale,
    Vary: "Accept-Language",
  };
  if (c.req.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  return new Response(localizedAdminPage(locale), { status: 200, headers });
});

const registerHits = new Map<string, number[]>();
// An isolate can live for hours. Without pruning, every caller IP stays in the map.
const REGISTER_PRUNE_AT = 1000;

export function allowRegister(ip: string, now = Date.now()): boolean {
  if (registerHits.size >= REGISTER_PRUNE_AT) {
    for (const [key, hits] of registerHits) {
      if (!hits.some((at) => now - at < 60_000)) registerHits.delete(key);
    }
  }
  const recent = (registerHits.get(ip) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= 5) {
    registerHits.set(ip, recent);
    return false;
  }
  recent.push(now);
  registerHits.set(ip, recent);
  return true;
}

app.post("/api/v1/auth/register", async (c) => {
  const ip = c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for") || "local";
  if (!allowRegister(ip)) {
    return json(429, { error: "too many registrations" }, { "Retry-After": "60" });
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const emailRaw = typeof body.value.email === "string" ? body.value.email : "";
  const normalized = normalizeGoogleEmail(emailRaw);
  if (!normalized.email) return json(400, { error: normalized.error });
  const role = appRole(typeof body.value.role === "string" ? body.value.role : "");
  if (!role) return json(400, { error: "role is not allowed" });
  const password = typeof body.value.password === "string" ? body.value.password : "";
  if (password.length < 8) return json(400, { error: "password must be at least 8 characters" });
  const idToken = typeof body.value.id_token === "string" ? body.value.id_token : "";
  const provider = accountProvider(normalized.email, idToken);
  if (!provider.provider) return json(400, { error: provider.error });
  const name = displayName(typeof body.value.display_name === "string" ? body.value.display_name : "", normalized.email);
  try {
    const user = await registerAppUser(c.env.DB, normalized.email, name, role, password, provider.provider);
    return json(201, { user: publicUser(user) });
  } catch (err) {
    if (isUniqueError(err)) return json(409, { error: "email already registered" });
    return failure(err, "register failed");
  }
});

app.post("/api/v1/auth/google/finish", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const ticket = typeof body.value.ticket === "string" ? body.value.ticket : "";
  const email = await takeGoogleTicket(c.env.DB, ticket, false);
  if (!email) return json(401, { error: "google sign-in expired" });
  // An unbound address keeps its ticket: the app sends the same one to /bind next.
  if (!(await appUserByEmail(c.env.DB, email))) return json(404, { error: "account not bound", email });
  if (!(await takeGoogleTicket(c.env.DB, ticket, true))) return json(401, { error: "google sign-in expired" });
  const session = await loginAppUserByVerifiedEmail(c.env.DB, email, SESSION_TTL_MS);
  if (!session) return json(404, { error: "account not bound", email });
  const user = publicUser(session.user);
  return json(200, {
    token: session.token,
    email: user.email,
    display_name: session.user.display_name,
    role: session.user.role,
    roles: session.user.roles ?? [session.user.role],
    audience: "client",
    user,
  });
});

app.post("/api/v1/auth/google", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const verified = await verifiedGoogleEmail(c.env, typeof body.value.id_token === "string" ? body.value.id_token : "");
  if (!verified.email) return json(verified.status ?? 401, { error: verified.error ?? "google id token is not accepted" });
  const session = await loginAppUserByVerifiedEmail(c.env.DB, verified.email, SESSION_TTL_MS);
  if (!session) return json(404, { error: "account not bound", email: verified.email });
  const user = publicUser(session.user);
  return json(200, {
    token: session.token,
    email: user.email,
    display_name: session.user.display_name,
    role: session.user.role,
    roles: session.user.roles ?? [session.user.role],
    audience: "client",
    user,
  });
});

app.post("/api/v1/auth/google/bind", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const ticket = typeof body.value.ticket === "string" ? body.value.ticket : "";
  const username = typeof body.value.username === "string" ? body.value.username : "";
  const password = typeof body.value.password === "string" ? body.value.password : "";
  const attempt = await guardLogin(c, "client", loginAccountName(username), password);
  if (attempt instanceof Response) return attempt;
  const verified = ticket
    ? { email: await takeGoogleTicket(c.env.DB, ticket, true), error: "google sign-in expired", status: 401 }
    : await verifiedGoogleEmail(c.env, typeof body.value.id_token === "string" ? body.value.id_token : "");
  if (!verified.email) return json(verified.status ?? 401, { error: verified.error ?? "google sign-in expired" });
  const session = await bindGoogleToUsername(c.env.DB, username, password, verified.email, SESSION_TTL_MS);
  if (session === "missing") return json(401, { error: "invalid credentials" });
  await attempt.succeed();
  if (session === "conflict") return json(409, { error: "email already registered" });
  const user = publicUser(session.user);
  return json(200, {
    token: session.token,
    username: username.trim(),
    email: user.email,
    display_name: session.user.display_name,
    role: session.user.role,
    roles: session.user.roles ?? [session.user.role],
    audience: "client",
    user,
  });
});

app.post("/api/v1/admin/login", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const emailRaw = typeof body.value.email === "string" ? body.value.email.trim() : "";
  if (emailRaw !== "") return json(400, { error: "client sign-in is separate" });
  const username = typeof body.value.username === "string" ? body.value.username.trim() : "";
  const password = typeof body.value.password === "string" ? body.value.password : "";
  const attempt = await guardLogin(c, "console", username, password);
  if (attempt instanceof Response) return attempt;
  try {
    await ensureAdmin(c.env);
  } catch (err) {
    console.log(JSON.stringify({ level: "error", msg: "bootstrap failed", err: String(err) }));
  }
  const session = await login(c.env.DB, username, password, SESSION_TTL_MS);
  if (session) {
    await attempt.succeed();
    return json(200, { token: session.token, role: session.user.role, username: session.user.username, audience: "console" });
  }
  const normalized = normalizeGoogleEmail(username);
  if (!normalized.email) return json(401, { error: "invalid credentials" });
  const appSession = await loginAppUser(c.env.DB, normalized.email, password, SESSION_TTL_MS);
  const roles = appSession?.user.roles?.length ? appSession.user.roles : appSession ? [appSession.user.role] : [];
  if (!appSession || !roles.includes("admin")) return json(401, { error: "invalid credentials" });
  await attempt.succeed();
  return json(200, { token: appSession.token, role: "admin", roles, username: normalized.email, audience: "console" });
});

app.post("/api/v1/auth/login", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const username = typeof body.value.username === "string" ? body.value.username.trim() : "";
  const emailRaw = typeof body.value.email === "string" ? body.value.email : "";
  const password = typeof body.value.password === "string" ? body.value.password : "";
  if (username !== "" && emailRaw.trim() === "") {
    const attempt = await guardLogin(c, "client", loginAccountName(username), password);
    if (attempt instanceof Response) return attempt;
    const named = await loginAppUserByUsername(c.env.DB, username, password, SESSION_TTL_MS);
    if (named) {
      await attempt.succeed();
      const user = publicUser(named.user);
      return json(200, {
        token: named.token,
        username: named.user.username || username,
        email: user.email,
        display_name: named.user.display_name,
        role: named.user.role,
        roles: named.user.roles ?? [named.user.role],
        audience: "client",
        user,
      });
    }
    const staff = await c.env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
    if (staff) return json(400, { error: "console sign-in is separate" });
    return json(401, { error: "invalid credentials" });
  }
  if (username !== "") return json(400, { error: "console sign-in is separate" });
  const normalized = normalizeGoogleEmail(emailRaw);
  if (!normalized.email) return json(400, { error: normalized.error ?? "email is required" });
  const attempt = await guardLogin(c, "client", normalized.email, password);
  if (attempt instanceof Response) return attempt;
  const session = await loginAppUser(c.env.DB, normalized.email, password, SESSION_TTL_MS);
  if (!session) return json(401, { error: "invalid credentials" });
  await attempt.succeed();
  return json(200, {
    token: session.token,
    email: session.user.email,
    display_name: session.user.display_name,
    role: session.user.role,
    audience: "client",
    user: publicUser(session.user),
  });
});

app.post("/api/v1/auth/logout", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  await endSession(c.env.DB, bearer(c.req.raw), body.value.all === true);
  return json(200, { status: "signed out" });
});

app.get("/api/v1/auth/me", async (c) => {
  const token = bearer(c.req.raw);
  if (!token) return json(401, { error: "login required" });
  const account = await appUserByToken(c.env.DB, token);
  if (account) return json(200, { ...publicUser(account), audience: "client" });
  const staff = await userByToken(c.env.DB, token);
  if (!staff) return json(401, { error: "login required" });
  return json(200, { id: staff.id, username: staff.username, display_name: staff.username, role: staff.role, audience: "console" });
});

app.put("/api/v1/doctor/profile", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const specialty = String(body.value.specialty ?? "");
  const hospital = String(body.value.hospital ?? "");
  const bio = String(body.value.bio ?? "");
  const years = Number(body.value.years_experience ?? 0);
  const problem = checkProfile(specialty, hospital, bio, years);
  if (problem) return json(400, { error: problem });
  const profile = await saveProfile(c.env.DB, actor.id, specialty.trim(), hospital.trim(), bio.trim(), years);
  return json(200, { profile });
});

app.get("/api/v1/doctor/profile", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const profile = await loadProfile(c.env.DB, actor.id, false);
  return json(200, { profile: profile ?? { user_id: actor.id, verification_status: "unverified", review_note: "" } });
});

app.post("/api/v1/doctor/credentials", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw, 3 * 1024 * 1024);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const number = String(body.value.license_number ?? "").trim();
  const fileName = String(body.value.license_file_name ?? "").trim();
  const mime = String(body.value.license_mime_type ?? "").trim().toLowerCase();
  const data = String(body.value.license_data_base64 ?? "");
  if (!number || !fileName) return json(400, { error: "license number and file are required" });
  const problem = checkLicense(mime, data);
  if (problem) return json(400, { error: problem });
  const profile = await saveCredential(c.env.DB, actor.id, number, fileName, mime, data.trim());
  return json(200, { profile });
});

app.get("/api/v1/doctor/patients", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { patients: await doctorPatients(c.env.DB, actor.id) });
});

app.post("/api/v1/doctor/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const name = String(body.value.medication_name ?? "");
  const dosage = String(body.value.dosage ?? "");
  const frequency = String(body.value.frequency ?? "");
  const instructions = String(body.value.instructions ?? "");
  const days = Number(body.value.duration_days ?? 0);
  const problem = checkRx(name, dosage, frequency, instructions, days);
  if (problem) return json(400, { error: problem });
  const patientID = Number(body.value.patient_user_id ?? 0);
  const created = await createPrescription(c.env.DB, actor.id, patientID, name, dosage, frequency, instructions, days, String(body.value.reference_event_id ?? ""), String(body.value.reference_note ?? ""));
  if (created.error === "unapproved") return json(403, { error: "credential review is required before prescribing" });
  if (created.error === "unlinked") return json(403, { error: "patient has not selected this doctor" });
  const rows = await listPrescriptions(c.env.DB, "p.id = ?", created.id);
  return json(201, { prescription: rows[0] });
});

app.get("/api/v1/doctor/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const patientID = Number(c.req.query("patient_user_id") ?? "0");
  const rows = await listPrescriptions(c.env.DB, "p.doctor_user_id = ? AND (? = 0 OR p.patient_user_id = ?)", actor.id, patientID, patientID);
  return json(200, { prescriptions: rows });
});

app.get("/api/v1/doctors", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "50") || 50));
  const offset = Math.max(0, Number(c.req.query("offset") ?? "0") || 0);
  const doctors = await searchDoctors(c.env.DB, "approved", "", c.req.query("specialty") ?? "", c.req.query("q") ?? "", true, limit, offset);
  return json(200, { doctors });
});

app.post("/api/v1/patient/select-doctor", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const doctorID = Number(body.value.doctor_user_id ?? 0);
  const ok = await selectDoctor(c.env.DB, actor.id, doctorID);
  if (!ok) return json(403, { error: "doctor is not approved" });
  return json(200, { doctor: await selectedDoctor(c.env.DB, actor.id) });
});

app.get("/api/v1/patient/doctor", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { doctor: await selectedDoctor(c.env.DB, actor.id) });
});

app.get("/api/v1/patient/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const day = new Date().toISOString().slice(0, 10);
  return json(200, {
    prescriptions: await listPrescriptions(c.env.DB, "p.patient_user_id = ?", actor.id),
    intakes: await todayIntakes(c.env.DB, actor.id, day),
  });
});

app.post("/api/v1/patient/devices/:device_id/bind", async (c) => {
  const actor = await requireClinical(c.env.DB, bearer(c.req.raw));
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const proof = typeof body.value.device_token === "string" ? body.value.device_token.trim() : "";
  const bound = await bindOwn(c.env.DB, actor.id, c.req.param("device_id"), proof);
  if (bound === "missing") return json(404, { error: "device not found" });
  if (bound === "forbidden") return json(403, { error: "device authorization required" });
  return json(200, { status: "bound" });
});

app.delete("/api/v1/patient/devices/:device_id/bind", async (c) => {
  const actor = await requireClinical(c.env.DB, bearer(c.req.raw));
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const done = await unbindOwn(c.env.DB, actor.id, c.req.param("device_id"));
  if (done === "forbidden") return json(403, { error: "device is not yours" });
  return json(200, { status: "unbound" });
});

app.post("/api/v1/patient/caregivers", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const care = await linkCaregiver(c.env.DB, actor.id, String(body.value.email ?? "").trim().toLowerCase());
  if (!care) return json(404, { error: "caregiver not found" });
  return json(200, { caregiver: care });
});

app.delete("/api/v1/patient/caregivers/:caregiver_user_id", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const removed = await unlinkCaregiver(c.env.DB, actor.id, Number(c.req.param("caregiver_user_id")));
  if (!removed) return json(404, { error: "caregiver not found" });
  return json(200, { status: "removed" });
});

app.get("/api/v1/patient/caregivers", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "patient");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { caregivers: await patientCaregivers(c.env.DB, actor.id) });
});

app.get("/api/v1/caregiver/patients", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "caregiver");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  return json(200, { patients: await caregiverPatients(c.env.DB, actor.id) });
});

app.get("/api/v1/caregiver/prescriptions", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "caregiver");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const patientID = Number(c.req.query("patient_user_id") ?? "0");
  if (!(await caregiverLinked(c.env.DB, actor.id, patientID))) return json(403, { error: "patient is not linked" });
  const day = new Date().toISOString().slice(0, 10);
  return json(200, {
    prescriptions: await listPrescriptions(c.env.DB, "p.patient_user_id = ?", patientID),
    intakes: await todayIntakes(c.env.DB, patientID, day),
  });
});

app.get("/api/v1/doctor/patients/:patient_user_id/metrics", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const patientID = Number(c.req.param("patient_user_id"));
  if (!Number.isInteger(patientID) || patientID <= 0) return json(400, { error: "patient_user_id is invalid" });
  if ((await doctorCanSee(c.env.DB, actor.id, patientID)) !== "ok") return json(403, { error: "patient metrics are not available" });
  const limit = Number(c.req.query("limit") ?? "50");
  return json(200, {
    patient_user_id: patientID,
    metrics: await patientMetrics(c.env.DB, patientID, c.req.query("type") ?? "", c.req.query("from") ?? "", c.req.query("to") ?? "", limit),
    note: "out_of_range is a display hint, not a clinical diagnosis",
  });
});

app.post("/api/v1/prescriptions/:id/intake", async (c) => {
  const token = bearer(c.req.raw);
  const actor = await requireRole(c.env.DB, token, "patient");
  const care = actor === "403" ? await requireRole(c.env.DB, token, "caregiver") : actor;
  const user = actor !== "401" && actor !== "403" ? actor : care;
  if (user === "401") return json(401, { error: "login required" });
  if (user === "403") return json(403, { error: "role required" });
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const scheduled = String(body.value.scheduled_time ?? "").trim() || new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const status = String(body.value.status ?? "taken");
  const saved = await recordIntake(c.env.DB, Number(c.req.param("id")), user.id, user.role, scheduled, status, String(body.value.note ?? "").trim());
  if (saved.error === "missing") return json(404, { error: "prescription not found" });
  if (saved.error === "forbidden") return json(403, { error: "intake is not allowed" });
  if (saved.error === "status") return json(400, { error: "status must be taken, skipped, or missed" });
  return json(200, { intake: saved.intake });
});

app.get("/api/v1/doctor/prescriptions/:id/intakes", async (c) => {
  const actor = await requireRole(c.env.DB, bearer(c.req.raw), "doctor");
  if (actor === "401") return json(401, { error: "login required" });
  if (actor === "403") return json(403, { error: "role required" });
  const rows = await prescriptionIntakes(c.env.DB, Number(c.req.param("id")), actor.id);
  if (rows.error === "missing") return json(404, { error: "prescription not found" });
  if (rows.error === "forbidden") return json(403, { error: "prescription is not yours" });
  return json(200, { intakes: rows.intakes });
});

app.get("/api/v1/auth/google/config", async (c) => {
  const settings = await readGoogle(c.env.DB);
  return json(200, {
    enabled: settings.google_login_enabled,
    google_web_client_id: settings.google_web_client_id,
    google_android_client_id: settings.google_android_client_id,
    google_ios_client_id: settings.google_ios_client_id,
    google_redirect_uri: settings.google_redirect_uri,
  });
});

app.get("/google/callback", async (c) => {
  const code = c.req.query("code") ?? "";
  const state = c.req.query("state") ?? "";
  if (c.req.query("error") || code === "") return googleCallbackPage("Google sign-in was cancelled.", "");
  const settings = await readGoogle(c.env.DB);
  if (!settings.google_login_enabled && !c.env.TEST_MIGRATIONS) return googleCallbackPage("Google sign-in is off.", "");
  let email = "";
  if (c.env.TEST_MIGRATIONS && code === "test-code") email = "doctor.one@gmail.com";
  else email = await exchangeGoogleCode(settings, code);
  if (!email) return googleCallbackPage("Google did not return an email address.", "");
  const ticket = randomToken();
  const expires = nowNano(new Date(Date.now() + 10 * 60 * 1000));
  await c.env.DB.prepare("INSERT INTO oauth_tickets(ticket, email, expires_at) VALUES (?, ?, ?)").bind(ticket, email, expires).run();
  const link = `bylwapp://auth?ticket=${encodeURIComponent(ticket)}&state=${encodeURIComponent(state)}`;
  return googleCallbackPage("Returning to the app.", link);
});

app.get("/api/v1/devices/me", async (c) => {
  const deviceID = await devicePrincipal(c);
  if (deviceID instanceof Response) {
    return deviceID;
  }
  return json(200, { device_id: deviceID });
});

app.post("/api/v1/devices/register", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const requested = typeof body.value.device_id === "string" ? body.value.device_id.trim() : "";
  const deviceID = requested === "" ? `phone-${crypto.randomUUID().replaceAll("-", "")}` : requested;
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(deviceID)) {
    return json(400, { error: "device_id must be a path-safe token" });
  }
  const nameRaw = typeof body.value.name === "string" ? body.value.name.trim() : "";
  const name = nameRaw === "" ? "bylwapp" : nameRaw.slice(0, 80);
  try {
    const proof = typeof body.value.device_token === "string" ? body.value.device_token.trim() : "";
    const issued = await registerCollector(c.env.DB, deviceID, name, await registrar(c), proof);
    if ("error" in issued) {
      return issued.error === "login" ? json(401, { error: "sign-in or device token required" }) : json(403, { error: "device authorization required" });
    }
    return json(201, { token: issued.token, device_id: issued.device_id, note: TOKEN_NOTE });
  } catch (err) {
    return failure(err, "register failed");
  }
});

app.post("/api/v1/devices/pair", async (c) => {
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const code = typeof body.value.code === "string" ? body.value.code.trim() : "";
  if (!/^\d{6}$/.test(code)) {
    return json(400, { error: "pairing code rejected" });
  }
  let issued: { token: string; device_id: string } | null;
  try {
    const attempt = await startPairing(c.env.DB, clientIP(c.req.raw));
    if (attempt.retryAfter > 0) return tooMany(attempt.retryAfter);
    issued = await redeemPairingCode(c.env.DB, code);
    if (issued) await attempt.succeed();
  } catch (err) {
    return failure(err, "pairing failed");
  }
  if (!issued) {
    return json(400, { error: "pairing code rejected" });
  }
  return json(201, { token: issued.token, device_id: issued.device_id, note: TOKEN_NOTE });
});

app.post("/api/v1/devices/:device_id/events", async (c) => {
  const deviceID = await devicePrincipal(c);
  if (deviceID instanceof Response) {
    return deviceID;
  }
  if (c.req.param("device_id") !== deviceID) {
    return json(403, {
      error: "device token does not match the path",
      device_id: deviceID,
    });
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const parsed = parseEvent(body.value.event);
  if (!parsed.ok) {
    return json(400, { error: parsed.error });
  }
  let event: MeasureEvent;
  try {
    event = prepare(parsed.event);
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : "invalid event" });
  }
  if (event.device_id !== deviceID) {
    return json(400, { error: "event.device_id does not match the path" });
  }
  let hashed: { hash: string; canonical: string };
  try {
    hashed = await payloadHash(event);
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : "invalid event" });
  }
  const presented = typeof body.value.payload_hash === "string" ? body.value.payload_hash : "";
  if (presented.trim().toLowerCase() !== hashed.hash.toLowerCase()) {
    return json(400, { error: "payload_hash does not match the canonical event" });
  }
  try {
    const outcome = await ingest(c.env.DB, event, hashed.hash, hashed.canonical);
    const status = outcome.result === "stored" ? 201 : outcome.result === "duplicate" ? 200 : 409;
    return json(status, {
      result: outcome.result,
      event_id: event.event_id,
      payload_hash: outcome.payload_hash,
      server_received_at: outcome.server_received_at,
    });
  } catch (err) {
    return failure(err, "ingest failed");
  }
});

app.get("/api/v1/devices/:device_id/events/:event_id", async (c) => {
  const deviceID = c.req.param("device_id");
  const user = await userIfAny(c);
  if (user) {
    if (user.role !== "admin" && user.role !== "caregiver") {
      return json(403, { error: "forbidden" });
    }
  } else {
    const tokenDevice = await devicePrincipal(c);
    if (tokenDevice instanceof Response) {
      return tokenDevice;
    }
    if (tokenDevice !== deviceID) {
      return json(403, { error: "device token does not match the path" });
    }
  }
  const item = await getEvent(c.env.DB, deviceID, c.req.param("event_id"));
  if (!item) {
    return json(404, { error: "not found" });
  }
  return json(200, {
    result: "stored",
    event: new Raw(item.canonical_json),
    payload_hash: item.payload_hash,
    server_received_at: item.server_received_at,
  });
});

app.get("/api/v1/dashboard/events", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await listEvents(c.env.DB, 100, c.req.query("owner") ?? "");
  const ages = await ownerAges(c.env.DB, items);
  return json(200, {
    note: "最近 100 条是可见性视图，不是丢失清单，也不是论文第四章的结果。",
    events: items.map((row) => assessedEventJSON(row, ages.get(row.owner_user_id ?? 0) ?? 0)),
  });
});

const deviceCache = new Map<string, { at: number; body: string }>();

app.get("/api/v1/dashboard/devices", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const staleMs = staleAfter(c.env);
  const cached = deviceCache.get(String(staleMs));
  if (cached && Date.now() - cached.at < 3 * 60 * 1000) {
    return new Response(cached.body, { headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  }
  const items = await deviceStatuses(c.env.DB, staleMs);
  const body = jsonBody(items.map(deviceStatusJSON));
  deviceCache.set(String(staleMs), { at: Date.now(), body });
  return new Response(body, { headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
});

app.get("/api/v1/dashboard/conflicts", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await conflicts(c.env.DB, 100);
  return json(200, items.map(conflictJSON));
});

app.get("/api/v1/dashboard/series", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const kind = c.req.query("type") ?? "";
  if (kind === "") {
    return json(400, { error: "type is required" });
  }
  const points = await series(c.env.DB, c.req.query("device_id") ?? "", kind, 100);
  return json(200, points.map(seriesJSON));
});

app.get("/api/v1/exports/events.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await listAllEvents(c.env.DB);
  return attachment(
    jsonBody({
      note: "Raw server receipt log. Not a Chapter 4 result.",
      events: items.map(storedEventJSON),
    }),
    "application/json; charset=utf-8",
    "events.json",
  );
});

app.get("/api/v1/exports/events.csv", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const items = await listAllEvents(c.env.DB);
  let body = csvLine([
    "server_received_at",
    "device_id",
    "event_id",
    "payload_hash",
    "measurement_type",
    "unit",
    "sensor_address",
    "sensor_kind",
    "sensor_model",
    "monotonic_us",
    "wall_time_utc",
    "clock_state",
    "operating_state",
    "values_json",
  ]);
  for (const item of items) {
    const event = JSON.parse(item.canonical_json) as MeasureEvent;
    body += csvLine([
      item.server_received_at,
      event.device_id,
      event.event_id,
      item.payload_hash,
      event.measurement_type,
      event.unit,
      event.sensor_address,
      event.sensor_kind,
      event.sensor_model,
      String(event.monotonic_us),
      event.wall_time_utc ?? "",
      event.clock_state,
      event.operating_state,
      encode(event.values),
    ]);
  }
  return attachment(body, "text/csv; charset=utf-8", "events.csv");
});

app.get("/api/v1/exports/reconciliation.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const tally = await counts(c.env.DB);
  const rows = await conflicts(c.env.DB, 500);
  return json(200, {
    note: "Server-side receipt reconciliation. Duplicate and conflict counts are ingest attempts. This file does not estimate data loss and is not a Chapter 4 result.",
    counts: {
      stored_events: tally.stored,
      duplicate_acks: tally.duplicates,
      conflicts: tally.conflicts,
    },
    conflicts: rows.map(conflictJSON),
  });
});

app.get("/api/v1/exports/rq1.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq1JSON(report.rq1));
});

app.get("/api/v1/exports/rq2.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq2JSON(report.rq2));
});

app.get("/api/v1/exports/rq3.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq3JSON(report.rq3));
});

app.get("/api/v1/exports/rq4.json", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const report = await loadReports(c.env.DB);
  return json(200, rq4JSON(report.rq4));
});

app.get("/api/v1/ground-truth", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const rows = await listGroundTruth(c.env.DB);
  return json(200, rows.map(groundTruthJSON));
});

app.post("/api/v1/ground-truth", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const parsed = parseGroundTruth(body.value);
  if (!parsed.ok) {
    return json(parsed.status, { error: parsed.error });
  }
  try {
    await addGroundTruth(c.env.DB, parsed.row);
  } catch {
    return json(400, { error: "could not save ground truth" });
  }
  return json(201, { status: "stored" });
});

app.post("/api/v1/ground-truth/import", async (c) => {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  const text = await readText(c.req.raw);
  if (!text.ok) {
    return json(400, { error: "invalid CSV" });
  }
  const rows = parseCSV(text.value);
  if (!rows) {
    return json(400, { error: "invalid CSV" });
  }
  const batch: Parameters<typeof addGroundTruthRows>[1] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (i === 0 && row.length > 0 && row[0] === "device_id") {
      continue;
    }
    if (row.length < 6) {
      continue;
    }
    const observed = parseRFC3339(row[4]);
    if (!observed) {
      return json(400, { error: "observed_at must be RFC3339" });
    }
    batch.push({
      device_id: row[0],
      match_key: row[1],
      reference_type: row[2],
      reference_value: row[3],
      observed_at: formatRFC3339(observed),
      observer: row[5],
      notes: row.length > 6 ? row[6] : "",
    });
  }
  try {
    await addGroundTruthRows(c.env.DB, batch);
  } catch (err) {
    const transient = failure(err, "could not import a row");
    return transient.status === 503 ? transient : json(400, { error: "could not import a row" });
  }
  return json(201, { imported: batch.length });
});

app.get("/api/v1/admin/settings/google-oauth", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  return json(200, publicGoogle(await readGoogle(c.env.DB)));
});

app.put("/api/v1/admin/settings/google-oauth", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const secret = String(body.value.google_client_secret ?? "");
  const saved = await saveGoogle(
    c.env.DB,
    {
      google_login_enabled: body.value.google_login_enabled === true,
      google_web_client_id: String(body.value.google_web_client_id ?? ""),
      google_android_client_id: String(body.value.google_android_client_id ?? ""),
      google_ios_client_id: String(body.value.google_ios_client_id ?? ""),
      google_redirect_uri: String(body.value.google_redirect_uri ?? ""),
      has_client_secret: false,
      client_secret_mask: "",
      secret,
    },
    secret.trim() === "",
  );
  return json(200, saved);
});

app.get("/api/v1/admin/doctors", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "50") || 50));
  const offset = Math.max(0, Number(c.req.query("offset") ?? "0") || 0);
  const doctors = await searchDoctors(c.env.DB, c.req.query("status") ?? "", (c.req.query("email") ?? "").trim(), "", "", false, limit, offset);
  return json(200, { doctors });
});

app.get("/api/v1/admin/doctors/:user_id/credential", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const profile = await loadProfile(c.env.DB, Number(c.req.param("user_id")), true);
  if (!profile) return json(404, { error: "doctor not found" });
  return json(200, { credential: profile });
});

app.post("/api/v1/admin/doctors/:user_id/review", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const decision = String(body.value.decision ?? "");
  if (decision !== "approved" && decision !== "rejected") return json(400, { error: "decision must be approved or rejected" });
  const staff = await userByToken(c.env.DB, bearer(c.req.raw));
  const profile = await reviewDoctor(c.env.DB, Number(c.req.param("user_id")), staff?.id ?? 0, decision, String(body.value.review_note ?? "").trim());
  if (!profile) return json(404, { error: "doctor not found" });
  return json(200, { profile });
});

app.get("/api/v1/admin/prescriptions", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const email = (c.req.query("email") ?? "").trim();
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "50") || 50));
  const offset = Math.max(0, Number(c.req.query("offset") ?? "0") || 0);
  const rows = await listPrescriptions(c.env.DB, "(? = '' OR d.email LIKE ? ESCAPE '\\' OR pat.email LIKE ? ESCAPE '\\')", email, email ? `%${email.toLowerCase()}%` : "%", email ? `%${email.toLowerCase()}%` : "%");
  return json(200, { prescriptions: rows.slice(offset, offset + limit) });
});

app.get("/api/v1/admin/users/by-email", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const normalized = normalizeGoogleEmail(c.req.query("email") ?? "");
  if (!normalized.email) return json(400, { error: normalized.error });
  const account = await appUserByEmail(c.env.DB, normalized.email);
  if (!account) return json(404, { error: "user not found" });
  return json(200, { user: publicUser(account) });
});

app.get("/api/v1/admin/users", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const email = (c.req.query("email") ?? "").trim();
  const roleRaw = (c.req.query("role") ?? "").trim();
  if (roleRaw !== "" && roleRaw !== "admin" && !appRole(roleRaw)) return json(400, { error: "role is not allowed" });
  const kind = (c.req.query("kind") ?? "").trim();
  const limitRaw = Number(c.req.query("limit") ?? "50");
  const offsetRaw = Number(c.req.query("offset") ?? "0");
  const limit = !Number.isInteger(limitRaw) || limitRaw <= 0 || limitRaw > 100 ? 50 : limitRaw;
  const offset = !Number.isInteger(offsetRaw) || offsetRaw < 0 ? 0 : offsetRaw;
  const users = await searchManaged(c.env.DB, email, roleRaw, kind, limit, offset);
  return json(200, { users, limit, offset });
});

app.post("/api/v1/admin/devices/:device_id/owner", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const kind = String(body.value.kind ?? "");
  let ownerID = Number(body.value.id ?? 0);
  if (kind === "console") {
    const link = await c.env.DB.prepare("SELECT app_user_id FROM account_links WHERE console_user_id = ?").bind(ownerID).first<{ app_user_id: number }>();
    if (!link) return json(400, { error: "account has no app profile" });
    ownerID = link.app_user_id;
  } else if (kind !== "client" || !Number.isInteger(ownerID) || ownerID <= 0) {
    return json(400, { error: "account is required" });
  }
  const account = await c.env.DB.prepare("SELECT id FROM app_users WHERE id = ?").bind(ownerID).first();
  if (!account) return json(404, { error: "account not found" });
  const bound = await changeOwner(c.env.DB, await staffActor(c), c.req.param("device_id"), ownerID);
  if (bound === "missing") return json(404, { error: "device not found" });
  return json(200, { status: "bound" });
});

app.post("/api/v1/admin/accounts", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const roles = Array.isArray(body.value.roles) ? body.value.roles.map((role) => String(role)) : [];
  if (await isPublishedPassword(c.env, String(body.value.password ?? ""))) return json(400, { error: "password was published, choose another" });
  const saved = await createManaged(
    c.env.DB,
    String(body.value.kind ?? ""),
    String(body.value.username ?? ""),
    String(body.value.email ?? ""),
    String(body.value.display_name ?? ""),
    roles,
    String(body.value.password ?? ""),
  );
  if (saved.error === "email") return json(400, { error: "email must be a Gmail address" });
  if (saved.error === "username") return json(400, { error: "username must be 1-80 letters, digits, dots, underscores, or hyphens" });
  if (saved.error === "password") return json(400, { error: "password must be at least 6 characters" });
  if (saved.error === "rejected" || saved.error === "missing") return json(409, { error: "account update was rejected" });
  return json(201, { account: saved.account });
});

app.post("/api/v1/admin/accounts/:kind/:id/status", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const saved = await setStatus(c.env.DB, c.req.param("kind"), Number(c.req.param("id")), String(body.value.status ?? "").trim());
  if (saved.error === "missing") return json(404, { error: "account not found" });
  if (saved.error === "rejected") return json(409, { error: "account update was rejected" });
  if (saved.account?.status !== "active") await endAccountSessions(c.env.DB, c.req.param("kind"), Number(c.req.param("id")));
  return json(200, { account: saved.account });
});

app.put("/api/v1/admin/accounts/:kind/:id", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const body = await readJSON(c.req.raw);
  if (!body.ok) return json(400, { error: "invalid JSON" });
  const roles = Array.isArray(body.value.roles) ? body.value.roles.map((role) => String(role)) : [];
  const email = Object.prototype.hasOwnProperty.call(body.value, "email") ? String(body.value.email ?? "") : undefined;
  const username = Object.prototype.hasOwnProperty.call(body.value, "username") ? String(body.value.username ?? "") : undefined;
  const password = typeof body.value.password === "string" ? body.value.password : "";
  if (await isPublishedPassword(c.env, password)) return json(400, { error: "password was published, choose another" });
  // Check the profile before anything is written, so a bad age cannot leave the account half-saved.
  const hasAge = Object.prototype.hasOwnProperty.call(body.value, "age_years");
  const hasSex = Object.prototype.hasOwnProperty.call(body.value, "sex");
  if (hasAge) {
    const age = Number(body.value.age_years);
    if (!Number.isInteger(age) || age < 0 || age > 130) return json(400, { error: "profile is invalid" });
  }
  if (hasSex && !["", "female", "male", "unspecified"].includes(String(body.value.sex ?? "").trim())) {
    return json(400, { error: "profile is invalid" });
  }
  const saved = await updateManaged(c.env.DB, c.req.param("kind"), Number(c.req.param("id")), email, username, roles, password);
  if (saved.error === "missing") return json(404, { error: "account not found" });
  if (saved.error === "email") return json(400, { error: "email must be a Gmail address" });
  if (saved.error === "username") return json(400, { error: "username must be 1-80 letters, digits, dots, underscores, or hyphens" });
  if (saved.error === "password") return json(400, { error: "password must be at least 6 characters" });
  if (saved.error === "rejected") return json(409, { error: "account update was rejected" });
  if (c.req.param("kind") === "client" && saved.account && (Object.prototype.hasOwnProperty.call(body.value, "age_years") || Object.prototype.hasOwnProperty.call(body.value, "sex"))) {
    const age = Object.prototype.hasOwnProperty.call(body.value, "age_years") ? Number(body.value.age_years) : Number(saved.account.age_years ?? 0);
    const sex = Object.prototype.hasOwnProperty.call(body.value, "sex") ? String(body.value.sex ?? "").trim() : String(saved.account.sex ?? "");
    const profileError = await savePatientProfile(c.env.DB, saved.account.id, age, sex);
    if (profileError) return json(400, { error: "profile is invalid" });
    saved.account.age_years = age;
    saved.account.sex = sex;
  }
  return json(200, { account: saved.account });
});

app.post("/api/v1/admin/users", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const password = typeof body.value.password === "string" ? body.value.password : "";
  const username = typeof body.value.username === "string" ? body.value.username : "";
  const role = typeof body.value.role === "string" ? body.value.role : "";
  if (password.length < 8) {
    return json(400, { error: "password must be at least 8 characters" });
  }
  try {
    await createUser(c.env.DB, username.trim(), password, role);
  } catch {
    return json(400, { error: "could not create user" });
  }
  return json(201, { username, role });
});

app.post("/api/v1/admin/devices", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const body = await readJSON(c.req.raw);
  if (!body.ok) {
    return json(400, { error: "invalid JSON" });
  }
  const deviceID = typeof body.value.device_id === "string" ? body.value.device_id : "";
  const name = typeof body.value.name === "string" ? body.value.name : "";
  try {
    await upsertDevice(c.env.DB, deviceID.trim(), name.trim());
  } catch {
    return json(400, { error: "could not save device" });
  }
  return json(201, { device_id: deviceID, name });
});

app.post("/api/v1/admin/devices/:device_id/tokens", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const token = await issueDeviceToken(c.env.DB, c.req.param("device_id"));
  if (!token) {
    return json(404, { error: "device not found" });
  }
  await auditStatement(c.env.DB, await staffActor(c), "device.token.issue", "device", c.req.param("device_id"), null).run();
  return json(201, { token, note: TOKEN_NOTE });
});

app.delete("/api/v1/admin/devices/:device_id/tokens", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) return user;
  const revoked = await revokeTokens(c.env.DB, await staffActor(c), c.req.param("device_id"));
  if (revoked === null) return json(404, { error: "device not found" });
  return json(200, { revoked });
});

app.post("/api/v1/admin/devices/:device_id/pairing-codes", async (c) => {
  const user = await requireAdmin(c);
  if (user instanceof Response) {
    return user;
  }
  const deviceID = c.req.param("device_id");
  try {
    const issued = await issuePairingCode(c.env.DB, deviceID);
    if (!issued) {
      return json(404, { error: "device not found" });
    }
    return json(201, { code: issued.code, device_id: deviceID, expires_at: issued.expires_at, ttl_seconds: 600 });
  } catch (err) {
    return failure(err, "pairing code failed");
  }
});

mountH5(app, { readJSON, guardLogin, exchangeGoogleCode });

app.notFound(() => text("404 page not found\n", 404));

app.onError((err) => failure(err, "internal error"));

export default app;

// D1 reports overload, lock, and dropped-connection errors as plain
// messages. Those are retryable, so they answer 503 like the Go server's
// ErrBusy instead of a 500.
const TRANSIENT = /overloaded|database is locked|SQLITE_BUSY|timed? ?out|network connection lost|connection reset|internal error; reference/i;

export function failure(err: unknown, msg: string): Response {
  const detail = err instanceof Error ? err.message : String(err);
  if (TRANSIENT.test(detail)) {
    console.log(JSON.stringify({ level: "warn", msg: "transient storage failure", context: msg, err: detail }));
    return json(503, { error: "server busy" }, { "Retry-After": "1" });
  }
  console.log(JSON.stringify({ level: "error", msg, err: detail }));
  return json(500, { error: msg });
}

function json(status: number, value: unknown, extra?: Record<string, string>): Response {
  return new Response(jsonBody(value), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}

function text(body: string, status: number, extra?: Record<string, string>): Response {
  return new Response(body, {
    status,
    headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", ...extra },
  });
}

function attachment(body: string, contentType: string, filename: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...CORS,
      "Cache-Control": "no-store",
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

function bearer(request: Request): string {
  const value = request.headers.get("Authorization") ?? "";
  const prefix = "Bearer ";
  if (!value.startsWith(prefix)) {
    return "";
  }
  return value.slice(prefix.length).trim();
}

async function readText(request: Request, max = MAX_BODY): Promise<{ ok: true; value: string } | { ok: false }> {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > max) {
    return { ok: false };
  }
  const textBody = await request.text();
  if (textBody.length > max) {
    return { ok: false };
  }
  return { ok: true, value: textBody };
}

async function readJSON(request: Request, max = MAX_BODY): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }> {
  const textBody = await readText(request, max);
  if (!textBody.ok) {
    return { ok: false };
  }
  if (textBody.value.trim() === "") {
    return { ok: true, value: {} };
  }
  try {
    const parsed = JSON.parse(textBody.value) as unknown;
    if (parsed === null) {
      return { ok: true, value: {} };
    }
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

async function userIfAny(c: { env: Env; req: { raw: Request } }): Promise<{ role: string } | null> {
  const token = bearer(c.req.raw);
  if (!token) {
    return null;
  }
  const user = await userByToken(c.env.DB, token);
  if (user) return { role: user.role };
  const account = await appUserByToken(c.env.DB, token);
  const roles = account?.roles?.length ? account.roles : account ? [account.role] : [];
  return account && roles.includes("admin") ? { role: "admin" } : null;
}

async function requireUser(c: { env: Env; req: { raw: Request } }): Promise<{ role: string } | Response> {
  const user = await userIfAny(c);
  if (!user) {
    return json(401, { error: "login required" });
  }
  // These routes read every patient. A console account that is only a doctor or
  // a patient uses the per-patient routes instead.
  if (user.role !== "admin" && user.role !== "caregiver") {
    return json(403, { error: "forbidden" });
  }
  return user;
}

/** Identity for the audit log. Console administrators can also be app accounts. */
async function staffActor(c: { env: Env; req: { raw: Request } }): Promise<Actor> {
  const token = bearer(c.req.raw);
  const staff = await userByToken(c.env.DB, token);
  if (staff) return { kind: "console", id: staff.id };
  const account = await appUserByToken(c.env.DB, token);
  return { kind: "client", id: account?.id ?? 0 };
}

async function registrar(c: { env: Env; req: { raw: Request } }): Promise<Registrar> {
  const token = bearer(c.req.raw);
  if (!token) return null;
  const staff = await userByToken(c.env.DB, token);
  if (staff) return staff.role === "admin" || staff.role === "caregiver" ? { kind: "console", id: staff.id, role: staff.role } : null;
  const account = await appUserByToken(c.env.DB, token);
  return account ? { kind: "client", id: account.id, role: account.role } : null;
}

function tooMany(retryAfter: number): Response {
  return json(429, { error: "too many attempts" }, { "Retry-After": String(retryAfter) });
}

/** Counts the attempt first. Returns the answer to send when it must not go on. */
async function guardLogin(c: { env: Env; req: { raw: Request } }, kind: "client" | "console", account: string, password: string): Promise<Attempt | Response> {
  const attempt = await startLogin(c.env.DB, kind, account, clientIP(c.req.raw));
  if (attempt.retryAfter > 0) return tooMany(attempt.retryAfter);
  if (await isPublishedPassword(c.env, password)) return json(403, { error: "password must be reset by an administrator" });
  return attempt;
}

async function requireAdmin(c: { env: Env; req: { raw: Request } }): Promise<{ role: string } | Response> {
  const user = await requireUser(c);
  if (user instanceof Response) {
    return user;
  }
  if (user.role !== "admin") {
    return json(403, { error: "admin required" });
  }
  return user;
}

async function devicePrincipal(c: { env: Env; req: { raw: Request } }): Promise<string | Response> {
  const token = bearer(c.req.raw);
  if (!token) {
    return json(401, { error: "device token required" });
  }
  const deviceID = await deviceByToken(c.env.DB, token);
  if (!deviceID) {
    return json(401, { error: "device token rejected" });
  }
  return deviceID;
}

function staleAfter(env: Env): number {
  if (!env.STALE_AFTER) {
    return DEFAULT_STALE_MS;
  }
  return parseDuration(env.STALE_AFTER) ?? DEFAULT_STALE_MS;
}

function optionalString(value: unknown): string | null {
  if (value === undefined || value === null) {
    return "";
  }
  return typeof value === "string" ? value : null;
}

function parseEvent(raw: unknown): { ok: true; event: MeasureEvent } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "invalid JSON" };
  }
  const source = raw as Record<string, unknown>;
  const eventID = optionalString(source.event_id);
  const deviceID = optionalString(source.device_id);
  const sessionID = optionalString(source.session_id);
  const sensorAddress = optionalString(source.sensor_address);
  const sensorKind = optionalString(source.sensor_kind);
  const sensorModel = optionalString(source.sensor_model);
  const measurementType = optionalString(source.measurement_type);
  const unit = optionalString(source.unit);
  const clockState = optionalString(source.clock_state);
  const operatingState = optionalString(source.operating_state);
  const schemaVersion = optionalString(source.schema_version);
  if (
    eventID === null ||
    deviceID === null ||
    sessionID === null ||
    sensorAddress === null ||
    sensorKind === null ||
    sensorModel === null ||
    measurementType === null ||
    unit === null ||
    clockState === null ||
    operatingState === null ||
    schemaVersion === null
  ) {
    return { ok: false, error: "invalid JSON" };
  }
  let monotonic = 0;
  if (source.monotonic_us !== undefined && source.monotonic_us !== null) {
    if (typeof source.monotonic_us !== "number" || !Number.isInteger(source.monotonic_us)) {
      return { ok: false, error: "invalid JSON" };
    }
    monotonic = source.monotonic_us;
  }
  let wall: string | null = null;
  if (source.wall_time_utc !== undefined && source.wall_time_utc !== null) {
    if (typeof source.wall_time_utc !== "string") {
      return { ok: false, error: "invalid JSON" };
    }
    wall = source.wall_time_utc;
  }
  let values: Record<string, unknown> = {};
  if (source.values !== undefined && source.values !== null) {
    if (typeof source.values !== "object" || Array.isArray(source.values)) {
      return { ok: false, error: "invalid JSON" };
    }
    values = source.values as Record<string, unknown>;
  }
  return {
    ok: true,
    event: {
      schema_version: schemaVersion,
      event_id: eventID,
      device_id: deviceID,
      session_id: sessionID,
      sensor_address: sensorAddress,
      sensor_kind: sensorKind,
      sensor_model: sensorModel,
      measurement_type: measurementType,
      unit,
      monotonic_us: monotonic,
      wall_time_utc: wall,
      clock_state: clockState,
      operating_state: operatingState,
      values,
    },
  };
}

function parseGroundTruth(
  body: Record<string, unknown>,
): { ok: true; row: { device_id: string; match_key: string; reference_type: string; reference_value: string; observed_at: string; observer: string; notes: string } } | { ok: false; status: number; error: string } {
  const deviceID = optionalString(body.device_id);
  const matchKey = optionalString(body.match_key);
  const referenceType = optionalString(body.reference_type);
  const referenceValue = optionalString(body.reference_value);
  const observer = optionalString(body.observer);
  const notes = optionalString(body.notes);
  if (deviceID === null || matchKey === null || referenceType === null || referenceValue === null || observer === null || notes === null) {
    return { ok: false, status: 400, error: "invalid JSON" };
  }
  let observed = formatRFC3339(new Date());
  if (body.observed_at !== undefined && body.observed_at !== null && body.observed_at !== "") {
    if (typeof body.observed_at !== "string") {
      return { ok: false, status: 400, error: "invalid JSON" };
    }
    if (body.observed_at !== "0001-01-01T00:00:00Z") {
      const parsed = parseRFC3339(body.observed_at);
      if (!parsed) {
        return { ok: false, status: 400, error: "invalid JSON" };
      }
      observed = formatRFC3339(parsed);
    }
  }
  if (deviceID === "" || matchKey === "" || referenceType === "" || observer === "") {
    return { ok: false, status: 400, error: "device_id, match_key, reference_type, and observer are required" };
  }
  return {
    ok: true,
    row: {
      device_id: deviceID,
      match_key: matchKey,
      reference_type: referenceType,
      reference_value: referenceValue,
      observed_at: observed,
      observer,
      notes,
    },
  };
}

function parseCSV(text: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i++;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += ch;
  }
  if (quoted) {
    return null;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function storedEventJSON(row: StoredRow): Ordered {
  return new Ordered(storedEventFields(row, JSON.parse(row.canonical_json) as MeasureEvent));
}

/** For the console only. Exports keep the stored record without a judgement. */
function assessedEventJSON(row: StoredRow, ageYears: number): Ordered {
  const event = JSON.parse(row.canonical_json) as MeasureEvent;
  const fields = storedEventFields(row, event);
  fields.push(["out_of_date", outOfDate(event.wall_time_utc ?? row.server_received_at)]);
  const assessment = evaluate(event.measurement_type, event.unit, event.values, ageYears);
  if (assessment) fields.push(["assessment", new Ordered(Object.entries(assessment))]);
  return new Ordered(fields);
}

function storedEventFields(row: StoredRow, event: MeasureEvent): Array<[string, unknown]> {
  const fields: Array<[string, unknown]> = [
    ["event", eventStruct(event)],
    ["payload_hash", row.payload_hash],
    ["canonical_json", row.canonical_json],
    ["server_received_at", row.server_received_at],
  ];
  if (row.owner_username) fields.push(["owner_username", row.owner_username]);
  if (row.owner_name) fields.push(["owner_name", row.owner_name]);
  return fields;
}

function eventStruct(event: MeasureEvent): Ordered {
  return new Ordered([
    ["schema_version", event.schema_version],
    ["event_id", event.event_id],
    ["device_id", event.device_id],
    ["session_id", event.session_id],
    ["sensor_address", event.sensor_address],
    ["sensor_kind", event.sensor_kind],
    ["sensor_model", event.sensor_model],
    ["measurement_type", event.measurement_type],
    ["unit", event.unit],
    ["monotonic_us", event.monotonic_us],
    ["wall_time_utc", event.wall_time_utc],
    ["clock_state", event.clock_state],
    ["operating_state", event.operating_state],
    ["values", event.values],
  ]);
}

function rateJSON(rate: Rate): Ordered {
  const entries: Array<[string, unknown]> = [
    ["status", rate.status],
    ["value", rate.value],
    ["numerator", rate.numerator],
    ["denominator", rate.denominator],
  ];
  if (rate.reason) {
    entries.push(["reason", rate.reason]);
  }
  return new Ordered(entries);
}

function rq1JSON(report: RQ1): Ordered {
  return new Ordered([
    ["note", report.note],
    ["device_journal", report.device_journal],
    ["observer", report.observer],
    ["ack_rate", rateJSON(report.ack_rate)],
    ["miss_rate", rateJSON(report.miss_rate)],
    ["delivery_rate", rateJSON(report.delivery_rate)],
  ]);
}

function rq2JSON(report: RQ2): Ordered {
  return new Ordered([
    ["note", report.note],
    ["confusion", report.confusion],
    ["unmatched_ground_truth", report.unmatched_ground_truth],
    ["recall", rateJSON(report.recall)],
    ["specificity", rateJSON(report.specificity)],
  ]);
}

function rq3JSON(report: ReturnType<typeof summarizeRQ3>): Ordered {
  return new Ordered([
    ["note", report.note],
    ["stored_events", report.stored_events],
    ["duplicate_acks", report.duplicate_acks],
    ["conflicts", report.conflicts],
    ["duplicate_attempt_rate", rateJSON(report.duplicate_attempt_rate)],
    ["pending_on_server", report.pending_on_server],
  ]);
}

function susJSON(item: SUSResult): Ordered {
  const entries: Array<[string, unknown]> = [
    ["device_id", item.device_id],
    ["match_key", item.match_key],
    ["score", item.score],
    ["status", item.status],
  ];
  if (item.reason) {
    entries.push(["reason", item.reason]);
  }
  return new Ordered(entries);
}

function rq4JSON(report: RQ4): Ordered {
  return new Ordered([
    ["note", report.note],
    ["task_dispositions", report.task_dispositions],
    ["sus", report.sus.map(susJSON)],
  ]);
}

async function reports(db: D1Database): Promise<{ rq1: RQ1; rq2: RQ2; rq3: ReturnType<typeof summarizeRQ3>; rq4: RQ4 }> {
  const found = await evidence(db);
  const tally = await counts(db);
  return {
    rq1: summarizeRQ1(found.events, found.ledger),
    rq2: summarizeRQ2(found.events, found.ledger),
    rq3: summarizeRQ3(tally.stored, tally.duplicates, tally.conflicts),
    rq4: summarizeRQ4(found.events),
  };
}

let reportFlight: Promise<{ rq1: RQ1; rq2: RQ2; rq3: ReturnType<typeof summarizeRQ3>; rq4: RQ4 }> | null = null;

function loadReports(db: D1Database): Promise<{ rq1: RQ1; rq2: RQ2; rq3: ReturnType<typeof summarizeRQ3>; rq4: RQ4 }> {
  if (!reportFlight) {
    reportFlight = reports(db).finally(() => {
      reportFlight = null;
    });
  }
  return reportFlight;
}

function googleCallbackPage(message: string, link: string): Response {
  const href = link ? `<p><a href="${link}">Open the app</a></p><script>location.replace(${JSON.stringify(link)})</script>` : "";
  return new Response(`<!DOCTYPE html><html><body><p>${message}</p>${href}</body></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

async function exchangeGoogleCode(settings: { google_web_client_id: string; google_redirect_uri: string; secret: string }, code: string): Promise<string> {
  const redirect = settings.google_redirect_uri.trim() || "https://health.zzjteacher.com/google/callback";
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: settings.google_web_client_id,
      client_secret: settings.secret,
      redirect_uri: redirect,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok) return "";
  const payload = (await response.json()) as { id_token?: string };
  if (!payload.id_token) return "";
  const part = payload.id_token.split(".")[1] ?? "";
  try {
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { email?: string; email_verified?: boolean | string };
    if (claims.email_verified !== true && claims.email_verified !== "true") return "";
    return normalizeGoogleEmail(claims.email ?? "").email ?? "";
  } catch {
    return "";
  }
}

async function takeGoogleTicket(db: D1Database, ticket: string, consume: boolean): Promise<string | undefined> {
  const row = await db.prepare("SELECT email, expires_at, used_at FROM oauth_tickets WHERE ticket = ?").bind(ticket).first<{ email: string; expires_at: string; used_at: string | null }>();
  if (!row || row.used_at) return undefined;
  if (Date.parse(row.expires_at) <= Date.now()) return undefined;
  if (consume) {
    const used = await db.prepare("UPDATE oauth_tickets SET used_at = ? WHERE ticket = ? AND used_at IS NULL").bind(nowNano(), ticket).run();
    if (Number(used.meta?.changes ?? 0) !== 1) return undefined;
  }
  return row.email;
}

async function verifiedGoogleEmail(env: Env, token: string): Promise<{ email?: string; error?: string; status?: number }> {
  const value = token.trim();
  if (env.TEST_MIGRATIONS && value.startsWith("test.")) {
    const normalized = normalizeGoogleEmail(value.slice("test.".length));
    return normalized.email ? { email: normalized.email } : { error: normalized.error, status: 400 };
  }
  const settings = await readGoogle(env.DB);
  if (!settings.google_login_enabled) return { error: "google sign-in is off", status: 400 };
  const response = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(value));
  if (!response.ok) return { error: "google id token is not accepted", status: 401 };
  const claims = (await response.json()) as { aud?: string; email?: string; email_verified?: string | boolean };
  const allowed = [settings.google_web_client_id, settings.google_android_client_id, settings.google_ios_client_id].filter((id) => id.trim() !== "");
  if (!claims.aud || !allowed.includes(claims.aud) || (claims.email_verified !== "true" && claims.email_verified !== true)) {
    return { error: "google id token is not accepted", status: 401 };
  }
  const normalized = normalizeGoogleEmail(claims.email ?? "");
  return normalized.email ? { email: normalized.email } : { error: normalized.error ?? "email must be a Gmail address", status: 400 };
}
