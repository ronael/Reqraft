// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  DoctorReport,
  ProviderStatus,
  RequigamiBridge,
  SafeConfig,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { createDesktopTranslator } from "@/i18n/desktop/index.js";
import { comeBack, openSettings } from "./desktop-settings-harness.js";

/**
 * What Settings says when the main process refuses.
 *
 * These calls were sent without listening for a refusal: a choice that could
 * not be saved looked saved, and a button seemed to do nothing.
 */

const t = createDesktopTranslator("en");
const REASON = "The configuration file is invalid: config.json.";

/** A refusal, as `ipcRenderer.invoke` words it. */
function refuse(channel: string, reason = REASON): () => Promise<never> {
  return () =>
    Promise.reject(new Error(`Error invoking remote method '${channel}': Error: ${reason}`));
}

async function choose(user: UserEvent, name: string, option: string): Promise<void> {
  await user.click(await screen.findByRole("combobox", { name }));
  await user.click(screen.getByRole("option", { name: option }));
}

function alerts(): string[] {
  return screen.queryAllByRole("alert").map((alert) => alert.textContent);
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("a setting that could not be saved", () => {
  it("says so, with the reason, until the next one is saved", async () => {
    const writeConfig = vi
      .fn<RequigamiBridge["writeConfig"]>((patch) =>
        Promise.resolve({ ...DEFAULT_CONFIG, ...patch } as SafeConfig),
      )
      .mockImplementationOnce(refuse(IPC_CHANNELS.configWrite));
    const user = openSettings("preferences", { writeConfig });
    const name = t("settings.keepOpenOnBlur");

    await choose(user, name, t("settings.keepOpenOnBlurHide"));

    await waitFor(() => {
      expect(alerts()).toEqual([t("settings.notSaved", { reason: REASON })]);
    });
    expect(screen.getByRole("combobox", { name }).textContent).toBe(
      t("settings.keepOpenOnBlurKeep"),
    );

    await choose(user, name, t("settings.keepOpenOnBlurHide"));

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name }).textContent).toBe(
        t("settings.keepOpenOnBlurHide"),
      );
    });
    expect(alerts()).toEqual([]);
  });

  it("stays in the field where it was typed, ready to be sent again", async () => {
    const writeConfig = vi.fn<RequigamiBridge["writeConfig"]>(refuse(IPC_CHANNELS.configWrite));
    const user = openSettings("preferences", { writeConfig });
    const field = await screen.findByLabelText<HTMLInputElement>(t("settings.timeout"));

    await user.clear(field);
    await user.type(field, "45{Enter}");
    await screen.findByRole("alert");
    expect(field.value).toBe("45");
    await user.type(field, "{Enter}");

    expect(writeConfig.mock.calls).toEqual([[{ timeoutMs: 45_000 }], [{ timeoutMs: 45_000 }]]);
  });
});

describe("a button whose action fails", () => {
  it.each<{ name: string; tab: string; bridge: Partial<RequigamiBridge> }>([
    {
      name: t("settings.welcomeTourReplay"),
      tab: "preferences",
      bridge: { openWelcomeTour: refuse(IPC_CHANNELS.windowOpenWelcomeTour) },
    },
    {
      name: t("settings.allow"),
      tab: "preferences",
      bridge: {
        permissionsState: () =>
          Promise.resolve({ accessibility: false, canReplace: false, permissionMissing: true }),
        requestPermissions: refuse(IPC_CHANNELS.permissionsRequest),
      },
    },
    {
      name: t("settings.updates.download"),
      tab: "updates",
      bridge: {
        updatesState: () =>
          Promise.resolve({ status: "available", currentVersion: "0.7.0", latestVersion: "0.8.0" }),
        openUpdateDownload: refuse(IPC_CHANNELS.updatesOpenDownload, "Failed to open URL"),
      },
    },
  ])("says it instead of doing nothing: $name", async ({ name, tab, bridge }) => {
    const user = openSettings(tab, bridge);

    await user.click(await screen.findByRole("button", { name }));

    await waitFor(() => {
      expect(alerts()).toEqual([t("settings.remedy.actionFailed")]);
    });
  });
});

describe("an answer that never comes", () => {
  it("explains a list of providers left empty", async () => {
    openSettings("providers", { providersStatus: refuse(IPC_CHANNELS.providersStatus) });

    await waitFor(() => {
      expect(alerts()).toEqual([REASON]);
    });
  });

  it("gives one reason, not two, for a configuration that nothing can read", async () => {
    openSettings("providers", {
      readConfig: refuse(IPC_CHANNELS.configRead),
      providersStatus: refuse(IPC_CHANNELS.providersStatus),
    });

    await waitFor(() => {
      expect(alerts()).toEqual([t("settings.configUnreadable", { reason: REASON })]);
    });
  });

  it("does not check the permissions for ever", async () => {
    openSettings("preferences", { permissionsState: refuse(IPC_CHANNELS.permissionsState) });

    expect(await screen.findByText(t("settings.permissionsUnreadable"))).toBeDefined();
    await waitFor(() => {
      expect(screen.queryByText(t("settings.permissionsChecking"))).toBeNull();
    });
    expect(screen.getByRole("button", { name: t("settings.allow") })).toBeDefined();
  });

  it.each(["win32", "linux"] as const)(
    "does not offer to allow what %s never asks for",
    async (platform) => {
      openSettings("preferences", {
        platform,
        permissionsState: refuse(IPC_CHANNELS.permissionsState),
      });

      expect(await screen.findByText(t("settings.captureUnavailable"))).toBeDefined();
      expect(screen.queryByRole("button", { name: t("settings.allow") })).toBeNull();
    },
  );

  it("says nothing of what the next return, or the next click, asks again", async () => {
    openSettings("updates", {
      shortcutsState: refuse(IPC_CHANNELS.shortcutsState),
      updatesState: refuse(IPC_CHANNELS.updatesState),
    });

    expect(await screen.findByText(t("settings.updates.notChecked"))).toBeDefined();
    expect(alerts()).toEqual([]);
  });
});

const OPENAI: ProviderStatus = {
  id: "openai",
  label: "OpenAI",
  configured: true,
  source: "keychain",
  models: [],
  requiresApiKey: true,
  supportsSecureAuth: true,
  envName: "OPENAI_API_KEY",
};
const NO_OPENAI: ProviderStatus = { ...OPENAI, configured: false, source: "not_configured" };

async function click(user: UserEvent, name: string): Promise<void> {
  await user.click(await screen.findByRole("button", { name }));
}

/**
 * The key changes first, then the settings file. When the file refuses, the
 * key is changed all the same, and the row said the opposite.
 */
describe("a change of key that stops half-way", () => {
  it.each<{
    what: string;
    from: ProviderStatus;
    to: ProviderStatus;
    channel: "deleteCredential" | "saveCredential";
    ask: (user: UserEvent) => Promise<void>;
    then: string;
  }>([
    {
      what: "a key removed",
      from: OPENAI,
      to: NO_OPENAI,
      channel: "deleteCredential",
      ask: async (user) => {
        await click(user, t("settings.remove"));
        await click(user, t("settings.deleteForever"));
      },
      then: t("settings.addKey"),
    },
    {
      what: "a key saved",
      from: NO_OPENAI,
      to: OPENAI,
      channel: "saveCredential",
      ask: async (user) => {
        await click(user, t("settings.addKey"));
        await user.type(screen.getByPlaceholderText(t("settings.pasteKey")), "sk-new");
        await click(user, t("settings.verify"));
        await click(user, t("settings.cancel"));
      },
      then: t("settings.replaceKey"),
    },
  ])("shows what became of it: $what", async ({ from, to, channel, ask, then }) => {
    const providersStatus = vi
      .fn<RequigamiBridge["providersStatus"]>(() => Promise.resolve([to]))
      .mockResolvedValueOnce([from]);
    const user = openSettings("providers", {
      providersStatus,
      [channel]: refuse(IPC_CHANNELS.configWrite),
    });

    await ask(user);

    expect(await screen.findByRole("button", { name: then })).toBeDefined();
  });
});

/**
 * A key is checked online, which leaves time to open another tab. The refusal
 * was held by the tab that asked, and went with it: the key looked saved.
 */
describe("a refusal that arrives once another tab is open", () => {
  const CATALOG = {
    entries: [
      { id: "support", name: "Support", description: "Answers clients.", origin: "local" as const },
    ],
    problems: [],
    defaultProfile: "auto",
  };
  const DOCTOR: DoctorReport = {
    checks: [
      { id: "shortcuts:suspended", ok: false, detail: "suspended", remedy: "resume-shortcuts" },
    ],
  };
  it.each<{
    what: string;
    tab: string;
    channel: Exclude<keyof RequigamiBridge, "platform">;
    bridge?: Partial<RequigamiBridge>;
    ask: (user: UserEvent) => Promise<void>;
    says?: string;
  }>([
    {
      what: "a key the provider refuses",
      tab: "providers",
      channel: "saveCredential",
      ask: async (user) => {
        await click(user, t("settings.replaceKey"));
        await user.type(screen.getByPlaceholderText(t("settings.pasteKey")), "sk-wrong");
        await click(user, t("settings.verify"));
      },
    },
    {
      what: "a key that cannot be removed",
      tab: "providers",
      channel: "deleteCredential",
      ask: async (user) => {
        await click(user, t("settings.remove"));
        await click(user, t("settings.deleteForever"));
      },
    },
    {
      what: "a check that does not end",
      tab: "providers",
      channel: "testProvider",
      ask: (user) => click(user, t("settings.providerTest")),
    },
    {
      what: "a compatible provider that cannot be saved",
      tab: "providers",
      channel: "saveProvider",
      ask: async (user) => {
        await click(user, t("settings.addProvider"));
        await click(user, t("settings.save"));
      },
    },
    {
      what: "a profile that cannot be removed",
      tab: "profiles",
      channel: "deleteProfile",
      ask: async (user) => {
        await click(user, t("settings.delete"));
        await click(user, t("profiles.confirmDelete"));
      },
    },
    {
      what: "a profile that cannot be opened",
      tab: "profiles",
      channel: "readProfile",
      ask: (user) => click(user, t("settings.edit")),
    },
    {
      what: "a profile that cannot be exported",
      tab: "profiles",
      channel: "exportProfile",
      ask: (user) => click(user, t("profiles.export")),
    },
    {
      what: "a report that cannot be copied",
      tab: "diagnostic",
      channel: "copyDoctorReport",
      ask: (user) => click(user, t("settings.copyReport")),
      says: t("settings.reportCopyFailed"),
    },
    {
      what: "shortcuts that cannot be resumed",
      tab: "diagnostic",
      channel: "resumeShortcuts",
      ask: (user) => click(user, t("settings.remedy.resume")),
      says: t("settings.remedy.actionFailed"),
    },
  ])("says it on the tab that is open: $what", async ({ tab, channel, ask, says }) => {
    let refuseNow: () => void = () => undefined;
    const user = openSettings(tab, {
      providersStatus: () => Promise.resolve([OPENAI]),
      profileCatalog: () => Promise.resolve(CATALOG),
      runDoctor: () => Promise.resolve(DOCTOR),
      [channel]: () =>
        new Promise((_resolve, reject) => {
          refuseNow = () => {
            reject(new Error(`Error invoking remote method 'any': Error: ${REASON}`));
          };
        }),
    });
    await ask(user);
    await click(user, t("settings.nav.updates"));
    expect(alerts()).toEqual([]);

    await act(async () => {
      refuseNow();
      await new Promise((done) => setTimeout(done, 0));
    });

    expect(alerts()).toEqual([says ?? REASON]);
    await click(user, t(`settings.nav.${tab}`));
    expect(alerts()).toEqual([says ?? REASON]);
  });

  it("goes away with the form it was about", async () => {
    const user = openSettings("providers", {
      providersStatus: () => Promise.resolve([OPENAI]),
      saveCredential: refuse(IPC_CHANNELS.credentialSave),
    });
    await click(user, t("settings.replaceKey"));
    await user.type(screen.getByPlaceholderText(t("settings.pasteKey")), "sk-wrong");
    await click(user, t("settings.verify"));
    await waitFor(() => {
      expect(alerts()).toEqual([REASON]);
    });

    await click(user, t("settings.cancel"));

    expect(alerts()).toEqual([]);
  });
});

describe("a reading that failed, once it succeeds", () => {
  it("no longer says that the providers could not be read", async () => {
    const providersStatus = vi
      .fn<RequigamiBridge["providersStatus"]>(() => Promise.resolve([]))
      .mockImplementationOnce(refuse(IPC_CHANNELS.providersStatus));
    openSettings("providers", { providersStatus });
    await screen.findByRole("alert");

    await comeBack();

    expect(alerts()).toEqual([]);
  });

  it("no longer says that the profiles could not be read", async () => {
    const catalog = { entries: [], problems: [], defaultProfile: "auto" };
    const profileCatalog = vi
      .fn<RequigamiBridge["profileCatalog"]>(() => Promise.resolve(catalog))
      .mockImplementationOnce(refuse(IPC_CHANNELS.profilesCatalog));
    openSettings("profiles", { profileCatalog });
    await screen.findByText(REASON);

    await comeBack();

    expect(screen.queryByText(REASON)).toBeNull();
  });
});
