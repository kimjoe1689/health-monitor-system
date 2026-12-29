# H5 deployment plan

Nothing in this branch has been deployed, merged or pushed. Each step below needs the owner's decision.

## Before you start

- **A push of the branch may start a Cloudflare preview build.** The preview would use the live D1 database, and the first request would add the new tables. Turn off preview builds for this branch, or give previews their own database, before the first push.
- A push to `main` deploys to the live site.

## Order

1. **Back up D1**: `npx wrangler d1 export bylwapp --remote --output backup.sql`. Keep the file private. It holds patient data.
2. **Release the new healthApp first.** It works with the old and the new server. An older healthApp keeps working with its token, but a new sign-in on it cannot bind the phone after step 4.
3. **Reset the passwords** of accounts that still use the published demo password. After step 4 those sign-ins are refused.
4. **Merge and deploy the Worker.** Migrations 0013 and 0014 only add tables and indexes. They run on the first request. Building the two reading indexes reads the event table once.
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

## Pull request text

**Title:** Secure device access and add the patient web client

**Text:**

> A device id alone no longer returns a token or moves a device. Sign-in is limited, sessions can be ended, and old readings keep their owner. Patients and caregivers get their own mobile page at /h5/ with readings, trends, history, medication, devices and caregivers. The dashboard and healthApp routes still work.
>
> The new healthApp must be released before this is deployed. See docs/h5/H5-DEPLOYMENT.md.
>
> Not tested: real Bluetooth devices, real iPhone, Google sign-in on the live address.
>
> 🤖 Generated with [Claude Code](https://claude.com/claude-code)
