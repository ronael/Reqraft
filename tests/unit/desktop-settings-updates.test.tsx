// @vitest-environment jsdom
import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopUpdateState, RequigamiBridge } from "@/apps/desktop/shared/ipc-contract.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import { openSettings } from "./desktop-settings-harness.js";

/** The Updates tab always reaches an answer, whoever started the check. */

const CHECKING: DesktopUpdateState = { status: "checking", currentVersion: "0.7.0" };
const UP_TO_DATE: DesktopUpdateState = { status: "up-to-date", currentVersion: "0.7.0" };

function openUpdates(
  state: DesktopUpdateState,
  checkForUpdates: RequigamiBridge["checkForUpdates"],
): ReturnType<typeof openSettings> {
  return openSettings("updates", { updatesState: () => Promise.resolve(state), checkForUpdates });
}

const checkButton = (): HTMLButtonElement =>
  screen.getByRole("button", { name: EN["settings.updates.check"] });

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("the Updates tab", () => {
  it("shows the answer of the check started with the application", async () => {
    let answer: ((state: DesktopUpdateState) => void) | undefined;
    // The main process gives back the check in progress, never a second one.
    const check = vi.fn(
      () =>
        new Promise<DesktopUpdateState>((resolve) => {
          answer = resolve;
        }),
    );
    openUpdates(CHECKING, check);
    await screen.findByText(EN["settings.updates.checking"]);
    expect(checkButton().disabled).toBe(true);

    await act(async () => {
      answer?.(UP_TO_DATE);
      await Promise.resolve();
    });

    expect(await screen.findByText(EN["settings.updates.upToDate"])).toBeDefined();
    expect(checkButton().disabled).toBe(false);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("says that a check could not be made, and lets the person try again", async () => {
    const check = vi.fn(() => Promise.reject(new Error("the main process did not answer")));
    const user = openUpdates(UP_TO_DATE, check);
    await screen.findByText(EN["settings.updates.upToDate"]);

    await user.click(checkButton());

    expect((await screen.findByRole("alert")).textContent).toBe(EN["settings.updates.error"]);
    expect(checkButton().disabled).toBe(false);
  });

  it("starts no check of its own on a finished one", async () => {
    const check = vi.fn(() => Promise.resolve(UP_TO_DATE));
    openUpdates(UP_TO_DATE, check);
    await screen.findByText(EN["settings.updates.upToDate"]);

    expect(check).not.toHaveBeenCalled();
  });
});
