import { t } from "./i18n.js";
import { DisturbedError, NothingTypedError, type DesktopNativeBridge } from "./native-bridge.js";
import type { AskWindows, WindowsSource } from "./windows-helper.js";

/**
 * Windows selection bridge.
 *
 * The helper does what needs Windows itself (windows-helper.ts). Here is what
 * Requigami decides: which window to go back to, and which keys copy and paste
 * there. Capture orchestration and clipboard restoration remain in
 * CaptureService like they do on macOS.
 */

/** Past this, the capture copies instead. */
const SELECTION_LIMIT_MS = 800;

/** Virtual key codes: `held` stays down while `pressed` is pressed. */
interface Keys {
  readonly held: number;
  readonly pressed: number;
}

type CopyPasteKeys = Readonly<Record<"c" | "v", Keys>>;

const SHIFT = 0x10;
const CTRL = 0x11;
const INSERT = 0x2d;

const APPLICATION_KEYS: CopyPasteKeys = {
  c: { held: CTRL, pressed: 0x43 },
  v: { held: CTRL, pressed: 0x56 },
};

/**
 * Ctrl+Insert and Shift+Insert, the keys the terminals below copy and paste
 * with.
 *
 * In a terminal, Ctrl+C with nothing selected interrupts the running command:
 * the capture shortcut pressed over a build would have stopped it.
 */
const TERMINAL_KEYS: CopyPasteKeys = {
  c: { held: CTRL, pressed: INSERT },
  v: { held: SHIFT, pressed: INSERT },
};

const TERMINAL_WINDOW_CLASSES: ReadonlySet<string> = new Set([
  // The classic console, which Command Prompt and PowerShell open in.
  "ConsoleWindowClass",
  // Windows Terminal.
  "CASCADIA_HOSTING_WINDOW_CLASS",
  // Git Bash, MSYS2 and Cygwin.
  "mintty",
  "PuTTY",
]);

export function createWindowsBridge(ask: AskWindows): DesktopNativeBridge {
  const rememberedSources = new Map<string, WindowsSource>();
  /**
   * The window the next key goes to: the last one read or brought back. Kept as
   * a promise: when that read failed no key is sent, and the capsule says why.
   */
  let target: Promise<WindowsSource> | null = null;

  async function activeWindow(): Promise<WindowsSource> {
    const source = await ask("source", {});
    if (source === null) throw new Error(t("main.windowsNoActiveWindow"));
    return source;
  }

  async function readSource(): Promise<WindowsSource> {
    const source = await activeWindow();
    rememberedSources.set(source.name, source);
    return source;
  }

  return {
    frontmostApp: async () => {
      target = readSource();
      return (await target).name;
    },
    activateApp: async (name, timeoutMs = 1500) => {
      const source = rememberedSources.get(name);
      if (source === undefined) return false;
      target = Promise.resolve(source);
      return await ask("activate", {
        window: source.window,
        process: source.process,
        limit: timeoutMs,
      });
    },
    readSelection: async () => {
      await target;
      return await ask("selection", { limit: SELECTION_LIMIT_MS });
    },
    sendKeystroke: async (letter) => {
      target ??= readSource();
      const { window, windowClass } = await target;
      const keys = TERMINAL_WINDOW_CLASSES.has(windowClass) ? TERMINAL_KEYS : APPLICATION_KEYS;
      const answer = await ask("press", { ...keys[letter], window });
      if (answer === "held") throw new NothingTypedError(t("main.keysHeld"));
      if (answer === "elsewhere") throw new DisturbedError(t("main.selectionChanged"));
    },
    // A terminal missing from the list above would stop its command.
    copiesToCheck: false,
    probe: async () => {
      await activeWindow();
    },
  };
}
