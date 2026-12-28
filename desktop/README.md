# Troop desktop app (trial)

A thin shell around the existing server. It opens Troop in its own window, keeps a tray icon, and starts `launcher.mjs` hidden. Data, settings and in-app updates stay as they are. It ships beside `start.sh` and `start.cmd` until the checklist below has passed on both systems.

## Install

1. Download `troop-linux-x64` or `troop-win-x64.exe`, and its `.sha256`, from the [latest release](https://github.com/yotamgabay/muster/releases/latest) into the `muster` folder. For a new install, unpack the archive first.
2. Check the file: `sha256sum -c troop-linux-x64.sha256` on Linux, or `certutil -hashfile troop-win-x64.exe SHA256` on Windows, and compare with the `.sha256` file.
3. Linux: `chmod +x troop-linux-x64`, and install `libwebkit2gtk-4.1-0` and `libayatana-appindicator3-1`.
   Windows: needs WebView2. Windows 11 has it.
4. Start the program. `--hidden` starts it in the tray; `--quit` quits a copy that is already running.

If Troop already runs from `start.cmd` or `start.sh`, the program attaches to it, and Quit leaves that server running.

## Trial checklist (per system)

- [ ] Record 1 minute and read the transcript.
- [ ] Talk to Shlomi.
- [ ] Close the window mid-recording for 5 minutes: no gap in the audio.
- [ ] Copy, and Download .md.
- [ ] Open an external link: it opens in the browser.
- [ ] Google sign-in: finishes in the browser.
- [ ] In-app update: the program comes back up on the new version.
- [ ] Quit from the tray: no `node` process is left.

## Memory

Not measured yet.

| Setup | Memory |
| --- | --- |
| Browser: the Troop tab, minus the same browser without it, plus the server | Not measured yet |
| Desktop app: the program and its child processes | Not measured yet |

Browser row: run `node desktop/measure.mjs <pid>` on the browser's main process, once with the Troop tab open and once without it, and on the `launcher.mjs` node process. The difference between the two browser readings, plus the server, is the browser setup.

Desktop row: run `node desktop/measure.mjs <pid>` on the desktop program. Measure it only when the program started the server itself: a server it attached to is not in its process tree.

Find the pids: on Linux, `pgrep -x troop-linux-x64` finds the desktop program. On Windows, `Get-Process troop-win-x64` does. On Windows, expect little saving: WebView2 is Chromium, like the browser.

## Build

The Rust shell is not compiled by `npm run check`. CI builds it in the `desktop` job of `.github/workflows/release.yml`, after the release is published, and never blocks the release. Icons are generated there from `src/app/icon.svg`, so they are not committed.
