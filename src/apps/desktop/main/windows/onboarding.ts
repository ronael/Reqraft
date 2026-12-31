import { BrowserWindow, screen } from "electron";
import { t } from "../i18n.js";
import { bringForward } from "./bring-forward.js";
import { sizeOnScreen, type Size } from "./placement.js";

/**
 * Onboarding window: what someone sees when they installed the application and
 * nothing else.
 *
 * A normal framed window rather than a panel, because it is the first thing
 * this person meets and it has to look like an application rather than a
 * transient overlay. Narrower and shorter than the settings window: it asks a
 * handful of questions in one column, and giving it the settings' width would
 * leave the form stranded in empty space.
 */
const ONBOARDING_SIZE: Size = { width: 680, height: 600 };
const ONBOARDING_MIN_SIZE: Size = { width: 560, height: 520 };

export interface OnboardingWindowOptions {
  preloadPath: string;
  /** `rq://` URL of the renderer, surface already applied. */
  rendererUrl: string;
  devServerUrl?: string;
}

export function createOnboardingWindow(options: OnboardingWindowOptions): Electron.BrowserWindow {
  const window = new BrowserWindow({
    ...sizeOnScreen(ONBOARDING_SIZE, ONBOARDING_MIN_SIZE, screen.getPrimaryDisplay().workArea),
    resizable: true,
    show: false,
    title: t("main.onboardingTitle"),
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    autoHideMenuBar: true,
    webPreferences: {
      preload: options.preloadPath,
      // Non-negotiable (DESKTOP.md §2.3), and all the more so here: this is
      // the window a credential is typed into.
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

/** The setup window, one at a time. It also carries the discovery of the app. */
export interface OnboardingOpener {
  /** Opens it, straight on the discovery when asked, or brings it back as it is. */
  readonly open: (onDiscovery?: boolean) => void;
  /** The open window, or null. */
  readonly current: () => Electron.BrowserWindow | null;
}

export function createOnboardingOpener(
  preloadPath: string,
  urls: (
    params?: Readonly<Record<string, string>>,
  ) => Pick<OnboardingWindowOptions, "rendererUrl" | "devServerUrl">,
): OnboardingOpener {
  let window: Electron.BrowserWindow | null = null;
  return {
    open: (onDiscovery = false) => {
      if (window !== null && !window.isDestroyed()) {
        bringForward(window);
        return;
      }
      window = createOnboardingWindow({
        preloadPath,
        ...urls(onDiscovery ? { tour: "1" } : undefined),
      });
      window.on("closed", () => {
        window = null;
      });
    },
    current: () => window,
  };
}
