import { BrowserWindow, app } from "electron";

export interface HiddenWindows {
  /** Before the capsule or the panel shows. */
  keepAway(): void;
  /** Shows again the windows that were kept away. False when there was none. */
  bringBack(): boolean;
}

/**
 * Leaves the windows hidden with ⌘H out of the way of the capsule and the panel.
 *
 * As soon as a hidden application shows one window, macOS shows all of them
 * again: the window hidden on purpose came back with the capsule, just behind
 * the one in use. Put aside first, it comes back with Requigami itself, from the
 * Dock or with ⌘Tab.
 *
 * `openWindows` gives the windows someone works in, the first one to come back
 * to first.
 */
export function createHiddenWindows(
  openWindows: () => readonly (Electron.BrowserWindow | null)[],
): HiddenWindows {
  let away: Electron.BrowserWindow[] = [];

  function bringBack(): boolean {
    const back = away.filter((window) => !window.isDestroyed());
    away = [];
    // The window that was asked for, if any, stays in front of the others.
    const front = BrowserWindow.getFocusedWindow() ?? back[0];
    for (const window of back) window.showInactive();
    if (back.length > 0) front?.focus();
    return back.length > 0;
  }

  app.on("did-become-active", bringBack);

  return {
    keepAway() {
      if (process.platform !== "darwin" || !app.isHidden()) return;
      // A minimised window stays in the Dock, and a full-screen one in its own space.
      away = openWindows()
        .filter((window) => window !== null)
        .filter((window) => !window.isMinimized() && !window.isFullScreen());
      for (const window of away) window.hide();
    },
    bringBack,
  };
}
