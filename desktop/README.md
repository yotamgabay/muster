# Troop desktop app

A thin shell around the existing server, shipped as one download. It carries the release archive, sets it up in a per-user folder, opens Troop in its own window with a tray icon, and starts `launcher.mjs` hidden. In-app updates update the server as before; the shell itself is updated by installing a newer download.

## Install

1. Download `Troop-win-x64-setup.exe` or `Troop-linux-x64.AppImage`, and its `.sha256`, from the [latest release](https://github.com/yotamgabay/muster/releases/latest).
2. Check the file: `sha256sum -c Troop-linux-x64.AppImage.sha256` on Linux, or `certutil -hashfile Troop-win-x64-setup.exe SHA256` on Windows, and compare with the `.sha256` file.
3. Windows: run the installer (for your user only). It is not code signed: **More info > Run anyway**.   Linux: `chmod +x Troop-linux-x64.AppImage` and start it. An AppImage needs FUSE 2 (`libfuse2`).
4. `--hidden` starts it in the tray; `--quit` quits a copy that is already running.

If Troop already runs from `start.cmd` or `start.sh`, the app attaches to it, and Quit leaves that server running.

## Where the data is

- Windows: `%LOCALAPPDATA%\TroopData\muster\data`
- Linux: `~/.local/share/TroopData/muster/data`

Uninstalling or deleting the app keeps it. `TROOP_ROOT` names another muster folder. An app put inside an existing `muster` folder uses that folder.

On the first start, the app offers to copy the data of an older folder install. It only reads the old folder. Data that was already there is kept as `data.before-copy`.

## Checklist (per system)

- [ ] Install on a clean user: the sample team opens.
- [ ] With an old folder install: its data is offered, copied, and the old folder is unchanged.
- [ ] Record 1 minute and read the transcript.
- [ ] Talk to Shlomi.
- [ ] Close the window mid-recording for 5 minutes: no gap in the audio.
- [ ] Copy, and Download .md.
- [ ] Open an external link: it opens in the browser.
- [ ] Google sign-in: finishes in the browser.
- [ ] GitHub through `gh` connects (Linux: from the AppImage).
- [ ] In-app update: the app comes back up on the new version.
- [ ] Quit from the tray: no `node` process is left.
- [ ] Install again, and uninstall, while Troop runs: no `node` process is left.
- [ ] Uninstall: the data folder is still there.

## Memory

Not measured yet.

| Setup | Memory |
| --- | --- |
| Browser: the Troop tab, minus the same browser without it, plus the server | Not measured yet |
| Desktop app: the program and its child processes | Not measured yet |

Browser row: run `node desktop/measure.mjs <pid>` on the browser's main process, once with the Troop tab open and once without it, and on the `launcher.mjs` node process. The difference between the two browser readings, plus the server, is the browser setup.

Desktop row: run `node desktop/measure.mjs <pid>` on the desktop program. Measure it only when the program started the server itself: a server it attached to is not in its process tree.

Find the pids: on Linux, `pgrep -x Troop` finds the desktop program. On Windows, `Get-Process Troop` does. On Windows, expect little saving: WebView2 is Chromium, like the browser.

## Build

The Rust shell is not compiled by `npm run check`. The `build` job of `.github/workflows/release.yml` builds the installer with `tauri.bundle.conf.json`, starts it once with `release/smoke.mjs`, and only then publishes; a failed installer blocks the release. Icons are generated there from `src/app/icon.svg`, and the archive is copied to `src-tauri/payload`, so neither is committed.
