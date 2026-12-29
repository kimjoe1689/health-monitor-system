# H5 progress

Updated 2026-12-29. Branch `feature/patient-h5-client`, from `main` at 88108d8. Local only: not pushed, merged or deployed.

| Stage | State | Result |
| --- | --- | --- |
| Permission, sync, branch | Done | The Pula guard was updated and installed by the user. It was not changed or bypassed here |
| P0 check | Done | 17 of 17 security tests failed on the old code |
| P0 fixes, Worker, Go, healthApp | Done | All pass. See H5-SECURITY-REPORT |
| H5 API and pages | Done | 8 pages, 17 API routes and 2 Google sign-in routes |
| BLE chain | Done with synthetic packets | healthApp code to H5 API. A real device is pending |
| Automated tests and regression | Done | See H5-TEST-REPORT |
| Local acceptance and screenshots | Done | 16 screenshots, browser emulation |
| Second security review | Done | 12 findings, 11 fixed, 1 needs a decision (unverified Gmail addresses) |
| Thesis | Done | New Word and PDF copy, 106 pages, Figures A17 to A26. 9 pages need a person. Reports are in the thesis folder |

## Commits

| Commit | Content |
| --- | --- |
| 7bde270 | Security fixes in Worker, Go server and healthApp |
| 9da74cc | H5 API and pages |
| 40e944e | Browser tests, BLE chain test, fixes from testing |

Later commits on the branch: `git log --oneline 88108d8..`

## For a person to do

- [ ] Change the passwords of the demo accounts on the live site
- [ ] Decide how new accounts prove their Gmail address (H5-SECURITY-REPORT, remaining risk 1)
- [ ] Decide on preview builds before the first push (see H5-DEPLOYMENT)
- [ ] Confirm the blood pressure monitor model on the nameplate. The code says YE680B, live records say BP-YE690AR
- [ ] Test with the real monitor and heart rate strap
- [ ] Test on a real Android phone and a real iPhone
- [ ] Add the Google redirect address, then test Google sign-in
- [ ] Release the new healthApp before the server
