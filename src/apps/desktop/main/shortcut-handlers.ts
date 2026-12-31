import type {
  CapsuleOpenedPayload,
  CaptureSelectionResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import { releaseKeyboard, type KeyboardHolder } from "./focus.js";
import type { ShortcutHandlers } from "./shortcuts.js";
import type { CapsuleAnchor } from "./windows/placement.js";

/** What the shortcuts need of the capsule's window. */
export interface ShortcutCapsule {
  readonly window: KeyboardHolder & { isVisible(): boolean };
  isFocused(): boolean;
  show(anchor: CapsuleAnchor, mode: "capture" | "input"): void;
  notify(channel: string, payload: unknown): void;
}

export interface ShortcutHandlerDependencies {
  captureService: {
    /** The capsule was given a selection, and still works on it. */
    readonly holdsSelection: boolean;
    trigger(): Promise<CaptureSelectionResponse | null>;
    settled(): Promise<void>;
    clear(): void;
  };
  liveCapsule: () => ShortcutCapsule;
  ouvertures: {
    annonce(target: ShortcutCapsule, ouverture: Omit<CapsuleOpenedPayload, "id">): void;
  };
  popover: { readonly window: KeyboardHolder; toggle(trayBounds: Electron.Rectangle): void };
  /** Une capsule qui s'ouvre chasse le bandeau du remplacement précédent. */
  replaceNotice: { dismiss(): void };
  trayBounds: () => Electron.Rectangle;
  cursor: () => Electron.Point;
}

/**
 * Ce que font les raccourcis globaux.
 *
 * Hors du démarrage parce qu'ils servent trois fois : à l'enregistrement
 * initial, à chaque ré-enregistrement quand un réglage change une combinaison,
 * et aux scénarios de test bout en bout — qui doivent emprunter exactement le
 * même chemin que le clavier, sinon ils ne prouvent rien. Sans Electron, pour
 * que l'enchaînement d'un raccourci après l'autre se vérifie sans fenêtre.
 */
export function createShortcutHandlers(deps: ShortcutHandlerDependencies): ShortcutHandlers {
  /** The capture in progress, until its capsule is open. */
  let capturing: Promise<void> | null = null;

  // Record the source app and capture BEFORE the capsule takes the focus
  // (§5.2), then show anchored at the cursor (§3) and tell the renderer to
  // start a fresh session — the window persists between triggers, it is
  // hidden, never destroyed. The direct-replace shortcut takes the same path:
  // only the end of the session differs, and the renderer owns that decision.
  const captureThenOpen = (autoApply: boolean): void => {
    const capsule = deps.liveCapsule();
    // The capsule already works on the selection a second press would read
    // again. Without one — opened to write in, or after a capture that found
    // nothing — the selection behind it was never read, and is what is asked
    // for: the shortcut did nothing then, with no word of why.
    if (capsule.isFocused() && deps.captureService.holdsSelection) return;
    if (capturing !== null) return;

    const cursor = deps.cursor();
    // Read before the capture hides a capsule that holds the keyboard.
    const wasOnScreen = capsule.window.isVisible();
    // The capsule opens whatever the capture did. `trigger()` already
    // degrades a failed capture to an empty one, and this catch is the belt
    // to that braces: a rejection here would leave the user pressing a
    // shortcut that does nothing but print to a console they never see.
    const show = (): void => {
      // `liveCapsule()` comme la branche saisie : la capture aussi doit
      // survivre à une fenêtre détruite, et c'est le chemin le plus utilisé.
      const target = deps.liveCapsule();
      deps.replaceNotice.dismiss();
      target.show({ kind: "cursor", point: cursor }, "capture");
      deps.ouvertures.annonce(target, {
        mode: "capture",
        ...(autoApply ? { autoApply } : {}),
        ...(wasOnScreen ? { wasOnScreen } : {}),
      });
    };
    // Le panneau et la capsule peuvent tenir le clavier sans passer devant
    // l'application où est la sélection : la capture le leur reprend d'abord,
    // sinon c'est eux qu'elle lirait (voir `releaseKeyboard`).
    capturing = releaseKeyboard(deps.popover.window)
      .then(async () => {
        await releaseKeyboard(capsule.window);
        return await deps.captureService.trigger();
      })
      .then((captured) => {
        if (captured !== null) show();
      })
      .catch((error: unknown) => {
        console.error("Reqraft: capture failed:", error);
        // Or the capsule would read the previous selection as this one.
        deps.captureService.clear();
        show();
      })
      .finally(() => {
        capturing = null;
      });
  };

  // Ouverte pendant un collage ou une capture, une fenêtre en recevrait la
  // frappe. Et la capsule de cette capture passerait devant ce qu'on vient de
  // demander.
  const afterKeystrokes = (open: () => void) => (): void => {
    void Promise.resolve(capturing)
      .catch(() => undefined)
      .then(async () => {
        await deps.captureService.settled();
      })
      .then(open);
  };

  return {
    onCapture: () => {
      captureThenOpen(false);
    },
    onReplace: () => {
      captureThenOpen(true);
    },
    onInput: afterKeystrokes(() => {
      deps.captureService.clear();
      const target = deps.liveCapsule();
      deps.replaceNotice.dismiss();
      target.show({ kind: "centered" }, "input");
      deps.ouvertures.annonce(target, { mode: "input" });
    }),
    // La vraie fenêtre popover, la même que celle du clic sur l'icône : deux
    // chemins vers deux fenêtres se seraient répondu en double, et le panneau
    // n'a qu'un état visible à tenir. Bascule et non ouverture, pour que le
    // même raccourci referme ce qu'il vient d'ouvrir.
    onPopover: afterKeystrokes(() => {
      deps.popover.toggle(deps.trayBounds());
    }),
  };
}
