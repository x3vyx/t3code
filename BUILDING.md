# How X3 Studio is built

This branch only holds the automation. The code is on [`feat/minimize-to-tray`](https://github.com/x3vyx/x3studio/tree/feat/minimize-to-tray), as a few commits on top of the `main` branch of [T3 Code](https://github.com/pingdotgg/t3code), which this page calls upstream.

Every half hour, `fork-nightly-poll.yml` looks for a new upstream nightly. GitHub runs this repo's schedules 8 to 13 hours late, so the poll does not rely on them: its last job waits 30 minutes in the `poll-delay` environment (a wait timer, which uses no runner) and then starts the workflow again. The schedule is only there to restart that chain if it breaks; a run that finds another one already waiting stops. A build that failed is not retried until upstream ships a newer nightly or `feat/minimize-to-tray` changes. To stop the chain, cancel the waiting run and disable the workflow.

When there is a new nightly, the poll starts `fork-nightly.yml`, which applies those commits, builds the Windows installer, tests the packaged app, installs it on top of the last release, and publishes a prerelease. Then it deletes every older release, so only the newest is kept. The installed app picks it up through its normal updater.

## What the branch carries

The workflow cherry-picks every commit the branch has ahead of upstream `main`, oldest first. The first one is the tray and must apply, or the run fails. A later one that conflicts is left out: the build is still published, with "(partial)" in the release title and the missing commit named in the notes.

Keep one commit per feature, tray first, and amend changes into the commit they belong to. A commit must build without the ones after it. Keep new code in fork-only files and touch upstream's files with one-line hooks, so upstream's changes rarely conflict.

- **Tray** (commit 1): upstream has its own tray since 2026-12-25, as the Labs setting `keepRunningInTray`. This commit turns it on by default and keeps the switch in Settings → General (`CloseToTraySettingsRow.tsx`).
- **Bootstrap timeout** (commit 2): `apps/server/src/bootstrap.ts` waits 30 s instead of 1 s for the desktop bootstrap envelope. With 1 s, a slow cold start made the server come up in web mode, and the desktop failed with "Failed to create the local desktop bearer session". If that error shows up, quit from the tray icon and reopen. Reported upstream in [#17367](https://github.com/pingdotgg/t3code/issues/17367#issuecomment-6850165045); drop this commit once upstream ships its own fix.
- **Start in the tray** (commit 3): "Start with Windows" in Settings → General, off by default. The app registers itself to launch at Windows sign-in with `--start-in-tray`, and that launch stays hidden until the app is opened. `StartInTray.ts`, `StartInTraySettingsRow.tsx`.
- **Studio** (commit 4): Assets, Games, Canvas, and their agent tools. `apps/server/src/gameStudio/`, `packages/contracts/src/gameStudio.ts`, and the panels in `apps/web/src/components/studio/`.
- **Manual update checks** (commit 5): the sidebar keeps its "check for updates" button on nightly builds. One line in `SidebarUpdatePill.tsx`.
- **Scenes** (commit 6): the server side is in `apps/server/src/gameStudio/`, the client side in `apps/web/src/scene/`.
- **Brand** (commit 7): the name, the wordmark, and the icons. The name is swapped while the apps are built, by `scripts/lib/app-name.ts`, so upstream's source, translations, and tests stay as they are. The program file is still called `T3 Code (Nightly).exe` and the installer `T3-Code-….exe`, because pins, the sign-in entry, and updates point at them. T3 Tools, Inc.'s [trademark policy](https://github.com/pingdotgg/t3code/blob/main/TRADEMARK.md) asks forks for their own branding.
- **Tools** (commit 8): what is on this computer and what it is best for. `apps/server/src/gameStudio/tools/`.
- **Plan** (commit 9): everything a project takes, and how far it is. `apps/server/src/gameStudio/plan/`.
- **Pieces and drafts** (commit 10): each finished piece with its versions and its story, and what fills the disk. `apps/server/src/gameStudio/pieces/`, `apps/web/src/components/studio/pieces/`.

## Run it from source

Follow upstream's [development guide](https://github.com/x3vyx/x3studio/blob/feat/minimize-to-tray/docs/operations/00_development.md) in a checkout of `feat/minimize-to-tray`:

```sh
git clone -b feat/minimize-to-tray https://github.com/x3vyx/x3studio
cd x3studio
vp i
vp run dev            # in the browser
vp run dev:desktop    # as an app
```

## When the nightly fails or comes out partial

The usual cause is a cherry-pick conflict because upstream touched a line next to one of the hooks. A run that fails in a later step is a change in upstream's build instead: read the failed step first. A failed run means the tray commit conflicted (`gh run view <id> -R x3vyx/x3studio --log-failed`); a "(partial)" release names the commit that was left out. Either way, in a checkout of `feat/minimize-to-tray`:

```sh
git fetch upstream --tags
git rebase upstream/main            # resolve keeping upstream's side plus the fork's hook
pnpm install                        # upstream's lockfile moves; stale node_modules fails typecheck
vp run check:changed
git push --force-with-lease=feat/minimize-to-tray:<old-sha> origin feat/minimize-to-tray
gh workflow run "Fork nightly" -R x3vyx/x3studio --ref fork-automation
```

The workflow skips a nightly tag that already has a release here. To build it again with changed fork commits, run with `-f force=true`, which gives the release the next build number. To try a build without publishing, add `-f publish=false`.

## Good to know

- The native Windows build packs more files than upstream's own file-count guard allows, so the workflow raises the guard and leaves the server compile cache out of the count.
- Upstream fused off Node inspector flags in packaged builds (#43039), which Playwright needs to drive the app. The packaged-app test runs on a copy with that one fuse turned back on (`enable-inspect-fuse.cjs`); the published installer keeps it off.
- On Windows, `vp run check:changed` fails on a few of upstream's own tests that compare POSIX paths (`DesktopWindow.test.ts`, `DesktopUpdates.test.ts`). They are unrelated to the fork.
- The run's checkout cleanup logs a `git` exit code 128 annotation. It does not fail the run and was not investigated.
