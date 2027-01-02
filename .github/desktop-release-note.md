## Platform support

| Platform | Status |
|---|---|
| macOS arm64 (`.dmg`, `.zip`) | Tested by hand |
| Windows x64 (`-experimental.exe`) | Capture and reinjection implemented, not yet tested by hand |
| Linux x86_64 (`-experimental.AppImage`) | Builds, never run — expect breakage |

The experimental builds are published so they can be tried, not because they
are supported. On Windows, selection capture and reinjection are implemented
and their automatic tests pass, but nobody has used them yet in the installed
app, with a real keyboard. Linux has never been run and cannot paste a result
back yet. Neither is signed.

### Installing the Windows `.exe`

The installer is not signed, so Windows may stop it twice:

1. Your browser may say the file is not commonly downloaded. In Edge, open the
   `⋯` menu next to the download and choose **Keep**.
2. SmartScreen then shows « Windows protected your PC ». Choose **More info**,
   then **Run anyway**.

If Smart App Control is on, Windows blocks unsigned installers outright and
shows no such button.

See `docs/desktop-platform-support.md`.
