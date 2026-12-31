# Changelog

## Unreleased

### Profiles

- New built-in profile, `expert`: a few words become the prompt a specialist
  would give an AI. "Create a coffee website" comes back as a request to
  research the field, ask you the questions that matter with a recommendation
  for each, get web design, SEO, security and the other foundations right, then
  build in steps you can try. Apps, games, APIs and scripts have their own
  foundations, a change to existing software gets what to read and the usual
  traps, and any other topic its own questions. What you did not say is asked,
  never decided. `auto` never picks this profile, and `--level minimal` or
  `complete` gives a shorter or a longer prompt.
- A local profile can do the same, with `"extends": "expert"` or as a copy of
  `expert`. The copy's file carries a new optional field, `purpose`, which
  earlier versions refuse.
- A local profile file that has the id of a built-in profile is ignored, as
  before, but the message now says what to do with it. If you already have a
  profile called `expert`, rename it to keep it.

### Rewriting

- A model that gets its list of changes or warnings wrong no longer costs the
  rewrite, and one that returns an empty rewrite gets a clear message. The raw
  JSON of its answer used to be pasted as the prompt.

### Quality checks

- A tool named in a sentence, such as "the existing npm scripts" or "test it
  with curl or Postman", is no longer reported as an invented command. Nor is
  `Node.js` as an invented file, or `Cart.tsx` when the request gives
  `src/components/Cart.tsx`. Commands between backticks are all still reported;
  in plain text, one with an unusual verb can now go unnoticed.
- Fewer good rewrites are sent to review. "HTML/CSS/JS" or "React/Next.js" is
  no longer taken for an invented path, "3,5 jours" for a loss of "3.5 jours",
  nor `pnpm test` for an invented command when the request says to run the tests
  with pnpm. A version that changes, 3.11 to 3.12, is still reported.
- Checking a rewrite no longer freezes the app on a long text. A 100 KB stack
  trace took several seconds, and a single link or token of more than 32,767
  characters made the rewrite fail once the answer had arrived.
- An answer cut by the output limit shows the text received so far, with the
  same warning. It used to show raw JSON.

### Desktop application

- A Reqraft window, besides the panel and the capsule: the panel's text,
  profile, level and result in an ordinary window, which you can resize and
  leave behind other windows. While it is open it is in the Dock and ⌘Tab on
  macOS, and in the taskbar on Windows, and it opens again at the size you
  left it. Open it from the menu-bar or tray menu, or with the panel's new
  "Open in a window" button, which takes the panel's text and result along.
- The built-in profiles are described in the language of the interface. They
  were described in French whatever it was.
- Settings › Profiles gives the path of a profile file it cannot use.
- Setup no longer ends on the Profiles tab with no word on how to use
  Reqraft. Its last step shows the shortcuts actually registered, offers to
  open Reqraft at login (checked), and can open the capsule to try it.
- Setup says where to get an API key, with a link to the provider's own key
  page, and that a key is billed by use, apart from a ChatGPT or Claude
  subscription. The OpenAI-compatible choice now says it also covers a model
  running on this computer, with no key. Its help texts are easier to read.
- Settings › Settings can open Reqraft at login on macOS and with the Windows
  installer, where it follows the Task Manager and goes away with the app. The
  Microsoft Store edition declares a startup task that Windows manages, and the
  row leads to it. Without this, shortcuts stopped answering after a restart
  until someone relaunched the app.
- The welcome tour shows the capture shortcut actually registered: on macOS
  it showed ⌘⌥R, while the default is ⌘⌃R.
- The menu-bar or tray menu recalls the capture shortcut.
- A failed rewrite no longer leaves only esc in the capsule. It offers to try
  again (⌘R, Ctrl+R elsewhere) and, when the fix is in Settings, ⏎ opens
  Providers or Diagnostics on that tab.
- Interrupting a rewrite keeps the text already received, marked as
  incomplete, so it can still be edited, copied or pasted back. It used to
  vanish, and ⏎ then reported a failed replacement.
- esc in the capsule's profile list closes the list only. It used to close the
  whole capsule and lose the result.
- The capsule's esc button answers clicks: it sat in the window's drag area,
  which swallowed them.
- On Windows, Reqraft asks which letters AltGr types on the installed keyboard
  layouts and skips those Ctrl+Alt shortcuts: Ctrl+Alt+N no longer swallows a
  Polish ń. The next free combination is used, and Settings shows it.
- Windows and Linux windows use their own keys and words: Ctrl+V rather than
  ⌘V, the notification area rather than the menu bar, and no drawn macOS
  title bar under the native one. Outside macOS, Settings and Diagnostics no
  longer list Accessibility and Automation, which only macOS asks for.
- A provider error in a desktop window points to Settings (Providers or
  Diagnostics) instead of suggesting `rp auth login` or `rp doctor`, which no
  window can run.
- When macOS refuses Accessibility or Automation, the capsule says what it
  blocked (copying the selection, or pasting the result back) and what to
  allow, and its button opens that pane of System Settings, replacing a path
  to retrace by hand. A refused paste keeps the capsule open on the copied
  result, so ⏎ tries again once the permission is granted. The French notice
  names « Événements système », as French macOS lists it.
- A replacement shows a small notice where the capsule was: “Replacing…”
  while the text is pasted, then “Replaced in Notes · ⌘Z to undo”. The capsule
  used to vanish with no sign until the text changed, which took a moment for
  a long text. The notice never takes the keyboard and lets clicks through. In
  a terminal, where nothing is replaced, it says “Pasted in Terminal”.
- A text that cannot be changed, such as a web page or a received message, is no
  longer taken for replaced: the capsule comes back, says so, and the result is
  copied. An application that does not say what is selected, as Chrome on macOS,
  cannot be checked this way.
- The direct replacement no longer pastes a result wherever you went while it
  was being written. Switch windows before the end, and the capsule keeps the
  result and says so; ⏎ then replaces the current selection.
- A capsule opened again while the previous replacement was finishing stays
  open. It was closed, or given the message of the previous one. A second press
  of the capture shortcut no longer starts a second, billed rewrite.
- A copy that does not go through, because another program holds the clipboard,
  is tried again, then reported. It was announced as done, and during a capture
  or a replacement the text copied earlier could take its place.
- The capture shortcut, pressed while the panel of the menu bar or the
  notification area is open, takes the selection of the application in front.
  The panel kept the keyboard, so the capsule rewrote the panel's last result
  as if it were that selection, and Enter would have pasted it there.
- Nothing of the previous capsule comes back in the next one. After the empty
  capsule, a selection could receive the answer of that earlier rewrite, or open
  under the list of profiles left open; and the empty capsule opened on the text
  of the last selection. Each opening now starts afresh, and stops the rewrite
  it takes the place of.
- What you type in the empty capsule is kept, with its profile and its level,
  until its rewrite is pasted or copied. It comes back after a selection, or
  after esc.
- The capture shortcut, pressed while the empty capsule has the keyboard, takes
  the selection behind it. It used to do nothing. With nothing selected, the
  text being written stays.
- With nothing selected, the capsule no longer offers a result Reqraft copied
  itself as if it were the text you had copied.
- On macOS, the capsule appears once it has drawn what it now holds. It could
  show its previous text for a moment first.
- Reqraft no longer uses the processor while it waits in the background. From
  launch until the capsule was first opened, its hidden window kept an animation
  running, for about a tenth of a processor core.
- On Windows, the capture shortcut pressed over a terminal no longer stops the
  command running there. Reqraft copied with Ctrl+C, which interrupts a command
  when nothing is selected. It now uses Ctrl+Insert and Shift+Insert in the
  classic console, Windows Terminal, Git Bash and PuTTY.
- On Windows, the capsule and the paste no longer wait for PowerShell to start. It
  started again for each step, which took one to two seconds before the capsule
  alone. Reqraft now keeps one open, which uses about 70 MB of memory and stops
  with the app.
- On Windows, when the window a text came from has been closed, the result is
  copied and the capsule says so. It could be pasted into another window of the
  same application.
- On Windows, the capsule opens with the keyboard even when Reqraft had to copy
  the selection itself, as in many browsers and chat applications. Windows could
  leave the keyboard in the application, where Enter replaced the selection.
- An emoji that an application draws as an image, as many chats do, stays in the
  text to rewrite. A selection read directly from the application could hold a
  blank character in its place. When the copy gives nothing, the text is kept
  without its image: the capsule used to find no selection at all.
- On Windows, Enter pressed while Alt still holds the comparison replaces the
  text. The paste reached the application as another shortcut.
- On Windows, a rewritten list or paragraph keeps its line breaks in every
  application. Some text fields pasted it as a single line, and a selection read
  directly from the application could be checked as a single line too.
- On Windows and Linux, the capsule and the panel are opaque, with a visible
  edge. Only macOS blurs what lies behind them: elsewhere, the text of the window
  below showed through.
- On Windows and Linux, pressing Alt in Settings no longer opens a menu of macOS
  commands, and Ctrl+W and Ctrl+M no longer act on the capsule.
- On Windows, the app and its Start menu shortcut now count as one application
  in the taskbar.
- The icon in the menu bar or the notification area is sharp on high-resolution
  screens. A single small image was stretched to fit.
- The Microsoft Store edition leaves updates to the Store: it never asks
  GitHub for a newer version, and Settings › Updates opens its Store page
  instead of offering the GitHub installer.
- A failed start-up no longer leaves Reqraft running with no menu-bar icon,
  which made every relaunch quit silently until it was stopped from Activity
  Monitor. The icon appears, and a second launch is answered, before the
  settings or the keychain are read. Any failure that remains is explained in
  a short message, then Reqraft quits.
- A settings file Reqraft cannot read, edited by hand or written by a newer
  `rp`, opens a dialog that names it. Start over renames it
  `config.invalid-<date>-<time>.json` in the same folder, never over another
  file, and opens the first-run setup; Show the file selects it in Finder or
  Explorer, then quits; Quit leaves it as it is.
- A placeholder key such as `your-api-key` in the environment no longer stops
  the app: that provider shows as not configured. `rp` still refuses it.
- Removing a saved key puts the provider's environment variable back in use, at
  once and after a restart. The app went on ignoring the variable for good, and
  showed the provider as not configured.
- A key saved with `rp auth login` shows as stored by the system, and Settings
  can remove it. It showed as read from an environment variable. A key entered
  in place of a saved one is used at once: the old one stayed until a restart.
- On Windows, a damaged key file no longer hides every key and blocks new ones.
  It is renamed `credentials.v1.invalid-<date>-<time>.json` in the same folder,
  and a key can be saved again right away.
- A global shortcut Electron cannot read, such as a hand-edited
  `desktopShortcuts` entry, is listed as unavailable in Settings and
  Diagnostics like a taken one, and the next combination is used, at start-up
  and when Settings changes a shortcut.
- When the macOS keychain does not answer within 10 seconds, for instance
  because it is locked and nobody answers its prompt, the app no longer waits
  for it: that provider shows as not configured.
- On macOS, the result goes back to the application it came from even when
  another one has the same name, as two Electron apps in development do. It
  went to the first of them. An application with a quotation mark in its name
  works too: the name no longer enters the script macOS runs.
- The installed app ignores the variables meant for development, one of which
  could make its windows load another page. Its windows stay on Reqraft's own
  pages, and the main process answers no other.
- The desktop app offers AI providers a post-quantum key exchange
  (X25519MLKEM768), as browsers do. Its requests used only a classical one,
  which a large enough quantum computer could break, even on traffic recorded
  today. A provider that does not support it is reached as before.

### Command line

- `rp init`'s connection check passes for a correct OpenAI setup. OpenAI refused
  the check's own request (HTTP 400), so every setup was reported as failed. It
  also passes when a model that thinks first had no room left to answer: the key
  and the model were accepted.
- `--max-output-tokens` goes above 8,192, and so does the same setting in the
  configuration file and the desktop app. A higher value was lowered to 8,192
  without a word.
- `rp` stops waiting for the macOS keychain after 10 seconds, when it is locked
  and nobody answers its prompt, and says to unlock it instead of hanging.
- On macOS, saving a key, with `rp auth login` or in the app, no longer puts it
  on another program's command line, where any account on the Mac could read it
  for a moment, nor in the error when saving fails. A key with a line break or
  another control character inside is refused, with the reason.
- On Windows, messages name the `reprompt` command instead of `rp`. Both are
  installed, but PowerShell has its own `rp`, which deletes registry values, and
  typing `rp init` there never reached Reqraft.
- `reprompt alias set` works in PowerShell. The alias led to PowerShell's own
  `rp`, and was written to a file that Windows PowerShell 5.1 does not read. Set
  an earlier alias again to repair it.
- Changing an alias refuses a shell file that is not saved as UTF-8, instead of
  garbling it.
- On Windows, `reprompt alias set` says how to let PowerShell run its profile.
  The default policy refuses every script, so each new window opened on an error
  about the file the command had just written.
- On Windows, the help of each sub-command starts with `reprompt`, the command to
  type there.
- On Windows, `reprompt init` gives the PowerShell commands that set a key, and a
  missing or refused key names the environment variable to fill. Both used to
  suggest `rp auth login`, which has nowhere to store a key on Windows and only
  said so after asking for it.

### Secret detection

- OpenAI project, service account and admin keys (`sk-proj-…`), fine-grained
  GitHub tokens (`github_pat_…`), temporary AWS access keys (`ASIA…`), Slack
  tokens, Stripe live keys, Google API keys and JSON Web Tokens are now
  detected before anything is sent.
- A value assigned to a name ending with a secret word, such as `DB_PASSWORD`,
  `JWT_SECRET`, `GITHUB_TOKEN`, `OPENAI_API_KEY` or `apiKey`, is now
  detected, in `NAME=value`, `export NAME=value` and `name: value` form; only
  a bare `PASSWORD=`, `TOKEN=`, `SECRET=` or `API_KEY=` used to be. Settings
  such as `max_tokens=1024` or `TOKEN_TTL=3600` are not secrets, nor is a
  value that only stands for one: a reference (`$OPENAI_API_KEY`,
  `process.env.API_KEY`), `None` or `null`, or a placeholder (`<your-key>`).
  After `:`, an unquoted value has to look like a secret, so a sentence such
  as "Password: see below" or "Password: incorrect." is not refused.
- Redaction (`--redact-secrets`, and the desktop's redact action) masks a
  private key's whole block instead of its BEGIN line only, and only the value
  of an assignment: `PASSWORD="correct horse battery"` becomes
  `PASSWORD="[REDACTED]"` instead of leaving `horse battery"` in the text.
- Checking a very long text, or one holding thousands of secrets, takes
  milliseconds instead of seconds.

### Providers

- The automatic output limit leaves enough room for text in Chinese, Japanese,
  Korean, Cyrillic or any other script. It counted four characters for one token,
  as in English, so a long text could come back cut.
- OpenAI models that always think (the GPT-5 family, the o series) get room for
  it in the automatic output limit, whatever their name. Only the models offered
  in the list did, so `gpt-5` or `o4-mini` could think until the limit and come
  back empty.
- Anthropic requests follow what each Claude model accepts. Reqraft no longer
  sends a temperature to the models that refuse one (Opus 4.7 and later, the
  Claude 5 family, Fable and Mythos), which answered HTTP 400. Models that
  think by default are told not to (Sonnet 5, Opus 5, Haiku 5.5, Sonnet 5.5),
  so a rewrite no longer comes back empty after spending its budget thinking;
  those that cannot stop (Opus 5.5, Fable, Mythos) think at the lowest effort,
  with room for it in the budget. An unknown Claude model gets neither a
  temperature nor a thinking setting, and the same room. `rp init`'s
  connection check follows the same rules.
- An account with no credit left is reported as such, in the terminal and the
  desktop app alike: OpenAI's exhausted quota (HTTP 429 `insufficient_quota`,
  also from OpenAI-compatible endpoints) used to read as a rate limit to wait
  out, and Anthropic's "credit balance is too low" (HTTP 400) as a request
  rejected for its model. The provider's answer is still never shown.
- An error the provider sends in the middle of its answer is reported for what
  it is: an overload, a rate limit, missing credit. The beginning of the answer
  used to come back as the result, or the error to read as a network problem.
- A connection lost while the answer arrives, or a Wi-Fi sign-in page in its
  place, now says the provider is unreachable and what to check. It used to end
  in "An unexpected error occurred", or to blame the output limit.
- `rp auth login mistral` and `deepseek` name the provider whose key is refused.
  They blamed "openai-compatible" and a variable that has nothing to do with it.
- An answer stopped by a content filter, a refusal, a full context window or a
  connection closed early shows the text received so far, marked as incomplete,
  like one cut by the output limit. It used to show raw JSON. When no text came
  at all, the message no longer blames the output limit.

### Reliability and distribution

- Dependencies with published security advisories were updated. Two of them,
  `cross-spawn` and `ws`, come with `rp`, which gives neither any outside input.
  `npm install -g @reqraft/cli` brings the corrected versions even without a new
  release; the others only build and test Reqraft.
- Releases publish the desktop installers again while no signing certificate
  is configured, as the 0.6.4 release did. The release notes open with a
  warning that the macOS installer is unsigned and how to open it; a partial
  signing configuration still stops the release. The workflow can also rebuild
  the installers of a release that is already out (`-f tag=v0.6.5`).
- The platform table in the release notes no longer says that selection
  capture and reinjection are macOS-only: Windows has both since 0.6.5, though
  its installer has not yet been tested by hand on a clean machine.
- `rp` finds Bun on the PATH and where Bun's own installer puts it
  (`$BUN_INSTALL/bin`, `~/.bun/bin`), not only in Homebrew and system folders.
  A Bun installed with its script no longer reads as missing, and Windows
  finds `bun.exe`. A relative PATH entry is never used.
- Releases also build the Windows app as an MSIX package for the Microsoft
  Store, which signs it at submission. The package is kept as a workflow
  artifact for Partner Center and never attached to the GitHub release
  (`docs/windows-store.md`).
- The release notes and the site say how to run the unsigned Windows `.exe`:
  keep the download, then More info and Run anyway in SmartScreen.
- The desktop app moves from Electron 43.4.0 to 43.8.13, which fixes the
  advisories published against 43.4.0 (GHSA-qmv3-fv6v-rmhq,
  GHSA-jr5w-w6x2-84p9 and others).

## 0.6.5 (2026-11-16)

### Desktop application

- The shortcut capture first reads the selection through the accessibility API
  (Accessibility on macOS, UI Automation on Windows), without touching the
  clipboard. It only simulates `⌘C` / `Ctrl+C` when the application does not
  expose the selection, as Chromium and Electron apps often do.
- That copy now waits for the shortcut's keys to be released: macOS used to
  receive `⌘⌃C`, which most apps ignore, and Windows `Ctrl+Alt+C`, which typed
  `©` over the selection in Word. It waits up to 600 ms for slow apps, and puts
  back the whole clipboard (text, HTML, rich text, image), not only its text.
- When nothing can be captured but the clipboard holds text, the capsule offers
  that text instead of an empty field. Nothing is sent before the rewrite is
  requested, and the result is pasted back into the source application.
- A failed replacement brings the capsule back with the result instead of
  leaving it hidden. Two quick presses run a single capture, and the shortcut
  is ignored while the capsule has the keyboard.
- Added a direct-replace global shortcut (`⌘⌃⇧R` on macOS, `Ctrl+Alt+Shift+R`
  elsewhere): it captures the selection, reformulates it and replaces it as
  soon as the result is ready, without pressing ⏎. A result flagged for review,
  or a session the user took over during generation, stays in the capsule.
- The capsule and the popover now stay open when they lose the focus. A
  preference restores the previous behaviour and applies immediately.
- Errors are shown as sentences in every desktop window, never as raw
  technical text such as `ProviderError: Provider error 401`.
- A detected secret no longer stops the capsule or the popover with the
  command line's advice: they explain it in their own words and offer to
  redact the secret and continue.
- The capsule's "lower the level" key goes one level down (`⇧⇥`) and is not
  offered at minimal; it used to rerun at a higher level.
- The desktop keeps only the latest result of each window in memory, and the
  question asked before removing an endpoint follows the window's language.
- Added native Windows selection capture and replacement through a dedicated
  PowerShell/.NET bridge. Reqraft records the exact foreground window and
  brings it back before pasting, instead of attempting to launch macOS-only
  `osascript`.
- Fixed the Profiles tab, where Save stayed disabled after a validation message,
  and a failed save at the end of the welcome tour, which was silent.
- The renderer's Content-Security-Policy no longer allows inline styles.

### Command line

- Prompts holding a git SHA, a deep path or a GitHub URL are no longer refused
  as secrets: a bare AWS secret key must now stand alone, be exactly 40
  characters long and mix upper case, lower case and digits.
- The interactive TUI checks for secrets before sending, keeps a model when
  switching to an OpenAI-compatible endpoint, and no longer offers the test
  provider.
- `rp init`: a placeholder key in the environment no longer leaves the terminal
  in raw mode, invalid custom headers are asked again instead of aborting, the
  configuration is shown once, pressing Enter keeps the saved level and
  headers, `--reset` replaces an unreadable configuration, and a new local
  server is no longer offered a Claude model id.
- `rp init` puts the endpoint it configures first, so a new OpenAI-compatible
  endpoint is the one used; it used to be saved after the existing one and
  ignored.
- `rp alias set` and `rp alias remove` ask for confirmation before writing the
  shell configuration, give PowerShell its own reload command, recognise
  PowerShell on every platform, and no longer write `/.bashrc` when `HOME` is
  unset.
- `--redact-secrets` no longer loses text when two secret patterns overlap, and
  each secret is named once.
- `--json` reports a missing request or a refused secret in its JSON envelope,
  and `--diff --explain` keeps the explanation and the quality warnings.
- `rp auth login` exits with code 3 when a key is rejected, and a rejected
  OpenAI-compatible key no longer suggests a command that refuses that
  provider.

### Providers

- A base URL ending with `/` no longer produces `//chat/completions`.
- Listing models sends the same custom headers as generation.
- An empty streamed answer is reported as an empty result, not as a network
  failure.

### Reliability and distribution

- The website, the desktop profile picker and the French README no longer say
  that the `auto` profile is picked on the machine: the model picks it in the
  same request.
- Patched `shell-quote` and moved to zod 4.
- On Windows, the script that brings the source window back gets time to start
  on a slow machine, instead of being stopped before it can paste.
- `pnpm release` waits for green CI before tagging: the npm publications of
  0.6.2 and 0.6.4 had failed after their tag was pushed.
- The website links to the last release whose installers are online, and
  `pnpm site:sync` moves it once the installers are attached.
- Required signing and notarization credentials before a public macOS desktop
  release can publish installers.
- Expanded rewrite-instruction detection so model responses that delegate a
  requested correction instead of performing it are reliably flagged for
  review.
- Made cross-platform tests independent from the host shell, shortcut family
  and personal profile configuration, and covered the CLI and desktop flows
  that had no tests.
- Refined the download page spacing and responsive hero typography.

## 0.6.4 (2026-09-13)

### Desktop application

- Fixed global shortcut defaults and their visible labels on Windows and Linux:
  portable `Ctrl+Alt` combinations now replace the macOS-only Command family.
- Unified all desktop Settings selectors under Reqraft's custom, keyboard
  accessible component, avoiding platform-specific native menus.

## 0.6.0 (2026-09-03)

### Desktop application

- Added a complete English and French desktop experience, with automatic
  relaunch after a language change and direct return to the settings screen.
- Added a six-step first-launch welcome tour, available again from settings,
  while incomplete installations still open the configuration repair flow.
- Made providers, models, profiles, shortcuts and interface preferences
  manageable without using the CLI. Provider credentials remain confined to
  the main process and the system keychain.
- Added editable starting prompts and generated results in the capsule, plus
  editable popover results. Copy, replacement and comparison all use the text
  currently shown.
- Added a global popover shortcut, pinned comparison, reversible level
  navigation and temporary suspension and recovery of global shortcuts.
- Added actionable diagnostics, a sanitized copyable report, provider checks,
  model catalogue loading and visible update checks for both the desktop app
  and the npm package.
- Reworked settings, notifications, action buttons, scrollbars and compact
  result metadata around shared components. The capsule now adapts its height
  only at stable transitions and keeps feedback above its variable-height
  footer.

### CLI, TUI and fidelity

- Added versioned project context through `.reqraft/config.json` and
  `.reqraft/profiles/`. Project profiles are read-only, override personal
  profiles by identifier and cannot carry credentials or machine settings.
- Added searchable, bounded profile/provider/model pickers in the TUI while
  preserving keyboard focus and selection as catalogues grow.
- Added conservative detection of invented paths and commands, lost technical
  terms and structural inflation. The CLI, TUI and desktop expose the same
  structured quality findings.
- Improved fidelity benchmarks with profile-level comparison, a larger
  hand-written regression corpus and versioned scoring rules.

### Reliability

- Added renderer integration tests, real Electron E2E scenarios and a packaged
  macOS smoke test covering startup, persistent windows and global shortcuts.
- Kept the npm package isolated from Electron bundles and installers, with a
  dry-run release check that validates the exact published file list.
- Added a macOS manual release checklist for permissions, selection capture,
  replacement, clipboard preservation, language changes and update behavior.

The CLI is stable. The desktop application remains in beta: macOS is the
validated target, Windows and Linux installers remain experimental, and
automatic installation waits for signed distribution packages.

## 0.3.1 (2026-08-20)

- Fixed the desktop application failing to start. The main process left `zod`
  as a bare import while the packaged app ships no `node_modules`, so every
  0.3.0 installer died on launch with `ERR_MODULE_NOT_FOUND`. All three
  platforms were affected. Dependencies are now bundled into the main process,
  and a test asserts on the built artifact so the two configurations cannot
  disagree again.
- Dimmed the background behind dialogs and let the prompt surface move focus to
  the editor.

## 0.3.0 (2026-08-19)

### New OpenTUI interface (UI V2)

- Rebuilt the terminal interface on a vertical, conversational composition: a
  header, a scrollable transcript of turns, the prompt editor and a status bar,
  replacing the previous panel layout.
- Replaced the hand-rolled input with a real OpenTUI textarea, externally
  synchronisable so the screen and the editor never disagree about the prompt.
- Rendered the transcript through OpenTUI's native scroll box, sticking to the
  latest turn while a response streams in.
- Streamed model output into the transcript as it arrives, decoding the
  structured envelope so the raw JSON never reaches the screen.
- Added overlays for the profile, level, provider and model pickers, a command
  palette and a help screen, all rendered through one modal primitive that
  floats above the layout instead of displacing it.
- Centralised every shortcut in a single command registry, so the status bar,
  the palette, the help screen and the key handler cannot drift apart. Control
  keys the terminal collapses to editing keys are refused outright.
- Added a focus model with Tab/Shift+Tab traversal between the editor and the
  transcript, suspended while an overlay is open.
- Made the layout responsive: metadata, then columns, then the status bar are
  dropped as the terminal shrinks, and a dedicated screen replaces the interface
  below the usable minimum. The editor is never reduced.
- Added toasts for confirmations, typed error states and a waiting indicator.
- Retired the previous TUI implementation, now unreachable.

### Fixes

- Parsed the first complete JSON object out of a response, so an answer followed
  by extra prose is no longer lost.
- Destroyed the renderer on exit rather than stopping it, so the terminal is
  released and the process ends.
- Sized the editor to its wrapped content, so a long prompt no longer pushed the
  surface title out of its frame.

### Tests

- Added renderer-level tests asserting on the rendered character grid, covering
  frame integrity, overlay placement and status bar legibility across terminal
  sizes and both locales.
- Drove the interaction tests through real OpenTUI key events, with renderer
  teardown between tests and Bun pinned in CI.

## 0.2.1 (2026-08-18)

- Separated the source tree into `src/apps/cli`, `src/apps/desktop` and
  `src/shared`, with a `@/*` import alias and lint rules enforcing the boundary.
- Added an Electron desktop application for macOS: capsule window, menu-bar tray
  with a popover surface, a settings window, typed IPC and selection capture.
- Packaged the desktop application with electron-builder, adding multi-platform
  installer targets and a release workflow; Windows and Linux builds are marked
  experimental.
- Isolated desktop build artifacts from the npm package, so Electron output can
  no longer reach `@reqraft/cli`.
- Added a capability registry shared across the CLI and TUI surfaces.
- Added automatic profile detection with benchmark scoring, and aligned the
  desktop flow with it.
- Fixed `resolveProfile` so it no longer requires input text.

## 0.2.0 (2026-08-10)

- Added complete English and French localisation for the CLI, setup, operational commands and OpenTUI.
- Added `--ui-locale`, `REQRAFT_UI_LOCALE` and the persistent `uiLocale` setting with automatic system-locale detection.
- Added independent `--output-language` and `outputLanguage` controls; `auto` continues to preserve the input language.
- Replaced translated core diagnostics and expected failures with stable codes and typed parameters.
- Versioned `--json` with `schemaVersion: 1` success/error envelopes that do not vary with the UI locale.
- Removed the unreachable legacy Ink renderer and its dependencies after the OpenTUI migration.

### Breaking change

`--json` no longer serialises `RepromptResult` directly. Consumers must read the
result from `result` when `ok` is `true`, or the stable error from `error` when
`ok` is `false`. The former top-level result `warnings` field has been replaced
by structured `result.quality.signals`.

## 0.1.5 (2026-08-09)

- Refined the interactive setup hierarchy with clearer choices, prompts and status feedback.
- Added terminal-aware colours and Unicode symbols with clean fallbacks for pipes and limited terminals.
- Improved API key instructions and the final configuration summary.

## 0.1.4 (2026-08-09)

- Improved the native terminal experience and its visual presentation.
- Fixed clipboard write validation for `--copy`.
- Refined the public documentation, landing page and alpha messaging.
- Updated GitHub Actions to current Node runtimes.

## 0.1.3 (2026-08-09)

- Aligned the published package metadata, repository links and CLI version output.
- Hardened release provenance and GitHub Actions permissions.
- Updated development-only vulnerable dependency ranges and verified the npm package contents.
- Documented the supported security model and vulnerability reporting path.

## 0.1.2 (2026-08-08)

- Migrated the main interactive experience to OpenTUI.
- Added streaming output, scrollable result/input panels, paste support and native Ctrl+C shutdown.
- Aligned quick CLI provider/model fallback with the interactive UI.
- Hardened secure credential handling and first-run setup messaging.
- Added local quality gates with TypeScript, Prettier, ESLint/SonarJS, build and coverage.

## 0.1.1 (2026-07-29)

- Stabilized provider contracts and model parameter handling.
- Added fidelity benchmarks for supported providers.
- Improved stats output and quality diagnostics.

## 0.1.0 (2026-07-28)

Initial release.

- CLI commands: `rp`, `reprompt`, `profiles`, `providers`, `models`, `config`, `alias`, `doctor`, `version`.
- Interactive TUI with keyboard shortcuts.
- Profiles: auto, clean, code, frontend, web-design, debug, review, writing.
- Levels: minimal, standard, complete.
- Providers: Anthropic, OpenAI, DeepSeek, Mistral, OpenAI Compatible, mock.
- Model presets and first-run setup wizard.
- Shell alias management for Bash, Zsh, Fish, PowerShell.
- Local secret detection and optional redaction.
- Benchmark suite with 40+ cases.
- Multi-platform configuration paths (XDG on Linux, macOS, Windows).
