# Pull request text

**Title:** Patient and caregiver web client (/h5/) with security fixes

Adds a separate phone web client for patients and caregivers and closes weaknesses in device registration, device transfer, sign-in and sessions.

**Before merging**

- Merging to `main` deploys to production. New tables and columns are created by the first request. Back up D1 first.
- Release the new healthApp before the server. See `docs/h5/H5-DEPLOYMENT.md`.
- Change the passwords of the demo accounts on the live site.
- Add the second Google redirect address and test Google sign-in for real (`docs/release/GOOGLE-OAUTH-SETUP.md`).
- Count the readings: the upgrade writes about 2 rows for each (`docs/release/DATABASE-UPGRADE.md`).
- Create a signing key for healthApp. Today each build has another debug key (`docs/release/DEPLOYMENT-REVIEW.md`).

**What changed**

- Worker and Go server: proof for device tokens and ownership, tokens can be ended, guess limits, sign-out on the server.
- New accounts need Google sign-in. ID tokens are checked with Google's keys, accounts are found by `sub`, with state, nonce and PKCE. Existing accounts and passwords stay.
- Worker: `/h5/` pages and `/api/v1/h5`. The Go server does not have them.
- Dashboard: reads far fewer database rows, so one open page no longer uses up the daily D1 limit.
- healthApp: renews its token, keeps unsent readings with the person measured.
- Health status: one versioned rule set, judged by the server, for the console, H5 and healthApp. More readings are marked than before, for example a pulse from 50 to 59 and blood pressure from 135/85. Ring temperature is skin temperature and is not rated. The limits are **not yet validated by a doctor** (`docs/health-rules.md`). Exports and hashes stay the same.
- Time: H5 and the console use Philippine time. A device clock that runs ahead is marked, and the receipt time is used for order and age. Both times are kept.
- Doses: whole minutes, at most a day ahead, so a repeated request is one dose. Other medicines and other times stay separate.
- SUS questionnaire: the ten standard English items with five labeled choices.

**Tests**

Worker 135, Go 92, healthApp 153, browser 41 (Chrome and WebKit phone emulation). Not tested: real phones, a real Bluetooth device, Google sign-in on the live address.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
