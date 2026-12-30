# H5 client: what was built

The H5 client is a separate mobile web page for patients and caregivers at `/h5/`. It is served by the Cloudflare Worker from the same address as the API.

## The four front ends

| Front end | Who uses it | Address | Collects Bluetooth data |
| --- | --- | --- | --- |
| Desktop dashboard | Research staff | `/` | Only through its web collector page |
| Dashboard in a phone browser | Research staff | `/`, narrow layout | No |
| H5 client | Patients and caregivers | `/h5/` | No |
| healthApp or kiosk | Patients at the point of measurement | Android app | Yes |

## Data path

BLE device → healthApp or kiosk → `POST /api/v1/devices/{id}/events` → D1 → `/api/v1/h5/*` → H5 page.

The page asks the server every 30 seconds while it is visible. It shows stored readings, never a live signal. Each reading shows the measurement time and the server receipt time. A reading that arrived more than 10 minutes after it was taken is marked "Uploaded later". The latest reading is marked "Older than 24 hours" when that applies.

## Pages

| Route | Content |
| --- | --- |
| `/h5/login` | Username or Gmail sign-in, Google sign-in when it is configured, language, text size |
| `/h5/home` | Latest readings, medication for today |
| `/h5/monitoring` | Latest reading per type, blood pressure and heart rate trends for 7, 30 or 90 days |
| `/h5/history` | Records with type and date filters, 20 at a time, CSV download |
| `/h5/medications` | Doses for today, prescriptions, reminder times, doses recorded in the last 7 days |
| `/h5/devices` | Phones and kiosks that send data, last upload time, remove a phone |
| `/h5/profile` | Account, caregivers, settings, privacy, sign-out |
| `/h5/help` | Emergency notice, common questions |

## Decisions

- **No runtime framework.** The page is TypeScript bundled by esbuild (about 46 KB). Text is always inserted as text nodes, and the content security policy blocks inline code.
- **No Web Bluetooth.** iOS Safari does not have it, and healthApp already collects the data.
- **No pairing code.** healthApp has no screen to enter one. A phone is added by signing in to healthApp with the same account.
- **No offline copy.** There is no service worker and no stored health data. Only language and text size are kept on the phone.
- **Reminder times are typed in by a person.** The doctor's free-text frequency is shown as written and is never turned into a clock time. The page never records a dose as missed.
- **Philippine time.** The database stores UTC. H5 and the console show and ask for Asia/Manila time, whatever the phone is set to. A reminder keeps the zone it was made in.
- **The server's clock decides.** A device clock that runs ahead no longer keeps its reading on top or makes an old reading look new. The page says when that happened.
- **Plain block layout.** Nested CSS grids made WebKit spend 4 to 6 seconds on the Monitoring page. The same page now loads in under 0.5 seconds in the same test.

## Files

| Path | Content |
| --- | --- |
| `worker/src/h5.ts` | H5 API, Google sign-in for the browser, page headers |
| `worker/src/security.ts`, `worker/src/ownership.ts` | Sign-in limits, audit, sessions, device tokens and ownership |
| `worker/h5/` | Page source |
| `worker/public/h5/` | Built page. Run `npm run build:h5` after a change |
| `worker/test/h5.test.ts`, `worker/test/security.test.ts` | API tests |
| `worker/e2e/` | Browser tests, synthetic data, screenshots |
| `app/test/h5_chain_test.dart` | healthApp code from Bluetooth packet to the H5 API |

## Limits

- The Go server has the same security rules but does not serve the H5 page or its API.
- Browser reminders appear only while the page is open. Android Chrome needs a service worker for system notifications, so there the reminder is shown on the page itself.
- Interface languages are English (default) and Simplified Chinese. The Chinese text has not been reviewed by a second reader.
- Blood pressure in kPa is shown as sent. Its status is "Not rated", and it is not drawn in the mmHg chart.
- The page holds no health limits. The status comes from the server, and medical validation is pending. See [health-rules.md](../health-rules.md).
