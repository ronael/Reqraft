import { describe, expect, it, vi } from "vitest";
import { createShortcutRegistration } from "@/apps/desktop/main/shortcut-registration.js";
import type { PreferredShortcuts, ShortcutResolution } from "@/apps/desktop/main/shortcuts.js";

/**
 * The windows open before the shortcuts are registered: Windows first says which
 * letters AltGr types, which can take seconds when a session starts.
 *
 * An empty list given in the meantime reads as "no shortcut available". And the
 * choice read at start-up replaced the one made while waiting.
 */

/** The system accepts whatever is asked for the capture. */
function accepting() {
  return vi.fn((preferred: PreferredShortcuts | undefined): ShortcutResolution => {
    const accelerator = preferred?.capture ?? "CommandOrControl+Alt+R";
    return {
      registered: [{ accelerator, label: accelerator, intent: "capture" }],
      rejected: [],
      conflicts: [],
    };
  });
}

const SAVED = { capture: "CommandOrControl+Alt+J" };
const CHOSEN = { capture: "CommandOrControl+Alt+U" };

describe("the shortcuts registered at start-up", () => {
  it("answers once they are registered, never with an empty list before", async () => {
    const shortcuts = createShortcutRegistration(accepting(), SAVED);
    const answered = vi.fn();
    const answer = shortcuts.known().then((resolution) => {
      answered();
      return resolution;
    });
    await Promise.resolve();
    expect(answered).not.toHaveBeenCalled();
    // The menu of the icon cannot wait: it names no shortcut yet.
    expect(shortcuts.current().registered).toEqual([]);

    const registered = shortcuts.begin();

    expect(registered.registered.map((entry) => entry.accelerator)).toEqual([SAVED.capture]);
    await expect(answer).resolves.toEqual(registered);
    expect(shortcuts.current()).toEqual(registered);
  });

  it("registers the choice made while waiting, not the one read at start-up", () => {
    const register = accepting();
    const shortcuts = createShortcutRegistration(register, SAVED);

    shortcuts.choose(CHOSEN);
    expect(register).not.toHaveBeenCalled();
    shortcuts.begin();

    expect(register.mock.calls).toEqual([[CHOSEN]]);
  });

  it("applies a later choice at once", async () => {
    const shortcuts = createShortcutRegistration(accepting(), SAVED);
    shortcuts.begin();

    shortcuts.choose(CHOSEN);

    const { registered } = await shortcuts.known();
    expect(registered.map((entry) => entry.accelerator)).toEqual([CHOSEN.capture]);
  });
});
