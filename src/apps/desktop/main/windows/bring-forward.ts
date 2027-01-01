import { app } from "electron";

/**
 * In front, with the keyboard.
 *
 * Requigami is not always the active application: on macOS, a click in the icon's
 * menu or in the panel does not make it so, and a window could open behind the
 * one in use. A minimised window is restored first, or it could stay where it is.
 */
export function bringForward(window: Electron.BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  if (process.platform === "darwin") app.focus({ steal: true });
  window.show();
  window.focus();
}
