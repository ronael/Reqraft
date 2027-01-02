import { BrowserWindow, app } from "electron";

/**
 * Closes a window whose page stopped, for want of memory or in a crash.
 *
 * Nothing brings such a page back, and nothing in it answers, not even Escape:
 * the capsule opened empty until Requigami was restarted. Every window is built
 * again when it is next asked for, except the panel. That one is only hidden,
 * and loads its page again as it opens: Windows quits an application that has
 * no window left.
 */
export function closeWindowsWithoutPage(panel: Electron.BrowserWindow): void {
  app.on("render-process-gone", (_event, contents) => {
    const window = BrowserWindow.fromWebContents(contents);
    if (window === null || window.isDestroyed()) return;
    if (window === panel) window.hide();
    else window.destroy();
  });
}
