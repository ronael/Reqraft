import { BrowserWindow } from "electron";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { ReplaceNoticePayload } from "@/apps/desktop/shared/ipc-contract.js";
import { REPLACE_NOTICE_WINDOW } from "@/apps/desktop/shared/replace-notice.js";
import type { ReplaceNoticeSurface } from "../replace-notice.js";

export interface ReplaceNoticeWindowOptions {
  preloadPath: string;
  /** `rq://` URL of the renderer, `surface=replace-notice`. */
  rendererUrl: string;
  /** Vite dev server URL; when absent the built renderer is loaded. */
  devServerUrl?: string;
}

export interface ReplaceNoticeWindow extends ReplaceNoticeSurface {
  /** La fenêtre vivante, pour les scénarios de bout en bout. */
  readonly window: () => Electron.BrowserWindow;
}

/**
 * La fenêtre du bandeau de remplacement.
 *
 * Créée au démarrage, cachée, comme le popover : le bandeau doit paraître à
 * l'instant où la capsule se cache, et une fenêtre créée à ce moment-là
 * chargerait encore son renderer quand le collage serait fini. Un message
 * poussé avant que le renderer écoute serait perdu.
 *
 * Elle ne prend jamais le clavier — la frappe du collage doit arriver à
 * l'application source — et laisse passer les clics vers ce qu'elle survole.
 */
export function createReplaceNoticeWindow(
  options: ReplaceNoticeWindowOptions,
): ReplaceNoticeWindow {
  let window = build(options);
  // Même garde que la capsule : une fenêtre détruite se recrée plutôt que de
  // faire lever chaque appel suivant. Le premier message après une recréation
  // peut se perdre ; le remplacement, lui, n'en dépend pas.
  const live = (): BrowserWindow => {
    if (window.isDestroyed()) window = build(options);
    return window;
  };

  return {
    window: live,
    showAt(origin) {
      const target = live();
      target.setBounds({ ...origin, ...REPLACE_NOTICE_WINDOW });
      target.showInactive();
    },
    send(payload: ReplaceNoticePayload) {
      live().webContents.send(IPC_CHANNELS.replaceNotice, payload);
    },
    hide() {
      if (!window.isDestroyed()) window.hide();
    },
  };
}

function build(options: ReplaceNoticeWindowOptions): BrowserWindow {
  const window = new BrowserWindow({
    ...REPLACE_NOTICE_WINDOW,
    show: false,
    frame: false,
    transparent: true,
    // L'ombre est peinte par la page : celle du système ne suivrait pas le
    // fondu, et resterait seule à l'écran pendant la sortie.
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // Jamais le clavier : `showInactive` ne suffit pas, un clic le donnerait.
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    // macOS: a panel, like the capsule whose place it takes.
    type: "panel",
    webPreferences: {
      preload: options.preloadPath,
      // Non-negotiable (DESKTOP.md §2.3).
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  // Les clics traversent : le bandeau ne doit rien rendre incliquable.
  window.setIgnoreMouseEvents(true);
  // Partout où la capsule pouvait s'ouvrir, plein écran compris.
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  void window.loadURL(options.devServerUrl ?? options.rendererUrl);
  return window;
}
