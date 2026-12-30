# H5 test report

Date: 2026-12-30. Windows 11, Node 26, local Worker with a new empty D1 database, synthetic accounts and readings.

**The phone results come from browser emulation on a computer** (Chrome with the Pixel 7 profile, WebKit with the iPhone 14 profile). They are not tests on real phones.

## Results

| Suite | Result |
| --- | --- |
| Worker: contract, security, H5 API, health rules, Google sign-in, rows read | 122 passed |
| Worker: empty database | 3 passed |
| Worker: web collector, status words | 10 passed |
| Go server (`go vet`, `go test ./...`) | no issues, 92 tests passed |
| healthApp (`flutter analyze`, `flutter test`) | no issues, 153 passed, 2 skipped (one needs a local server and passed with one, the other only draws pictures) |
| Browser tests (Playwright) | 41 passed: 22 Chrome, 19 WebKit |
| Database upgrade, second run, backup and restore, local D1 | passed |
| Tests of `main` on the new database schema | 51 passed |
| Google sign-in with Google's own servers | PENDING_REAL_OAUTH_TEST |
| Type check, lint, build | passed |
| `npm audit` | 0 known advisories |
| `govulncheck` (Go server) | No vulnerabilities found with Go 1.27.5 |

## The 15 required items

| # | Item | How it was checked | Result |
| --- | --- | --- | --- |
| 1 | Sign-in and sign-out | Browser and API | PASS |
| 2 | Patient data isolation | API | PASS |
| 3 | Caregiver access and its removal | Browser and API | PASS |
| 4 | Device registration and binding | API | PASS |
| 5 | Data display | Browser | PASS |
| 6 | Trends | Browser and API | PASS |
| 7 | Medications and reminder times | Browser and API | PASS |
| 8 | BLE upload shown in H5 | healthApp code with synthetic packets, then the page | PASS with synthetic packets |
| 8a | Same, with a real device | A real cuff or strap | PENDING_MANUAL_VERIFICATION |
| 9 | Network loss and recovery | Browser | PASS |
| 10 | Session expiry and revocation | Browser and API | PASS |
| 11 | Empty state | Browser and API | PASS |
| 12 | Android layout | Chrome emulation, 412 px and 320 px, large text | PASS in emulation |
| 13 | iOS layout | WebKit emulation, 390 px and 320 px, large text | PASS in emulation |
| 13a | Real Android phone and iPhone | A person with the phones | PENDING_MANUAL_VERIFICATION |
| 14 | Dashboard regression, desktop and phone width | Browser | PASS |
| 15 | healthApp compatibility | App tests, API tests | PASS |

Accessibility: axe reported no violations on the eight pages in English at the standard text size. Every control is at least 44 × 44 px and no page scrolls sideways, also at 320 px with large text in both languages. A test with a screen reader and with older adults has not been done.

## Problems found by testing and fixed

| Problem | Fix |
| --- | --- |
| WebKit needed 4 to 6 seconds for the Monitoring page | Nested grids replaced with block layout |
| The page told people to enter a pairing code in healthApp, which has no such screen | Function removed, text corrected |
| Opening Home read the whole history of a patient every 30 seconds | Two partial indexes |
| A reading in kPa would have been compared with the mmHg range | No comparison for kPa |
| Console, healthApp and H5 used different health limits | One rule set on the server. See [health-rules.md](../health-rules.md) |
| The SUS questionnaire had shortened English items and a slider without labels | Standard items, five labeled choices, no default answer |
| A device clock ahead of the server kept its reading on top | The receipt time is used, and the reading is marked |
| A dose tried again after a lost answer became a second dose | The second try keeps its minute |
| Days and times followed the time zone of the phone | Asia/Manila everywhere |
| History skipped a heading level | Corrected |

A second review by reading the code found 12 more problems. See H5-SECURITY-REPORT.

## Health rules

The 112 shared vectors give the same status in the Go server and the Worker. The console, H5 and healthApp have words and an icon for each of them. These tests show that the programs agree. **They do not show that the limits are medically right.** That needs a doctor.

## Response times on one computer

Local Worker (`wrangler dev`), about 2,000 synthetic readings, commit 0286fde. No request failed. Other programs were running. **These numbers say nothing about the live site.**

| Request | Count | At the same time | Median ms | P95 ms |
| --- | --- | --- | --- | --- |
| Store a reading | 400 | 1 | 29.6 | 43.1 |
| Store a reading | 1,580 | 10 | 194.8 | 283.5 |
| H5 history | 200 | 1 | 23.8 | 42.4 |
| H5 history | 200 | 10 | 149.3 | 264.6 |
| H5 home and monitoring | 200 | 1 | 26.8 | 40.6 |
| H5 home and monitoring | 200 | 10 | 211.3 | 309.4 |
| Dashboard, latest 100 | 200 | 1 | 55.6 | 145.7 |
| Dashboard, latest 100 | 200 | 10 | 430.2 | 661.3 |
| Dashboard, devices | 200 | 1 | 21.2 | 28.7 |
| Dashboard, devices | 200 | 10 | 112.7 | 150.9 |

To repeat: `worker/e2e/perf.ts`.

## Repeat the tests

```
cd worker
npm ci
npm run typecheck && npm run lint && npm run check:h5
npm test
npx playwright install webkit
npm run test:e2e
```

GitHub Actions runs the same suites on every pull request and on `main`, with one job for each browser. The one healthApp test that needs a local server is skipped there.
