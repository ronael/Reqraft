// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DoctorCheck,
  DoctorReport,
  LoginItemState,
  PermissionsState,
  RequigamiBridge,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import { comeBack, openSettings } from "./desktop-settings-harness.js";

/**
 * What a person grants in the system's own settings shows in Settings when they
 * come back.
 *
 * macOS answers outside the application, long after the click: a state read
 * once, or right after the click, kept asking for what had just been granted.
 */

/** What the Mac says, which the person changes outside the application. */
interface Mac {
  accessibility: boolean;
  automation: boolean;
  loginItem: LoginItemState;
}

const WAITING: LoginItemState = {
  available: true,
  managedBy: "app",
  enabled: false,
  needsApproval: true,
};

function permissions(mac: Mac): PermissionsState {
  const canReplace = mac.accessibility && mac.automation;
  return { accessibility: mac.accessibility, canReplace, permissionMissing: !canReplace };
}

function report(mac: Mac): DoctorReport {
  return {
    checks: [
      {
        id: "permissions:accessibility",
        ok: mac.accessibility,
        detail: "Accessibility",
        ...(mac.accessibility ? {} : { remedy: "grant-accessibility" as const }),
      },
      {
        id: "permissions:automation",
        ok: mac.automation,
        detail: "Automation",
        ...(mac.automation ? {} : { remedy: "grant-automation" as const }),
      },
    ],
  };
}

function openOnMac(tab: string) {
  const mac: Mac = { accessibility: false, automation: true, loginItem: WAITING };
  const user = openSettings(tab, {
    permissionsState: () => Promise.resolve(permissions(mac)),
    requestPermissions: () => Promise.resolve(permissions(mac)),
    loginItemState: () => Promise.resolve(mac.loginItem),
    runDoctor: () => Promise.resolve(report(mac)),
  });
  return { mac, user };
}

const allow = (): HTMLElement | null =>
  screen.queryByRole("button", { name: EN["settings.allow"] });
/** As Testing Library reads it: with ordinary spaces. */
const APPROVAL = EN["settings.loginItemNeedsApproval"].replaceAll("\u00a0", " ");

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("coming back from the system's settings", () => {
  it("shows the access granted there, in Preferences", async () => {
    const { mac, user } = openOnMac("preferences");
    await user.click(await screen.findByRole("button", { name: EN["settings.allow"] }));
    expect(allow()).not.toBeNull();

    mac.accessibility = true;
    await comeBack();

    expect(allow()).toBeNull();
    expect(screen.getByText(EN["settings.permissionsOk"])).toBeDefined();
  });

  it("shows the opening at login approved there", async () => {
    const { mac } = openOnMac("preferences");
    await screen.findByText(APPROVAL);

    mac.loginItem = { ...WAITING, enabled: true, needsApproval: false };
    await comeBack();

    expect(screen.queryByText(APPROVAL)).toBeNull();
    expect(screen.getByRole("combobox", { name: EN["settings.loginItem"] }).textContent).toBe(
      EN["settings.loginItemOn"],
    );
  });

  it("checks again in Diagnostic for as long as an access is missing", async () => {
    const { mac, user } = openOnMac("diagnostic");
    await user.click(await screen.findByRole("button", { name: EN["settings.allow"] }));
    // The system's question took the keyboard and gave it back, unanswered.
    await comeBack();
    expect(allow()).not.toBeNull();

    mac.accessibility = true;
    await comeBack();

    await waitFor(() => {
      expect(allow()).toBeNull();
    });
  });
});

/** `rp auth`, a file corrected by hand: the lines describe what others change. */
describe("coming back to Diagnostic", () => {
  const key = (line: Partial<DoctorCheck>): DoctorReport => ({
    checks: [{ id: "provider:openai", ok: false, ...line }],
  });
  const MISSING = key({ detail: "OPENAI_API_KEY", remedy: "configure-provider" });
  const SAVED = key({ ok: true });

  function openDiagnostic(first: DoctorReport) {
    const runDoctor = vi.fn(() => Promise.resolve(first));
    openSettings("diagnostic", { runDoctor });
    return runDoctor;
  }

  it.each([
    { what: "a key saved meanwhile", first: MISSING, next: SAVED },
    { what: "a key removed meanwhile", first: SAVED, next: MISSING },
  ])("notices $what", async ({ first, next }) => {
    const verdict = (report: DoctorReport): string =>
      report === SAVED ? EN["settings.diagnosticAllClear"] : EN["settings.diagnosticIssue"];
    const runDoctor = openDiagnostic(first);
    await screen.findByText(verdict(first));

    runDoctor.mockResolvedValue(next);
    await comeBack();

    expect(await screen.findByText(verdict(next))).toBeDefined();
  });

  it("tries again a check that could not run", async () => {
    const runDoctor = vi
      .fn(() => Promise.resolve(SAVED))
      .mockRejectedValueOnce(new Error("The configuration file is invalid: config.json."));
    openSettings("diagnostic", { runDoctor });
    await screen.findByText(EN["settings.diagnosticFailed"]);

    await comeBack();

    expect(await screen.findByText(EN["settings.diagnosticAllClear"])).toBeDefined();
  });

  it("does not make a locked keychain ask again each time it is refused", async () => {
    const runDoctor = openDiagnostic(key({ detail: "locked", remedy: "unlock-keychain" }));
    await screen.findByText(EN["settings.diagnosticIssue"]);

    await comeBack();
    await comeBack();

    expect(runDoctor).toHaveBeenCalledTimes(1);
  });

  it("does not start a second check when the system's question closes during the first", async () => {
    const answers: ((report: DoctorReport) => void)[] = [];
    const runDoctor = vi.fn(
      () =>
        new Promise<DoctorReport>((resolve) => {
          answers.push(resolve);
        }),
    );
    openSettings("diagnostic", { runDoctor });
    await screen.findByText(EN["settings.diagnosticRunning"]);

    await comeBack();

    expect(runDoctor).toHaveBeenCalledTimes(1);
    answers[0]?.(SAVED);
    expect(await screen.findByText(EN["settings.diagnosticAllClear"])).toBeDefined();
  });

  it("keeps the last check when the one before it answers afterwards", async () => {
    // The first one waited for the keychain, the time to save the key again.
    const answers: ((report: DoctorReport) => void)[] = [];
    const slow = new Promise<DoctorReport>((resolve) => {
      answers.push(resolve);
    });
    const runDoctor = vi.fn(() => Promise.resolve(SAVED)).mockReturnValueOnce(slow);
    const user = openSettings("diagnostic", { runDoctor });
    await screen.findByText(EN["settings.diagnosticRunning"]);
    await user.click(screen.getByRole("button", { name: EN["settings.nav.providers"] }));
    await user.click(screen.getByRole("button", { name: EN["settings.nav.diagnostic"] }));
    await screen.findByText(EN["settings.diagnosticAllClear"]);

    await act(async () => {
      answers[0]?.(key({ detail: "locked", remedy: "unlock-keychain" }));
      await slow;
    });

    expect(screen.getByText(EN["settings.diagnosticAllClear"])).toBeDefined();
  });

  it("copies the report on the very click that brings the window back", async () => {
    const copyDoctorReport = vi.fn<RequigamiBridge["copyDoctorReport"]>(() =>
      Promise.resolve({ copied: true }),
    );
    // The second check, the one of the return, does not end.
    const runDoctor = vi
      .fn(() => new Promise<DoctorReport>(() => undefined))
      .mockResolvedValueOnce(SAVED);
    const user = openSettings("diagnostic", { copyDoctorReport, runDoctor });
    await screen.findByText(EN["settings.diagnosticAllClear"]);

    await comeBack();
    await user.click(screen.getByRole("button", { name: EN["settings.copyReport"] }));

    expect(runDoctor).toHaveBeenCalledTimes(2);
    expect(copyDoctorReport).toHaveBeenCalledTimes(1);
  });
});
