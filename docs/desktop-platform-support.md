# Desktop platform support

What the desktop app is actually supported on — not what it compiles for.

A build that succeeds proves the bundler ran. It does not prove the app opens,
captures a selection, or reinjects text. Those are different claims, and this
file keeps them apart: **buildable** is not **validated**.

All three platforms are published, but only the validated one is published
without a warning. The others carry `-experimental` in their file name and a
table in the release notes saying what they are worth.

| Platform | Build | Manual validation | Distribution |
|---|---|---|---|
| macOS arm64 | yes | yes | GitHub Release (`.dmg`, `.zip`) |
| Windows x64 | yes | **in progress** | GitHub Release, marked `-experimental`; Microsoft Store being prepared ([windows-store.md](windows-store.md)) |
| Linux x64 | yes | **no** | GitHub Release, marked `-experimental` |

## Why Windows and Linux say `-experimental`

They build, and they are published so they can be tried. Windows now has a
dedicated selection adapter: it records the foreground window through Win32,
reads the selection through UI Automation when the application exposes it,
otherwise sends `Ctrl+C` once the shortcut's keys are released, and brings back
that exact window before pasting with `Ctrl+V`. A terminal gets `Ctrl+Insert`
and `Shift+Insert` instead: `Ctrl+C` would stop the running command. A hidden
PowerShell does this work. It starts and stops with Requigami, because starting it
for each step took seconds. The complete installed product path has not yet been
validated on a clean machine.

Linux has not been run and still has no injection adapter. On macOS, capture
first reads the selection through the Accessibility API and only falls back to
`⌘C` when the application does not expose it; reinjection goes through
`osascript`. Both need the Accessibility and Automation permissions.

On every platform, when nothing could be captured but the clipboard holds text,
the capsule offers that text instead of an empty field. Nothing is sent before
the user asks for the rewrite, and the result is pasted back into the
application the shortcut was pressed in.

Shipping them silently alongside the macOS build would imply parity that does
not exist, so the marker is carried in two places that survive separately:

- **the file name** — `Requigami-0.7.0-win-x64-experimental.exe` still says it
  once the download is sitting in a folder, long after the page is closed;
- **the release notes** — a table stating what each platform is worth, added
  automatically by `.github/workflows/desktop.yml`.

Neither is signed either, so SmartScreen will object on Windows.

## Promoting a platform

1. Download the installer from the release, or from the workflow run.
2. Run it on the target OS: install, launch, trigger the capsule, run a
   generation, accept a result. On macOS, work through
   [`desktop-macos-manual-checklist.md`](desktop-macos-manual-checklist.md);
   on Windows, use
   [`desktop-windows-manual-checklist.md`](desktop-windows-manual-checklist.md).
3. Update the row above with what you found.
4. Drop the `-experimental` suffix from that platform's `artifactName` in
   `electron-builder.yml`, and remove its row from the note in
   `.github/workflows/desktop.yml`.

Step 4 is two edits. The gate is step 2, and it is deliberate.

## Architectures

macOS ships **arm64** only, because that is what has been run. `x64` and
`universal` are one line in `electron-builder.yml` when either is validated;
nothing else in the pipeline assumes a single architecture.

Windows and Linux are **x64**. No 32-bit target: no known machine needs one.
The Linux artefact is named `x86_64` rather than `x64` — that is the name the
AppImage ecosystem uses, and renaming it would only surprise the people who
download it.

Linux ships **AppImage** only. `deb`, `rpm`, `snap` and `flatpak` will be added
if a real request appears, not in anticipation of one.

## Code signing

### macOS

`pnpm release` signs the macOS files on the Mac it runs on, and has Apple
notarise them: the private key stays in that Mac's keychain, and GitHub never
holds it. It needs, once per Mac:

- a **Developer ID Application** certificate in the keychain;
- a notarytool profile, which `xcrun notarytool store-credentials` keeps in the
  same keychain.

Two variables name them. Neither is a secret:

| Variable | Value |
|---|---|
| `REQUIGAMI_MAC_IDENTITY` | the certificate, as the keychain names it: `Developer ID Application: <holder> (<team>)` |
| `APPLE_KEYCHAIN_PROFILE` | the notarytool profile |

The command asks for them before it pushes anything. Once CI has passed, it
builds the files, has Apple notarise the application then the disk image, checks
that macOS opens both, and sends them with the release.
`electron-builder.signed.yml` holds what changes in a signed package;
`electron-builder.yml` holds the rest.

The name of the certificate's holder can be read in the signature of every copy,
as in any signed application.

The desktop workflow still builds macOS files, unsigned. It attaches them, with a
warning at the top of the release notes (`.github/desktop-unsigned-note.md`),
when the release has no signed ones: a prerelease, or `pnpm release --unsigned`.
macOS then refuses to open the app, and may call it damaged, until the quarantine
attribute is removed.

To rebuild the installers of a release that is already out, run the workflow
from `main` with that tag. Signed macOS files stay as they are, since it only
replaces the macOS files it sent itself:

```sh
gh workflow run desktop.yml --ref main -f tag=v0.6.5 -f attach_to_release=true
```

### Windows

The Microsoft Store edition is signed by the Store when a submission is
accepted; nothing in this repository signs it
([windows-store.md](windows-store.md)).

The `.exe` attached to the GitHub release stays unsigned, so SmartScreen stops
it with « Windows protected your PC » until the user chooses **More info**, then
**Run anyway**. The release notes give those steps. With Smart App Control on,
Windows blocks an unsigned installer outright and offers no such button.

Signing the `.exe` needs a code signing certificate in the publisher's name. A
new certificate still gets SmartScreen warnings until downloads build its
reputation, EV included, so it is not worth buying before Windows is promoted.
The workflow reads these secrets:

| Secret | Purpose |
|---|---|
| `WIN_CSC_LINK` | base64 of the code signing certificate |
| `WIN_CSC_KEY_PASSWORD` | password for it |

They expect a `.pfx` file, which certificate authorities no longer issue: the
key now stays on a hardware token or in the authority's cloud. Signing the
`.exe` will mean calling that authority's signing tool from the workflow
instead.

## Auto-update

Every copy asks GitHub for the latest version when it starts, and when someone
presses « Check now » in Settings › Updates. Nothing downloads until they say so.

**On macOS, a signed copy installs its updates.** « Update » downloads the new
version, macOS checks that the same developer signed it, and it takes its place
at the next restart or when the user quits. The Accessibility and Automation
permissions stay: macOS gives them to a signature, not to a file. When macOS
restarts the former version instead, the page says so and offers the download.

**Every other copy opens the download page**: macOS refuses to replace an
unsigned application. So does a signed copy that macOS cannot replace, opened
from its disk image for instance.

A signed release carries two files for this, besides the `.dmg` people download:

- `latest-mac.yml`, the feed: the version, the archive's name, its digest and the
  oldest macOS that opens it;
- the `.zip` it names.

Only a signed package knows the address of the feed (`app-update.yml`, written
from `electron-builder.signed.yml`), and that file is what tells an installed
copy that it can update itself. The address always leads to the latest release:
publishing one without these two files sends everyone back to the download page,
which is why `pnpm release` wants them.

macOS puts a version in place without asking whether it can open it. So
`pnpm release` writes in the feed the system the application needs, and an older
Mac keeps the version it has, with the download page in place of « Update ».
electron-builder leaves this out, and Electron 44 is where it starts to matter:
it needs macOS 13, while Electron 43 still opens on macOS 12.

Three choices worth knowing:

- The whole archive is downloaded each time. Fetching only what changed asks for
  several ranges in one request, and GitHub answers 501.
- electron-updater tells each installation apart with a random number.
  Requigami sends `none` instead.
- Electron can refuse a version older than the installed one
  (`ElectronSquirrelPreventDowngrades`). Up to Electron 43 the comparison is
  inverted and refuses every version, so the key is left out. Without it, whoever
  controls the releases could present an older signed version as a new one, but
  never an application someone else signed. Add the key with Electron 44.

Before changing any of this, try it between two signed copies: an update that
fails leaves people on a version that cannot be repaired from afar.
