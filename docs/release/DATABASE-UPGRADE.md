# Database upgrade: 0013, 0014, 0015

**Not run on the live database.** Rehearsed on local D1 with made-up data on 2026-12-30.

## What changes

| Migration | Adds |
| --- | --- |
| 0013 | Tables `login_attempts`, `access_audit`; indexes on audit and device tokens |
| 0014 | Table `medication_reminders`; indexes for reminders, device owners and two for H5 readings |
| 0015 | Tables `google_identities`, `google_tickets` |

No table, column or row is changed or removed. Every statement has `IF NOT EXISTS`.

**The Worker applies them itself on the first request after a deployment.** There is no separate step and no question.

## Rehearsal

`cd worker && node scripts/rehearse-upgrade.mjs` uses local D1 only, makes 20,000 readings, 60 accounts and 40 devices, and compares every row by hash.

| Check | Result |
| --- | --- |
| Existing tables and rows after the upgrade | Unchanged |
| Everything a second time | Same schema, same rows, 0 rows written, 121 read |
| Backup file, restored into an empty database | Same schema and same rows |
| Code of `main` (88108d8) on the new schema | Its 51 tests pass, so the old version can be put back |
| New code on an empty database | 3 tests pass |

## Daily limits

| | Free plan, each day | Upgrade, measured |
| --- | --- | --- |
| Rows read | 5,000,000 | about 4 for each reading |
| Rows written | 100,000 | about 2 for each reading |

20,000 readings needed 81,130 reads and 40,101 writes. **With more than about 45,000 readings the write limit of the free plan would be reached.** The two reading indexes would then be missing until a later start, the pages would read more rows, and uploads would stop until 00:00 UTC. First count the readings (one read for each):

```
npx wrangler d1 execute bylwapp --remote --command "SELECT COUNT(1) FROM events"
```

The live site reached the read limit on 2026-12-29. The cause was the dashboard, which this branch fixes. Until then close dashboards that nobody uses, or use the paid plan for the month of the defense.

## Before: backup

For the owner, soon after 00:00 UTC. The file holds patient data: keep it encrypted and out of the repository.

```
npx wrangler d1 export bylwapp --remote --output backup-before-pr6.sql
npx wrangler d1 time-travel info bylwapp
```

Write down the bookmark. D1 keeps 7 days on the free plan and 30 on the paid plan.

Then check the file: restore it into a local database and count.

```
npx wrangler d1 execute bylwapp --local --file backup-before-pr6.sql
npx wrangler d1 execute bylwapp --local --command "SELECT COUNT(1) FROM events"
```

## Back

1. **Code only (normal case).** In Cloudflare choose the version before. The new tables stay and are ignored. Accounts made with Google still sign in, because the old code looks up the address. This also brings the old security problems back, so fix and deploy again soon.
2. **Data damaged.** `npx wrangler d1 time-travel restore bylwapp --bookmark=<bookmark>`. It overwrites the live database, and everything stored since is lost. Export the current state first.

## Order

1. Count, backup, check the backup.
2. Test the restore.
3. Merge (this deploys). Open `/health`, sign in, upload one test reading.
4. Look for `ensureSchema statement failed` in the Worker log.

Sources, read on 2026-12-30: [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).
