import { useEffect, useRef } from "react";
import type { CapsuleOpenedPayload } from "@/apps/desktop/shared/ipc-contract.js";

/**
 * Calls `open` once for each opening of the capsule.
 *
 * An opening arrives by two ways. The one the main process pushes is lost while
 * the page still loads, so the page also asks for it when it mounts. The same
 * opening, or an older one, coming second is ignored.
 */
export function useCapsuleOpenings(open: (opening: CapsuleOpenedPayload) => void): void {
  const latest = useRef(0);

  useEffect(() => {
    const receive = (opening: CapsuleOpenedPayload): void => {
      if (opening.id <= latest.current) return;
      latest.current = opening.id;
      open(opening);
    };
    void window.requigami
      .capsulePending()
      .then((pending) => {
        if (pending !== null) receive(pending);
      })
      .catch(() => undefined);
    return window.requigami.onCapsuleOpened(receive);
  }, [open]);
}

/**
 * Tells the main process once this opening is on screen.
 *
 * The window appears with the last image it showed, the text of the previous
 * opening included, until the page has drawn the new one. The main process
 * keeps it veiled until then. Two frames: the first callback runs before the
 * page draws, the second once it has.
 */
export function useFirstPaint(openingId: number | null): void {
  useEffect(() => {
    if (openingId === null) return undefined;
    const tell = (): void => {
      void window.requigami.capsulePainted(openingId).catch(() => undefined);
    };
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(tell);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [openingId]);
}
