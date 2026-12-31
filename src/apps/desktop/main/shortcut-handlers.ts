import type { CaptureSelectionResponse } from "@/apps/desktop/shared/ipc-contract.js";
import type { AgentDraftCapsule } from "./agent-drafts.js";
import { releaseKeyboard, type KeyboardHolder } from "./focus.js";
import type { OpenedCapsule, OuvertureTracker } from "./ouvertures.js";
import type { ShortcutHandlers } from "./shortcuts.js";
import type { CapsuleAnchor } from "./windows/placement.js";

/** What the shortcuts need of the capsule's window. */
export interface ShortcutCapsule extends OpenedCapsule {
  readonly window: OpenedCapsule["window"] & KeyboardHolder & { isVisible(): boolean };
  isFocused(): boolean;
  show(anchor: CapsuleAnchor, mode: "capture" | "input"): void;
}

export interface ShortcutHandlerDependencies {
  captureService: {
    /** The capsule was given a selection, and still works on it. */
    readonly holdsSelection: boolean;
    trigger(): Promise<CaptureSelectionResponse | null>;
    /** Once the replacement in progress is over: `false` when it failed. */
    settled(): Promise<boolean>;
    holdAgentDraft(text: string): Promise<void>;
    clear(): void;
  };
  liveCapsule: () => ShortcutCapsule;
  ouvertures: Pick<OuvertureTracker, "annonce">;
  popover: { readonly window: KeyboardHolder; toggle(trayBounds: Electron.Rectangle): void };
  /** Une capsule qui s'ouvre chasse le bandeau du remplacement précédent. */
  replaceNotice: { dismiss(): void };
  trayBounds: () => Electron.Rectangle;
  cursor: () => Electron.Point;
}

/** What the shortcuts do, and the same for a draft handed over by an agent. */
export interface CapsuleTriggers extends ShortcutHandlers {
  openAgentDraft: AgentDraftCapsule["open"];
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
export function createShortcutHandlers(deps: ShortcutHandlerDependencies): CapsuleTriggers {
  /** What the shortcuts opened so far, each one once the one before it is done. */
  let queue: Promise<void> = Promise.resolve();
  /** A capture was asked for, and its capsule is not open yet. */
  let capturing = false;

  /**
   * Opens what a shortcut asks for once what came before it is over.
   *
   * Opened during a paste or a capture, a window would receive its keystroke,
   * and the capsule of that capture would cover what was asked for after it. A
   * paste that fails brings its capsule back with the result and the reason:
   * what was asked for meanwhile is dropped, or it would take their place.
   */
  const inTurn = (open: () => void | Promise<void>): Promise<void> => {
    const pasted = deps.captureService.settled();
    queue = queue
      .then(async () => {
        if (await pasted) await open();
      })
      .catch((error: unknown) => {
        console.error("Reqraft: a shortcut failed:", error);
      });
    return queue;
  };

  // Record the source app and capture BEFORE the capsule takes the focus
  // (§5.2), then show anchored at the cursor (§3) and tell the renderer to
  // start a fresh session — the window persists between triggers, it is
  // hidden, never destroyed. The direct-replace shortcut takes the same path:
  // only the end of the session differs, and the renderer owns that decision.
  const captureThenOpen = async (autoApply: boolean, cursor: Electron.Point): Promise<void> => {
    const capsule = deps.liveCapsule();
    // The capsule already works on the selection a second press would read
    // again. Without one — opened to write in, or after a capture that found
    // nothing — the selection behind it was never read, and is what is asked
    // for: the shortcut did nothing then, with no word of why.
    if (capsule.isFocused() && deps.captureService.holdsSelection) return;

    // Read before the capture hides a capsule that holds the keyboard.
    const wasOnScreen = capsule.window.isVisible();
    // The capsule opens whatever the capture did. `trigger()` already
    // degrades a failed capture to an empty one, and the catch below is the
    // belt to that braces: a rejection here would leave the user pressing a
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
    try {
      // Le panneau et la capsule peuvent tenir le clavier sans passer devant
      // l'application où est la sélection : la capture le leur reprend d'abord,
      // sinon c'est eux qu'elle lirait (voir `releaseKeyboard`).
      await releaseKeyboard(deps.popover.window);
      await releaseKeyboard(capsule.window);
      if ((await deps.captureService.trigger()) !== null) show();
    } catch (error) {
      console.error("Reqraft: capture failed:", error);
      // Or the capsule would read the previous selection as this one.
      deps.captureService.clear();
      show();
    }
  };

  const capture = (autoApply: boolean): void => {
    // Pressed twice, the shortcut would start two rewrites of the same text.
    if (capturing) return;
    capturing = true;
    // Where the person was when asking, not once the paste before it is over.
    const cursor = deps.cursor();
    void inTurn(async () => {
      await captureThenOpen(autoApply, cursor);
    }).finally(() => {
      capturing = false;
    });
  };

  return {
    onCapture: () => {
      capture(false);
    },
    onReplace: () => {
      capture(true);
    },
    onInput: () => {
      void inTurn(() => {
        deps.captureService.clear();
        const target = deps.liveCapsule();
        deps.replaceNotice.dismiss();
        target.show({ kind: "centered" }, "input");
        deps.ouvertures.annonce(target, { mode: "input" });
      });
    },
    // La vraie fenêtre popover, la même que celle du clic sur l'icône : deux
    // chemins vers deux fenêtres se seraient répondu en double, et le panneau
    // n'a qu'un état visible à tenir. Bascule et non ouverture, pour que le
    // même raccourci referme ce qu'il vient d'ouvrir.
    onPopover: () => {
      void inTurn(() => {
        deps.popover.toggle(deps.trayBounds());
      });
    },
    // Ctrl+G in an agent is a shortcut too, pressed in its terminal: it waits
    // for the same things, and takes the capsule from what it shows. Centred,
    // because the mouse says nothing of where the draft is being typed.
    openAgentDraft: async (draft, { signal, onEnd }) => {
      let opened = false;
      await inTurn(async () => {
        if (signal.aborted) return;
        await deps.captureService.holdAgentDraft(draft);
        const target = deps.liveCapsule();
        deps.replaceNotice.dismiss();
        target.show({ kind: "centered" }, "capture");
        deps.ouvertures.annonce(target, { mode: "capture" }, onEnd);
        opened = true;
      });
      return opened;
    },
  };
}
