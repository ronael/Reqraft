import { app } from "electron";

let replaced = false;

/**
 * Said before a new version takes this one's place.
 *
 * macOS closes every window first, and the application only hears that it quits once they are
 * gone. One that hides instead of closing would keep the former version running, its restart
 * asked for and never done.
 */
export function closeWindowsForGood(): void {
  replaced = true;
}

/** For a window that hides when it is closed: whether it must go, with the application. */
export function watchLeaving(): () => boolean {
  let quitting = false;
  app.on("before-quit", () => {
    quitting = true;
  });
  return () => quitting || replaced;
}
