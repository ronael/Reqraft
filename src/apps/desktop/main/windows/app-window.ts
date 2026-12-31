import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BrowserWindow, app, screen } from "electron";
import type {
  AppWindowDraft,
  AppWindowPendingResponse,
  AppWindowSession,
  RepromptResult,
  WindowOpenAppResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { RunEventSender } from "../reprompt-service.js";
import {
  APP_WINDOW_MIN_SIZE,
  appWindowSession,
  centerInWorkArea,
  fitAppWindowSize,
  parseSavedSize,
} from "./app-window-geometry.js";
import type { Size } from "./placement.js";

/**
 * La fenêtre Reqraft : le contenu du panneau, dans une fenêtre ordinaire.
 *
 * Le panneau tient en 320 × 260, s'accroche à l'icône et se cache quand on
 * clique ailleurs, selon la préférence. Pour écrire ou relire un texte long,
 * il faut une vraie fenêtre : redimensionnable, qui reste où on la laisse, et
 * que l'on retrouve comme n'importe quelle application — dans le Dock et ⌘Tab
 * sur macOS, dans la barre des tâches sous Windows — tant qu'elle est ouverte.
 *
 * Fermer la détruit, comme les Réglages : c'est ce qui la retire du Dock et de
 * la barre des tâches, et un run qu'elle avait lancé s'arrête avec elle. Sa
 * taille, elle, est gardée d'une ouverture et d'un lancement à l'autre.
 */

/** Le fond du renderer, posé aussi sur la fenêtre : rien de blanc au redimensionnement. */
const APP_WINDOW_BACKGROUND = "#0b0b10";

export interface AppWindowOptions {
  preloadPath: string;
  /** `rq://` URL of the renderer, surface already applied. */
  rendererUrl: string;
  devServerUrl?: string;
  /** Where the size is kept between openings, and between launches. */
  sizeFile: string;
  /**
   * Before every opening, the window new or brought back: the panel floats
   * above every window, and would cover the one just asked for.
   */
  beforeOpen?: () => void;
  /** Gives the panel's last finished run to the new window: see `RepromptService.handOver`. */
  handOverRun: (
    from: RunEventSender,
    to: RunEventSender,
  ) => { runId: string; result: RepromptResult } | null;
  /** The window closed for good: what it was running is let go. */
  onClosed: (contents: RunEventSender) => void;
}

export interface AppWindowController {
  /**
   * Opens the window, or brings it back when it is already open.
   *
   * The panel's draft only fills a window this call opens. An open window
   * holds what someone is writing in it, and nothing replaces that in their
   * back: it comes forward as it is, and the panel keeps its own text.
   */
  open(handover?: { draft: AppWindowDraft; from: RunEventSender }): WindowOpenAppResponse;
  /** What the window takes over as it mounts, once, and only for that window. */
  pending(sender: RunEventSender): AppWindowPendingResponse;
  /** The open window, or null once it is closed. */
  current(): Electron.BrowserWindow | null;
}

export function createAppWindowController(options: AppWindowOptions): AppWindowController {
  let window: Electron.BrowserWindow | null = null;
  let pending: AppWindowSession | null = null;

  const current = (): Electron.BrowserWindow | null =>
    window === null || window.isDestroyed() ? null : window;

  function create(): Electron.BrowserWindow {
    const created = buildAppWindow(options);
    // Gardés tant que la fenêtre vit : une fois détruite, la lire lève
    // « Object has been destroyed », et c'est justement à ce moment-là que
    // le service doit lâcher ce qu'elle avait lancé.
    const contents = created.webContents;
    // L'icône du Dock d'abord, pendant que le renderer se charge : macOS la
    // pose aussitôt tant que Reqraft n'est pas l'application active, et la
    // fenêtre ne doit pas l'activer avant.
    const docked = showInDock();
    created.once("ready-to-show", () => {
      void docked.then(() => {
        if (!created.isDestroyed()) bringForward(created);
      });
    });
    created.on("close", () => {
      keepSize(options.sizeFile, created.getNormalBounds());
    });
    created.on("closed", () => {
      if (window === created) {
        window = null;
        pending = null;
      }
      options.onClosed(contents);
      hideFromDock(() => current() === null);
    });
    return created;
  }

  // Le Dock (macOS) : un clic sur son icône, ou une relance depuis le Finder,
  // ramène la fenêtre — réduite, elle resterait sinon dans le Dock sans que
  // l'icône y mène. Fermée, il n'y a plus d'icône, et rien à ramener.
  app.on("activate", () => {
    const open = current();
    if (open !== null) bringForward(open);
  });

  return {
    open(handover) {
      options.beforeOpen?.();
      const open = current();
      if (open !== null) {
        bringForward(open);
        return { moved: false };
      }
      const created = create();
      window = created;
      pending =
        handover === undefined
          ? null
          : appWindowSession(
              handover.draft,
              options.handOverRun(handover.from, created.webContents),
            );
      return { moved: handover !== undefined };
    },
    pending(sender) {
      // Une autre surface charge le même preload : elle n'obtient rien.
      const open = current();
      if (open === null) return null;
      if (open.webContents !== sender) return null;
      const session = pending;
      pending = null;
      return session;
    },
    current,
  };
}

function buildAppWindow(options: AppWindowOptions): Electron.BrowserWindow {
  // L'écran du pointeur : celui de l'icône que l'on vient de cliquer, ou du
  // panneau d'où l'on vient. L'écran principal peut être un autre moniteur.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const size = fitAppWindowSize(readSavedSize(options.sizeFile), workArea);
  const window = new BrowserWindow({
    ...size,
    ...centerInWorkArea(size, workArea),
    minWidth: APP_WINDOW_MIN_SIZE.width,
    minHeight: APP_WINDOW_MIN_SIZE.height,
    resizable: true,
    show: false,
    title: app.getName(),
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    autoHideMenuBar: true,
    backgroundColor: APP_WINDOW_BACKGROUND,
    webPreferences: {
      preload: options.preloadPath,
      // Non-negotiable (DESKTOP.md §2.3).
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  void window.loadURL(options.devServerUrl ?? options.rendererUrl);
  return window;
}

/**
 * Devant, avec le clavier.
 *
 * Reqraft n'est pas forcément l'application active : un clic dans le menu de
 * l'icône ou dans le panneau ne la rend pas active sur macOS. Sans l'activer,
 * la fenêtre s'ouvrirait derrière celle que l'on utilisait.
 */
function bringForward(window: Electron.BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  if (process.platform === "darwin") app.focus({ steal: true });
  window.show();
  window.focus();
}

/** macOS : l'icône du Dock et ⌘Tab, le temps que la fenêtre est ouverte. */
async function showInDock(): Promise<void> {
  if (process.platform === "darwin") await app.dock?.show();
}

/**
 * Electron ignore un retrait du Dock qui suit son affichage de moins d'une
 * seconde : macOS laisserait sinon plusieurs icônes. Une fenêtre fermée aussi
 * vite garderait la sienne, d'où la seconde demande, une fois ce délai passé.
 */
const DOCK_SHOW_HIDE_GAP_MS = 1100;

function hideFromDock(stillClosed: () => boolean): void {
  const dock = process.platform === "darwin" ? app.dock : undefined;
  if (dock === undefined) return;
  dock.hide();
  setTimeout(() => {
    if (stillClosed() && dock.isVisible()) dock.hide();
  }, DOCK_SHOW_HIDE_GAP_MS);
}

function readSavedSize(file: string): Size | null {
  try {
    return parseSavedSize(readFileSync(file, "utf8"));
  } catch {
    // Pas encore de fichier : la première ouverture prend la taille par défaut.
    return null;
  }
}

/**
 * Écrit d'un trait, pendant la fermeture : à la sortie de l'application, une
 * écriture laissée en attente serait coupée avec le processus.
 */
function keepSize(file: string, bounds: Electron.Rectangle): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ width: bounds.width, height: bounds.height }));
  } catch (error) {
    console.error("Reqraft: could not keep the window size:", error);
  }
}
