# Changelog

## 0.8.0 (2027-01-02)

- On a Mac, Requigami now installs new versions itself. Settings › Updates shows
  the download, then Requigami restarts on the new version, or takes it when you
  quit. Nothing downloads until you press “Update”. 0.7.0 cannot do it yet:
  install this version by hand, a last time. Windows and Linux copies still open
  the download page.
- If you downloaded 0.7.0 for Mac on 2 January 2027 before 11:45 UTC, that copy was
  not signed: once this version is in place, remove Requigami from System
  Settings › Privacy & Security › Accessibility and allow it again.
- Checking for updates no longer fails when the project changes name on GitHub.
  Every Reqraft since 0.6.0 stopped hearing of new versions that way: see “New
  name” below to install Requigami.

## 0.7.0 (2027-01-02)

### In short

- **Reqraft is now called Requigami.** `rp` and `reprompt` do not change, and your
  keys, profiles and settings are still read. Remove Reqraft before you install
  this version: see “New name”.
- Requigami works inside Codex, Claude Code and other terminal agents: type your
  request, press Ctrl+G, and it comes back rewritten.
- The desktop app has an ordinary window, besides the panel and the capsule, and
  can open when you log in.
- A new profile, `expert`, turns a few words into the prompt a specialist would
  give.
- Copying the selection and putting the result back were gone through again: the
  capsule shows as soon as you press the shortcut, the selection is checked again
  before it is replaced, and a small notice says when it is done.
- A new shortcut, ⌘⌃⌥R (Ctrl+Alt+C on Windows and Linux), asks for the profile and
  the level before it sends the selection.
- Settings › Costs shows what your requests cost, month by month, without
  keeping their text.
- Many more secrets are recognised before a text leaves your computer.
- The OpenAI models on offer are the current ones: two of the four former models
  no longer answer, and the other two stop soon.
- Messages say what is wrong and what to do about it, in the language of the
  interface.

### New name

- The package is `requigami`. Run `npm uninstall -g @reqraft/cli` first, then
  `npm install -g requigami`: both provide `rp`, and npm refuses to install the
  second one.
- The desktop app is a new one for your system. Quit and remove Reqraft before
  you install Requigami: both would answer the same shortcuts. On macOS, allow
  Requigami in System Settings › Privacy & Security › Accessibility, and remove
  Reqraft from that list.
- What Reqraft left is still read: your API keys, the `.reqraft/` folder of a
  project, the `.reqraft-profile.json` files and `REQRAFT_UI_LOCALE`. What you
  add takes the new name: `.requigami/`, `.requigami-profile.json` and
  `REQUIGAMI_UI_LOCALE`. `rp auth logout` removes a key saved under either name.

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
- An identifier already used by one of your profiles is refused with those
  words, by `rp profiles duplicate`, `rp profiles add --file`, the interface and
  the desktop app. The message said that the existing file was invalid, which
  could lead to deleting a good profile.
- A profile that comes with a project can be copied with
  `rp profiles duplicate`, exported with `rp profiles export`, and both from the
  interface. Requigami gave that very advice, then answered that the profile did
  not exist, or took your own profile of the same id. The interface now says
  “project profile” beside what it cannot do, not “built-in profile”.
- A local profile file that has the id of a built-in profile is ignored, as
  before, but the message now says what to do with it. If you already have a
  profile called `expert`, rename it to keep it.
- A local profile Requigami cannot use is explained in the language of the
  interface, by `rp` as in Settings, with the entries to correct. The reason was
  in English, or a page of raw JSON.
- A profile file that is a symbolic link, to a synced folder for example, is
  used like any other. It was neither listed nor reported.
- A profile file saved in an older encoding is reported. It was used with its
  accents lost.
- A profile that the system refuses to save or delete, in a protected folder for
  example, is reported with its file and in the language of the interface. The
  desktop app showed the system's own error in English.
- A personal profile that a project replaces with its own no longer prints a
  warning before every command. `rp profiles` still says which one is used.
- The desktop app says so when a new profile's identifier is too long, reserved
  by Windows (`con`) or another name of a built-in profile (`web-designer`). The
  first two showed raw JSON; the third was saved, then never offered.

### Rewriting

- A model that gets its list of changes or warnings wrong no longer costs the
  rewrite, and one that returns an empty rewrite gets a clear message. The raw
  JSON of its answer used to be pasted as the prompt.
- A text that holds a block of code reaches the model in one piece. The first
  block closed the frame that Requigami puts around your text, so what came after
  it could be taken for an instruction instead of text to rewrite.
- An answer that begins with code, from a model that ignores the format Requigami
  asks for, shows while it arrives. The screen stayed empty until the end, and
  when the answer was cut by the output limit, its text was lost.
- When such an answer begins and ends with a block of code, the blocks stay
  whole. The first and last fences were removed, as if they wrapped the answer.
  A fence that does wrap it is removed with its name: `markdown` was left alone
  at the top.

### Quality checks

- A block of code that comes back changed, or not at all, is now reported.
  `if (total > 100)` could return as `if (total >= 10)` with the verdict "good",
  even with `--fidelity strict --fail-on-quality`.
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

### Costs

- Settings › Costs, a new tab, shows a month at a time: an estimate of what you
  spent, day by day and model by model, and every request with its time, profile,
  model, level, tokens, duration and cost, whether it left from the app or from
  `rp`.
- Your text and the result are never written down, and nothing is sent
  anywhere: each request adds one line to a file on your computer. "Do not keep",
  or `rp config set usageLog false`, stops it, and "Erase all" removes what is
  there. It starts with this version: earlier requests left no trace.
- The costs are estimates in US dollars, before tax, from the public prices of
  Anthropic, OpenAI, DeepSeek and Mistral. They are part of the app: a price that
  changes needs a new version. A server on your computer or your home network
  counts as free. Any other server, and a request stopped half way, show an
  unknown cost, left out of the totals.
- `rp --stats` shows the estimated cost of a request, and `rp --json` has it.

### Desktop application

- Settings › AI agents puts Requigami inside Codex and Claude Code: their
  Ctrl+G opens the draft in Requigami, which rewrites it in place. The tab lists
  the agents found on the computer, enables one with a click, copies the line
  to paste yourself, or copies instructions your agent carries out. When the
  `rp` command is missing, it says so and gives the command to install it.
  Agents that cannot open an external editor are listed as not supported. An
  agent whose command you defined yourself is left alone, and the tab says on
  which line.
- While the app is open, that Ctrl+G shows the draft in the capsule: before and
  after, profile, level and a result to touch up. Replace sends it back to the
  agent and returns to the terminal. Closing the capsule, opening it for
  something else or pressing Esc in the terminal leaves the draft as it was.
  With the app closed, over SSH, or when `rp edit` is given a profile or a
  level, the review stays in the terminal. Settings › AI agents › Review
  chooses.
- People who already use the app see the news once, in the menu bar popover;
  new users meet it in the welcome tour, which gains a step.
- A Requigami window, besides the panel and the capsule: the panel's text,
  profile, level and result in an ordinary window, which you can resize and
  leave behind other windows. While it is open it is in the Dock and ⌘Tab on
  macOS, and in the taskbar on Windows, and it opens again at the size you
  left it. Open it from the menu-bar or tray menu, or with the panel's new
  "Open in a window" button, which takes the panel's text and result along. If
  the window already holds a text, nothing is replaced: the panel says so, and
  keeps its own. Closing the window only puts it away: open it again, and your
  text and its result are still there until you quit Requigami. A rewrite in
  progress stops.
- A profile created, renamed or deleted in the settings reaches the capsule, the
  panel and the Requigami window at once. They kept the list they had at launch
  until Requigami was restarted, and could send a profile that no longer existed.
- Settings now say, beside the language, that changing it restarts Requigami and
  loses a text you have not copied.
- The built-in profiles are described in the language of the interface. They
  were described in French whatever it was.
- Settings › Profiles gives the path of a profile file it cannot use.
- On the first launch, the setup opens after the discovery even when a key is
  already on the computer. The window closed at the end of the discovery, on a
  provider, a model and a language you had not chosen. Leaving the setup half
  way no longer counts as finishing it.
- The language chosen in the setup applies at once, to the panel, the capsule
  and the menu-bar or tray menu. They kept the system's language until the next
  launch.
- On macOS, opening Requigami again from the Finder, Spotlight or the Dock while
  it runs shows a window. Nothing happened. During the setup, it brings the
  setup back rather than Settings.
- On macOS, the menu bar at the top of the screen speaks the language of the
  interface, and ⌘W closes the window you are in, or hides the panel and the
  capsule. The menus were in English and ⌘W did nothing.
- A profile or a compatible provider you are writing in Settings stays there
  while you look at another tab. Changing tab erased it.
- Saving one key no longer erases the one you are pasting for another provider,
  in Settings as in the setup, and "Cancel" is off while a key is being saved:
  it closed the field, and the key was saved all the same.
- Setup no longer ends on the Profiles tab with no word on how to use
  Requigami. Its last step shows the shortcuts actually registered, offers to
  open Requigami at login (checked), and can open the capsule to try it.
- Setup says where to get an API key, with a link to the provider's own key
  page, and that a key is billed by use, apart from a ChatGPT or Claude
  subscription. The OpenAI-compatible choice now says it also covers a model
  running on this computer, with no key. Its help texts are easier to read.
- Settings › Settings can open Requigami at login on macOS and with the Windows
  installer, where it follows the Task Manager and goes away with the app. The
  Microsoft Store edition declares a startup task that Windows manages, and the
  row leads to it. Without this, shortcuts stopped answering after a restart
  until someone relaunched the app.
- The welcome tour shows the capture shortcut actually registered: on macOS
  it showed ⌘⌥R, while the default is ⌘⌃R.
- In a low window, on a small screen or on Windows from the start, the drawings
  of the welcome tour keep the request and the shortcut in sight. The window
  drawn in front covered them.
- The menu-bar or tray menu recalls the capture shortcut.
- A failed rewrite no longer leaves only esc in the capsule. It offers to try
  again (⌘R, Ctrl+R elsewhere) and, when the fix is in Settings, ⏎ opens them on
  the right tab, Providers or Models.
- Interrupting a rewrite keeps the text already received, marked as
  incomplete, so it can still be edited, copied or pasted back. It used to
  vanish, and ⏎ then reported a failed replacement. Interrupted in its first
  moment, a rewrite stops too: the button did nothing, and it was billed.
- esc in the capsule's profile list closes the list only. It used to close the
  whole capsule and lose the result.
- The capsule's esc button answers clicks: it sat in the window's drag area,
  which swallowed them.
- On Windows, Requigami asks which letters AltGr types on the installed keyboard
  layouts and skips those Ctrl+Alt shortcuts: Ctrl+Alt+N no longer swallows a
  Polish ń. The next free combination is used, and Settings shows it.
- Windows and Linux windows use their own keys and words: Ctrl+V rather than
  ⌘V, the notification area rather than the menu bar, and no drawn macOS
  title bar under the native one. Outside macOS, Settings and Diagnostics no
  longer list Accessibility and Automation, which only macOS asks for.
- A provider error in a desktop window points to Settings (Providers or Models)
  instead of suggesting `rp auth login` or `rp doctor`, which no window can run.
- When macOS refuses Accessibility or Automation, the capsule says what it
  blocked (copying the selection, or pasting the result back) and what to
  allow, and its button opens that pane of System Settings, replacing a path
  to retrace by hand. A refused paste keeps the capsule open on the copied
  result, so ⏎ tries again once the permission is granted. The French notice
  names « Événements système », as French macOS lists it.
- After an update, System Settings can show Requigami as allowed under
  Accessibility while macOS no longer recognises it. Ticking the box again does
  nothing: remove it from the list with “−”, then add it back with “+”. The
  capsule, Settings and Diagnostics now say so.
- Diagnostics asks the system the very question a capture starts with. It asked
  another one, and could announce that replacing worked while every capture
  failed. On Linux, where Requigami cannot replace a text yet, it no longer says
  that it can.
- When macOS does not answer in time, for instance while it asks whether to allow
  Requigami, the capsule says so. It showed the script Requigami had sent. On Linux,
  it says that a selection cannot be read yet, instead of a technical error.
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
- A new shortcut, ⌘⌃⌥R (Ctrl+Alt+C on Windows and Linux), asks for the profile and
  the level before it sends the selection. The arrows or a few letters choose the
  profile, ⇥ the level, and ⏎ starts. esc closes the capsule: nothing was sent,
  and your text and the clipboard are as they were.
- The capsule shows as soon as the shortcut is pressed, then reads the selection.
  In applications such as Claude, Discord or VS Code, nothing showed for about
  half a second on macOS, and for a second when nothing was selected.
- On macOS, a result is pasted into the application while the panel of the menu
  bar is open. The panel took the keyboard as the capsule closed, so the text did
  not change, although the notice said that it was replaced. Closing the capsule
  gives the keyboard back to the application too.
- On macOS, a click in the capsule or the panel no longer keeps the keyboard once
  they are closed. The keys went nowhere until you clicked in your application,
  and a shortcut pressed then found nothing selected.
- Requigami reads the selection again just before it pastes. If you went to another
  conversation or selected something else meanwhile, nothing is pasted: the
  capsule says why, and the result is copied. The same goes for a terminal where a
  command wrote meanwhile and cleared the selection. Two cases cannot be checked:
  on Windows, an application that does not say what is selected; and, when the
  shortcut found nothing selected, the text written in the capsule, which goes
  where the cursor is.
- ⌘Tab or Alt+Tab pressed just after ⏎ no longer sends the result to the other
  application. Requigami comes back to the first one to paste, or copies the result.
- On macOS, an application that takes its time to paste gets the result. What you
  had copied came back too soon, and was pasted in its place. In an application
  that does not say what is selected, the clipboard is now yours again two seconds
  after the paste, or at once if you copy something, and the notice says “Pasted
  in Claude”, since the change cannot be checked there.
- A shortcut kept down for a second or two no longer copies nothing, nor loses the
  paste: Requigami waits for its keys to be up. Past two seconds, it does nothing
  and says so.
- Quitting Requigami while it reads a selection gives back what you had copied.
- In VS Code and Cursor, the shortcut pressed with nothing selected no longer
  takes the whole line for a selection.
- A capsule opened again while the previous replacement was finishing, or while
  the settings were opening from the previous one, stays open. It was closed, or
  given the message of the previous one. A second press of the capture shortcut
  no longer starts a second, billed rewrite.
- The commands under a result are all visible. In French, on Windows or with a
  long profile name, the last one, `esc`, was cut by the edge of the capsule.
  They go on to a second row when one is not enough.
- ⏎ says that it copies when there is no application to paste into, as with a
  text typed in the empty capsule. It said “replace”, hid the capsule, brought
  it back and reported a replacement that had failed.
- A result copied instead of pasted stays readable until the capsule closes. It
  disappeared under the message, as if the text had been lost.
- A selection that ends with a line break, as a whole paragraph often does, no
  longer opens an empty line under “before”.
- The comparison held with ⌥, or Alt, ends when you go to another application
  with that key down, as Alt+Tab does. The capsule stayed on the comparison.
- esc hides the capsule and keeps what you were typing. It destroyed the window,
  the text with it, and the next opening had to build another one.
- The capsule and the panel come back when their page has stopped, for want of
  memory or in a crash. They opened empty until Requigami was restarted. Any other
  window closes, and opens as usual the next time.
- esc, pressed before the capsule has read the selection, stops there. The
  rewrite still started once the text arrived, in a closed capsule, and was
  billed.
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
  after esc. Copying something else, or a copy that fails, does not lose it.
- The capture shortcut, pressed while the empty capsule has the keyboard, takes
  the selection behind it. It used to do nothing. With nothing selected, the
  text being written stays.
- With nothing selected, the capsule no longer offers a result of Requigami as if
  it were the text you had copied, whether you copied it with its command or
  selected a part of it yourself.
- A shortcut pressed while a result is being pasted waits its turn. If that
  paste fails, the capsule comes back with the result and the reason, and stays:
  the empty capsule used to take its place, and the result was lost. Two
  shortcuts pressed in a row no longer make a capture read Requigami's own window
  instead of your selection.
- The direct replacement, used with nothing selected or stopped by an error, no
  longer says that ⏎ replaces the current selection when you leave the capsule.
- On macOS, the capsule appears once it has drawn what it now holds. It could
  show its previous text for a moment first.
- Requigami no longer uses the processor while it waits in the background. From
  launch until the capsule was first opened, its hidden window kept an animation
  running, for about a tenth of a processor core.
- On Windows, the capture shortcut pressed over a terminal no longer stops the
  command running there. Requigami copied with Ctrl+C, which interrupts a command
  when nothing is selected. It now uses Ctrl+Insert and Shift+Insert in the
  classic console, Windows Terminal, Git Bash and PuTTY.
- On Windows, the capsule and the paste no longer wait for PowerShell to start. It
  started again for each step, which took one to two seconds before the capsule
  alone. Requigami now keeps one open, which uses about 70 MB of memory and stops
  with the app.
- On Windows, when the window a text came from has been closed, the result is
  copied and the capsule says so. It could be pasted into another window of the
  same application.
- On Windows, the capsule opens with the keyboard even when Requigami had to copy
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
- A failed start-up no longer leaves Requigami running with no menu-bar icon,
  which made every relaunch quit silently until it was stopped from Activity
  Monitor. The icon appears, and a second launch is answered, before the
  settings or the keychain are read. Any failure that remains is explained in
  a short message, then Requigami quits.
- A settings file Requigami cannot read, edited by hand or written by a newer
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
- Settings, the setup and Diagnostics say when a saved key is no longer in secure
  storage, because `rp auth logout` removed it for example: Requigami only has it in
  memory, and loses it when it quits. The key was still shown as stored by the
  system. All three also notice, when you come back to them, a key that `rp auth`
  saved or removed: the setup went on asking for a key it had.
- When a key was saved or removed but the settings could not be written, Settings
  show what became of the key. They went on showing the opposite.
- A compatible endpoint that `rp init` saved with capitals or spaces in its
  identifier can be tested, changed and removed in Settings, and its models
  listed. Each of these ended on an error.
- Where Settings ask for the name of the variable that holds a key, the key itself
  is refused, with the reason. It was saved in plain text in the settings file. A
  name saved earlier that might be a key is kept, and shows as `***`.
- Setting up an endpoint again on the same server keeps its name, the variable
  that holds its key and its custom headers. The setup window does not show them,
  and erased all three.
- A key that `rp auth login` replaces while the desktop app or the interactive
  interface is open is used as soon as the provider refuses the earlier one, for
  the list of models too. Every request failed until a restart.
- On Windows, a damaged key file no longer hides every key and blocks new ones.
  It is renamed `credentials.v1.invalid-<date>-<time>.json` in the same folder,
  and a key can be saved again right away.
- A global shortcut Electron cannot read, such as a hand-edited
  `desktopShortcuts` entry, is listed as unavailable in Settings and
  Diagnostics like a taken one, and the next combination is used, at start-up
  and when Settings changes a shortcut.
- When the macOS keychain does not answer within 10 seconds, for instance
  because it is locked and nobody answers its prompt, the app no longer waits
  for it. A rewrite, the Test button, the list of models and Diagnostics then
  say that the key is locked, and what to do. They also say so when access to
  the key was refused: it was called missing.
- On macOS, the result goes back to the application it came from even when
  another one has the same name, as two Electron apps in development do. It
  went to the first of them. An application with a quotation mark in its name
  works too: the name no longer enters the script macOS runs.
- The installed app ignores the variables meant for development, one of which
  could make its windows load another page. Its windows stay on Requigami's own
  pages, and the main process answers no other.
- The desktop app offers AI providers a post-quantum key exchange
  (X25519MLKEM768), as browsers do. Its requests used only a classical one,
  which a large enough quantum computer could break, even on traffic recorded
  today. A provider that does not support it is reached as before.
- A rewrite started in the panel can be stopped. While it runs, "reformulate"
  becomes "interrupt" (⌘., Ctrl+. elsewhere), as in the capsule, and the text
  already received stays, marked as incomplete, to be edited or copied. The
  button did nothing until the answer had arrived.
- An error in the panel starts with its title, in red, as in the capsule. It read
  like a result.
- The panel applies the default profile set in Settings. It started on Auto, and
  asked for it every time. It now names the default profile, follows it when it
  changes, and leaves it only for one you pick there. The capsule applied it
  already, but showed "auto" until the rewrite started.
- In the list of profiles, Enter does what the element you reached with Tab
  says: it opens the settings on "Manage profiles", goes back on the back
  button, and picks the profile that has the focus. It picked the highlighted
  one every time. In Settings, a drop-down list closes when Tab leaves it.
- In the list of profiles, the arrows keep the highlighted one in view. Past the
  last row shown, they went on out of sight.
- Settings no longer saves a value that makes every rewrite fail: an empty model,
  or a response timeout beyond what the app can count. It says what is wrong
  beside the field. Switching to a compatible endpoint no longer keeps the model
  of the previous provider: the endpoint is used once you give one of its models.
- The Models tab warns when the provider does not list the saved model, before a
  rewrite fails. Any name was accepted without a word. It offers every Claude
  model: Anthropic gives twenty at a time, and the older ones were missing.
- On macOS, an access granted in System Settings shows in Requigami's Settings and
  in its Diagnostic as soon as you come back to them. "Allow…" stayed there until
  the window was closed.
- Settings opened while the app was still looking for an update shows the answer.
  The Updates tab stayed on "Checking…", its button disabled, until the window
  was closed.
- The icon in the menu bar or the notification area shows a rewrite in progress
  until the last one ends. With two at once, one in the capsule and one in the
  panel for example, it went back to rest when the first ended.
- Settings and the setup carry their own names, in the Windows taskbar and
  Alt+Tab for example. Every window was called "Requigami".
- Settings says when a change could not be saved, and why: a file it may not
  write to, or a full disk, for example. The change was lost without a word. A
  button whose action fails says so too, in Settings, the setup, the panel and
  the capsule: it seemed to do nothing. In Settings, the reason stays when you
  open another tab: a key refused after that was never reported.
- What `rp profiles` and `rp config` write while the app runs is used by the next
  rewrite, and shows when you come back to the app. A profile created there was
  unknown to the app until its next launch, even as the default one.
- Closing Settings keeps the profile or the compatible provider being written
  until you quit Requigami. Both were lost with the window.
- A value typed in Settings is kept when you close the window or quit Requigami
  without leaving its field, and when the click that leaves the field changes
  another setting. It was lost in the first two cases, and one of the two changes
  could be in the third.
- On Windows, clicking Requigami's icon closes the panel, even with the setting that
  hides it when you click elsewhere. The same click opened it again.
- On a small screen with a large display scale, Settings and the setup fit in the
  screen. Their last lines, and the buttons there, were below its edge.

### Command line

- `rp agents` turns on Ctrl+G in Codex and Claude Code for zsh, bash, fish or
  PowerShell: it writes a marked block to the shell's start-up file, prints the
  lines to paste, or prints instructions for your agent. `--disable` removes
  Requigami's lines and nothing else. An alias such as `codex="codex --yolo"`
  keeps working; any other definition of the command is named, never replaced.
  `rp init` offers it at the end of the setup, and people who already use the
  CLI see a one-time tip after a rewrite.
- `rp edit <file>` is the editor those agents open. It opens the full `rp`
  interface on the draft and rewrites it at once: profile, level, model, diff
  and a draft to touch up are all there. Ctrl+Y sends the result back to the
  agent; Ctrl+C, or a failed rewrite, gives the agent its draft back unchanged.
  Without Bun, a shorter before/after review takes its place, with what to check
  in the result.
- `rp init`'s connection check passes for a correct OpenAI setup. OpenAI refused
  the check's own request (HTTP 400), so every setup was reported as failed. It
  also passes when a model that thinks first had no room left to answer: the key
  and the model were accepted.
- `rp init` refuses a key typed where it asks for the name of the variable that
  holds it. The key was saved in plain text in `config.json`, and shown in the
  summary. One saved that way earlier stays in the file until you change it, and
  `rp init`, `rp config` and the desktop app no longer show it. Nor do the first
  two show the values of custom headers, where a token may be. A name that might
  be a key shows as `***`, and Enter keeps it.
- `rp init` asks again for the address of a compatible endpoint without `http://`
  or `https://`, and for an identifier the desktop app could not use. An address
  such as `localhost:11434/v1` was saved, `rp doctor` found it right, and every
  request then said that the provider could not be reached. `rp doctor` and the
  requests now name the address.
- `--max-output-tokens` goes above 8,192, and so does the same setting in the
  configuration file and the desktop app. A higher value was lowered to 8,192
  without a word.
- `rp` stops waiting for the macOS keychain after 10 seconds, when it is locked
  and nobody answers its prompt, and says to unlock it instead of hanging.
- On Linux, a locked keyring that nobody unlocks no longer blocks `rp` for ever:
  after 30 seconds, it says to unlock the keyring and try again.
- When the system keychain has a key but refuses to give it, `rp`, `rp doctor`
  and `rp auth status` say that the key is locked. They said that it was missing,
  and to add it.
- `rp auth logout` says when there was no key to remove, and exits with code 0. It
  answered, as the desktop app did, that secure storage was unavailable, and
  advised an environment variable.
- `printf "$KEY" | rp auth login openai` saves the key. Without a line break at
  the end, or after Ctrl+C, only a Node.js warning used to appear.
- On macOS, saving a key, with `rp auth login` or in the app, no longer puts it
  on another program's command line, where any account on the Mac could read it
  for a moment, nor in the error when saving fails. A key with a line break or
  another control character inside is refused, with the reason.
- On Windows, messages name the `reprompt` command instead of `rp`. Both are
  installed, but PowerShell has its own `rp`, which deletes registry values, and
  typing `rp init` there never reached Requigami.
- `reprompt alias set` works in PowerShell. The alias led to PowerShell's own
  `rp`, and was written to a file that Windows PowerShell 5.1 does not read. Set
  an earlier alias again to repair it.
- Changing an alias refuses a shell file that is not saved as UTF-8, instead of
  garbling it, and says which line to look at.
- A file saved as UTF-16, which is what `>` writes in Windows PowerShell, is read
  as it should be, with `--file`, on standard input and with
  `rp profiles add --file`. It used to be sent garbled. An image, or a text in an
  older encoding that would lose its accents, is refused before anything is
  sent, with the reason.
- `rp alias` no longer deletes lines of your shell file. An alias you had given
  options to inside its block, such as `alias p="rp --copy"`, went away at the
  next change, and so did every line after the block when its last line was
  missing. Lines it did not write now stay as they are, and a block that is
  incomplete or there twice is refused, with the line to look at.
- `rp alias` replaces the shell file in one go, so an interruption can no longer
  cut it short. The file keeps its permissions, one you made read-only is left
  alone, and a symbolic link stays a link. The settings file and local profiles
  stay links too: the first change used to put a plain file in their place.
- On Windows, `reprompt alias set` says how to let PowerShell run its profile.
  The default policy refuses every script, so each new window opened on an error
  about the file the command had just written.
- On Windows, the help of each sub-command starts with `reprompt`, the command to
  type there.
- On Windows, `reprompt init` gives the PowerShell commands that set a key, and a
  missing or refused key names the environment variable to fill. Both used to
  suggest `rp auth login`, which has nowhere to store a key on Windows and only
  said so after asking for it.
- In the interface, typing fast no longer loses letters or freezes the screen. A
  key that landed right after the screen was drawn could be erased, and now and
  then nothing answered any more, Ctrl+C included. It happened most while `rp`
  was opening: what you type before it is ready is now kept.
- In the interface, a copy or a paste that fails no longer takes the result off
  the screen, where nothing but another run could bring it back.
- In the profile form, Enter adds a line to the instructions. It saved the
  profile with the first line alone; `^S` saves it.
- In the interface, `^V` pastes at the cursor, no longer at the end of the text.
  With `^V` or the terminal's own paste, the short fields of a profile and the
  filters of the lists take a pasted text too. They took nothing.
- With a compatible endpoint, such as Ollama or LM Studio, `^O` takes the name of
  the model you type. The list was empty and said that no profile matched.
- A profile action that fails in the interface says why: a file that cannot be
  written or deleted, or that no application opens. It showed “Error” alone, and
  on Linux without a desktop the file was announced as open. An export never
  replaces a file that already has its name.
- Going back to `auto`, or to a profile without a level of its own, brings back
  the level of your settings. The one of the previous profile stayed.
- A result in the interface no longer has a blank line between every two lines.
- In the interface, the form of a profile with long instructions stays on screen.
  They pushed its fields and its keys out of the terminal.
- In the interface, Backspace takes a whole emoji out of a field or a filter, and
  typing no longer alters the identifier of an existing profile, which cannot
  change.
- `^E` also says why a result needs checking, as the command line does.
- `rp` on its own, on a machine without Bun, says that the interactive interface
  needs it, where to get it, and that `rp "your request"` works without it. It
  answered "An unexpected error occurred", and the installation steps did not
  mention Bun. `rp auth login` with no key typed, and `rp init` when the file it
  saved does not match, now give their reason too.
- `rp fix the page title`, typed without quotes, rewrites the whole sentence.
  Only its first word was sent. A command given something it does not take now
  refuses it and names it, with exit code 7: `rp profiles delete mine` listed the
  profiles, with exit code 0, and deleted nothing.
- `rp config set defaultProvider openai` also sets a model of that provider, and
  says which. The model of the previous one was kept, so every request that
  followed failed with HTTP 404. `rp doctor` points out a model that belongs to
  another provider, and so does `rp config set defaultModel`.
- `rp profiles remove`, and the interface, refuse to delete your default profile
  from inside a project that has its own. Only the project's was protected, and
  every request outside it then failed.
- Without a key for the provider, nothing is sent any more: the message says
  that the key is missing and how to add it, in the command, the interface and
  the desktop app. The text used to leave with an empty key, and the message
  blamed a refused key. A compatible endpoint without an address is told the
  same way, with exit code 2 instead of 4.
- `rp config --reset` starts the setup over from its defaults, as its help says.
  It showed your settings and changed nothing.
- `rp profiles export --as "My profile"` and `rp profiles duplicate … --name ""`
  say what is wrong with the name. They answered “An unexpected error occurred.”
- `rp profiles edit`, `export` and `duplicate` name the profile file they cannot
  read, and what is wrong in it. They blamed the configuration file.
- `rp config set` names the values a setting accepts when it refuses one, such as
  `rp config set defaultLevel max`: it answered “An unexpected error occurred.”
  A default profile that does not exist is refused too, and so is an empty
  model, instead of making every later request fail.
- When `config.json` holds a value this version does not know, such as a provider
  added by a newer one, the message names its key and how to get out of it.
  `rp config set` can now replace that value: it was refused along with every
  other command.
- Answering `oui` or `o` confirms, in every question of the terminal. Two of them
  took it for a no. `rp init` shows `Y/n` in English, no longer `O/n`.
- A `config.json` or a profile saved by Notepad with a UTF-8 mark is read. It was
  reported as invalid.
- Ctrl+C or Ctrl+D at a question of `rp init`, `rp profiles add` or
  `rp profiles edit` says that it is cancelled, saves nothing and exits with
  code 7. It ended on a Node.js warning, and so did `rp init < /dev/null`.
- `rp profiles add` and `rp profiles edit` keep every line of the instructions,
  up to an empty one. Only the first line of a pasted text was saved, and the
  command said that it had worked.
- `copyAfterGeneration`, the setting `rp init` asks about, copies the result
  after each rewrite, on the command line and in the interactive interface. It
  did nothing: only `--copy` copied.
- `rp "…"` follows the `stream` setting. It streamed even with `stream` set to
  `false`, which a server without streaming refuses; only `--no-stream` was
  heard.
- `rp --level complete` without a text opens the interactive interface at that
  level. The level, profile, provider, model and other settings given with the
  command were forgotten. A value that does not exist is now refused before the
  interface opens, and `rp --json` without a text answers in JSON. The interface
  also starts at the level of your default profile, as `rp "…"` does.
- `rp --redact-secrets` and `rp --force` without a text do in the interactive
  interface what they do with one. They were forgotten there, and the interface
  advised a separate command to mask a secret.
- In English, the errors, headings and questions of `rp` no longer have a space
  before their colon, as French does: “Error:”, “Changes:”, “Your choice (1):”.
- In French, the terminal says « tu » everywhere. It said « tu » in one sentence
  and « vous » in the next. The errors that the app shows too no longer say
  « tu » in windows that say « vous ».
- `rp " "` answers that there is nothing to rewrite, like an empty file or an
  empty clipboard. The blanks went to the provider. `rp ""`, what a script runs
  when its variable is empty, gets the same answer instead of opening the
  interactive interface.
- `--fidelity` refuses a mode it does not know, such as `strct`, and lists the
  three it takes. It fell back to `balanced` without a word, so a check with
  `--fail-on-quality` passed when it should not.
- A mistyped command says what is wrong: `rp --levl complete "…"` answers
  `Unknown option: --levl. Did you mean --level?` instead of
  `Invalid command or option`. An option without its value, a missing argument
  and a text that starts with a dash are explained too. An unknown provider or
  profile comes with where to find the existing ones.
- `rp "…" --json --copy` prints one JSON document even when the copy fails, for
  example on a server without a clipboard: the failure goes to the error output,
  and the exit code still tells it. A second document made the output unreadable
  for a script.
- `cat error.log | rp "explain this"` says that the file is not read. Only the
  sentence was rewritten, without a word about the rest. The same goes for a
  text given next to `--file` or `--clipboard`.
- `rp config get maxOutputTokens` answers `auto` when no limit is set, instead
  of `undefined`, and `rp config set maxOutputTokens auto` returns to it. Once a
  limit was set, no command removed it.
- `rp doctor` ends with what stops your requests, and with the exit code they
  would have: no key for the provider in use, no address for a compatible
  endpoint, a default profile that does not exist. It listed the provider in use
  among the others and always succeeded. A refused configuration file or an
  example key no longer hides the rest of the report.
- `rp --file request.md --diff` compares the lines of a file written on Windows,
  not their endings, and so does `^D` in the interactive interface. Every line
  was shown as changed.
- `rp "…" --stats 2> notes.txt` no longer writes colour codes in the file, and
  `rp "…" --stats > prompt.txt` keeps the colours of what stays on the screen.
- The summary of `rp init` shows the address and the name of a compatible
  endpoint only when it is the provider you chose. With Anthropic chosen, an
  endpoint declared earlier appeared below it as if they went together.
- Behind a firewall or without a network, one command a day at most waits a
  second to look for a new version. Every command did.
- An environment variable left empty counts as not set. An empty
  `REQUIGAMI_UI_LOCALE` made every command fail, an empty `LC_ALL` replaced the
  frames with plain characters, and an empty `NO_COLOR` took the colours away.
- `rp --stats` no longer has a line for the estimated cost: Requigami does not
  compute it, and the line always read "unavailable".
- `rp alias set p` looks for `p` in the whole file first. An alias of that name,
  such as `alias p="pnpm"`, used to change meaning without a word: its line is
  now shown before the question. When the new alias could not work, because `p`
  is a function or is defined again further down, the name is refused. So are the
  names that your shell keeps for itself, such as `gp` in PowerShell or `test`,
  `do` and `export` elsewhere: the alias took their place, or each new window
  opened on an error.
- `rp alias` and the instructions of `rp init` follow `ZDOTDIR` for zsh, and
  `rp alias` follows `XDG_CONFIG_HOME` for fish and for PowerShell outside
  Windows. With one of them set, the alias went to a file that the shell never
  reads.
- With bash on macOS, `rp alias` and the instructions of `rp init` name the file
  that a new Terminal window reads: `~/.bash_profile`, or the profile you
  already have. `~/.bashrc` is only read there when that profile asks for it, so
  the alias was unknown in the next window.
- The command that `rp alias` gives to read your shell file again works when its
  path holds a space, and in Git Bash on Windows: the path is now quoted.
- `showChanges` is no longer a setting. `rp config set showChanges true`
  answered that it was set, but nothing read it. A configuration file that still
  holds it loads as before.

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
- `--redact-secrets` given with `--force` masks the secrets. They were sent.
- Checking a very long text, or one holding thousands of secrets, takes
  milliseconds instead of seconds.
- A DeepSeek key, the token of an `Authorization: Bearer` header and the password
  of an address such as `postgres://admin:…@host` are detected too.

### Providers

- OpenAI comes with GPT-6.2 Sol, recommended, and GPT-6 Luna, twenty times
  cheaper. The four models offered so far are gone from the list: GPT-5 mini and
  GPT-5 nano stopped on 11 December 2026, GPT-4.1 mini stops on 14 January 2027
  and GPT-5.1 on 1 April 2027. A model named in your settings stays there. Once
  OpenAI has stopped it, Requigami says it cannot be found: choose another one in
  Settings › Models, or with `rp config set defaultModel gpt-6.2-sol`.
- The automatic output limit leaves enough room for text in Chinese, Japanese,
  Korean, Cyrillic or any other script. It counted four characters for one token,
  as in English, so a long text could come back cut.
- OpenAI models that always think (the GPT-5 family, the o series) get room for
  it in the automatic output limit, whatever their name. Only the models offered
  in the list did, so `gpt-5` or `o4-mini` could think until the limit and come
  back empty.
- Anthropic requests follow what each Claude model accepts. Requigami no longer
  sends a temperature to the models that refuse one (Opus 4.7 and later, the
  Claude 5 family, Fable and Mythos), which answered HTTP 400. Models that think
  by default are told not to (Sonnet 5, Opus 5, Haiku 5.5, Sonnet 5.5), so a
  rewrite no longer comes back empty after spending its budget thinking; those
  that cannot stop (Opus 5.5 and 5.6, Sonnet 5.6, Fable, Mythos) think at the
  lowest effort, with room for it in the budget. An unknown Claude model gets
  neither a temperature nor a thinking setting, and the same room. `rp init`'s
  connection check follows the same rules.
- An account with no credit left is reported as such, in the terminal and the
  desktop app alike: OpenAI's exhausted quota or balance (HTTP 429, also from
  OpenAI-compatible endpoints) used to read as a rate limit to wait out, and
  Anthropic's "credit balance is too low" (HTTP 400) as a request rejected for
  its model. The provider's answer is still never shown.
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
- A key copied with an invisible character is refused with that reason, typed or
  set as a variable. The network was blamed. `your-key`, the example that
  `rp init` shows, is no longer taken for a key.
- A time limit above 24 days no longer stops every request at once.
- The key of a compatible endpoint replaces an `authorization` header written in
  lower case. Both were sent.
- A model that the provider does not have, that the account may not use or that
  does not write text is named, with what to do: choose another one. The message
  only said "Request rejected (HTTP 404)", or that the key was refused, and sent
  you to a diagnostic that found nothing wrong. When a compatible endpoint finds
  nothing, you are told to check its address, which often ends with `/v1`, then
  the model.
- A text too long for the model says so, and what to do: shorten it, choose a
  model that accepts more, or lower the output limit, whose room counts too.
  OpenAI, Anthropic, DeepSeek and Mistral each refuse it in their own way, and
  the answer was to check the model and the configuration, or to wait a few
  seconds.
- An output limit above what the model can write is named, with where to lower it.
  The advice was to check the model and the configuration, or to try another
  model.
- A request refused with HTTP 403 no longer reads as a refused key: the key may be
  right, and the country, the text or the account's budget at fault. The message
  names all of them. `rp` then exits with code 4, no longer 3.
- A key restricted to some requests, as OpenAI lets you make one, can be saved.
  Requigami checks a key with the list of models, which such a key may not read, and
  refused it although it can rewrite. When it may not rewrite, the message says to
  check what the key may do, no longer that the key is wrong, and `rp` exits with
  code 4 as well.
- The OpenAI models that came after GPT-5, such as `gpt-6.1-sol`, get no
  temperature, which OpenAI refuses from a model that reasons, and their answer
  has room for their thinking. Requigami did not know them and treated them like
  GPT-4.
- The models that show their thinking at Mistral can be read. Their answer comes
  as a list of parts, thoughts and text: streamed, its beginning was lost, and
  otherwise the request ended in "An unexpected error occurred". Anthropic
  answers in several blocks are joined; only the first was kept without
  streaming.
- An OpenAI or Anthropic account that has reached its spending limit says so.
  Depending on the limit, the advice was to wait a few seconds or to check the
  model and the configuration, and neither could help.
- A compatible server that answers in one piece when asked for a stream is read.
  It was said to be unreachable, and so was LM Studio when its address lacked
  `/v1`: the message now says to check the address.
- A provider that sends nothing for five minutes, such as a slow model on your
  own machine, is no longer said to be unreachable. `rp "…"` and the desktop app
  cannot wait longer than that, even with a higher `timeoutMs`, and now say so.
  The interactive interface waits for as long as `timeoutMs` says; it gave up
  after five minutes too.
- Messages call a provider by its name, "OpenAI" and not `openai`, and a
  compatible endpoint by the one you gave it. An endpoint had two: its own when
  it could not be reached, `openai-compatible` when it refused a request.

### Reliability and distribution

- Dependencies with published security advisories were updated. Two of them,
  `cross-spawn` and `ws`, come with `rp`, which gives neither any outside input.
  `npm install -g requigami` brings the corrected versions even without a new
  release; the others only build and test Requigami.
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
  finds `bun.exe`, also when npm installed it. A relative PATH entry is never
  used.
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
