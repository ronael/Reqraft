import { execFile, spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

/** In real pixels, whatever the scale of the screen. */
export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface NativeWindow {
  readonly window: number;
  readonly process: number;
  readonly title: string;
  readonly className: string;
  readonly bounds: Edges;
  /** The screen it is on, without the taskbar. */
  readonly workArea: Edges;
}

export interface ClipboardContent {
  readonly text: string | null;
  readonly richText: boolean;
  readonly html: boolean;
  /** `width x height`, or null. */
  readonly image: string | null;
  /** Counted by Windows: the same number twice means nothing was copied in between. */
  readonly changes: number;
}

interface Target {
  readonly window: number;
}

/** What `driver.cs` answers to, and with what. */
interface Commands {
  open: {
    parameters: {
      kind: "classic" | "slow";
      title: string;
      text: string;
      left: number;
      top: number;
      copyDelay?: number;
      pasteDelay?: number;
      readOnly?: boolean;
    };
    result: number;
  };
  field: { parameters: Target; result: string };
  select: { parameters: Target & { what: "all" | "nothing" }; result: null };
  keepClipboard: { parameters: object; result: null };
  giveClipboardBack: { parameters: object; result: null };
  readClipboard: { parameters: object; result: ClipboardContent };
  /** `image` is the side of a square to draw. */
  writeClipboard: {
    parameters: { text?: string; richText?: string; image?: number };
    result: null;
  };
  /** `arguments` is one string, quoted as on a command line. */
  launch: { parameters: { file: string; arguments: string }; result: null };
  /** Keys held together, such as `ctrl+alt+r`. */
  press: { parameters: { keys: string; hold?: number }; result: null };
  type: { parameters: { text: string }; result: null };
  click: { parameters: Target & { x: number; y: number }; result: null };
  /** A click in the middle of the window, or at the given point. */
  activate: { parameters: Target & { x?: number; y?: number }; result: null };
  foreground: { parameters: object; result: NativeWindow | null };
  find: { parameters: { title: string }; result: NativeWindow[] };
  focusedElement: {
    parameters: object;
    result: {
      className: string;
      controlType: string;
      readable: boolean;
      selectedLength: number;
    };
  };
  screenshot: { parameters: Target & { path: string }; result: null };
  minimize: { parameters: Target; result: null };
  close: { parameters: Target; result: null };
}

interface Answer {
  readonly id: number;
  readonly result?: unknown;
  readonly error?: string;
}

const ANSWER_TIMEOUT_MS = 20_000;

/** `driver.cs`, compiled and started: the suite's keyboard, mouse, eyes and clipboard. */
export class WindowsDriver {
  private nextId = 1;
  private readonly waiting = new Map<number, (answer: Answer) => void>();

  private constructor(private readonly child: ChildProcessByStdio<Writable, Readable, null>) {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const answer = JSON.parse(line) as Answer;
      this.waiting.get(answer.id)?.(answer);
      this.waiting.delete(answer.id);
    });
  }

  /** `directory` receives the compiled helper. */
  static async start(directory: string): Promise<WindowsDriver> {
    const executable = await compile(directory);
    return new WindowsDriver(spawn(executable, [], { stdio: ["pipe", "pipe", "inherit"] }));
  }

  async ask<Name extends keyof Commands>(
    command: Name,
    ...[parameters]: object extends Commands[Name]["parameters"]
      ? [parameters?: Commands[Name]["parameters"]]
      : [parameters: Commands[Name]["parameters"]]
  ): Promise<Commands[Name]["result"]> {
    const id = this.nextId;
    this.nextId += 1;
    const answer = await new Promise<Answer>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`The helper did not answer "${command}".`));
      }, ANSWER_TIMEOUT_MS);
      this.waiting.set(id, (received) => {
        clearTimeout(timeout);
        resolve(received);
      });
      this.child.stdin.write(`${JSON.stringify({ ...parameters, id, command })}\n`);
    });
    if (answer.error !== undefined) throw new Error(`${command}: ${answer.error}`);
    return answer.result as Commands[Name]["result"];
  }

  /** The helper leaves with its windows once its input closes. */
  async stop(): Promise<void> {
    if (this.child.exitCode !== null) return;
    const exited = new Promise((resolve) => this.child.once("exit", resolve));
    this.child.stdin.end();
    await exited;
  }
}

/** With the C# compiler every Windows carries in its .NET Framework. */
async function compile(directory: string): Promise<string> {
  const framework = path.join(
    process.env.WINDIR ?? String.raw`C:\Windows`,
    String.raw`Microsoft.NET\Framework64\v4.0.30319`,
  );
  const executable = path.join(directory, "driver.exe");
  await mkdir(directory, { recursive: true });
  try {
    await run(
      path.join(framework, "csc.exe"),
      [
        "/nologo",
        "/utf8output",
        "/target:winexe",
        `/out:${executable}`,
        `/lib:${path.join(framework, "WPF")}`,
        "/reference:System.Drawing.dll",
        "/reference:System.Web.Extensions.dll",
        "/reference:System.Windows.Forms.dll",
        "/reference:UIAutomationClient.dll",
        "/reference:UIAutomationTypes.dll",
        "/reference:WindowsBase.dll",
        fileURLToPath(new URL("driver.cs", import.meta.url)),
      ],
      { windowsHide: true },
    );
  } catch (cause) {
    // The compiler writes its errors on stdout.
    const { stdout } = cause as { stdout?: string };
    throw new Error(`driver.cs does not compile.\n${stdout ?? ""}`, { cause });
  }
  return executable;
}
