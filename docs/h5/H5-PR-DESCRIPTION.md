# Pull request text

**Title:** Patient and caregiver web client (/h5/) with security fixes

Adds a separate phone web client for patients and caregivers and closes weaknesses in device registration, device transfer, sign-in and sessions.

**Before merging**

- Merging to `main` deploys to production. New tables and columns are created by the first request. Back up D1 first.
- Release the new healthApp before the server. See `docs/h5/H5-DEPLOYMENT.md`.
- Change the passwords of the demo accounts on the live site.
- Decide how a new account proves its Gmail address (`docs/h5/H5-SECURITY-REPORT.md`, remaining risk 1).

**What changed**

- Worker and Go server: proof for device tokens and ownership, tokens can be ended, guess limits, sign-out on the server.
- Worker: `/h5/` pages and `/api/v1/h5`. The Go server does not have them.
- Dashboard: reads far fewer database rows, so one open page no longer uses up the daily D1 limit.
- healthApp: renews its token, keeps unsent readings with the person measured.

**Tests**

Worker 112, Go all packages, healthApp 141, browser 31 (Chrome and WebKit phone emulation). Not tested: real phones, a real Bluetooth device, Google sign-in on the live address.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
