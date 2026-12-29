# H5 security report

Date: 2026-12-29. Branch: `feature/patient-h5-client`. All checks ran on a local database with synthetic data. No test was run against the live site or real patient data.

This is a developer self-assessment. It is not a penetration test, a certification, or a legal opinion on the Data Privacy Act of 2012.

Status words: **CONFIRMED** (reproduced), **FIXED** (reproduced, fixed, covered by a test), **NOT_REPRODUCED** (tested, the problem was not there), **PENDING_MANUAL_VERIFICATION** (needs a person, an account or a device).

## P0 findings

The 17 tests in `worker/test/security.test.ts` all failed on the old code and pass now.

| # | Finding on the old code | Status | Fix |
| --- | --- | --- | --- |
| 1 | Anyone who knew a device id could register it again and receive a valid token | FIXED | The current token or the signed-in owner is required |
| 2 | Anyone could register a new device without signing in | FIXED | A signed-in user is required |
| 3 | Device tokens could not be rotated or revoked | FIXED | Registration rotates. Owner and administrator can end tokens |
| 4 | A patient could bind another person's device by its id | FIXED | Proof with the device token |
| 5 | A device transfer moved old readings to the new owner | FIXED | Each reading keeps the owner it was stored with |
| 6 | Password and pairing-code guesses were not limited | FIXED | Limits per account and address, per account, and per address |
| 7 | No sign-out on the server. Sessions survived a password reset | FIXED | Sign-out, sign-out everywhere, reset and disabling end sessions |
| 8 | A Google sign-in ticket could be used more than once | FIXED | One use |
| 9 | A console account with only the doctor role could read the dashboard and exports of all patients | FIXED | Administrator or caregiver role required |
| 10 | The demo password was in the public repository and demo accounts were always created | FIXED in code | Demo accounts are created only when configured. The old password is refused |
| 11 | API responses had no `no-store` header | FIXED | Added |
| 12 | One patient could read another patient's prescriptions, doses or caregivers | NOT_REPRODUCED | Already blocked. Tests were added |

## Second review

A separate reviewer (an AI agent that had not written the code) read the branch after the first tests passed. It found no way to read or change another patient's data through the H5 API. It reported 12 other problems. All 12 were confirmed in the code. Eleven are fixed; number 5 is open.

| # | Problem | Status | Fix |
| --- | --- | --- | --- |
| 1 | A phone whose token had ended stopped uploading for good, and its waiting readings were never sent | FIXED | The token is renewed once. Readings stay in the queue. A removed phone comes back only after a new sign-in |
| 2 | After a transfer by an administrator, the old owner's phone took the device back | FIXED | A transfer ends all earlier tokens and pairing codes |
| 3 | One IPv6 network could avoid the guess limits, and guesses could lock out the real user | FIXED | Limits count per /64 network, pairing has a shared limit, an address the user has signed in from is not locked out by others |
| 4 | Readings waiting on a phone went to the next person who signed in. A caregiver who signed in on a patient's phone took it over | FIXED in the new healthApp | Each waiting reading keeps its person and waits for them |
| 5 | A Gmail address can be registered with a password and no proof that it belongs to the person | **OPEN** | See remaining risk 1 |
| 6 | Reminder times followed the viewer's clock, so one dose could be recorded twice | FIXED | The time zone is stored with the reminder |
| 7 | Reminders went on after the prescribed days | FIXED | The course ends by itself |
| 8 | Old readings stayed on the screen while the next person's page or the sign-in page loaded | FIXED | The page is cleared first |
| 9 | The CSV file stopped at 5,000 rows without saying so | FIXED | The page and the file name say it |
| 10 | Late answers could mix two filters in History | FIXED | Late answers are dropped |
| 11 | A daily reminder appeared only once in a page left open | FIXED | Each day counts |
| 12 | Disabling a linked account on the Worker left its console side active | FIXED | Both sides change together, as in the Go server |

The live site still has accounts that use the published demo password until this branch is deployed or the passwords are changed. **PENDING_MANUAL_VERIFICATION**

## H5 client against OWASP topics

| Topic | What is in place | Check |
| --- | --- | --- |
| Access control | Patient checked on the server for every request. Caregiver link read each time | API tests: patient, linked caregiver, other patient, unlinked caregiver, signed out |
| Session | `HttpOnly`, `Secure`, `SameSite=Strict` cookie, 12 hours, ended on the server | API and browser tests |
| Cross-site requests | `SameSite=Strict`, required header, `Origin` check, no CORS headers | API tests |
| Injection | Bound SQL values. Text nodes only. CSP without inline code. CSV cells that look like formulas are escaped | API and browser tests |
| Sign-in | Same limits as above. Same answer for a wrong name and a wrong password | API tests |
| Sensitive data | No health data, token or name in storage or URL. A numeric patient id is in API URLs. `no-store`, `no-referrer` | Browser test |
| Dependencies | `npm audit`: 0 known advisories after the update of hono, wrangler and the test plugin | 2026-12-29 |
| Audit | Device changes, caregiver links, doctor choice, CSV downloads and token changes | API tests |

## Data Privacy Act of 2012: points to check

| Principle | In the system | Still open |
| --- | --- | --- |
| Transparency | Privacy text in the page | A full privacy notice and consent form approved by the school |
| Legitimate purpose | Research use only | Ethics approval and data-sharing agreements |
| Proportionality | The page shows only vital signs, medication and account data | Retention period and deletion process |
| Security | Measures above | Breach-notification plan and a named data protection officer |

## Remaining risks

1. **A Gmail address is not verified when an account is registered with a password.** Someone could register another person's address as a caregiver, and a patient who then adds that address gives access to the wrong person. This was so before H5. A fix needs a decision: e-mail verification, or Google sign-in only for new accounts. Until then, a patient should add a caregiver by a username that the caregiver confirms in person.
2. A console account with the caregiver role can see every patient. This is the existing design for research staff.
3. After 100 wrong guesses for one account, sign-in from an address that the account has not used in the last 30 days is blocked for up to 15 minutes.
4. The old demo password stays in the git history.
5. Creating a doctor-only console account fails with an error in databases built from the first migrations. This is an older bug and was not changed.
6. An installed older healthApp keeps working with its token. If its token is revoked, or a different user signs in, it needs the new version. The older version also still has problems 1 and 4 of the second review.
