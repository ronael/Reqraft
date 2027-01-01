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
   * endroit : la promesse se résout quand l'application source a le clavier
   * (voir `releaseKeyboard`).
   */
  hideCapsule?: () => void | Promise<void>;
  showCapsule?: () => void;
  /**
   * Le bandeau qui prend la place de la capsule pendant le collage, puis
   * dit ce qui a été fait (`main/replace-notice.ts`).
   */
  replaceNotice?: { pending(): void; done(confirmed: boolean): void; dismiss(): void };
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
  const released = Promise.resolve(hooks.hideCapsule?.());
  hooks.replaceNotice?.pending();
  // Le service attend le clavier lui-même : un raccourci pressé entre-temps
  // sait ainsi qu'un collage est en cours, et passe après lui.
  const outcome = await captureService.replace(text, released);
  if (outcome.applied) {
    hooks.replaceNotice?.done(outcome.confirmed === true);
  } else {
    hooks.replaceNotice?.dismiss();
    hooks.showCapsule?.();
  }
  return outcome;
}
