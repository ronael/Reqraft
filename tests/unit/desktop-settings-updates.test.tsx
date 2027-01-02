// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopUpdateState,
  RequigamiBridge,
  SettingsTabId,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import { openSettings } from "./desktop-settings-harness.js";

/** The Updates tab shows what the main process announces, whoever started it. */

const UP_TO_DATE: DesktopUpdateState = { status: "up-to-date", currentVersion: "0.7.0" };
const AVAILABLE: DesktopUpdateState = {
  status: "available",
  currentVersion: "0.7.0",
  latestVersion: "0.8.0",
  installable: true,
};
const DOWNLOADING: DesktopUpdateState = { ...AVAILABLE, status: "downloading", progress: 42 };

function openUpdates(
  state: DesktopUpdateState,
  overrides: Partial<RequigamiBridge> = {},
  tab = "updates",
) {
  let listener!: (next: DesktopUpdateState) => void;
  let askTab!: (next: SettingsTabId) => void;
  const user = openSettings(tab, {
    updatesState: () => Promise.resolve(state),
    onUpdatesChanged: (added) => {
      listener = added;
      return () => undefined;
    },
    onSettingsTabAsked: (added) => {
      askTab = added;
      return () => undefined;
    },
    ...overrides,
  });
  return {
    user,
    announce: (next: DesktopUpdateState): void => {
      act(() => {
        listener(next);
      });
    },
    askForUpdates: (): void => {
      act(() => {
        askTab("updates");
      });
    },
  };
}

type Label = keyof typeof EN;
const say = (key: Label): string => EN[key].replace("{version}", "0.8.0");
const button = (key: Label): HTMLButtonElement => screen.getByRole("button", { name: EN[key] });
const actions = (): (string | null)[] =>
  [...document.querySelectorAll(".update-foot button")].map(({ textContent }) =>
    textContent.trim(),
  );

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("the Updates tab", () => {
  it("shows the answer of the check started with the application, without a second one", async () => {
    const checkForUpdates = vi.fn(() => Promise.resolve(UP_TO_DATE));
    const { announce } = openUpdates(
      { status: "checking", currentVersion: "0.7.0" },
      { checkForUpdates },
    );
    await screen.findByText(say("settings.updates.checking"));
    expect(button("settings.updates.check").disabled).toBe(true);

    announce(UP_TO_DATE);

    expect(screen.getByText(say("settings.updates.upToDate"))).toBeDefined();
    expect(button("settings.updates.check").disabled).toBe(false);
    expect(checkForUpdates).not.toHaveBeenCalled();
  });

  it("says that a check failed, and lets the person try again", async () => {
    const checkForUpdates = vi.fn(() => Promise.resolve(UP_TO_DATE));
    const { user, announce } = openUpdates(UP_TO_DATE, { checkForUpdates });
    await screen.findByText(say("settings.updates.upToDate"));

    await user.click(button("settings.updates.check"));
    expect(checkForUpdates).toHaveBeenCalledOnce();
    announce({ status: "error", currentVersion: "0.7.0" });

    expect(screen.getByRole("alert").textContent).toBe(say("settings.updates.error"));
    expect(button("settings.updates.check").disabled).toBe(false);
  });

  it("sends to the download page a copy that cannot install the new version", async () => {
    const openUpdateDownload = vi.fn(() => Promise.resolve());
    const { user } = openUpdates(
      { status: "available", currentVersion: "0.7.0", latestVersion: "0.8.0" },
      { openUpdateDownload },
    );
    await screen.findByText(say("settings.updates.available"));
    expect(screen.getByText(say("settings.updates.startupNote"))).toBeDefined();

    await user.click(button("settings.updates.download"));

    expect(openUpdateDownload).toHaveBeenCalledOnce();
  });

  it("goes from the offer to the restart", async () => {
    const installUpdate = vi.fn(() => Promise.resolve());
    const restartToUpdate = vi.fn(() => Promise.resolve());
    const { user, announce } = openUpdates(AVAILABLE, { installUpdate, restartToUpdate });
    await screen.findByText(say("settings.updates.available"));
    expect(screen.getByText(say("settings.updates.installNote"))).toBeDefined();
    expect(screen.queryByRole("progressbar")).toBeNull();

    await user.click(button("settings.updates.install"));
    expect(installUpdate).toHaveBeenCalledOnce();

    announce(DOWNLOADING);
    const bar = screen.getByRole("progressbar", { name: say("settings.updates.downloading") });
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(screen.getByText("42%")).toBeDefined();
    expect(actions()).toEqual([EN["settings.cancel"]]);

    // Everything arrived: macOS is checking it, and nothing can be cancelled any more.
    announce({ ...DOWNLOADING, progress: 100 });
    expect(screen.getByText(say("settings.updates.verifying"))).toBeDefined();
    expect(button("settings.cancel").disabled).toBe(true);

    announce({ ...AVAILABLE, status: "ready" });
    expect(screen.getByText(say("settings.updates.ready"))).toBeDefined();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(actions()).toEqual([EN["settings.updates.restart"]]);
    await user.click(button("settings.updates.restart"));
    expect(restartToUpdate).toHaveBeenCalledOnce();
  });

  // « Update » and « Cancel » take each other's place under the pointer.
  it.each([
    { state: DOWNLOADING, label: "settings.cancel" as const, call: "cancelUpdate" as const },
    {
      state: AVAILABLE,
      label: "settings.updates.install" as const,
      call: "installUpdate" as const,
    },
  ])(
    "does not take the second half of a double click for $call",
    async ({ state, label, call }) => {
      const asked = vi.fn(() => Promise.resolve());
      const { user } = openUpdates(state, { [call]: asked });
      await screen.findByRole("button", { name: EN[label] });

      fireEvent.click(button(label), { detail: 2 });
      expect(asked).not.toHaveBeenCalled();

      await user.click(button(label));
      expect(asked).toHaveBeenCalledOnce();
    },
  );

  it.each([
    {
      failure: "interrupted" as const,
      installable: true,
      action: "settings.updates.retry" as const,
      call: "installUpdate" as const,
    },
    {
      failure: "refused" as const,
      installable: false,
      action: "settings.updates.download" as const,
      call: "openUpdateDownload" as const,
    },
  ])(
    "says what is left to do once the installation was $failure",
    async ({ failure, installable, action, call }) => {
      const next = vi.fn(() => Promise.resolve());
      const { user, announce } = openUpdates(DOWNLOADING, { [call]: next });
      await screen.findByText(say("settings.updates.downloading"));

      announce({ ...AVAILABLE, failure, installable });

      expect(screen.getByRole("alert").textContent).toBe(say(`settings.updates.${failure}`));
      await user.click(button(action));
      expect(next).toHaveBeenCalledOnce();
    },
  );

  it("comes forward when the menu bar asks for it, whatever Settings was showing", async () => {
    const { askForUpdates } = openUpdates(AVAILABLE, {}, "agents");
    await screen.findByRole("heading", { name: EN["settings.nav.agents"] });

    askForUpdates();

    expect(screen.getByRole("heading", { name: EN["settings.nav.updates"] })).toBeDefined();
    expect(button("settings.updates.install")).toBeDefined();
  });
});
