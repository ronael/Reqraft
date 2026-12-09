import type { ReplaceOutcome } from "./capture.js";
import type { CaptureService } from "./capture-service.js";

/** Ce que le collage d'un remplacement demande aux fenêtres. */
export interface PasteHooks {
  /**
   * Cache la capsule avant de coller, et la ramène si le collage échoue.
   *
   * La capsule est un `type: "panel"` : sur macOS, un panneau non activant
   * garde le focus clavier **sans** rendre l'application frontmost. System
   * Events répondait donc que l'application source était déjà au premier plan,
   * `activateApp` confirmait une bascule qui n'avait jamais lieu, et ⌘V
   * atterrissait dans la capsule — sélection intacte, remplacement déclaré
   * réussi. Rendre le focus pour de bon est la seule façon de coller au bon
   * endroit.
   */
  hideCapsule?: () => void;
  showCapsule?: () => void;
  /**
   * Le bandeau qui prend la place de la capsule pendant le collage, puis
   * confirme le remplacement (`main/replace-notice.ts`).
   */
  replaceNotice?: { pending(): void; done(): void; dismiss(): void };
}

/**
 * Colle le texte accepté dans l'application source.
 *
 * Le focus d'abord, la frappe ensuite (voir `hideCapsule`), avec le bandeau à
 * la place de la capsule pendant le collage. Un échec efface le bandeau et
 * ramène la capsule : son message s'y affiche, et la cacher sans la ramener
 * le rendrait invisible.
 */
export async function pasteIntoSource(
  hooks: PasteHooks,
  captureService: Pick<CaptureService, "replace">,
  text: string,
): Promise<ReplaceOutcome> {
  hooks.hideCapsule?.();
  hooks.replaceNotice?.pending();
  const outcome = await captureService.replace(text);
  if (outcome.applied) {
    hooks.replaceNotice?.done();
  } else {
    hooks.replaceNotice?.dismiss();
    hooks.showCapsule?.();
  }
  return outcome;
}
