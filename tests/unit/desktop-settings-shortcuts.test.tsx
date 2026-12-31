// @vitest-environment jsdom
import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SafeConfig, ShortcutStateInfo } from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import { openSettings } from "./desktop-settings-harness.js";

/** The Settings window opens before the shortcuts are registered, and waits for them. */

const CHOSEN = "Command+Control+J";
const NOTHING: ShortcutStateInfo = {
  registered: [],
  rejected: [],
  conflicts: [],
  suspended: false,
};

/** Settings with a capture shortcut of the person's own, and an answer still to come. */
async function openBeforeRegistration(): Promise<(state: ShortcutStateInfo) => Promise<void>> {
  let answer: ((state: ShortcutStateInfo) => void) | undefined;
  openSettings("preferences", {
    readConfig: () =>
      Promise.resolve({
        ...DEFAULT_CONFIG,
        desktopShortcuts: { capture: CHOSEN },
      } as SafeConfig),
    shortcutsState: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  });
  await screen.findByText(EN["settings.captureShortcut"]);
  return (state) =>
    act(async () => {
      answer?.(state);
      await Promise.resolve();
    });
}

/** What the capture row says is in force. */
function inForce(): string | null | undefined {
  const row = screen.getByText(EN["settings.captureShortcut"]).closest(".settings-group-row");
  return row?.querySelector("kbd")?.textContent;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("the shortcuts in Settings", () => {
  it("claims nothing before they are registered, then shows them", async () => {
    const register = await openBeforeRegistration();
    expect(inForce()).toBe("…");
    expect(screen.queryByText(/is active instead/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    await register({
      ...NOTHING,
      registered: [{ accelerator: CHOSEN, label: "⌘⌃J", intent: "capture" }],
    });

    expect(inForce()).toBe("Cmd + Ctrl + J");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says that none is available once it is known", async () => {
    const register = await openBeforeRegistration();

    await register({ ...NOTHING, rejected: [CHOSEN] });

    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toContain(
      EN["settings.shortcutsNone"],
    );
    // Nothing is active in its place, and the row does not say otherwise.
    expect(inForce()).toBe("—");
    expect(screen.queryByText(/is active instead/)).toBeNull();
  });
});
