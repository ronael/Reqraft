/**
 * Requests that arrive before start-up has built the windows.
 *
 * The menu-bar icon and the answer to a second launch exist from the first
 * moment, so that Requigami shows it is running before it reads the
 * configuration or the keychain — either of which can fail, or wait on a
 * prompt. What they open does not exist yet: a request made in between is
 * kept, and served as soon as start-up hands the windows over.
 *
 * Electron-free on purpose, like the rest of `main/`.
 */
export interface StartupGate<Surfaces> {
  /** Runs `request` now if start-up is done, or as soon as it is. */
  whenReady(request: (surfaces: Surfaces) => void): void;
  /** The surfaces, or null while start-up is still building them. */
  current(): Surfaces | null;
  /** Start-up is done: the kept requests run, in the order they came. */
  open(surfaces: Surfaces): void;
}

export function createStartupGate<Surfaces>(): StartupGate<Surfaces> {
  let ready: Surfaces | null = null;
  const kept: ((surfaces: Surfaces) => void)[] = [];
  return {
    whenReady(request) {
      if (ready === null) {
        kept.push(request);
        return;
      }
      request(ready);
    },
    current: () => ready,
    open(surfaces) {
      ready = surfaces;
      for (const request of kept.splice(0)) request(surfaces);
    },
  };
}

/** Both ways a running Requigami is asked to show itself again. */
export function answerRelaunches(
  app: Pick<NodeJS.EventEmitter, "on">,
  startup: StartupGate<{ readonly revealForSecondLaunch: () => void }>,
): void {
  // A second process, which leaves at once: Windows, or a terminal.
  app.on("second-instance", () => {
    startup.whenReady((surfaces) => {
      surfaces.revealForSecondLaunch();
    });
  });
  // macOS starts no second process: opened again from the Finder, Spotlight or
  // the Dock, the running one only receives this event. Electron documents it
  // for a first launch too, so it is not kept for the end of start-up: that
  // would open a window at every start.
  app.on("activate", () => {
    startup.current()?.revealForSecondLaunch();
  });
}
