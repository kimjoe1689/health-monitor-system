// Google sign-in (OpenID Connect, authorization code flow).
//
// Google proves that a person controls a Google account. It proves neither who
// a patient is nor that a doctor has a licence.
import { appUserByEmail, appUserById, isUniqueError, normalizeGoogleEmail, type AppUser } from "./accounts";
import { hashPassword, randomToken, sha256Hex, verifyPassword } from "./crypto";
import { auditStatement } from "./security";
import { nowNano } from "./time";

export type GoogleIdentity = { sub: string; email: string };
type Clients = { google_web_client_id: string; google_android_client_id: string; google_ios_client_id: string };
type WebClient = { google_web_client_id: string; secret: string };

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
/** Clocks differ a little between machines. */
const LEEWAY_S = 60;
const TICKET_MS = 10 * 60 * 1000;
/** Not a hash, so no password ever matches it. */
const NO_PASSWORD = "!";

const utf8 = new TextEncoder();

function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function jsonPart(value: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(new TextDecoder().decode(fromBase64url(value)));
  if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
  return parsed as Record<string, unknown>;
}

type Jwk = JsonWebKey & { kid?: string };
let certs: { keys: Jwk[]; expires: number; fetched: number } = { keys: [], expires: 0, fetched: 0 };

async function publicKey(kid: string): Promise<CryptoKey | null> {
  const now = Date.now();
  let found = now < certs.expires ? certs.keys.find((key) => key.kid === kid) : undefined;
  // An unknown key id may mean Google changed keys. Made-up ids must not cause a request each.
  if (!found && (now >= certs.expires || now - certs.fetched > 60_000)) {
    const response = await fetch(CERTS_URL);
    if (!response.ok) return null;
    const age = Number(/max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1] ?? 300);
    certs = { keys: ((await response.json()) as { keys?: Jwk[] }).keys ?? [], expires: now + age * 1000, fetched: now };
    found = certs.keys.find((key) => key.kid === kid);
  }
  if (!found || found.kty !== "RSA") return null;
  return crypto.subtle.importKey("jwk", { kty: "RSA", n: found.n, e: found.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}

/** Checks signature, issuer, audience, times, verified address and, when one was sent, the nonce. */
export async function verifyIDToken(token: string, clients: Clients, nonce?: string): Promise<GoogleIdentity | null> {
  try {
    const parts = token.trim().split(".");
    if (parts.length !== 3) return null;
    const header = jsonPart(parts[0]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;
    const key = await publicKey(header.kid);
    if (!key || !(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromBase64url(parts[2]), utf8.encode(`${parts[0]}.${parts[1]}`)))) return null;
    const claims = jsonPart(parts[1]);
    const now = Date.now() / 1000;
    const allowed = [clients.google_web_client_id, clients.google_android_client_id, clients.google_ios_client_id].map((id) => id.trim()).filter((id) => id !== "");
    if (!ISSUERS.includes(String(claims.iss)) || typeof claims.aud !== "string" || !allowed.includes(claims.aud)) return null;
    if (typeof claims.exp !== "number" || claims.exp <= now - LEEWAY_S) return null;
    if (typeof claims.iat !== "number" || claims.iat > now + LEEWAY_S) return null;
    if (claims.email_verified !== true && claims.email_verified !== "true") return null;
    if (nonce !== undefined && claims.nonce !== nonce) return null;
    const email = normalizeGoogleEmail(String(claims.email ?? "")).email;
    return email && typeof claims.sub === "string" && /^[\x21-\x7e]{1,255}$/.test(claims.sub) ? { sub: claims.sub, email } : null;
  } catch {
    return null;
  }
}

/** One secret stays in a cookie of the browser. What Google and the address bar see is derived from it. */
async function derived(secret: string): Promise<{ state: string; nonce: string; verifier: string }> {
  const [state, nonce, verifier] = await Promise.all(["state", "nonce", "pkce"].map((use) => sha256Hex(`${use}|${secret}`)));
  return { state, nonce, verifier };
}

export async function authorizeURL(clientID: string, redirect: string, secret: string): Promise<string> {
  const { state, nonce, verifier } = await derived(secret);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(verifier)));
  const target = new URL(AUTH_URL);
  target.search = new URLSearchParams({
    client_id: clientID,
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    state,
    nonce,
    code_challenge: btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    code_challenge_method: "S256",
  }).toString();
  return target.toString();
}

export async function stateMatches(secret: string, state: string): Promise<boolean> {
  return secret !== "" && state === (await derived(secret)).state;
}

/** Without a secret the sign-in was started by an older healthApp, which sends neither nonce nor PKCE. */
export async function exchangeCode(client: WebClient, redirect: string, code: string, secret?: string): Promise<GoogleIdentity | null> {
  const own = secret ? await derived(secret) : undefined;
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: client.google_web_client_id,
      client_secret: client.secret,
      redirect_uri: redirect,
      grant_type: "authorization_code",
      ...(own ? { code_verifier: own.verifier } : {}),
    }),
  });
  if (!response.ok) return null;
  const { id_token: token } = (await response.json()) as { id_token?: string };
  const web = { google_web_client_id: client.google_web_client_id, google_android_client_id: "", google_ios_client_id: "" };
  return token ? verifyIDToken(token, web, own?.nonce) : null;
}

export async function createTicket(db: D1Database, identity: GoogleIdentity, challenge: string): Promise<string> {
  const ticket = randomToken();
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM google_tickets WHERE expires_at <= ?").bind(now),
    db
      .prepare("INSERT INTO google_tickets(ticket_hash, google_sub, email, challenge, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(await sha256Hex(ticket), identity.sub, identity.email, challenge, now + TICKET_MS),
  ]);
  return ticket;
}

/** A ticket works only together with the secret of the phone that started the sign-in. */
export async function readTicket(db: D1Database, ticket: string, verifier: string): Promise<GoogleIdentity | null> {
  const row = await db
    .prepare("SELECT google_sub AS sub, email FROM google_tickets WHERE ticket_hash = ? AND challenge = ? AND expires_at > ?")
    .bind(await sha256Hex(ticket), verifier === "" ? "" : await sha256Hex(verifier), Date.now())
    .first<GoogleIdentity>();
  return row ?? null;
}

/** False when another request used the ticket first. */
export async function spendTicket(db: D1Database, ticket: string): Promise<boolean> {
  const spent = await db.prepare("DELETE FROM google_tickets WHERE ticket_hash = ?").bind(await sha256Hex(ticket)).run();
  return Number(spent.meta.changes ?? 0) === 1;
}

/**
 * The account of a Google identity, found by the subject and never by the address alone:
 * anybody could once register somebody else's address with a password of their own.
 */
export async function accountOf(db: D1Database, identity: GoogleIdentity): Promise<AppUser | "unlinked" | "new"> {
  const linked = await db.prepare("SELECT app_user_id AS id FROM google_identities WHERE google_sub = ?").bind(identity.sub).first<{ id: number }>();
  if (linked) return (await appUserById(db, linked.id)) ?? "new";
  const user = await appUserByEmail(db, identity.email);
  if (!user) return "new";
  // Only the bind step, which checked the password and Google, made username accounts google_oauth.
  if (user.auth_provider !== "google_oauth" || !user.username) return "unlinked";
  const added = await db.prepare("INSERT OR IGNORE INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ?, ?)").bind(identity.sub, user.id, nowNano()).run();
  if (Number(added.meta.changes ?? 0) === 1) return user;
  const raced = await db.prepare("SELECT 1 FROM google_identities WHERE google_sub = ? AND app_user_id = ?").bind(identity.sub, user.id).first();
  return raced ? user : "unlinked";
}

/** Connects an existing account. The password shows that the account is theirs, Google that the address is. */
export async function linkGoogle(db: D1Database, account: string, password: string, identity: GoogleIdentity): Promise<number | "missing" | "conflict"> {
  const column = account.includes("@") ? "email" : "username";
  const row = await db
    .prepare(`SELECT id, email, password_hash, status FROM app_users WHERE ${column} = ?`)
    .bind(account)
    .first<{ id: number; email: string; password_hash: string; status: string }>();
  if (!row || row.status !== "active" || !(await verifyPassword(password, row.password_hash))) return "missing";
  const current = row.email.toLowerCase();
  if (current !== "" && !current.endsWith("@local.invalid") && current !== identity.email) return "conflict";
  const known = await db.prepare("SELECT google_sub, app_user_id FROM google_identities WHERE google_sub = ? OR app_user_id = ?").bind(identity.sub, row.id).all<{ google_sub: string; app_user_id: number }>();
  if (known.results.some((item) => item.google_sub !== identity.sub || item.app_user_id !== row.id)) return "conflict";
  if (known.results.length > 0) return row.id;
  try {
    await db.batch([
      db.prepare("UPDATE app_users SET email = ?, auth_provider = 'google_oauth', updated_at = ? WHERE id = ?").bind(identity.email, nowNano(), row.id),
      db.prepare("INSERT INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ?, ?)").bind(identity.sub, row.id, nowNano()),
      auditStatement(db, { kind: "client", id: row.id }, "google.link", "user", String(row.id), null),
    ]);
  } catch (err) {
    if (isUniqueError(err)) return "conflict";
    throw err;
  }
  return row.id;
}

/** A new account. The caller has checked the role; admin is never one of them. */
export async function registerGoogle(db: D1Database, identity: GoogleIdentity, name: string, role: string, password: string): Promise<number | "conflict"> {
  const now = nowNano();
  const id = "(SELECT id FROM app_users WHERE email = ?)";
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO app_users(email, auth_provider, display_name, role, password_hash, status, created_at, updated_at)
           VALUES (?, 'google_oauth', ?, ?, ?, 'active', ?, ?)`,
        )
        .bind(identity.email, name, role, password === "" ? NO_PASSWORD : await hashPassword(password), now, now),
      db.prepare(`INSERT INTO google_identities(google_sub, app_user_id, linked_at) VALUES (?, ${id}, ?)`).bind(identity.sub, identity.email, now),
      db.prepare(`INSERT OR IGNORE INTO account_roles(account_kind, account_id, role) VALUES ('client', ${id}, ?)`).bind(identity.email, role),
    ]);
  } catch (err) {
    if (isUniqueError(err)) return "conflict";
    throw err;
  }
  const user = await appUserByEmail(db, identity.email);
  if (!user) throw new Error("register failed");
  await auditStatement(db, { kind: "client", id: user.id }, "google.register", "user", String(user.id), null, role).run();
  return user.id;
}

/** An administrator gave the account another address, so the old Google account must not open it any more. */
export async function unlinkIfAddressChanges(db: D1Database, id: number, email: string): Promise<void> {
  const changed = "EXISTS (SELECT 1 FROM app_users WHERE id = ?1 AND email <> ?2)";
  await db.batch([
    db.prepare(`DELETE FROM app_sessions WHERE app_user_id = ?1 AND ${changed}`).bind(id, email),
    db.prepare(`DELETE FROM google_identities WHERE app_user_id = ?1 AND ${changed}`).bind(id, email),
    db.prepare("UPDATE app_users SET auth_provider = 'google_email' WHERE id = ?1 AND email <> ?2").bind(id, email),
  ]);
}
