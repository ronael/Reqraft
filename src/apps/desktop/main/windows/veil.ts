/** What the veil needs of a window. */
export interface VeiledWindow {
  isDestroyed(): boolean;
  setOpacity(opacity: number): void;
}

/**
 * A page that does not answer must not keep its window out of sight. Drawing an
 * opening takes it about 30 ms.
 */
export const VEIL_LIMIT_MS = 400;

/**
 * Keeps a window out of sight until its page has drawn what it now holds.
 *
 * A window that is hidden and shown again first appears with its last image.
 * The capsule serves every opening: the text of the previous one showed for a
 * moment in the new one, longer on a busy machine, and read as if the wrong
 * text had been captured. The window has the keyboard meanwhile, and its page
 * draws: macOS does not count a transparent window as a hidden one.
 */
export function createVeil(window: VeiledWindow): { lower(): void; lift(): void } {
  let limit: NodeJS.Timeout | null = null;

  const lift = (): void => {
    if (limit === null) return;
    clearTimeout(limit);
    limit = null;
    if (!window.isDestroyed()) window.setOpacity(1);
  };

  return {
    lower() {
      if (limit !== null) clearTimeout(limit);
      window.setOpacity(0);
      limit = setTimeout(lift, VEIL_LIMIT_MS);
    },
    lift,
  };
}
