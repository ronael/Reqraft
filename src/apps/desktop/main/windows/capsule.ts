import { EventEmitter } from "node:events";
import { BrowserWindow, app, screen } from "electron";
import {
  EDGE_MARGIN,
  placeCapsuleOnSide,
  resolveCapsuleSide,
  type CapsuleAnchor,
  type CapsulePlacement,
  type CapsuleSide,
  type WorkArea,
} from "./placement.js";
import {
  CAPSULE_INPUT_HEIGHT,
  CAPSULE_MAX_HEIGHT,
  CAPSULE_RESERVED_HEIGHT,
  CAPSULE_WIDTH,
  capsuleHeightFor,
} from "@/apps/desktop/shared/capsule-geometry.js";
import { createVeil } from "./veil.js";

/**
 * The capsule window (DESKTOP.md §3, §4.3): 560 wide, frameless, transparent,
 * HUD vibrancy, above other windows, anchored at the cursor. The working
 * height is reserved up front so the window never jumps while the stream
 * arrives; it only follows the content once the content has stopped moving —
 * see `shared/capsule-geometry.ts` for the three regimes.
 */
export { CAPSULE_WIDTH };
/** Roughly header + 8 body lines + footer: the reserved working height (§4.3). */
export const CAPSULE_HEIGHT = CAPSULE_RESERVED_HEIGHT;

export interface CapsuleWindowOptions {
  preloadPath: string;
  /** `rq://` URL of the renderer (custom protocol — modules fail on file://). */
  rendererUrl: string;
  /** Vite dev server URL; when absent the built renderer is loaded. */
  devServerUrl?: string;
  /**
   * Read at every focus loss, so a change in the settings applies at once.
   * Absent: the capsule hides when it loses the focus.
   */
  keepOpenOnBlur?: () => boolean;
  /** See `HiddenWindows.keepAway`. */
  beforeShow?: () => void;
  /** What ⌘W does, which has to hide the capsule. Absent: only that. */
  onClose?: () => void;
}

export interface CapsuleWindow {
  /**
   * Envoie un message au renderer, ou ne fait rien si la fenêtre a disparu.
   *
   * `show()` se gardait déjà de la destruction, mais les appelants allaient
   * ensuite chercher `window.webContents` eux-mêmes : la garde était au mauvais
   * endroit, et la ligne suivante levait « Object has been destroyed ». Comme
   * elle était levée depuis un `.catch`, la nouvelle erreur ne pouvait plus
   * être rattrapée — d'où les rejets non gérés en cascade.
   */
  notify(channel: string, payload: unknown): void;
  window: Electron.BrowserWindow;
  /**
   * Places the capsule on its anchor, then shows and focuses it.
   *
   * `mode` ne sert qu'à la hauteur d'ouverture : une capsule de saisie libre
   * naît à la taille de son champ, une capsule de capture réserve la hauteur
   * de travail de §4.3. Sans cette distinction la fenêtre apparaîtrait à 380
   * puis rétrécirait au premier rendu du renderer — le seul saut que
   * l'adaptation ne peut pas absorber, puisqu'il précède toute mesure.
   *
   * `withoutKeyboard` leaves the keyboard where it is until `focus()`: the
   * capsule is then on screen as soon as the shortcut is pressed, while the
   * selection is still being read in the application that has the keyboard.
   */
  show(
    anchor: CapsuleAnchor,
    mode: "capture" | "input",
    options?: { withoutKeyboard?: boolean },
  ): void;
  /** Takes the keyboard, if the capsule is still on screen. */
  focus(): void;
  /**
   * The page has drawn the opening `show` was called for: macOS shows the
   * window veiled until then (`veil.ts`).
   */
  unveil(): void;
  /**
   * Donne à la capsule la hauteur demandée, bornée par l'écran.
   *
   * La position est recalculée depuis l'ancre mémorisée à l'ouverture, jamais
   * depuis la position courante : c'est ce qui empêche la fenêtre de dériver
   * d'un redimensionnement à l'autre. Le côté aussi est celui de l'ouverture,
   * donc la capsule grandit toujours du même bord.
   */
  resize(height: number): void;
  /**
   * La remontre là où elle était, sans la replacer.
   *
   * Sert au collage : la capsule est cachée pour rendre le focus clavier à
   * l'application source, puis ramenée telle quelle si le remplacement a
   * échoué — la déplacer au curseur, à ce moment-là, la ferait sauter.
   */
  reveal(): void;
  /**
   * Où la capsule se tenait à sa dernière ouverture, ou `null` avant la
   * première. Le bandeau de remplacement prend cette place quand elle se cache
   * pour coller.
   */
  placement(): CapsulePlacement | null;
  hide(): void;
  /**
   * Calls `listener` once Requigami puts the capsule away, or when it is
   * destroyed; what it returns stops waiting.
   *
   * Electron's "hide" does not tell it. On macOS it means "no longer seen": it
   * comes when the screen turns off over an open capsule or when ⌘H hides
   * Requigami, which comes back with its capsule, and never for a capsule closed
   * before macOS showed it.
   */
  whenGone(listener: () => void): () => void;
  /**
   * Vrai quand la capsule, visible, a le clavier. Si elle travaille déjà sur une
   * sélection, le raccourci de capture est alors ignoré ; sinon il lui reprend
   * d'abord le clavier (voir `shortcut-handlers.ts`).
   */
  isFocused(): boolean;
}

/** Ce que l'ouverture a fixé pour toute la session, et rien d'autre. */
interface CapsuleFrame {
  anchor: CapsuleAnchor;
  side: CapsuleSide;
  workArea: WorkArea;
  height: number;
}

export function createCapsuleWindow(options: CapsuleWindowOptions): CapsuleWindow {
  const window = new BrowserWindow({
    width: CAPSULE_WIDTH,
    height: CAPSULE_HEIGHT,
    resizable: false,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    // macOS: panel behaviour + HUD vibrancy.
    type: "panel",
    vibrancy: "hud",
    webPreferences: {
      preload: options.preloadPath,
      // Non-negotiable (DESKTOP.md §2.3).
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const life = new EventEmitter();
  const gone = (): void => {
    life.emit("gone");
  };
  const putAway = (): void => {
    window.hide();
    gone();
  };
  window.on("closed", gone);

  // Visible on every macOS space, like a HUD panel.
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // Losing the focus dissolved the capsule, which threw away a result as soon
  // as someone clicked elsewhere to read or copy something. It now stays unless
  // the user chose the transient behaviour. Replacement does not depend on
  // either: it hides the capsule itself to hand the focus back (§5.2, see
  // `hideCapsule` in `ipc.ts`).
  window.on("blur", () => {
    if (!window.webContents.isDevToolsOpened() && options.keepOpenOnBlur?.() !== true) {
      putAway();
    }
  });

  // Closed by the system, the window only hides: destroyed, it would take the
  // text being written with it. The page asks with `capsule:hide`, because its
  // own `window.close()` destroys the window without this event.
  let quitting = false;
  app.on("before-quit", () => {
    quitting = true;
  });
  window.on("close", (event) => {
    if (!quitting) {
      event.preventDefault();
      (options.onClose ?? putAway)();
    }
  });

  void window.loadURL(options.devServerUrl ?? options.rendererUrl);

  /**
   * Le cadre de la session courante.
   *
   * Mémorisé plutôt que relu : `resize` ne doit dépendre ni du curseur, qui a
   * pu bouger depuis, ni de la position courante de la fenêtre, dont la
   * réutilisation ferait accumuler les calages.
   */
  let frame: CapsuleFrame | null = null;
  const veil = createVeil(window);

  const apply = (next: CapsuleFrame): void => {
    const { x, y } = placeCapsuleOnSide(
      next.anchor,
      next.side,
      { width: CAPSULE_WIDTH, height: next.height },
      next.workArea,
    );
    window.setBounds({ x, y, width: CAPSULE_WIDTH, height: next.height });
  };

  return {
    window,
    notify(channel, payload) {
      if (window.isDestroyed()) {
        return;
      }
      window.webContents.send(channel, payload);
    },
    show(anchor, mode, { withoutKeyboard = false } = {}) {
      if (window.isDestroyed()) {
        return;
      }
      const referencePoint =
        anchor.kind === "cursor" ? anchor.point : screen.getCursorScreenPoint();
      const { workArea } = screen.getDisplayNearestPoint(referencePoint);
      frame = {
        anchor,
        // Le côté est arrêté avec la hauteur maximale de la session : décidé
        // avec la hauteur du moment, il basculerait dès que le résultat
        // s'allonge.
        side: resolveCapsuleSide(anchor, CAPSULE_MAX_HEIGHT, workArea),
        workArea,
        // Chaque déclenchement repart d'une hauteur connue : une session qui
        // hériterait de celle de la précédente s'ouvrirait à la taille d'un
        // résultat que plus rien ne montre.
        height: capsuleHeightFor(
          mode === "input" ? CAPSULE_INPUT_HEIGHT : CAPSULE_RESERVED_HEIGHT,
          workArea.height - 2 * EDGE_MARGIN,
        ),
      };
      // Only on macOS, where it was checked: Windows builds a see-through
      // window differently, and an opacity could break its transparency.
      if (process.platform === "darwin") veil.lower();
      apply(frame);
      options.beforeShow?.();
      // Nothing is read on Linux, where a window may only get the keyboard as
      // it shows.
      if (withoutKeyboard && process.platform !== "linux") {
        window.showInactive();
        return;
      }
      window.show();
      window.focus();
    },
    focus() {
      if (!window.isDestroyed() && window.isVisible()) window.focus();
    },
    unveil() {
      veil.lift();
    },
    resize(height) {
      if (window.isDestroyed() || frame === null) {
        return;
      }
      const bounded = capsuleHeightFor(height, frame.workArea.height - 2 * EDGE_MARGIN);
      if (bounded === frame.height) {
        return;
      }
      frame = { ...frame, height: bounded };
      apply(frame);
    },
    reveal() {
      if (window.isDestroyed()) {
        return;
      }
      window.show();
      window.focus();
    },
    placement() {
      if (window.isDestroyed() || frame === null) {
        return null;
      }
      return { bounds: window.getBounds(), side: frame.side, workArea: frame.workArea };
    },
    hide() {
      if (!window.isDestroyed()) {
        putAway();
      }
    },
    whenGone(listener) {
      life.once("gone", listener);
      return () => {
        life.removeListener("gone", listener);
      };
    },
    isFocused() {
      return !window.isDestroyed() && window.isVisible() && window.isFocused();
    },
  };
}
