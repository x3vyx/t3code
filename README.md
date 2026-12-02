# T3 Code with minimize to tray

Personal fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code). It adds one thing: on Windows, closing the window keeps the app running in the system tray.

This branch only holds the automation. The code is on [`feat/minimize-to-tray`](https://github.com/x3vyx/t3code/tree/feat/minimize-to-tray), as a few commits on top of upstream `main`.

Every half hour, `fork-nightly-poll.yml` looks for a new upstream nightly. GitHub runs this repo's schedules 8 to 13 hours late, so the poll does not rely on them: its last job waits 30 minutes in the `poll-delay` environment (a wait timer, which uses no runner) and then starts the workflow again. The schedule is only there to restart that chain if it breaks; a run that finds another one already waiting stops. A build that failed is not retried until upstream ships a newer nightly or `feat/minimize-to-tray` changes. To stop the chain, cancel the waiting run and disable the workflow.

When there is a new nightly, the poll starts `fork-nightly.yml`, which applies those commits, builds the Windows installer, runs the tray test against the packaged app, and publishes a prerelease. The installed app picks it up through its normal updater.

## What the branch carries

The workflow cherry-picks every commit the branch has ahead of upstream `main`, oldest first. The first one is the tray and must apply, or the run fails. A later one that conflicts is left out: the build is still published, with "(partial)" in the release title and the missing commit named in the notes. Until 2026-11-19 everything was one commit, and a conflict in the usage screens cost the whole build three days in a row.

Keep one commit per feature, tray first, and amend changes into the commit they belong to. A commit must build without the ones after it.

- **Tray** (commit 1). Shaped as insertions so it rarely conflicts: the logic lives in fork-only files (`CloseToTray.ts`, `DesktopTray.ts`, `CloseToTraySettingsRow.tsx`), and upstream files get one-line hooks. Keep new tray code in those files.
- **Bootstrap timeout** (commit 2). `apps/server/src/bootstrap.ts` waits 30 s instead of 1 s for the desktop bootstrap envelope. With 1 s, a slow cold start made the server drop the envelope and come up in web mode, and the desktop then failed with "Failed to create the local desktop bearer session". Reported upstream in [#17367](https://github.com/pingdotgg/t3code/issues/17367#issuecomment-6850165045). Drop this commit once upstream ships its own fix; until then it is left out by itself when it stops applying.
- **Start in the tray** (commit 3). A "Start with Windows" setting (Settings → General, off by default). When on, the app registers itself to launch at Windows sign-in with `--start-in-tray`, and that launch keeps the window hidden until it is opened from the tray or the shortcut. It only runs after someone signs in; a machine that reboots to the lock screen needs Windows auto sign-in. The logic is in the fork-only `StartInTray.ts` and `StartInTraySettingsRow.tsx`; the hooks are one line each in `DesktopWindow.ts` (first reveal) and `ipc/methods/clientSettings.ts` (registering the sign-in entry when settings are saved).
- **Scoop update notices** (commit 4). Upstream treats a provider CLI installed with Scoop as a manual install with no version to compare, so it never announces a new Claude Code or Codex. The fork-only `packages/provider-core/src/server/scoopMaintenance.ts` recognizes the Scoop shim or app folder, reads the version from the manifest in Scoop's own bucket on GitHub (`main`, `extras`, `versions`), and updates with one click by running `scoop update <app>` through PowerShell. Scoop skips an app that is running, and sessions keep the CLI running, so the command turns on Scoop's `ignore_running_processes` for the update and puts it back after; the old version's folder stays, live sessions carry on and new ones get the update. The hook is one call in `resolvePackageManagedProviderMaintenance` in `maintenanceResolver.ts`, before the mise check.

The "usage limits as used" setting was dropped on 2026-12-01: it conflicted with upstream almost daily. It is requested upstream in [discussion 32499](https://github.com/pingdotgg/t3code/discussions/32499).

If the bearer-session error shows up on a build without the fix, quit from the tray icon and reopen. Closing the window only hides it and keeps the broken backend.

## When the nightly fails or comes out partial

The usual cause is a cherry-pick conflict because upstream touched a line next to one of the hooks. A run that fails in a later step is a change in upstream's build instead: read the failed step first. A failed run means the tray commit conflicted (`gh run view <id> -R x3vyx/t3code --log-failed`); a "(partial)" release names the commit that was left out. Either way, in a checkout of `feat/minimize-to-tray`:

```sh
git fetch upstream --tags
git rebase upstream/main            # resolve keeping upstream's side plus the fork's hook
pnpm install                        # upstream's lockfile moves; stale node_modules fails typecheck
vp run check:changed
git push --force-with-lease=feat/minimize-to-tray:<old-sha> origin feat/minimize-to-tray
gh workflow run "Fork nightly" -R x3vyx/t3code --ref fork-automation
```

The workflow skips a nightly tag that already has a release here. To replace a partial release, delete it first. To try a build without publishing, run with `-f force=true -f publish=false`.

## State on 2026-12-01

- The branch holds four commits, tray, bootstrap timeout, start in the tray and Scoop update notices, rebased on `v0.1.14-nightly.20261201.5564`.
- No release came out from 2026-11-23 to 2026-11-26. The native Windows build passed the file-count guard the workflow had raised to 100 (now 150), and upstream fused off Node inspector flags in packaged builds (#43039), which Playwright needs to drive the app. The packaged-app test now runs on a copy of the app with that one fuse turned back on (`enable-inspect-fuse.cjs`); the published installer keeps it off.
- `vp run check:changed` fails locally on Windows in `DesktopWindow.test.ts` (two upstream cases compare a POSIX preload path). It is unrelated to the fork.
- Open: drop the bootstrap timeout change when upstream fixes #17367.
- Open: the run's checkout cleanup logs a `git` exit code 128 annotation. It does not fail the run and was not investigated.
