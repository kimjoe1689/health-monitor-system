# Deployment review

Read on 2026-12-30. Nothing was merged, deployed or changed in the repository settings.

**MERGE_TRIGGERS_PRODUCTION_DEPLOYMENT: yes.**

## What a push to `main` does

| Question | Answer |
| --- | --- |
| Does it deploy the Worker? | **Yes.** Cloudflare Workers Builds ("health") builds and deploys each commit on `main`. This is set in Cloudflare, not in `.github/workflows` |
| Does it wait for CI? | **No.** CI and the deployment start together. A failing test does not stop the deployment |
| Does it migrate the database? | **Yes**, by the first request. See [DATABASE-UPGRADE.md](DATABASE-UPGRADE.md) |
| Does it build healthApp? | **Yes, when `app/` changed.** `android-apk.yml` builds the 64-bit package and commits it to `main`, which deploys a second time |
| Does it release healthApp? | It replaces the file on the download page. A GitHub release needs a tag `v*` |
| Is there a test site? | No. A Cloudflare preview would use the live database |
| Is there an approval step? | No |
| Way back | An earlier version in Cloudflare, or a revert. Rehearsed for the database, not in Cloudflare |

## Problems

| # | Problem | State |
| --- | --- | --- |
| 1 | **healthApp packages are signed with a different debug key in each build.** Three packages in the history have three certificates. Android refuses to install one over the other. People must remove the app first, and readings that were not sent yet are lost | The build now takes a fixed key when the four secrets exist. The owner must create the key. The first package with it still needs one removal |
| 2 | `main` is not protected | Recommendation below |
| 3 | The deployment does not wait for CI | With protection, only a tested pull request reaches `main` |
| 4 | `android-apk.yml` pushes to `main`. Protection for everybody would block it | See below |
| 5 | One database for everything | Make a second D1 database and a second Worker before previews are switched on |

### Signing key

For the owner, on a private computer. Keep the file and the passwords in two safe places. If they are lost, nobody can update the app again.

```
keytool -genkeypair -v -keystore healthapp.jks -alias healthapp -keyalg RSA -keysize 4096 -validity 10000
```

Then add the repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Without them the build works as before.

## Recommended protection for `main`

For a public repository with one person. Branch protection works for public repositories on the free plan. **Not applied.** Settings → Rules → Rulesets → New branch ruleset, target `main`:

| Setting | Value | Why |
| --- | --- | --- |
| Require a pull request | On, **0 approvals** | Nobody else can approve. One approval would lock the owner out |
| Require status checks | `Go server`, `Flutter app`, `Android package`, `Cloudflare Worker`, `Browser tests (android-chrome)`, `Browser tests (ios-webkit)` | The six CI jobs |
| Branch must be up to date | On | Tests what will be deployed |
| Block force pushes | On | |
| Restrict deletions | On | |
| Require signed commits, linear history, code owners | Off | No use for one person here |
| Bypass list | Repository administrator, "for pull requests only" if offered | A way in for an emergency |

`android-apk.yml` commits straight to `main`, so it would fail under these rules. Better: publish the package as a GitHub release (`android-release.yml` does this for a tag) and let the download page link to it. Change this before the ruleset is switched on. If it cannot be changed first, leave out "Require a pull request" and keep the other rules; status checks then still block that push, so the job must be stopped or changed in any case.

## Order for the release

1. Google address, signing key, backup, demo passwords changed (all by the owner).
2. Optional: tag the feature branch `v0.4.0-rc1`. This builds a test release without touching the live site. The new healthApp works with the old server for password sign-in and uploads. Google sign-in in it needs the new server.
3. CI green, pull request up to date.
4. Merge, at a time without measurements. Then the checks in `docs/h5/H5-DEPLOYMENT.md`.
5. Tell users of the older app: existing accounts go on, new accounts need the new app.

Source: [GitHub, protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches), read on 2026-12-30.
