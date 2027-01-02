import { spawn } from "node:child_process";
import process from "node:process";
import { RequigamiError } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/**
 * Handing a profile file to the system, so it opens in whatever the user has
 * set for `.json`.
 *
 * Deliberately the platform's own opener rather than `$EDITOR`. Three reasons:
 * it comes with every desktop, so there is no detection to get wrong; the user
 * has already told their system which application edits JSON, and that answer
 * is better than any list this file could keep; and `$EDITOR` is conventionally
 * a *terminal* editor, which would need the TUI to hand over the TTY and take
 * it back — the same territory as the renderer teardown that once left the CLI
 * impossible to quit.
 *
 * The process is detached and unreferenced: the editor outlives this one, the
 * TUI keeps its terminal, and nothing waits for a window to close. Nothing can
 * therefore know when the user saves, which is why the caller reloads the
 * catalogue on its next action instead of pretending to watch the file.
 */

/** The command a platform uses to open a file with its default handler. */
export interface OpenCommand {
  command: string;
  args: readonly string[];
  /** `args` form a command line written for `cmd`, not to be quoted again. */
  verbatim?: boolean;
}

export function systemOpenCommand(file: string, platform: string = process.platform): OpenCommand {
  if (platform === "darwin") return { command: "open", args: [file] };
  if (platform === "win32") {
    // `start` is a shell builtin, not an executable, and its first quoted
    // argument is taken as the window title, hence the empty one. The path is
    // quoted here: left to Node, one without a space is not, and `cmd` cuts it
    // at the `&` of a folder named "R&D". No Windows path holds a quote.
    return { command: "cmd", args: ["/d", "/s", "/c", `"start "" "${file}""`], verbatim: true };
  }
  return { command: "xdg-open", args: [file] };
}

export interface OpenInEditorOptions {
  platform?: string;
  /** Injected by tests so nothing is really launched. Fails when nothing opened. */
  launch?: (command: OpenCommand) => Promise<void>;
}

/**
 * Opens `file` with the system's default application for its type.
 *
 * Throws `profile.not_opened` when nothing did: a server, a container or WSL
 * often has no `xdg-open`, or one that finds no application.
 */
export async function openInEditor(file: string, options: OpenInEditorOptions = {}): Promise<void> {
  try {
    await (options.launch ?? launchDetached)(systemOpenCommand(file, options.platform));
  } catch (error) {
    throw new RequigamiError("profile.not_opened", EXIT_CODES.GENERAL_ERROR, {
      params: { path: file },
      cause: error,
    });
  }
}

/**
 * How long an opener has to say it failed.
 *
 * It leaves at once, with a code, when it found nothing to open the file with.
 * Some versions of `xdg-open` run the editor themselves and end with it: still
 * there after this delay, they did their work.
 */
const REFUSAL_DELAY_MS = 2_000;

export function launchDetached(
  { command, args, verbatim = false }: OpenCommand,
  refusalDelayMs = REFUSAL_DELAY_MS,
): Promise<void> {
  // Resolved from the PATH, as `auth/credentials.ts` already does for
  // `secret-tool`: these openers have no stable absolute path across platforms
  // and installs, and `rp` is itself resolved from this same PATH — an attacker
  // who controls it has already won. The command is one of three fixed
  // literals; only the file path varies, and it comes from a validated profile
  // id, never from a profile's contents.
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      detached: true,
      stdio: "ignore",
      windowsVerbatimArguments: verbatim,
    });
    // Unreferenced so an open editor never keeps this process alive.
    child.unref();
    setTimeout(resolve, refusalDelayMs).unref();
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ended with code ${String(code)}`));
    });
  });
}
