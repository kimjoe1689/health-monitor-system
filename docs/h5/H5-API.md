# H5 API

Base path: `/api/v1/h5`. JSON, UTF-8, `Cache-Control: no-store`. Times are RFC 3339 in UTC.

## Session

- `POST /login` sets the cookie `h5_session`: `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/v1/h5`, 12 hours. The token is never in a response body.
- Every request that is not `GET` needs the header `X-H5-Client: 1`. A request with a foreign `Origin` is refused with 403.
- Bearer tokens are not accepted here, and the cookie is not accepted by the other API routes.

## Which patient

Routes marked **P** take an optional `patient_id`. Without it, the patient is the signed-in person. With it, the signed-in person must be that patient or a caregiver linked to that patient. The link is checked on each request. Anything else returns 403.

| Method and path | Purpose |
| --- | --- |
| `GET /config` | Whether Google sign-in is configured. No session needed |
| `POST /login` `{account, password}` | Sign in with a username or Gmail address |
| `POST /logout` `{all?}` | End this session, or all sessions of the account |
| `GET /me` | Account, roles, people this account can view, profile, doctor |
| `GET /overview` **P** | Latest reading per type, last server receipt time |
| `GET /records` **P** `type, from, to, limit, cursor` | Records, newest first, up to 50 per call |
| `GET /trends` **P** `type, from, to` | Up to 300 readings in time order |
| `GET /export.csv` **P** `type, from, to` | Newest 5,000 records at most; the file name then ends in `newest-5000-only`. Written to the audit table |
| `GET /medications` **P** `since` | Prescriptions, reminder times, recorded doses |
| `POST /medications/{id}/intakes` `{scheduled_time, status, note?}` | `taken` or `skipped`. Times count in whole minutes, and the first record for a minute is kept. From 48 hours ago to 24 hours ahead |
| `POST /medications/{id}/reminders` `{time, zone}` | `HH:MM` and an IANA time zone, up to 6 per prescription |
| `DELETE /reminders/{id}` | Remove a reminder time |
| `GET /devices` **P** | Phones and kiosks, last upload, devices seen recently |
| `POST /devices/{id}/unbind` | Patient only. Ends the device token. History stays |
| `GET`, `POST {account}`, `DELETE /caregivers[/{id}]` | Patient only |

Record types: `blood_pressure`, `heart_rate`, `spo2`, `temperature`, `steps`.

A record has `measured_at` (the device's own time, null when it had no reliable clock), `received_at` (the server's time), `at` (the time used for order, periods and charts), `clock_ahead`, `uploaded_late`, `out_of_date` (older than 24 hours), `assessment` and `out_of_range` (null when the reading was not compared).

`at` is `measured_at`, but never later than `received_at`: a reading cannot be taken after the server has it. `clock_ahead` is true when the device time is more than 5 minutes after the receipt. The 5 minutes are a technical tolerance, not a medical limit. The reading is kept and both times stay as they were sent.

`assessment` is the server's judgement: status, general adult range, color, icon and rule version. `/trends` leaves it out. See [health-rules.md](../health-rules.md).

| Status | Meaning |
| --- | --- |
| 400 | A value is missing or not valid |
| 401 | No session, or it ended |
| 403 | Not allowed for this account, or not sent by this site |
| 404 | Not found. Also used for another person's prescription, reminder or device |
| 409 | The prescription is not active, its days are over, or it has 6 reminder times |
| 429 | Too many sign-in attempts. See `Retry-After` |

## Google sign-in

`GET /h5/google/start` → Google → `GET /h5/google/callback`. State, nonce and PKCE come from one secret in an `HttpOnly` cookie. The ID token is checked with Google's keys, and the account is found by its Google `sub`. An unknown account is sent to healthApp. All rules are in [GOOGLE-OAUTH-SETUP.md](../release/GOOGLE-OAUTH-SETUP.md). The address `https://health.zzjteacher.com/h5/google/callback` must be added in Google Cloud Console before this can work.

## Changed routes outside H5

| Route | Change |
| --- | --- |
| `POST /api/v1/devices/register` | A new id needs a signed-in user. An existing id needs its current `device_token` or its signed-in owner |
| `POST /api/v1/patient/devices/{id}/bind` | Needs `device_token` unless the caller already owns the device |
| `DELETE /api/v1/patient/devices/{id}/bind` | New. Unbinds and ends tokens |
| `DELETE /api/v1/admin/devices/{id}/tokens` | New. Revokes tokens |
| `POST /api/v1/auth/register` | Needs a verified Google sign-in. An e-mail address and a password alone get 403 |
| `GET /google/start` | New. healthApp opens it |
| `POST /api/v1/auth/logout` | New. `{all: true}` ends every session |
