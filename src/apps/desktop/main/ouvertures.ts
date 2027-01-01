import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { CapsuleOpenedPayload } from "@/apps/desktop/shared/ipc-contract.js";

/** What an opening needs of the capsule it is announced to. */
export interface OpenedCapsule {
  /** Calls `listener` once it is put away or destroyed; what it returns stops waiting. */
  whenGone(listener: () => void): () => void;
  notify(channel: string, payload: unknown): void;
}

export interface OuvertureTracker {
  /**
   * `onEnd` is called once the capsule no longer shows this opening: it was
   * hidden, or opened for something else.
   */
  annonce(
    target: OpenedCapsule,
    ouverture: Omit<CapsuleOpenedPayload, "id">,
    onEnd?: () => void,
  ): void;
  pending(): CapsuleOpenedPayload | null;
}

/**
 * Ce qui a déclenché la capsule, gardé et non seulement poussé.
 *
 * `webContents.send` se perd si le renderer n'écoute pas encore — une fenêtre
 * recréée charge son code au moment même où l'événement part. La capsule
 * restait alors sur son état de départ, sablier compris, sans jamais savoir
 * pourquoi elle s'était ouverte. Elle peut donc aussi le demander, et
 * l'identifiant croissant garantit qu'une double livraison ne relance rien.
 */
export function createOuvertureTracker(): OuvertureTracker {
  let pending: CapsuleOpenedPayload | null = null;
  let compte = 0;
  /** Ends the opening on screen, when something waits for its end. */
  let end: (() => void) | null = null;
  return {
    annonce(target, ouverture, onEnd) {
      end?.();
      compte += 1;
      pending = { id: compte, ...ouverture };
      target.notify(IPC_CHANNELS.capsuleOpened, pending);
      if (onEnd === undefined) return;
      const stop = target.whenGone(() => end?.());
      end = () => {
        end = null;
        stop();
        onEnd();
      };
    },
    pending: () => pending,
  };
}
