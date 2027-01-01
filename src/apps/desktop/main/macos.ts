import { execFile } from "node:child_process";
import { t } from "./i18n.js";
import { DisturbedError, NothingTypedError, type DesktopNativeBridge } from "./native-bridge.js";
import { permissionOf } from "./native-permission.js";

/**
 * AppleScript bridges — the macOS keyboard-injection channel.
 *
 * `osascript` plays the role DESKTOP.md §5.3 reserves for a native module:
 * same Accessibility permission, nothing to compile. Proven by the spike; the
 * native module question only comes back with the Linux port.
 *
 * The runner is injected so the whole module is testable without macOS.
 */

export type OsascriptLanguage = "AppleScript" | "JavaScript";

export interface OsascriptOptions {
  timeoutMs?: number;
  language?: OsascriptLanguage;
}

export type OsascriptRunner = (script: string, options?: OsascriptOptions) => Promise<string>;

/**
 * osascript was stopped before it answered.
 *
 * The first question ever asked to System Events ends here: macOS asks whether
 * Requigami may control it, and the question waits for the person.
 */
export class MacosNoAnswerError extends Error {
  constructor() {
    super(t("main.macosNoAnswer"));
  }
}

/** `36:90: execution error: Error: …` only says where the script stopped. */
function withoutPosition(message: string): string {
  return message.replace(/^(?:\d+:\d+: )?execution error: (?:Error: )*/, "");
}

export function createOsascriptRunner(exec: typeof execFile = execFile): OsascriptRunner {
  return (script, { timeoutMs = 3000, language = "AppleScript" } = {}) =>
    new Promise((resolve, reject) => {
      exec(
        "osascript",
        ["-l", language, "-e", script],
        { timeout: timeoutMs },
        (error, stdout, stderr) => {
          if (error) {
            // Stopped at the time limit, it wrote nothing, and Node's message
            // is the command line: the whole script.
            const stopped = error.killed === true;
            const message = withoutPosition(stderr.trim()) || error.message;
            reject(stopped ? new MacosNoAnswerError() : new Error(message));
            return;
          }
          resolve(stdout.trim());
        },
      );
    });
}

/**
 * Reads the focused element's selected text through the accessibility API.
 *
 * JavaScript for Automation reaches `AXUIElementCopyAttributeValue` directly,
 * so the read needs Accessibility only, not Automation of System Events, and
 * leaves the clipboard alone. Attribute names must be NSStrings (`$("…")`): a
 * plain JS string is rejected as an illegal argument. The messaging timeout
 * drops from six seconds to half a second, so an app that does not answer
 * cannot hold the shortcut. The text travels as JSON, which keeps its exact
 * whitespace through the runner's trim.
 *
 * `-25212` is how an element says that it has no selection to give just now,
 * which is not the same as an application that gives none, or does not answer.
 *
 * The framework name goes through a variable in both scripts: written as a
 * literal, `ObjC.import("…")` reads like a dynamic import to the guard that
 * checks the main bundle only loads packages the app ships.
 */
export const READ_SELECTION_SCRIPT = String.raw`
const framework = "ApplicationServices";
ObjC.import(framework);
function run() {
  const system = $.AXUIElementCreateSystemWide();
  $.AXUIElementSetMessagingTimeout(system, 0.5);
  const focused = Ref();
  if ($.AXUIElementCopyAttributeValue(system, $("AXFocusedUIElement"), focused) !== 0) {
    return JSON.stringify({ text: null });
  }
  const selected = Ref();
  const error = $.AXUIElementCopyAttributeValue(focused[0], $("AXSelectedText"), selected);
  if (error !== 0) return JSON.stringify({ text: error === -25212 ? "" : null });
  const text = ObjC.castRefToObject(selected[0]).js;
  return JSON.stringify({ text: typeof text === "string" ? text : null });
}
`;

/** How long the keys of a shortcut may stay down before Requigami gives up. */
const RELEASE_LIMIT_MS = 2000;
/**
 * That wait, and what `osascript` takes to start and type. Stopped earlier, it
 * could have typed already, and the paste was told as failed.
 */
const KEYSTROKE_LIMIT_MS = RELEASE_LIMIT_MS + 3000;

/** What the script below prints when it typed nothing. */
const HELD = "held";
const DISTURBED = "disturbed";

/**
 * Types ⌘<letter> once Shift, Control, Option and Command are released.
 *
 * Those are bits 17 to 20 (`0x1e0000`) of the HID system state that
 * `CGEventSourceFlagsState(1)` reports. CoreGraphics adds about 10 ms to the
 * osascript start; AppKit's `NSEvent.modifierFlags` from AppleScript cost
 * 250 ms on every copy and paste. Typed with one of them down, the shortcut is
 * another one, which the application ignores: the capture found nothing, or
 * the replacement was announced and never made. So nothing is typed past the
 * limit, and the capsule says why.
 *
 * With `since`, nothing is typed either after a click (events 1 and 3), a key
 * (10) or one of those four (12) since then. ⌘Tab changes the application in
 * front as Command is released, which is when the wait above ends.
 */
export function keystrokeScript(letter: "c" | "v", since?: number): string {
  const unlessDisturbed =
    since === undefined
      ? ""
      : String.raw`
  const elapsed = (Date.now() - ${String(since)}) / 1000;
  const happened = (event) => $.CGEventSourceSecondsSinceLastEventType(1, event) < elapsed;
  if ([1, 3, 10, 12].some(happened)) return "${DISTURBED}";`;
  return String.raw`
const framework = "CoreGraphics";
ObjC.import(framework);
function run() {
  const held = () => ($.CGEventSourceFlagsState(1) & 0x1e0000) !== 0;
  const limit = Date.now() + ${String(RELEASE_LIMIT_MS)};
  while (held() && Date.now() < limit) delay(0.015);
  if (held()) return "${HELD}";${unlessDisturbed}
  Application("System Events").keystroke("${letter}", { using: "command down" });
}
`;
}

/**
 * Prints `<process id>, <name>`: `osascript` separates list items with a comma.
 *
 * The parentheses carry the meaning. Without them, AppleScript reads the two
 * properties of the first process it finds, then applies `whose` to that pair:
 * the question fails whatever the application in front, and nothing is ever
 * replaced.
 */
export const FRONTMOST_PROCESS_SCRIPT =
  'tell application "System Events" to get {unix id, name} of (first application process whose frontmost is true)';

/**
 * Designates the process by its id, never by its name. Two running apps can
 * share a name — every Electron app in development is "Electron" — and
 * System Events would take the first. A name is also the application's own
 * text: written into a script, its quotation marks would end the string and
 * the rest would run with Requigami's permissions.
 */
export function bringToFrontScript(processId: number): string {
  return `tell application "System Events" to set frontmost of (first application process whose unix id is ${String(processId)}) to true`;
}

/** Programs named after nothing the person knows: Warp calls its own `stable`. */
const APP_NAMES: ReadonlyMap<string, string> = new Map([["stable", "Warp"]]);

export function createMacosBridge(
  run: OsascriptRunner,
  wait: (ms: number) => Promise<void> = delay,
): DesktopNativeBridge {
  /** The process behind each name `frontmostApp` returned, for `activateApp`. */
  const rememberedProcesses = new Map<string, number>();

  async function frontmostProcess(): Promise<{ id: number; name: string }> {
    const output = await run(FRONTMOST_PROCESS_SCRIPT);
    const [, id, name] = /^(\d+), (.+)$/s.exec(output) ?? [];
    if (id === undefined || name === undefined) {
      throw new Error(t("main.macosNoActiveApp"));
    }
    return { id: Number(id), name };
  }

  async function frontmostApp(): Promise<string> {
    const { id, name: program } = await frontmostProcess();
    const name = APP_NAMES.get(program) ?? program;
    rememberedProcesses.set(name, id);
    return name;
  }

  async function activateApp(name: string, timeoutMs = 1500): Promise<boolean> {
    const processId = rememberedProcesses.get(name);
    if (processId === undefined) return false;

    const isInFront = async (): Promise<boolean> => (await frontmostProcess()).id === processId;
    try {
      // Always, even when it already has the front for System Events: a click in
      // the capsule makes Requigami the active application, and System Events goes
      // on naming the one that has the menu bar. The keyboard stayed in Requigami.
      await run(bringToFrontScript(processId));
    } catch (error) {
      // What is in front decides, not this answer. A missing permission would
      // stop the paste as well, and has to be named.
      if (permissionOf(error) !== null) throw error;
      return await isInFront();
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await isInFront()) {
        return true;
      }
      await wait(20);
    }
    return false;
  }

  async function readSelection(): Promise<string | null> {
    try {
      const output = await run(READ_SELECTION_SCRIPT, { language: "JavaScript", timeoutMs: 1500 });
      return parseSelection(output);
    } catch {
      // No Accessibility grant, an app that does not answer, a slow start:
      // the simulated copy is the fallback, and it reports permission errors.
      return null;
    }
  }

  async function sendKeystroke(letter: "c" | "v", since?: number): Promise<void> {
    const answer = await run(keystrokeScript(letter, since), {
      language: "JavaScript",
      timeoutMs: KEYSTROKE_LIMIT_MS,
    });
    if (answer === HELD) throw new NothingTypedError(t("main.keysHeld"));
    if (answer === DISTURBED) throw new DisturbedError(t("main.selectionChanged"));
  }

  async function probe(): Promise<void> {
    await frontmostProcess();
  }

  return { frontmostApp, activateApp, readSelection, sendKeystroke, copiesToCheck: true, probe };
}

/** `{ "text": "…" }` from the read script; anything else counts as unreadable. */
export function parseSelection(output: string): string | null {
  try {
    const value: unknown = JSON.parse(output);
    if (typeof value !== "object" || value === null) return null;
    const text = (value as { text?: unknown }).text;
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
