# H5 progress

Updated 2026-12-30. Branch `feature/patient-h5-client`, from `main` at 88108d8. Pushed as [draft pull request 6](https://github.com/kimjoe1689/health-monitor-system/pull/6). **NOT_MERGED, NOT_DEPLOYED.**

| Stage | State | Result |
| --- | --- | --- |
| Permission, sync, branch | Done | The Pula guard was updated and installed by the user. It was not changed or bypassed here |
| P0 check | Done | 17 of 17 security tests failed on the old code |
| P0 fixes, Worker, Go, healthApp | Done | All pass. See H5-SECURITY-REPORT |
| H5 API and pages | Done | 8 pages, 17 API routes and 2 Google sign-in routes |
| BLE chain | Done with synthetic packets | healthApp code to H5 API. A real device is pending |
| Automated tests and regression | Done | See H5-TEST-REPORT |
| Local acceptance and screenshots | Done | 16 screenshots, browser emulation |
| Second security review | Done | 12 findings, all fixed |
| Google sign-in for new accounts | Done on the branch, **PENDING_REAL_OAUTH_TEST** | See [GOOGLE-OAUTH-SETUP.md](../release/GOOGLE-OAUTH-SETUP.md) |
| Database upgrade rehearsal | Done, local | See [DATABASE-UPGRADE.md](../release/DATABASE-UPGRADE.md) |
| CI | Done | Five jobs, including the browser tests in Chrome and WebKit |
| Upgrade and rollback rehearsal | Done, local | Old version, new version, old version again on one database: 20 of 20 checks passed |
| Daily D1 limit | Fixed on the branch | See "Live site is paused" below |
| Health rules | Done, **medical validation pending** | One versioned rule set for console, H5 and healthApp. See [health-rules.md](../health-rules.md) |
| Doctor advice on readings | Design only | Waits for the adviser. See [doctor-advice-design.md](../doctor-advice-design.md) |
| SUS questionnaire | Done | Standard English items, five labeled choices. Other languages are unvalidated translations |
| Thesis | Done | New Word and PDF copy, 106 pages, Figures A17 to A26. 9 pages need a person. Reports are in the thesis folder |

## Commits

| Commit | Content |
| --- | --- |
| 7bde270 | Security fixes in Worker, Go server and healthApp |
| 9da74cc | H5 API and pages |
| 40e944e | Browser tests, BLE chain test, fixes from testing |

Later commits on the branch: `git log --oneline 88108d8..`

## Live site is paused

Checked on 2026-12-29 at 12:41 UTC: every route that needs the database answered `503 d1 read limit`. The free plan of D1 allows 5 million rows read a day and starts again at 00:00 UTC (08:00 in Manila).

Cause, measured locally with 5,000 readings on the code of `main`: one dashboard left open reads 402 rows every 5 seconds (about 7 million a day) and 30,011 rows every 3 minutes for the device list (about 14 million a day). H5 uses the same database, so it would stop as well.

Fixed on the branch: the device list reads 16 rows after the first call of a Worker instance (about 10,000 for that first call), the list of one user no longer reads the whole table, and a dashboard without use or new readings for 2 minutes asks once a minute.

Until the branch is live: close dashboards that are not in use. Before the defense, check the D1 usage page in Cloudflare or use the paid plan.

## Merge check

| Condition | State |
| --- | --- |
| CI, conflicts, behind `main` | Pass, none, no |
| Security tests | Pass |
| D1 backup | Plan ready. The backup itself has not been made |
| Migration and rollback | Rehearsed locally with 20,000 made-up readings, 0013 to 0015 |
| Old and new healthApp | Rehearsed at API level. New app works with both servers. Old app keeps uploading, but cannot add a new phone after the update |
| New healthApp release | Not released |
| Google redirect address | Not confirmed |
| Real Bluetooth devices and phones | Not tested |
| Merging to `main` deploys to the live site | Yes, by Cloudflare Workers Builds |

**Result: BLOCKED** by the open items above and below.

## For a person to do

- [ ] Make the D1 backup (after the daily limit has started again)

- [ ] Change the passwords of the demo accounts on the live site
- [ ] Confirm the blood pressure monitor model on the nameplate. The code says YE680B, live records say BP-YE690AR
- [ ] Test with the real monitor and heart rate strap
- [ ] Test on a real Android phone and a real iPhone
- [ ] Add the Google redirect address, then test Google sign-in
- [ ] Create a fixed signing key for healthApp
- [ ] Release the new healthApp
- [ ] Have a doctor review the health limits, and confirm that ring temperature stays unrated
- [ ] Ask the adviser about doctor advice on readings
