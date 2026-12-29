# H5 test report

Date: 2026-12-29. Windows 11, Node 26, local Worker with a new empty D1 database, synthetic accounts and readings.

**The phone results come from browser emulation on a computer** (Chrome with the Pixel 7 profile, WebKit with the iPhone 14 profile). They are not tests on real phones.

## Results

| Suite | Result |
| --- | --- |
| Worker: contract, security, H5 API, rows read | 99 passed |
| Worker: empty database | 3 passed |
| Worker: web collector | 10 passed |
| Go server (`go vet`, `go test ./...`) | passed |
| healthApp (`flutter analyze`, `flutter test`) | no issues, 141 passed (1 needs a local server and was run with one) |
| Browser tests (Playwright) | 31 passed: 17 Chrome, 14 WebKit |
| Type check, lint, build | passed |
| `npm audit` | 0 known advisories |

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
| History skipped a heading level | Corrected |

A second review by reading the code found 12 more problems. See H5-SECURITY-REPORT.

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
