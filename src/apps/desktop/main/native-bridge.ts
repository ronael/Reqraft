import { t } from "./i18n.js";

/**
 * Native bridge used by the desktop capture flow.
 *
 * The contract deliberately stays platform-neutral: CaptureService knows how
 * to orchestrate copy, focus restoration and paste, while each adapter owns
 * the operating-system APIs required to perform those actions.
 */
export interface DesktopNativeBridge {
  /** User-facing name of the process that currently owns the foreground window. */
  frontmostApp: () => Promise<string>;
  /** Brings back what `frontmostApp` saw under `name`: on Windows, that exact window. */
  activateApp: (name: string, timeoutMs?: number) => Promise<boolean>;
  /**
   * The focused element's selected text, read through the accessibility API
   * without touching the clipboard. `null` when the application does not
   * expose it — Chromium and Electron apps, terminals, Java — or when the
   * read fails: the caller then falls back to a simulated copy.
   */
  readSelection: () => Promise<string | null>;
  /**
   * Types ⌘C / ⌘V (Ctrl on Windows), never while the shortcut's modifier keys
   * are still down. Typed then, ⌘C arrives as ⌘⌃C, which most apps ignore, and
   * Ctrl+C as Ctrl+Alt+C, which types a character on many keyboard layouts.
   * Both systems wait here. Windows also waits in `frontmostApp`, which the
   * capture always runs first.
   */
  sendKeystroke: (letter: "c" | "v") => Promise<void>;
  /**
   * Asks what every capture asks first, for the diagnostic, and fails the same
   * way. Nothing is remembered: a capture may be open meanwhile.
   */
  probe: () => Promise<void>;
}

/**
 * Linux: nothing reads or types into another application yet. The capsule says
 * so and works with what is written in it or on the clipboard.
 */
export function createUnsupportedBridge(): DesktopNativeBridge {
  const unsupported = (): Promise<never> => Promise.reject(new Error(t("main.captureUnsupported")));
  return {
    frontmostApp: unsupported,
    activateApp: unsupported,
    readSelection: unsupported,
    sendKeystroke: unsupported,
    probe: unsupported,
  };
}
