// Stands in for Google in tests: it signs real RS256 tokens with a key of its own and
// checks PKCE, so the code under test has no test-only way in.
import { env } from "cloudflare:test";
import { vi } from "vitest";

const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const KID = "test-key";
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const part = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)));

const newKey = () => crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
const key = newKey();
const stranger = newKey();

type Claims = Record<string, unknown>;
type Options = { claims?: Claims; header?: Claims; forged?: boolean };

/** The same address always gets the same subject, unless a test says otherwise. */
export const subOf = (email: string) => `sub-${email.replace(/[^a-z0-9]/gi, "-")}`;

export async function setGoogle(name: string, value: string): Promise<void> {
  await env.DB.prepare("INSERT INTO system_settings(key, value, updated_at) VALUES (?, ?, '2026-12-29T00:00:00Z') ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(name, value).run();
}

export async function idToken(email: string, { claims = {}, header = {}, forged = false }: Options = {}): Promise<string> {
  const row = await env.DB.prepare("SELECT value FROM system_settings WHERE key = 'google_web_client_id'").first<{ value: string }>();
  const client = row?.value || "client-synthetic";
  await setGoogle("google_web_client_id", client);
  await setGoogle("google_login_enabled", "true");
  await setGoogle("google_redirect_uri", "https://bylw-api.zzjteacher.com/google/callback");
  const now = Math.floor(Date.now() / 1000);
  const text = `${part({ alg: "RS256", kid: KID, ...header })}.${part({
    iss: "https://accounts.google.com", aud: client, sub: subOf(email), email, email_verified: true, iat: now, exp: now + 3600, ...claims,
  })}`;
  const { privateKey } = await (forged ? stranger : key);
  return `${text}.${b64(new Uint8Array(await crypto.subtle.sign(ALG, privateKey, new TextEncoder().encode(text))))}`;
}

type Grant = { email: string; url?: URL; options: Options };
const grants = new Map<string, Grant>();

/** The person picks an account on Google's page. Returns the code that Google sends back, once. */
export async function chooseAccount(email: string, url?: URL, options: Options = {}): Promise<string> {
  await idToken(email);
  const code = `code-${crypto.randomUUID()}`;
  grants.set(code, { email, url, options });
  return code;
}

export const sent: string[] = [];

const real = globalThis.fetch;
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === "https://www.googleapis.com/oauth2/v3/certs") {
    sent.push(url);
    const jwk = (await crypto.subtle.exportKey("jwk", (await key).publicKey)) as JsonWebKey;
    return Response.json({ keys: [{ ...jwk, kid: KID, use: "sig" }] }, { headers: { "Cache-Control": "public, max-age=3600" } });
  }
  if (url === "https://oauth2.googleapis.com/token") {
    const form = new URLSearchParams(String(init?.body));
    const grant = grants.get(form.get("code") ?? "");
    grants.delete(form.get("code") ?? "");
    if (!grant) return Response.json({ error: "invalid_grant" }, { status: 400 });
    const challenge = grant.url?.searchParams.get("code_challenge");
    if (challenge) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(form.get("code_verifier") ?? ""));
      if (b64(new Uint8Array(digest)) !== challenge) return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    const nonce = grant.url?.searchParams.get("nonce");
    return Response.json({ id_token: await idToken(grant.email, { ...grant.options, claims: { ...(nonce ? { nonce } : {}), ...grant.options.claims } }) });
  }
  return real(input, init);
});
