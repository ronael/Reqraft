import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BrowserWindow, app, screen } from "electron";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  AppWindowDraft,
  AppWindowPendingResponse,
  AppWindowSession,
  LastRun,
  WindowOpenAppResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { RunEventSender } from "../reprompt-service.js";
import {
  appWindowSession,
  centerInWorkArea,
  fitAppWindowSize,
  parseSavedSize,
} from "./app-window-geometry.js";
import { bringForward } from "./bring-forward.js";
import type { Point, Size, SizeOnScreen } from "./placement.js";

/**
 * La fenêtre Requigami : le contenu du panneau, dans une fenêtre ordinaire.
 *
 * Le panneau tient en 320 × 260, s'accroche à l'icône et se cache quand on
 * clique ailleurs, selon la préférence. Pour écrire ou relire un texte long,
 * il faut une vraie fenêtre : redimensionnable, qui reste où on la laisse, et
 * que l'on retrouve comme n'importe quelle application — dans le Dock et ⌘Tab
 * sur macOS, dans la barre des tâches sous Windows — tant qu'elle est ouverte.
 *
 * Fermer la range, comme le panneau : on y écrit des textes longs, et un geste
 * réflexe — ⌘W, le bouton rouge — ne doit pas les jeter, ni le résultat que
 * l'on vient de payer. Elle quitte le Dock et la barre des tâches, son run en
 * cours s'arrête, et la rouvrir montre ce qu'elle contenait. Tout cela tient en
 * mémoire : rien n'est écrit sur le disque, et quitter Requigami l'oublie. Sa
 * taille, elle, est gardée d'un lancement à l'autre.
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
  /** The other windows someone works in, while they are open: they keep the Dock icon. */
  otherWindows: () => readonly Electron.BrowserWindow[];
  /** Gives the panel's last run to the window: see `RepromptService.handOver`. */
  handOverRun: (from: RunEventSender, to: RunEventSender) => LastRun | null;
  /** The person closed the window: a rewrite in progress stops, its text stays. */
  onPutAway: (contents: RunEventSender) => void;
  /** The window is gone, with the application: what it was running is let go. */
  onClosed: (contents: RunEventSender) => void;
}

/** What the panel gives: its draft, and itself, whose last run goes along. */
export interface AppWindowHandover {
  draft: AppWindowDraft;
  from: RunEventSender;
}

export interface AppWindowController {
  /** Opens the window, or brings it back with what it holds. */
  open(): void;
  /**
   * Opens the window with the panel's text and result, if it has room for them.
   *
   * A new window takes them as its page mounts. One that exists, even put
   * away, is asked first: only its page knows whether someone wrote in it.
   * Empty, it takes them. Otherwise nothing replaces a text in its author's
   * back: nothing moves, and the panel keeps its own, still open to say so.
   *
   * The answer waits for the page: until it holds the text, the panel does.
   */
  take(handover: AppWindowHandover): Promise<WindowOpenAppResponse>;
  /** What the window takes over as it mounts, once, and only for that window. */
  pending(sender: RunEventSender): AppWindowPendingResponse;
  /** The window answers an offer: what it takes over, or null when it declined. */
  answer(sender: RunEventSender, hasRoom: boolean): AppWindowPendingResponse;
  /** The open window, or null once the person closed it, even if it is kept aside. */
  current(): Electron.BrowserWindow | null;
}

export function createAppWindowController(options: AppWindowOptions): AppWindowController {
  let window: Electron.BrowserWindow | null = null;
  /** Le texte du panneau, tant que la page de la fenêtre ne l'a ni pris ni refusé. */
  let offer: Offer | null = null;
  // Montée, sa page écoute : avant, un message se perdrait.
  let mounted = false;
  // Un drapeau, pas `isVisible()` : réduite, masquée avec ⌘H ou pas encore
  // peinte, la fenêtre est ouverte. Seule la fermer la range.
  let putAway = false;
  /** Its size as it opened, read from the window: the system may have rounded it. */
  let openedSize: Size | null = null;
  let quitting = false;
  app.on("before-quit", () => {
    quitting = true;
  });

  const kept = (): Electron.BrowserWindow | null =>
    window === null || window.isDestroyed() ? null : window;
  const current = (): Electron.BrowserWindow | null => (putAway ? null : kept());

  function create(): Electron.BrowserWindow {
    const created = buildAppWindow(options);
    openedSize = created.getNormalBounds();
    // Gardés tant que la fenêtre vit : une fois détruite, la lire lève
    // « Object has been destroyed », et c'est justement à ce moment-là que
    // le service doit lâcher ce qu'elle avait lancé.
    const contents = created.webContents;
    // L'icône du Dock d'abord, pendant que le renderer se charge : macOS la
    // pose aussitôt tant que Requigami n'est pas l'application active, et la
    // fenêtre ne doit pas l'activer avant.
    const docked = showInDock();
    created.once("ready-to-show", () => {
      void docked.then(() => {
        if (current() === created) bringForward(created);
      });
    });
    created.on("close", (event) => {
      keepSize(options.sizeFile, openedSize, created.getNormalBounds());
      // Quitter, éteindre l'ordinateur ou relancer Requigami ferme pour de bon :
      // une fenêtre qui s'y opposerait retiendrait l'application.
      if (quitting) return;
      event.preventDefault();
      if (putAway) return;
      putAway = true;
      options.onPutAway(contents);
      hideWindow(created, () => putAway);
      leaveDock();
    });
    created.on("closed", () => {
      if (window === created) {
        window = null;
        putAway = false;
        mounted = false;
        offer?.settle(false);
        offer = null;
      }
      options.onClosed(contents);
      leaveDock();
    });
    return created;
  }

  /**
   * Leaves the Dock with the last window.
   *
   * macOS puts another application in front of one that leaves the Dock: the
   * settings, still open, would end up behind it.
   */
  function leaveDock(retry = true): void {
    if (current() !== null) return;
    const [open] = options.otherWindows();
    if (open === undefined) {
      hideFromDock(() => {
        if (retry) leaveDock(false);
      });
      return;
    }
    // Asked again each time this window closes: one answer is enough.
    open.removeListener("closed", onOtherWindowClosed);
    open.once("closed", onOtherWindowClosed);
  }

  function onOtherWindowClosed(): void {
    leaveDock();
  }

  /** Rend une fenêtre rangée, là où une neuve s'ouvrirait, avec ce qu'elle contient. */
  function reopen(stored: Electron.BrowserWindow): void {
    putAway = false;
    // Agrandie, elle ignorerait sous Windows la taille qu'on lui donne.
    if (stored.isMaximized()) stored.unmaximize();
    const { minWidth, minHeight, ...bounds } = openingBounds(options.sizeFile);
    // The screen may be a smaller one than at its last opening.
    stored.setMinimumSize(minWidth, minHeight);
    stored.setBounds(bounds);
    openedSize = stored.getNormalBounds();
    void showInDock().then(() => {
      if (current() === stored) bringForward(stored);
    });
  }

  /** La fenêtre, devant : créée, rendue ou ramenée. */
  function show(): void {
    options.beforeOpen?.();
    const existing = kept();
    if (existing === null) window = create();
    else if (putAway) reopen(existing);
    else bringForward(existing);
  }

  /** La page prend ce qu'on lui propose : c'est là que le panneau s'en sépare. */
  function accept(contents: RunEventSender): AppWindowSession | null {
    if (offer === null) return null;
    const { handover, settle } = offer;
    offer = null;
    const session = appWindowSession(handover.draft, options.handOverRun(handover.from, contents));
    settle(true);
    return session;
  }

  // The Dock (macOS): a click on its icon, or a launch from the Finder, brings
  // the window back. Minimised, it would stay there with no way in from the
  // icon. Once it is closed, an icon kept for Settings leads to them
  // (`answerRelaunches`), not here.
  app.on("activate", () => {
    const open = current();
    if (open !== null) bringForward(open);
  });

  return {
    open() {
      show();
    },
    take(handover) {
      // Un second clic avant la réponse : c'est la même demande.
      if (offer !== null) return offer.response;
      offer = createOffer(handover);
      const { response } = offer;
      const existing = kept();
      // Neuve, ou pas encore montée, elle est vide : elle prendra le texte en
      // se montant.
      if (existing !== null && mounted) existing.webContents.send(IPC_CHANNELS.appWindowOffered);
      else show();
      return response;
    },
    pending(sender) {
      // Une autre surface charge le même preload : elle n'obtient rien. Une
      // fenêtre fermée avant d'avoir lu son texte y a encore droit : elle le
      // montrera en se rouvrant.
      const open = kept();
      if (open === null) return null;
      if (open.webContents !== sender) return null;
      mounted = true;
      return accept(sender);
    },
    answer(sender, hasRoom) {
      const open = kept();
      if (offer === null || open === null) return null;
      if (open.webContents !== sender) return null;
      if (!hasRoom) {
        offer.settle(false);
        offer = null;
        return null;
      }
      show();
      return accept(sender);
    },
    current,
  };
}

/** Un texte proposé, et la réponse que le panneau attend. */
interface Offer {
  handover: AppWindowHandover;
  settle: (moved: boolean) => void;
  response: Promise<WindowOpenAppResponse>;
}

function createOffer(handover: AppWindowHandover): Offer {
  let settle: Offer["settle"] = () => undefined;
  const response = new Promise<WindowOpenAppResponse>((resolve) => {
    settle = (moved) => {
      resolve({ moved });
    };
  });
  return { handover, settle, response };
}

/** Où la fenêtre s'ouvre, et se rouvre : à sa taille gardée, au centre de l'écran. */
function openingBounds(sizeFile: string): SizeOnScreen & Point {
  // L'écran du pointeur : celui de l'icône que l'on vient de cliquer, ou du
  // panneau d'où l'on vient. L'écran principal peut être un autre moniteur, et
  // celui où la fenêtre était a pu être débranché.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const size = fitAppWindowSize(readSavedSize(sizeFile), workArea);
  return { ...size, ...centerInWorkArea(size, workArea) };
}

function buildAppWindow(options: AppWindowOptions): Electron.BrowserWindow {
  const window = new BrowserWindow({
    ...openingBounds(options.sizeFile),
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
 * Hors de vue, sans la détruire.
 *
 * macOS laisse un écran noir quand on cache une fenêtre en plein écran : elle
 * en sort d'abord, et se cache une fois l'animation finie, si personne ne l'a
 * rouverte entre-temps.
 */
function hideWindow(window: Electron.BrowserWindow, stillPutAway: () => boolean): void {
  if (!window.isFullScreen()) {
    window.hide();
    return;
  }
  window.once("leave-full-screen", () => {
    if (stillPutAway()) window.hide();
  });
  window.setFullScreen(false);
}

/** macOS: the Dock icon and ⌘Tab, for as long as a window is open. */
async function showInDock(): Promise<void> {
  if (process.platform === "darwin") await app.dock?.show();
}

/**
 * Electron ignore un retrait du Dock qui suit son affichage de moins d'une
 * seconde : macOS laisserait sinon plusieurs icônes. Une fenêtre fermée aussi
 * vite garderait la sienne, d'où la seconde demande, une fois ce délai passé.
 */
const DOCK_SHOW_HIDE_GAP_MS = 1100;

function hideFromDock(whenIgnored: () => void): void {
  const dock = process.platform === "darwin" ? app.dock : undefined;
  if (dock === undefined) return;
  dock.hide();
  setTimeout(() => {
    if (dock.isVisible()) whenIgnored();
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
 * Keeps the size someone gave the window, and that one only: a small screen
 * reduces the window as it opens, and its size would replace the one chosen on
 * a large screen.
 *
 * Written in one go, while the window closes: on the way out, a write left
 * waiting would be cut short with the process.
 */
function keepSize(file: string, opened: Size | null, { width, height }: Size): void {
  if (opened?.width === width && opened.height === height) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ width, height }));
  } catch (error) {
    console.error("Requigami: could not keep the window size:", error);
  }
}
