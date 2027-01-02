import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { t } from "./i18n.js";
import { windowsHelperProgram } from "./windows-helper-program.js";

/**
 * The PowerShell that reads the source window, copies, pastes and brings that
 * window back, kept open as long as Requigami runs.
 *
 * It used to start again for each of these: PowerShell, its modules and a C#
 * compile, one to two seconds between the shortcut and the capsule. Kept open,
 * it takes about 70 MB of memory and answers in a few milliseconds.
 *
 * One request per line on its input, one answer per line on its output, in
 * JSON. It leaves when its input closes, so never after Requigami, even a Requigami
 * that crashed.
 */

/** The window a text comes from. */
export interface WindowsSource {
  readonly process: number;
  /** The process, without `.exe`. */
  readonly name: string;
  /** The window handle: a process can own several windows. */
  readonly window: number;
  /** What kind of window it is, which tells a terminal from the others. */
  readonly windowClass: string;
}

/** What the helper answers to, and with what. `limit` is in milliseconds. */
interface Commands {
  /** The window in front once the shortcut's keys are up, null when there is none. */
  source: { parameters: object; result: WindowsSource | null };
  /** Null when the application does not expose its selection within `limit`. */
  selection: { parameters: { limit: number }; result: string | null };
  /**
   * Virtual key codes: one key pressed while another is held, in `window`.
   * Nothing is pressed when a key of the shortcut stayed down ("held"), or when
   * another window came to the front ("elsewhere").
   */
  press: {
    parameters: { held: number; pressed: number; window: number };
    result: "pressed" | "held" | "elsewhere";
  };
  /** Whether the window is in front again within `limit`. */
  activate: { parameters: { window: number; process: number; limit: number }; result: boolean };
}

export type AskWindows = <Name extends keyof Commands>(
  command: Name,
  parameters: Commands[Name]["parameters"],
) => Promise<Commands[Name]["result"]>;

/** A computer that has just started can take over five seconds. */
const START_TIMEOUT_MS = 20_000;

/** Past a command's own limit. Only a helper that is stuck takes that long. */
const ANSWER_TIMEOUT_MS = 5000;

/** The answer nobody asks for: the helper is compiled and listens. */
const READY_ID = 0;

/** Enough for PowerShell to explain why it could not start. */
const COMPLAINT_LENGTH = 2000;

/** Starts the helper at once: the first shortcut must not wait for it. */
export function startWindowsHelper(
  start: () => ChildProcessWithoutNullStreams = startPowershell,
): AskWindows {
  let current: HelperProcess | null = null;

  /** The helper, or a new one when the last one ended. */
  async function running(): Promise<HelperProcess> {
    current ??= follow(start(), () => {
      current = null;
    });
    const helper = current;
    await helper.ready;
    return helper;
  }

  // A failure is not lost: the first question tries again, and gets the reason.
  running().catch(() => undefined);

  return async <Name extends keyof Commands>(
    command: Name,
    parameters: Commands[Name]["parameters"],
  ) => {
    const helper = await running();
    return (await helper.ask(command, parameters)) as Commands[Name]["result"];
  };
}

/** Exported for its tests on Windows. */
export function startPowershell(): ChildProcessWithoutNullStreams {
  const windows = process.env.SystemRoot ?? String.raw`C:\Windows`;
  return spawn(
    path.win32.join(windows, String.raw`System32\WindowsPowerShell\v1.0\powershell.exe`),
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Mta",
      "-Command",
      windowsHelperProgram(process.pid),
    ],
    // Not from Requigami's own folder, which an uninstall has to remove.
    { cwd: windows, windowsHide: true },
  );
}

interface HelperProcess {
  readonly ready: Promise<unknown>;
  ask(command: string, parameters: object): Promise<unknown>;
}

interface Answer {
  readonly id: number;
  readonly result?: unknown;
  readonly error?: string;
}

interface Waiting {
  readonly resolve: (result: unknown) => void;
  readonly reject: (reason: Error) => void;
}

/** One PowerShell, from its start to its end. */
function follow(child: ChildProcessWithoutNullStreams, onEnd: () => void): HelperProcess {
  const waiting = new Map<number, Waiting>();
  let lastId = READY_ID;
  let complaint = "";
  let ended = false;

  function end(reason: Error): void {
    if (!ended) {
      ended = true;
      onEnd();
      child.kill();
    }
    for (const { reject } of waiting.values()) reject(reason);
    waiting.clear();
  }

  function answerTo(id: number, timeoutMs: number): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const timeout = setTimeout(() => {
        end(noAnswer());
      }, timeoutMs);
      waiting.set(id, {
        resolve: (result) => {
          clearTimeout(timeout);
          resolve(result);
        },
        reject: (reason) => {
          clearTimeout(timeout);
          reject(reason);
        },
      });
    });
  }

  function receive(line: string): void {
    const answer = parseAnswer(line);
    if (answer === null) return;
    const asker = waiting.get(answer.id);
    waiting.delete(answer.id);
    if (answer.error === undefined) asker?.resolve(answer.result);
    else asker?.reject(new Error(answer.error));
  }

  child.on("error", end);
  child.once("close", () => {
    end(complaint.trim() === "" ? noAnswer() : new Error(complaint.trim()));
  });
  createInterface({ input: child.stdout }).on("line", receive);
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    complaint = (complaint + text).slice(0, COMPLAINT_LENGTH);
  });
  // Writing to a PowerShell that has just ended: `close` follows.
  child.stdin.on("error", () => undefined);

  return {
    ready: answerTo(READY_ID, START_TIMEOUT_MS),
    ask: (command, parameters) => {
      const { limit = 0 } = parameters as { limit?: number };
      lastId += 1;
      const answer = answerTo(lastId, limit + ANSWER_TIMEOUT_MS);
      child.stdin.write(`${JSON.stringify({ ...parameters, id: lastId, command })}\n`);
      return answer;
    },
  };
}

/** Null for a line of PowerShell's own, such as a warning. */
function parseAnswer(line: string): Answer | null {
  try {
    return JSON.parse(line) as Answer;
  } catch {
    return null;
  }
}

function noAnswer(): Error {
  return new Error(t("main.windowsNoAnswer"));
}
