import { createCapsuleHider } from "../focus.js";
import { rqRendererUrl, type RendererSurface } from "../protocol.js";
import { createCapsuleWindow, type CapsuleWindow, type CapsuleWindowOptions } from "./capsule.js";
import { closeWindowsWithoutPage } from "./lost-pages.js";
import { createPopoverWindow, type PopoverWindow } from "./popover.js";

/**
 * The capsule and the panel: both take the keyboard without bringing Requigami
 * to the front, and the one that closes must not leave it to the other (see
 * `releaseKeyboard`).
 */
export interface Panels {
  currentCapsule: () => CapsuleWindow;
  liveCapsule: () => CapsuleWindow;
  popover: PopoverWindow;
  /** To paste, which brings the application back itself. */
  hideCapsule: () => Promise<void>;
  /** For the person: `onClosed` follows. */
  closeCapsule: () => Promise<void>;
}

export function createPanels(
  panelOptions: Pick<CapsuleWindowOptions, "preloadPath" | "keepOpenOnBlur" | "beforeShow">,
  withSurface: (surface?: RendererSurface) => string | undefined,
  /** The person closed one that had the keyboard: see `createFrontReturn`. */
  onClosed: (surface: "capsule" | "popover") => void,
): Panels {
  const capsuleOptions = {
    ...panelOptions,
    rendererUrl: rqRendererUrl(),
    devServerUrl: withSurface(),
    onClose: () => void closeCapsule(),
  };
  let capsule = createCapsuleWindow(capsuleOptions);
  const currentCapsule = (): CapsuleWindow => capsule;

  /*
   * Recrée la capsule si elle a été détruite.
   *
   * Elle est censée se cacher et non mourir, mais le garde-fou repose sur un
   * verrou `quitting` à sens unique : une fois `before-quit` déclenché, il ne
   * redescend jamais — et sur macOS l'application survit sans fenêtre. À
   * partir de là chaque fermeture détruisait la fenêtre pour de bon, et tous
   * les déclenchements suivants levaient « Object has been destroyed ».
   *
   * Plutôt que de parier sur le verrou, on répare : un raccourci doit ouvrir
   * une capsule, pas échouer en silence.
   */
  const liveCapsule = (): CapsuleWindow => {
    if (capsule.window.isDestroyed()) {
      capsule = createCapsuleWindow(capsuleOptions);
    }
    return capsule;
  };

  const popover = createPopoverWindow({
    ...panelOptions,
    rendererUrl: rqRendererUrl("popover"),
    devServerUrl: withSurface("popover"),
    onClosed: () => {
      onClosed("popover");
    },
  });
  closeWindowsWithoutPage(popover.window);

  const hideCapsule = createCapsuleHider(currentCapsule, popover);
  const closeCapsule = createCapsuleHider(currentCapsule, popover, () => {
    onClosed("capsule");
  });
  return { currentCapsule, liveCapsule, popover, hideCapsule, closeCapsule };
}
