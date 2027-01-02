/** What the application must not leave in the middle of. */
const underWay = new Set<Promise<unknown>>();

/** Has the application wait for this before it leaves. */
export function finishBeforeQuit(work: Promise<unknown>): void {
  const forget = (): void => {
    underWay.delete(end);
  };
  const end = work.then(forget, forget);
  underWay.add(end);
}

/** A disk that does not answer must not keep the application open. */
const QUIT_LIMIT_MS = 2000;

/**
 * Lets what is under way reach the disk before the application leaves.
 *
 * Quitting closes the windows: the field being typed in saves itself then, and
 * the request in progress stops and is recorded. The process ended before
 * either was written.
 */
export function holdQuitUntilFinished(
  app: Pick<NodeJS.EventEmitter, "on"> & { readonly quit: () => void },
): void {
  let held = false;
  app.on("will-quit", (event: Electron.Event) => {
    if (held || underWay.size === 0) return;
    held = true;
    event.preventDefault();
    const limit = new Promise((resolve) => {
      setTimeout(resolve, QUIT_LIMIT_MS);
    });
    void Promise.race([Promise.all(underWay), limit]).then(() => {
      app.quit();
    });
  });
}
