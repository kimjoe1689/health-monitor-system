# Google sign-in: rules and setup

State: **FEATURE_BRANCH_ONLY**, tested with a stand-in that signs real RS256 tokens. Sign-in with Google's own servers: **PENDING_REAL_OAUTH_TEST**.

Google proves that a person controls a Google account. It does not prove who a patient is, that a doctor has a licence, or that a caregiver may see a patient.

## Who signs in how

| Kind | New account | Sign-in | What else is needed |
| --- | --- | --- | --- |
| Patient | Google only | Google, or the password of an older account | Binding a device needs the device token |
| Caregiver | Google only | Same | The patient adds the caregiver. Nobody can add themselves |
| Doctor | Google only, starts as `unverified` | Same | An administrator checks the licence. The patient must also choose the doctor |
| Administrator | Never by registration. An administrator creates it in the dashboard | Dashboard sign-in, separate tokens | |
| Existing account | Stays, with its password | Unchanged | The password once, to connect Google |
| Bluetooth sensor | No account | Its phone has a device token | See `docs/h5/H5-SECURITY-REPORT.md` |

An administrator can still create an account with a password in the dashboard. That is a decision by a known person and not open registration.

## What the server checks

| Check | How |
| --- | --- |
| ID token | RS256 signature with Google's published keys, issuer, audience (own client ids), expiry, issue time, `email_verified` |
| Identity | Google `sub`, stored in `google_identities`. The address is never enough |
| Sign-in in the browser | `state`, `nonce` and PKCE (S256) come from one secret in an `HttpOnly`, `Secure` cookie for 10 minutes |
| Way back to healthApp | One-use ticket, 10 minutes, stored as a hash. It works only with a secret that stays on the phone that started. healthApp ignores links it did not ask for |
| Role | Only patient, doctor or caregiver. A request for `admin` is refused |
| End of access | Sign-out here or everywhere, password reset, disabling the account. A new address set by an administrator removes the Google connection and ends sessions |

Address and connection:

| Case | Result |
| --- | --- |
| Connected Google account | Signed in, also when its address changed |
| Username account that was connected before this change | Connected at the next sign-in, no new step |
| Account with this address, never proved | Asks for the account's password once. So nobody takes over an account by registering an address first, and nobody loses one |
| Same address, other `sub` | Refused |
| Unknown | healthApp offers to register or to connect a username account. H5 sends the person to healthApp |

## Clients

| Client | Way | State |
| --- | --- | --- |
| H5 on desktop and phone browsers | `/h5/google/start` → Google → `/h5/google/callback`, then a 12-hour cookie session | Tested in the Worker tests |
| New healthApp, Android | `/google/start` in the browser → `/google/callback` → `bylwapp://auth` | Server and app tested apart. Not run on a phone |
| New healthApp, iOS | Same. The link type was missing in `Info.plist` and was added | Not built or run on iOS |
| healthApp 0.3.2 and older | Existing accounts can sign in and connect. New registration is refused | Tested at API level |
| Dashboard | No Google sign-in for administrators | Unchanged |
| Go server on a local network | Takes ID tokens only and has no browser sign-in, so healthApp shows Google as off there | Tested |

Tokens from Google are used once and not stored. Sessions last 12 hours.

If Google is not reachable, sign-in with a password still works for accounts that have one. An account made with Google has none; an administrator can set one.

## Google Cloud Console: what the owner has to set

Nothing here was changed by this work. The live site already has Google sign-in on, with three client ids and the first address below (read from the public settings on 2026-12-30).

| Place | Value |
| --- | --- |
| Google Auth Platform → Clients → the **Web application** client → Authorized redirect URIs | `https://health.zzjteacher.com/google/callback` (in use; check that it is listed) |
| Same list, **add** | `https://health.zzjteacher.com/h5/google/callback` |
| Authorized JavaScript origins | None needed. No page uses Google's script |
| Android and iOS clients | Not used by the browser sign-in. Leave them as they are |
| Data access (scopes) | `openid` and `email` only |
| Audience | "In production", or "Testing" for the study. With only these scopes Google does not limit sign-in to listed test users |
| Branding | App name, support address, privacy policy page |
| Test site, if one is made | A client of its own with its own addresses. Never the live secret |

In the dashboard (Settings → Google sign-in) the web client id, the redirect address `https://health.zzjteacher.com/google/callback` and the secret stay as they are. The secret is kept in the database and is never shown again.

The address must match exactly: `https`, no slash at the end.

## Real test, after the settings are made

Use a test Google account and a test patient. Write down date, device, result.

1. H5: unknown account → message. Connected account → Home.
2. healthApp on Android: register as patient, sign out, sign in.
3. healthApp: account that was made with a password → asks once → signed in.
4. Cancel on Google's page → message, no session.
5. An older healthApp: existing account signs in.
6. Sign out everywhere → all sessions ended.

Google's page for web server apps does not describe PKCE, but Google's discovery document lists `S256`. Step 1 shows whether the combination is accepted.

Sources, read on 2026-12-30: [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect), [web server apps](https://developers.google.com/identity/protocols/oauth2/web-server), [audience](https://support.google.com/cloud/answer/15549945), [discovery document](https://accounts.google.com/.well-known/openid-configuration).
