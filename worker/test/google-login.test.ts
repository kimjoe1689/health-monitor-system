import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/crypto";
import { chooseAccount, idToken, sent, setGoogle, subOf } from "./google-fake";
import { admin, call, nextIP, origin, person } from "./helpers";

const register = (body: Record<string, unknown>) => call("POST", "/api/v1/auth/register", body, "", { "cf-connecting-ip": nextIP() });
const rows = async (email: string) => (await env.DB.prepare("SELECT id, role, password_hash FROM app_users WHERE email = ?").bind(email).first<{ id: number; role: string; password_hash: string }>()) ?? null;
/** An account from before this change: the address was typed and never proved. */
async function oldAccount(email: string, provider = "google_email", username: string | null = null): Promise<void> {
  const made = await call("POST", "/api/v1/admin/accounts", { kind: "client", email, username: username ?? "", roles: ["patient"], password: "synthetic-pass-1" }, await admin());
  expect(made.status, made.text).toBe(201);
  await env.DB.prepare("UPDATE app_users SET auth_provider = ? WHERE email = ?").bind(provider, email).run();
}

const secret = "5".repeat(64);
/** The whole way through healthApp: start, Google, callback, link back to the app. */
async function appTicket(email: string, options = {}): Promise<{ ticket: string; html: string }> {
  await idToken(email);
  const start = await call("GET", `/google/start?challenge=${await sha256Hex(secret)}&state=${"a".repeat(32)}`);
  expect(start.status, start.text).toBe(302);
  const url = new URL(start.headers.get("location")!);
  const jar = start.headers.get("set-cookie")!.split(";")[0];
  const code = await chooseAccount(email, url, options);
  const page = await call("GET", `/google/callback?code=${code}&state=${url.searchParams.get("state")}`, undefined, "", { cookie: jar });
  return { ticket: /ticket=([^&"]+)/.exec(page.text)?.[1] ?? "", html: page.text };
}

describe("a new account needs Google", () => {
  it("refuses an address that was only typed, and the old test token", async () => {
    for (const extra of [{}, { id_token: "" }, { id_token: "test.typed@gmail.com" }, { id_token: "a.b.c" }]) {
      const res = await register({ email: "typed@gmail.com", password: "patient-pass", role: "patient", ...extra });
      expect(res.status, res.text).toBe(403);
    }
    expect(await rows("typed@gmail.com")).toBeNull();
  });

  it("creates an account without a password, never with the admin role", async () => {
    const token = await idToken("fresh@gmail.com");
    expect((await register({ id_token: token, role: "admin" })).status).toBe(400);
    expect((await register({ id_token: token, role: "patient", email: "other@gmail.com" })).status).toBe(400);
    const made = await register({ id_token: token, role: "doctor", roles: ["admin"], display_name: "Fresh" });
    expect(made.status, made.text).toBe(201);
    expect(made.json.roles).toEqual(["doctor"]);
    expect((await rows("fresh@gmail.com"))?.password_hash).toBe("!");
    for (const password of ["", "!"]) expect((await call("POST", "/api/v1/auth/login", { email: "fresh@gmail.com", password })).status).toBe(401);
    // A new doctor is not a reviewed doctor.
    expect((await call("GET", "/api/v1/doctor/profile", undefined, made.json.token)).json.profile.verification_status).toBe("unverified");
    expect((await call("GET", "/api/v1/admin/users", undefined, made.json.token)).status).toBe(401);
    expect((await register({ id_token: token, role: "patient" })).status).toBe(409);
    expect((await call("POST", "/api/v1/auth/google", { id_token: token })).json.user.id).toBe(made.json.user.id);
  });

  it("creates one account when two requests arrive together", async () => {
    const token = await idToken("twice@gmail.com");
    const all = await Promise.all([1, 2, 3, 4].map(() => register({ id_token: token, role: "patient" })));
    expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  });
});

describe("ID token checks", () => {
  it("refuses every token that Google did not issue for this app and this person", async () => {
    await person("target", "patient");
    const now = Math.floor(Date.now() / 1000);
    const good = await idToken("target@gmail.com");
    expect((await call("POST", "/api/v1/auth/google", { id_token: good })).status).toBe(200);
    const [head, , signature] = good.split(".");
    const swapped = `${head}.${(await idToken("target@gmail.com", { claims: { sub: "x" } })).split(".")[1]}.${signature}`;
    const bad: Record<string, string> = {
      signature: await idToken("target@gmail.com", { forged: true }),
      "claims changed after signing": swapped,
      issuer: await idToken("target@gmail.com", { claims: { iss: "https://accounts.example.com" } }),
      audience: await idToken("target@gmail.com", { claims: { aud: "another-app" } }),
      expired: await idToken("target@gmail.com", { claims: { iat: now - 7200, exp: now - 3600 } }),
      "no expiry": await idToken("target@gmail.com", { claims: { exp: undefined } }),
      "from the future": await idToken("target@gmail.com", { claims: { iat: now + 3600 } }),
      "address not verified": await idToken("target@gmail.com", { claims: { email_verified: false } }),
      "no subject": await idToken("target@gmail.com", { claims: { sub: "" } }),
      "alg none": await idToken("target@gmail.com", { header: { alg: "none" } }),
      "alg HS256": await idToken("target@gmail.com", { header: { alg: "HS256" } }),
      "unknown key": await idToken("target@gmail.com", { header: { kid: "nobody" } }),
    };
    for (const [why, token] of Object.entries(bad)) expect((await call("POST", "/api/v1/auth/google", { id_token: token })).status, why).toBe(401);
    // Keys are kept, and unknown key ids do not cause a request each.
    expect(sent.length).toBe(1);
  });
});

describe("the subject is the identity", () => {
  it("does not open an account through its address alone", async () => {
    // Somebody typed this address years ago and chose the password.
    await oldAccount("victim@gmail.com");
    const token = await idToken("victim@gmail.com");
    const signIn = await call("POST", "/api/v1/auth/google", { id_token: token });
    expect(signIn.status).toBe(404);
    expect(signIn.json).toMatchObject({ error: "account not bound", email: "victim@gmail.com", account_exists: true });
    expect((await register({ id_token: token, role: "patient" })).status).toBe(409);
  });

  it("connects an old account with its password once, and keeps the password", async () => {
    await oldAccount("keeper@gmail.com");
    const token = await idToken("keeper@gmail.com");
    const bind = (password: string, id_token = token) => call("POST", "/api/v1/auth/google/bind", { username: "Keeper@gmail.com", password, id_token });
    expect((await bind("wrong-pass-1")).status).toBe(401);
    expect((await bind("synthetic-pass-1", await idToken("someone.else@gmail.com"))).status).toBe(409);
    expect((await bind("synthetic-pass-1")).status).toBe(200);
    expect((await call("POST", "/api/v1/auth/google", { id_token: token })).status).toBe(200);
    expect((await call("POST", "/api/v1/auth/login", { email: "keeper@gmail.com", password: "synthetic-pass-1" })).status).toBe(200);
    // The same address with another subject is another Google account.
    const recycled = await idToken("keeper@gmail.com", { claims: { sub: "sub-recycled" } });
    expect((await call("POST", "/api/v1/auth/google", { id_token: recycled })).status).toBe(404);
    expect((await bind("synthetic-pass-1", recycled)).status).toBe(409);
  });

  it("lets accounts that were bound before this change in without a new step", async () => {
    await oldAccount("bound.before@gmail.com", "google_oauth", "bound-before");
    const token = await idToken("bound.before@gmail.com");
    expect((await call("POST", "/api/v1/auth/google", { id_token: token })).status).toBe(200);
    expect(await env.DB.prepare("SELECT google_sub FROM google_identities WHERE google_sub = ?").bind(subOf("bound.before@gmail.com")).first()).not.toBeNull();
    // The old registration route accepted a made-up token and wrote the same word, but gave no username.
    await oldAccount("made.up@gmail.com", "google_oauth");
    expect((await call("POST", "/api/v1/auth/google", { id_token: await idToken("made.up@gmail.com") })).status).toBe(404);
  });

  it("follows the subject when the person's address changes, and stops when an administrator changes it", async () => {
    const user = await person("moving", "patient");
    const renamed = await idToken("moved@gmail.com", { claims: { sub: subOf("moving@gmail.com") } });
    expect((await call("POST", "/api/v1/auth/google", { id_token: renamed })).json.user.id).toBe(user.id);
    const save = (email: string) => admin().then((token) => call("PUT", `/api/v1/admin/accounts/client/${user.id}`, { email, roles: ["patient"] }, token));
    expect((await save("moving@gmail.com")).status).toBe(200);
    expect((await call("GET", "/api/v1/auth/me", undefined, user.token)).status, "saving the same address changes nothing").toBe(200);
    expect((await save("next.owner@gmail.com")).status).toBe(200);
    expect((await call("GET", "/api/v1/auth/me", undefined, user.token)).status).toBe(401);
    expect((await call("POST", "/api/v1/auth/google", { id_token: await idToken("moving@gmail.com") })).status).toBe(404);
  });

  it("refuses a disabled account", async () => {
    const user = await person("stopped", "patient");
    expect((await call("POST", `/api/v1/admin/accounts/client/${user.id}/status`, { status: "disabled" }, await admin())).status).toBe(200);
    expect((await call("POST", "/api/v1/auth/google", { id_token: await idToken(user.email) })).status).toBe(403);
  });
});

describe("healthApp sign-in through the browser", () => {
  it("asks Google with state, nonce and PKCE", async () => {
    await idToken("any@gmail.com");
    expect((await call("GET", "/google/start?challenge=short&state=s")).text).toContain("not complete");
    const start = await call("GET", `/google/start?challenge=${await sha256Hex(secret)}&state=${"b".repeat(32)}`);
    const url = new URL(start.headers.get("location")!);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    for (const name of ["state", "nonce", "code_challenge"]) expect(url.searchParams.get(name)?.length, name).toBeGreaterThan(40);
    const cookie = start.headers.get("set-cookie")!;
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/google"]) expect(cookie).toContain(flag);
    await setGoogle("google_redirect_uri", "https://app.example.test/google/callback");
    const moved = await call("GET", `/google/start?challenge=${await sha256Hex(secret)}&state=${"b".repeat(32)}`);
    expect(moved.headers.get("location")).toMatch(/^https:\/\/app\.example\.test\/google\/start\?challenge=/);
    expect(moved.headers.get("set-cookie")).toBeNull();
    // The browser secret is not in the address that Google and the history see.
    expect(url.toString()).not.toContain(cookie.split("=")[1].split(".")[0]);
  });

  it("registers a new person with the ticket and the phone's secret, once", async () => {
    const { ticket, html } = await appTicket("app.new@gmail.com");
    expect(html).toContain(`state=${"a".repeat(32)}`);
    const finish = (verifier: string) => call("POST", "/api/v1/auth/google/finish", { ticket, verifier });
    // Another app that caught the link does not have the secret.
    expect((await finish("")).status).toBe(401);
    expect((await finish("6".repeat(64))).status).toBe(401);
    expect((await finish(secret)).json).toMatchObject({ error: "account not bound", account_exists: false });
    expect((await register({ ticket, role: "caregiver" })).status).toBe(403);
    const made = await register({ ticket, verifier: secret, role: "caregiver", display_name: "New" });
    expect(made.status, made.text).toBe(201);
    expect(made.json.role).toBe("caregiver");
    expect((await finish(secret)).status).toBe(401);
    const again = await appTicket("app.new@gmail.com");
    expect((await call("POST", "/api/v1/auth/google/finish", { ticket: again.ticket, verifier: secret })).json.user.id).toBe(made.json.user.id);
  });

  it("gives no ticket for a wrong nonce or a code of another sign-in", async () => {
    expect((await appTicket("app.nonce@gmail.com", { claims: { nonce: "other" } })).ticket).toBe("");
    const other = new URL("https://accounts.google.com/?code_challenge=someone-elses");
    const code = await chooseAccount("app.nonce@gmail.com", other);
    expect((await call("GET", `/google/callback?code=${code}&state=x`)).text).not.toContain("ticket=");
  });

  it("keeps only the hash of a ticket and refuses an old one", async () => {
    await person("app.late", "patient");
    const { ticket } = await appTicket("app.late@gmail.com");
    const all = await env.DB.prepare("SELECT * FROM google_tickets").all();
    expect(JSON.stringify(all.results)).not.toContain(ticket);
    await env.DB.prepare("UPDATE google_tickets SET expires_at = 1").run();
    expect((await call("POST", "/api/v1/auth/google/finish", { ticket, verifier: secret })).status).toBe(401);
  });

  it("still signs in and binds with healthApp 0.3, but does not register", async () => {
    const legacy = async (email: string) => {
      const page = await call("GET", `/google/callback?code=${await chooseAccount(email)}&state=state-1`);
      expect(page.text).toContain("state=state-1");
      return /ticket=([^&"]+)/.exec(page.text)![1];
    };
    const ticket = await legacy("doctor.one@gmail.com");
    const finished = await call("POST", "/api/v1/auth/google/finish", { ticket });
    expect(finished.status).toBe(404);
    expect(finished.json).toMatchObject({ error: "account not bound", email: "doctor.one@gmail.com" });
    const bind = (password: string) => call("POST", "/api/v1/auth/google/bind", { ticket, username: "doctor1", password });
    expect((await bind("mistyped")).status).toBe(401);
    const bound = await bind("qwe123");
    expect(bound.status, bound.text).toBe(200);
    expect(bound.json).toMatchObject({ email: "doctor.one@gmail.com", audience: "client", username: "doctor1" });
    expect((await call("POST", "/api/v1/auth/google/finish", { ticket: await legacy("doctor.one@gmail.com") })).status).toBe(200);
    expect((await register({ ticket: await legacy("old.app@gmail.com"), role: "patient" })).status).toBe(403);
    // A new app never accepts a sign-in that it did not start.
    expect((await call("POST", "/api/v1/auth/google/finish", { ticket: await legacy("doctor.one@gmail.com"), verifier: secret })).status).toBe(401);
  });

  it("escapes what it puts into the page", async () => {
    await idToken("doctor.one@gmail.com");
    const page = await call("GET", `/google/callback?code=${await chooseAccount("doctor.one@gmail.com")}&state=${encodeURIComponent('"></script><script>alert(1)</script>')}`);
    expect(page.text).toContain("ticket=");
    expect(page.text).not.toContain("alert(1)</script>");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'nonce-");
    expect(origin).toContain("https");
  });
});
