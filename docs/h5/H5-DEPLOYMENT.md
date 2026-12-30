# H5 deployment plan

The branch is pushed as draft pull request 6. It is not merged or deployed. Each step below needs the owner's decision. Details: [Google sign-in](../release/GOOGLE-OAUTH-SETUP.md), [database](../release/DATABASE-UPGRADE.md), [deployment](../release/DEPLOYMENT-REVIEW.md).

## Before you start

- GitHub shows no Cloudflare preview build for this branch. Keep preview builds off, or give them their own database: a preview would use the live D1 database.
- The export and the first request read the database. Do them when the daily D1 read limit is not used up.
- A push to `main` deploys to the live site.

## Order

1. **Back up D1**: `npx wrangler d1 export bylwapp --remote --output backup.sql`. Keep the file private. It holds patient data.
2. **Release the new healthApp first.** It works with the old and the new server. An older healthApp keeps working with its token, but a new sign-in on it cannot bind the phone after step 4, and it cannot register new accounts. In the new healthApp, Google sign-in is off until step 4 is done.
3. **Reset the passwords** of accounts that still use the published demo password. After step 4 those sign-ins are refused.
4. **Merge and deploy the Worker.** Migrations 0013 to 0015 only add tables and indexes. They run on the first request. Building the two reading indexes reads the event table once.
5. **Add the Google redirect address** `https://health.zzjteacher.com/h5/google/callback` in Google Cloud Console.
6. **Check**: `/health`, `/h5/login`, one sign-in as patient, as caregiver and on the dashboard, one upload from healthApp.

## Environment checklist

| Setting | Live site |
| --- | --- |
| `BOOTSTRAP_ADMIN_USER`, `BOOTSTRAP_ADMIN_PASSWORD` | Existing Worker secrets. No change |
| `SEED_DEMO_ACCOUNTS`, `DEMO_ACCOUNT_PASSWORD` | Must not be set |
| Google client id and secret | In the dashboard settings. No change |
| `STALE_AFTER` | No change |

H5 needs no new secret.

## Go back

1. In Cloudflare, roll back to the previous Worker version. Or revert the merge commit and push.
2. Leave the new tables and indexes. The old code ignores them.
3. Tokens and sessions stay valid. Devices that were unbound stay unbound.
4. Restore the database only if data was damaged. A restore loses everything stored after the backup.

The upgrade and the way back were rehearsed on a local database with synthetic data on 2026-12-29: readings, sessions and uploads from the old and the new healthApp worked after both steps.

The pull request text is in H5-PR-DESCRIPTION.md.
