# Microsoft Store edition

The Windows app also ships as an MSIX package for the Microsoft Store. The Store
signs that package when a submission is accepted, so people who install
Requigami from the Store see neither SmartScreen nor « Unknown publisher ». The
`.exe` on the GitHub release stays as it is: unsigned, for people who prefer an
installer (see [desktop platform support](desktop-platform-support.md)).

The Store edition is the same app built from the same tag. What changes is how
Windows runs it, described below.

## Identity

Reserved in Partner Center on 2026-11-30. These values are public: every
package carries them, and the Store refuses a package whose identity differs.

| Field | Value |
|---|---|
| Store ID | `9MWXSCJH1WT7` |
| Package/Identity/Name | `RonaelD.Reqraft` |
| Package/Identity/Publisher | `CN=447B3A52-E39D-4ABD-93DA-71335929B75C` |
| Package/Properties/PublisherDisplayName | `Ronael D` |
| Package family name | `RonaelD.Reqraft_19sd83dw87j9a` |
| Store page | <https://apps.microsoft.com/detail/9MWXSCJH1WT7> |

The reservation lapses if no submission is made within three months, that is
before the end of February 2027.

The product was reserved as Reqraft, its name up to version 0.6.5, and its
identity keeps that word. The package now displays `Requigami`: reserve that name
too, for the same product, in Partner Center before the first submission. The
Store refuses a package whose display name is not one of the product's own.

## How the package is built

`electron-builder.yml` declares an `appx` target next to `nsis`. The Desktop
installers workflow builds both on its Windows runner, on a release tag or on
demand, never on an ordinary push. The package goes to a separate artifact,
`requigami-microsoft-store-x64`, kept 30 days and never attached to the GitHub
release: until the Store signs it, Windows would refuse to install it.

The tile images in `build/appx/` come from `build/icon.png`. Regenerate them
with `scripts/appx-assets.sh` (ImageMagick) whenever the icon changes. That
folder holds only images, because electron-builder packs every file in it.

## What differs in the Store edition

**Updates.** The Store installs them. The app recognises its package
(`process.windowsStore`) and never asks GitHub for a newer version: the Store
can lag a release by the length of certification, and the GitHub installer
would put a second copy next to the Store one. Settings › Updates says the
Store handles updates and opens the Store page.

**Opening at login.** A package cannot add itself to the startup entries.
It declares a startup task instead (`appx.addAutoLaunchExtension`), enabled by
default, which Windows manages in Settings › Apps › Startup. Settings ›
Settings leads there rather than offering a choice that would do nothing.

**Settings.** Windows keeps the files a packaged app creates under `%APPDATA%`
in a folder of the package. The Store edition therefore has its own settings:
whatever it writes to `%APPDATA%\rp` stays separate from the `rp` command-line
tool's settings, and is removed when the app is uninstalled.

Sharing them would take the `unvirtualizedResources` restricted capability.
Microsoft reserves it for certain games and for apps packaged with an external
location, and reviews every declaration, so the package does not declare it.
If people who use both the Store app and `rp` need one configuration, move the
Windows configuration folder out of `%APPDATA%`, with a migration, rather than
asking for that capability.

## Submitting a version

1. Let the release tag run the Desktop installers workflow, or run it on that
   tag (`gh workflow run desktop.yml --ref main -f tag=vX.Y.Z`), then download
   the `requigami-microsoft-store-x64` artifact of that run.
2. In Partner Center, open Requigami and start a submission (an update after the
   first one).
3. Packages: upload the `.appx`. The version is the release's, with a fourth
   number of 0, which the Store requires.
4. Pricing and availability: free. Until the
   [Windows checklist](desktop-windows-manual-checklist.md) passes on the Store
   build, choose a private audience (the Microsoft accounts that test it), then
   switch to public.
5. Properties: category, and a privacy policy URL. One is required, because the
   app sends the selected text to the AI provider the user configures.
6. Age ratings: answer the questionnaire.
7. Store listings: one for English and one for French, the two languages the
   package declares, with at least one screenshot of the app on Windows.
8. Submission options: certification notes. A rewrite needs the user's own
   provider key, so say how testers can try it (a test key with a spending
   limit, or what to check without one).

Certification usually takes a few days. Once the app is public, point the
site's Windows download at the Store page and keep the `.exe` as the second
option, with the steps from the release notes.
