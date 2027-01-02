import { BrowserWindow, screen } from "electron";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { SettingsTabId } from "@/apps/desktop/shared/ipc-contract.js";
import { t } from "../i18n.js";
import { bringForward } from "./bring-forward.js";
import { sizeOnScreen, type Size } from "./placement.js";

/**
 * Settings window (DESKTOP.md §3, §4.3): a normal framed window, not a panel.
 * The renderer follows the full desktop mockup: title bar, sidebar, content
 * pane and status bar, which needs real width rather than the old compact tab
 * surface.
 */
const SETTINGS_SIZE: Size = { width: 900, height: 680 };
const SETTINGS_MIN_SIZE: Size = { width: 760, height: 540 };

export interface SettingsWindowOptions {
  preloadPath: string;
  /** `rq://` URL of the renderer, surface already applied. */
  rendererUrl: string;
  devServerUrl?: string;
}

export function createSettingsWindow(options: SettingsWindowOptions): Electron.BrowserWindow {
  const window = new BrowserWindow({
    ...sizeOnScreen(SETTINGS_SIZE, SETTINGS_MIN_SIZE, screen.getPrimaryDisplay().workArea),
    resizable: true,
    show: false,
    title: t("main.settingsTitle"),
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    autoHideMenuBar: true,
    webPreferences: {
      preload: options.preloadPath,
      // Non-negotiable (DESKTOP.md §2.3).
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  window.once("ready-to-show", () => {
    bringForward(window);
  });

  void window.loadURL(options.devServerUrl ?? options.rendererUrl);
  return window;
}

/** The Settings window, one at a time. */
export interface SettingsOpener {
  /** Opens it on `tab`, or brings it back as it is when it is already open. */
  readonly open: (tab?: string) => void;
  /** The same, and an open one moves to `tab`: for a request that means nothing on another page. */
  readonly openAt: (tab: SettingsTabId) => void;
  /** The open window, or null. */
  readonly current: () => Electron.BrowserWindow | null;
}

/**
 * One Settings window at a time: a second request brings the open one back.
 *
 * With `open`, a tab only applies to a window this call opens. An open window
 * shows what someone chose to look at, and moving them to another tab would
 * lose it.
 */
export function createSettingsOpener(
  preloadPath: string,
  urls: (
    params: Readonly<Record<string, string>>,
  ) => Pick<SettingsWindowOptions, "rendererUrl" | "devServerUrl">,
): SettingsOpener {
  let window: Electron.BrowserWindow | null = null;
  const openWindow = (): Electron.BrowserWindow | null =>
    window?.isDestroyed() === false ? window : null;

  const open = (tab?: string): void => {
    const existing = openWindow();
    if (existing !== null) {
      bringForward(existing);
      return;
    }
    const opened = createSettingsWindow({
      preloadPath,
      ...urls(tab === undefined ? {} : { tab }),
    });
    opened.on("closed", () => {
      if (window === opened) window = null;
    });
    window = opened;
  };

  return {
    open,
    openAt: (tab) => {
      openWindow()?.webContents.send(IPC_CHANNELS.settingsTabAsked, tab);
      open(tab);
    },
    current: () => window,
  };
}
