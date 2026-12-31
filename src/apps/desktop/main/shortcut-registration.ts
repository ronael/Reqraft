import type { PreferredShortcuts, ShortcutResolution } from "./shortcuts.js";

/**
 * The global shortcuts, from the choice saved to what the system accepted.
 *
 * The windows open before the first registration, which on Windows waits to
 * know the letters AltGr types (`windows-keyboard.ts`): seconds, when a session
 * starts. An empty list in the meantime told the person to free a shortcut that
 * nobody held, so what asks waits for that registration. And a choice made
 * while waiting is the one it registers: the choice read at start-up undid it
 * until the next launch.
 */
export interface ShortcutRegistration {
  /** The first registration, once the keyboards are known. */
  readonly begin: () => ShortcutResolution;
  /** A choice made in Settings: applied at once, or by the first registration. */
  readonly choose: (preferred: PreferredShortcuts | undefined) => void;
  /** What is registered now: nothing before `begin`. */
  readonly current: () => ShortcutResolution;
  /** What is registered, as soon as that is known. */
  readonly known: () => Promise<ShortcutResolution>;
}

const NOTHING_REGISTERED: ShortcutResolution = { registered: [], rejected: [], conflicts: [] };

export function createShortcutRegistration(
  register: (preferred: PreferredShortcuts | undefined) => ShortcutResolution,
  saved: PreferredShortcuts | undefined,
): ShortcutRegistration {
  let preferred = saved;
  let resolution: ShortcutResolution | null = null;
  let announce: () => void = () => undefined;
  const begun = new Promise<void>((resolve) => {
    announce = resolve;
  });
  const current = (): ShortcutResolution => resolution ?? NOTHING_REGISTERED;

  return {
    begin() {
      resolution = register(preferred);
      announce();
      return resolution;
    },
    choose(next) {
      preferred = next;
      if (resolution !== null) resolution = register(next);
    },
    current,
    known: () => begun.then(current),
  };
}
