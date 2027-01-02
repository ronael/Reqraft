// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LoginItemState, RequigamiBridge } from "@/apps/desktop/shared/ipc-contract.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import { comeBack, openSettings } from "./desktop-settings-harness.js";

/**
 * "Open at login" says when the system did not do it.
 *
 * The choice went back to its previous value without a word. And a system that
 * refuses throws nothing: Electron logs it, and the state read again is the
 * only thing that tells.
 */

const OFF: LoginItemState = {
  available: true,
  managedBy: "app",
  enabled: false,
  needsApproval: false,
};
const ON: LoginItemState = { ...OFF, enabled: true };

async function chooseOpen(overrides: Partial<RequigamiBridge>) {
  const user = openSettings("preferences", {
    loginItemState: () => Promise.resolve(OFF),
    ...overrides,
  });
  await user.click(await screen.findByRole("combobox", { name: EN["settings.loginItem"] }));
  await user.click(screen.getByRole("option", { name: EN["settings.loginItemOn"] }));
  return user;
}

const shown = (): string | null =>
  screen.getByRole("combobox", { name: EN["settings.loginItem"] }).textContent;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("open at login", () => {
  it.each([
    { what: "fails", answer: () => Promise.reject(new Error("no answer")) },
    { what: "is refused without an error", answer: () => Promise.resolve(OFF) },
  ])("says so when the change $what, and leads to the system's settings", async ({ answer }) => {
    const openLoginItemSettings = vi.fn(() => Promise.resolve());
    const user = await chooseOpen({ setLoginItem: answer, openLoginItemSettings });

    expect((await screen.findByRole("alert")).textContent).toBe(EN["settings.loginItemFailed"]);
    expect(shown()).toBe(EN["settings.loginItemOff"]);

    await user.click(screen.getByRole("button", { name: EN["settings.loginItemOpenSystem"] }));
    expect(openLoginItemSettings).toHaveBeenCalledOnce();

    // Changed there: the message has nothing left to say.
    await comeBack();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing when the system did it", async () => {
    await chooseOpen({ setLoginItem: () => Promise.resolve(ON) });

    await waitFor(() => {
      expect(shown()).toBe(EN["settings.loginItemOn"]);
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks for the approval macOS waits for, which is not a failure", async () => {
    await chooseOpen({ setLoginItem: () => Promise.resolve({ ...OFF, needsApproval: true }) });

    expect(
      await screen.findByRole("button", { name: EN["settings.loginItemOpenSystem"] }),
    ).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("combobox", { name: EN["settings.loginItem"] })).toBeNull();
  });

  it("says so when the system's settings do not open", async () => {
    const user = openSettings("preferences", {
      loginItemState: () => Promise.resolve({ available: true, managedBy: "system" }),
      openLoginItemSettings: () => Promise.reject(new Error("no application to open it")),
    });

    await user.click(
      await screen.findByRole("button", { name: EN["settings.loginItemOpenSystem"] }),
    );

    expect((await screen.findByRole("alert")).textContent).toBe(EN["settings.remedy.actionFailed"]);
  });
});
