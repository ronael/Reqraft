# Requigami in Codex and Claude Code

Type your request in Codex, Claude Code or another terminal agent as it comes,
press its editor key (**Ctrl+G** in most), and Requigami opens on it and
rewrites it. Change the profile, level or model, look at the diff, then send
the result back with **Ctrl+Y**, or quit with **Ctrl+C** to get your draft back
untouched.

## How it works

Codex, Claude Code and the agents listed below can hand the draft you are
typing to an external editor.
They write it to a file, start the program named by `VISUAL` (or `EDITOR`),
wait for it to finish, then put the file's contents back in their input.

Requigami plays that editor. `rp edit <file>` reads the draft, rewrites it with
your usual provider, profile and level, and writes the result back only if you
keep it. A cancelled or failed rewrite leaves the file as it was, so the agent
gives you your draft back without an error.

To make an agent use `rp edit`, Requigami adds one line per agent to your shell's
start-up file. The line sets `VISUAL` for that agent only: `git commit` and
every other tool keep your editor. If the agent itself runs a command that
opens an editor, such as `git commit` without `-m`, `rp edit` hands that file
to your `EDITOR` untouched: it only rewrites the agent's drafts, Markdown or
plain-text files outside a `.git` directory.

```sh
# >>> requigami agents >>>
function codex { VISUAL="rp edit" command codex "$@"; }
function claude { VISUAL="rp edit" command claude "$@"; }
# <<< requigami agents <<<
```

Nothing is sent to your provider until you press Ctrl+G, and then only the
draft, exactly as a normal `rp` rewrite would send it. Secret detection applies
the same way.

## Reviewing in the app

When the Requigami app is open, Ctrl+G shows the draft in the capsule instead of
the terminal: before and after, the profile and level, and a result you can
touch up. **Replace** sends it back to the agent and brings the terminal to the
front. Your draft stays as it was when you close the capsule, open it for
something else, or press Esc in the terminal. Copying the result does not end
the review.

The review stays in the terminal when the app is closed, when the agent runs
over SSH, and when you give `rp edit` a profile or a level yourself.

Settings › AI agents › Review chooses between the two.

## Reviewing in the terminal

With the app closed, `rp edit` opens the full `rp` interface on your draft and
rewrites it straight away. Everything `rp` offers is there: the profile
(Ctrl+P), the level (Ctrl+L) and the model (Ctrl+O), the diff (Ctrl+D) and the
explanation (Ctrl+E). You can also touch up the draft in the editor and rewrite
it again with Ctrl+G. **Ctrl+Y** sends the result back to the agent; **Ctrl+C**
leaves your draft as it was.

That interface runs on Bun, like `rp` on its own. Without Bun, `rp edit` shows
a shorter review instead: Enter keeps the rewrite, `r` retries, Esc gives your
draft back.

## Turning it on

You need the command-line tool, `rp`, in version 0.7.0 or later: an older one
gives your draft back unchanged. If you only have the desktop app, run this
first:

```sh
npm install -g requigami
```

An older `rp` comes from Reqraft, Requigami's former name. Remove it before, with
`npm uninstall -g @reqraft/cli`: npm refuses to install both.

Then pick whichever way suits you.

- **Desktop app**: Settings › AI agents lists the agents found on your
  computer. **Enable** writes the line, **Copy the line** lets you paste it
  yourself.
- **Command line**: `rp agents` shows the same list and offers the same
  choices. `rp init` asks at the end of the setup.
- **Let your agent do it**: **Copy for your agent** (in the app) or the third
  choice of `rp agents` copies short instructions. Paste them into Codex or
  Claude Code and it installs `rp` if needed, then runs
  `rp agents --enable --yes`.

Open a new terminal tab afterwards: a shell only reads its start-up file when
it starts.

```sh
rp agents                 # list the agents and choose what to do
rp agents --enable --yes  # enable every installed agent, without asking
rp agents --print         # print the lines to paste yourself
rp agents --prompt        # print the instructions for your agent
rp agents --disable       # remove Requigami's lines
```

## Supported agents

| Agent | Command | Shortcut | Note |
|---|---|---|---|
| Codex (OpenAI) | `codex` | Ctrl+G | |
| Claude Code (Anthropic) | `claude` | Ctrl+G | also Ctrl+X Ctrl+E |
| Gemini CLI (Google) | `gemini` | Ctrl+G | version 0.38 or later; an editor chosen with `/editor` takes precedence |
| GitHub Copilot CLI | `copilot` | Ctrl+G | |
| opencode | `opencode` | Ctrl+X E | also `/editor` |
| Kimi Code | `kimi` | Ctrl+G | an editor chosen with `/editor` takes precedence |
| pi | `pi` | Ctrl+G | the `externalEditor` setting takes precedence |
| Mistral Vibe | `vibe` | Ctrl+G | |
| Aider | `aider` | Ctrl+X Ctrl+E | |
| Crush | `crush` | Ctrl+O | reads only `EDITOR`, which its line sets instead of `VISUAL` |
| Grok Build (xAI) | `grok` | Ctrl+G | in minimal mode; in the full interface, "Edit Prompt in External Editor" in the palette |

Not supported, and listed as such when installed:

| Agent | Why |
|---|---|
| Qwen Code | it runs its editor as a single path, with no room for `rp edit` |
| Cursor CLI, Amp | documented, not yet checked in their code |
| goose, Kiro CLI | their editor sends a new prompt instead of handing the draft back |

Checked on 2026-11-25 against each agent's source code, or its documentation
where the code is closed.

## Shells

Requigami writes for the shell named by `SHELL`, or PowerShell on Windows. Use
`rp agents --shell <name>` to choose another one. On macOS and Linux, the
desktop app asks your login shell where its files are, and writes to the same
one. On Windows it writes for Windows PowerShell 5.1: run `rp agents` in
PowerShell 7 to connect that one.

| Shell | File | Line for Codex |
|---|---|---|
| zsh | `~/.zshrc`, or the one in `ZDOTDIR` | `function codex { VISUAL="rp edit" command codex "$@"; }` |
| bash | `~/.bashrc`; on macOS, `~/.bash_profile` or the profile you already have, unless it reads `~/.bashrc` | same as zsh |
| fish | `~/.config/fish/config.fish` | `function codex --wraps codex; VISUAL="rp edit" command codex $argv; end` |
| PowerShell | the profile of the PowerShell that runs `rp`, 5.1 (`Documents/WindowsPowerShell`) or 7 (`Documents/PowerShell`) | a `codex` function that sets `$env:VISUAL` for the call, then restores it |

An alias of yours such as `alias codex="codex --yolo"` keeps working in zsh and
bash, and goes through Requigami too. Any other definition of the command, a
function or an alias to another program, stays as you wrote it: Requigami names
its line and adds nothing. To connect that agent, set `VISUAL` in your own
definition:

```sh
alias claude='VISUAL="rp edit" ~/.claude/local/claude'
```

## When something goes wrong

**"Cannot open external editor: set $VISUAL or $EDITOR before starting Codex."**
This agent was started from a shell that has not read the new line. Quit it,
open a new terminal tab (or run `source ~/.zshrc`), and start it again. With
tmux, panes opened before the change keep their old shell: open a new window.

**"editor exited with status 1."** `rp edit` could not run. Check that
`rp --version` works in that terminal, then `rp doctor`.

**The rewrite failed.** The interface shows why, and Ctrl+C gives your draft
back unchanged. In the shorter review, the reason stays on screen until you
press Enter.

**"The command is already defined on line …"** Your start-up file gives that
command a meaning of its own: see [Shells](#shells).

**"A Requigami block in … is damaged."** One of the two marks around Requigami's
lines is missing, or the block is there twice. Requigami changes nothing until
the file holds one whole block, or none.

**Removing it.** `rp agents --disable`, or **Disable** in Settings › AI agents,
removes Requigami's lines and leaves the rest of the file as it was.
