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

1. Readings that wait offline on a phone and are uploaded after the phone changed owner are stored for the new owner.
2. A console account with the caregiver role can see every patient. This is the existing design for research staff.
3. After 100 wrong guesses for one account, sign-in to that account is blocked for up to 15 minutes, also for its owner.
4. The old demo password stays in the git history.
5. Creating a doctor-only console account fails with an error in databases built from the first migrations. This is an older bug and was not changed.
6. An installed older healthApp keeps working with its token. If its token is revoked, or a different user signs in, it needs the new version.
