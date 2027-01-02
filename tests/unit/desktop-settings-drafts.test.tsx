// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OnboardingApp } from "@/apps/desktop/renderer/onboarding/OnboardingApp.js";
import { SettingsApp } from "@/apps/desktop/renderer/settings/SettingsApp.js";
import { TranslationProvider } from "@/apps/desktop/renderer/shared/i18n.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  CredentialSaveResponse,
  OnboardingStateResponse,
  ProfileDetail,
  ProviderStatus,
  RequigamiBridge,
  SafeConfig,
  SettingsDrafts,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { DESKTOP_EN as EN } from "@/i18n/desktop/en.js";
import { dependancesSansTrousseau, joindreProcessusPrincipal } from "./desktop-main-process.js";

/**
 * What someone is typing in Settings or in the setup survives what happens
 * around it: another tab opened to check something, the window closed, another
 * key being saved.
 *
 * A tab is unmounted as soon as another one opens, so a draft it held went with
 * it, and the page itself ends with its window. And a key pasted while the
 * previous one was still being saved was erased when that save ended.
 */

const CONFIG = { ...DEFAULT_CONFIG } as SafeConfig;

function provider(id: "anthropic" | "openai", label: string): ProviderStatus {
  return {
    id,
    label,
    source: "not_configured",
    configured: false,
    models: [],
    requiresApiKey: true,
    supportsSecureAuth: true,
    envName: `${id.toUpperCase()}_API_KEY`,
  };
}

const PROVIDERS = [provider("anthropic", "Anthropic"), provider("openai", "OpenAI")];

/** The real main process, which outlives the window. */
function draftsOfTheMainProcess(): Pick<RequigamiBridge, "settingsDrafts" | "keepSettingsDrafts"> {
  const main = joindreProcessusPrincipal(dependancesSansTrousseau());
  return {
    settingsDrafts: () => main(IPC_CHANNELS.settingsDrafts) as Promise<SettingsDrafts>,
    keepSettingsDrafts: (drafts) => main(IPC_CHANNELS.settingsKeepDrafts, drafts) as Promise<void>,
  };
}

function installBridge(overrides: Partial<RequigamiBridge> = {}): void {
  const bridge = {
    platform: "darwin",
    readLocale: () => Promise.resolve({ locale: "en", messages: EN }),
    readConfig: () => Promise.resolve(CONFIG),
    providersStatus: () => Promise.resolve(PROVIDERS),
    shortcutsState: () =>
      Promise.resolve({ registered: [], rejected: [], conflicts: [], suspended: false }),
    permissionsState: () =>
      Promise.resolve({ accessibility: true, canReplace: true, permissionMissing: false }),
    updatesState: () => Promise.resolve({ status: "up-to-date", currentVersion: "0.0.0" }),
    onUpdatesChanged: () => () => undefined,
    onSettingsTabAsked: () => () => undefined,
    profileCatalog: () => Promise.resolve({ entries: [], problems: [], defaultProfile: "auto" }),
    onProfilesChanged: () => () => undefined,
    ...draftsOfTheMainProcess(),
    ...overrides,
  } satisfies Partial<RequigamiBridge>;
  window.requigami = bridge as unknown as RequigamiBridge;
}

function openSettings(tab: string): void {
  window.history.replaceState(null, "", `/?tab=${tab}`);
  render(
    <TranslationProvider>
      <SettingsApp />
    </TranslationProvider>,
  );
}

async function goTo(titleKey: "settings.nav.profiles" | "settings.nav.providers"): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: EN[titleKey] }));
}

/** A save the test ends when it wants to. */
function pendingSave(): {
  save: RequigamiBridge["saveCredential"];
  finish: () => Promise<void>;
} {
  let end: ((response: CredentialSaveResponse) => void) | undefined;
  return {
    save: vi.fn(
      () =>
        new Promise<CredentialSaveResponse>((resolve) => {
          end = resolve;
        }),
    ),
    finish: async () => {
      await act(async () => {
        end?.({ providers: PROVIDERS });
        await new Promise((done) => setTimeout(done, 0));
      });
    },
  };
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("a draft in Settings", () => {
  it("keeps the profile being written while another tab is open", async () => {
    installBridge();
    openSettings("profiles");

    await userEvent.click(await screen.findByRole("button", { name: EN["profiles.new"] }));
    await userEvent.type(screen.getByLabelText(EN["profiles.name"]), "Support");
    await userEvent.type(screen.getByLabelText(EN["profiles.instructions"]), "Answer politely.");
    await goTo("settings.nav.providers");
    await goTo("settings.nav.profiles");

    expect(screen.getByLabelText<HTMLInputElement>(EN["profiles.name"]).value).toBe("Support");
    expect(screen.getByLabelText<HTMLTextAreaElement>(EN["profiles.instructions"]).value).toBe(
      "Answer politely.",
    );
  });

  it("keeps the compatible provider being written while another tab is open", async () => {
    installBridge();
    openSettings("providers");

    await userEvent.click(await screen.findByRole("button", { name: EN["settings.addProvider"] }));
    await userEvent.type(screen.getByDisplayValue("local"), "-studio");
    await goTo("settings.nav.profiles");
    await goTo("settings.nav.providers");

    expect(screen.getByDisplayValue("local-studio")).toBeDefined();
  });
});

describe("a draft in Settings when the window closes", () => {
  /** The page ends with its window; the next one starts from nothing. */
  function reopenSettings(tab: string): void {
    cleanup();
    openSettings(tab);
  }

  async function writeProfile(): Promise<void> {
    await userEvent.click(await screen.findByRole("button", { name: EN["profiles.new"] }));
    await userEvent.type(screen.getByLabelText(EN["profiles.name"]), "Support");
    await userEvent.type(screen.getByLabelText(EN["profiles.description"]), "Answers clients.");
    await userEvent.type(screen.getByLabelText(EN["profiles.instructions"]), "Answer politely.");
  }

  it("gives back the profile being written", async () => {
    installBridge();
    openSettings("profiles");
    await writeProfile();

    reopenSettings("profiles");

    const name = await screen.findByLabelText<HTMLInputElement>(EN["profiles.name"]);
    expect(name.value).toBe("Support");
    expect(screen.getByLabelText<HTMLTextAreaElement>(EN["profiles.instructions"]).value).toBe(
      "Answer politely.",
    );
  });

  it("gives back the compatible provider being written", async () => {
    installBridge();
    openSettings("providers");
    await userEvent.click(await screen.findByRole("button", { name: EN["settings.addProvider"] }));
    await userEvent.type(screen.getByDisplayValue("local"), "-studio");

    reopenSettings("providers");

    expect(await screen.findByDisplayValue("local-studio")).toBeDefined();
  });

  it("forgets what was cancelled", async () => {
    installBridge();
    openSettings("profiles");
    await writeProfile();
    await userEvent.click(screen.getByRole("button", { name: EN["settings.cancel"] }));

    reopenSettings("profiles");

    expect(await screen.findByRole("button", { name: EN["profiles.new"] })).toBeDefined();
  });

  it("forgets what was saved", async () => {
    const catalog = { entries: [], problems: [], defaultProfile: "auto" };
    installBridge({ saveProfile: () => Promise.resolve({ catalog }) });
    openSettings("profiles");
    await writeProfile();
    await userEvent.click(screen.getByRole("button", { name: EN["settings.save"] }));
    await screen.findByRole("button", { name: EN["profiles.new"] });

    reopenSettings("profiles");

    expect(await screen.findByRole("button", { name: EN["profiles.new"] })).toBeDefined();
  });

  it("reads a profile again when nothing was typed in its form", async () => {
    // Kept as it was opened, it would put back over a later change of the file.
    const readProfile = vi.fn(() =>
      Promise.resolve<ProfileDetail>({
        id: "support",
        name: "Support",
        description: "Answers clients.",
        defaultLevel: "standard",
        instructions: "Answer politely.",
      }),
    );
    installBridge({
      readProfile,
      profileCatalog: () =>
        Promise.resolve({
          entries: [
            { id: "support", name: "Support", description: "Answers clients.", origin: "local" },
          ],
          problems: [],
          defaultProfile: "auto",
        }),
    });
    openSettings("profiles");
    await userEvent.click(await screen.findByRole("button", { name: EN["settings.edit"] }));
    await screen.findByLabelText(EN["profiles.instructions"]);

    reopenSettings("profiles");

    expect(await screen.findByRole("button", { name: EN["profiles.new"] })).toBeDefined();
  });

  it("saves the value being typed, as leaving its field does", async () => {
    const writeConfig = vi.fn<RequigamiBridge["writeConfig"]>(() => Promise.resolve(CONFIG));
    installBridge({ writeConfig, loginItemState: () => Promise.resolve({ available: false }) });
    openSettings("preferences");
    const delay = await screen.findByLabelText(EN["settings.timeout"]);
    await userEvent.clear(delay);
    await userEvent.type(delay, "45");

    window.dispatchEvent(new Event("beforeunload"));

    expect(writeConfig.mock.calls).toEqual([[{ timeoutMs: 45_000 }]]);
  });

  it("never gives a key to anyone", async () => {
    const keepSettingsDrafts = vi.fn(() => Promise.resolve());
    installBridge({ keepSettingsDrafts });
    openSettings("providers");
    const [first] = await screen.findAllByRole("button", { name: EN["settings.addKey"] });
    if (first === undefined) throw new Error("no provider to add a key to");
    await userEvent.click(first);
    await userEvent.type(screen.getByPlaceholderText(EN["settings.pasteKey"]), "first-key");
    await userEvent.click(screen.getByRole("button", { name: EN["settings.addProvider"] }));
    await userEvent.type(screen.getByDisplayValue("local"), "-studio");

    expect(JSON.stringify(keepSettingsDrafts.mock.calls)).toContain("local-studio");
    expect(JSON.stringify(keepSettingsDrafts.mock.calls)).not.toContain("first-key");
  });
});

describe("a key pasted while another one is being saved", () => {
  it("stays in its field in Settings", async () => {
    const { save, finish } = pendingSave();
    installBridge({ saveCredential: save });
    openSettings("providers");

    const [first] = await screen.findAllByRole("button", { name: EN["settings.addKey"] });
    if (first === undefined) throw new Error("no provider to add a key to");
    await userEvent.click(first);
    await userEvent.type(screen.getByPlaceholderText(EN["settings.pasteKey"]), "first-key");
    await userEvent.click(screen.getByRole("button", { name: EN["settings.verify"] }));
    // The key is on its way: nothing here can stop it any more.
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: EN["settings.cancel"] }).disabled,
    ).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: EN["settings.addKey"] }));
    await userEvent.type(screen.getByPlaceholderText(EN["settings.pasteKey"]), "second-key");
    await finish();

    expect(screen.getByPlaceholderText<HTMLInputElement>(EN["settings.pasteKey"]).value).toBe(
      "second-key",
    );
  });

  it("leaves no key behind when nothing else was pasted", async () => {
    const { save, finish } = pendingSave();
    installBridge({ saveCredential: save });
    openSettings("providers");

    const [first] = await screen.findAllByRole("button", { name: EN["settings.addKey"] });
    if (first === undefined) throw new Error("no provider to add a key to");
    await userEvent.click(first);
    await userEvent.type(screen.getByPlaceholderText(EN["settings.pasteKey"]), "first-key");
    await userEvent.click(screen.getByRole("button", { name: EN["settings.verify"] }));
    await finish();

    expect(screen.queryByPlaceholderText(EN["settings.pasteKey"])).toBeNull();
  });

  it("stays in its field in the setup", async () => {
    const { save, finish } = pendingSave();
    const option = (status: ProviderStatus): OnboardingStateResponse["providers"][number] => ({
      id: status.id,
      label: status.label,
      requiresApiKey: true,
      supportsSecureAuth: true,
      credentialConfigured: false,
      credentialSource: "not_configured",
      models: [],
    });
    installBridge({
      saveCredential: save,
      onboardingState: () =>
        Promise.resolve({
          required: true,
          welcomeTourRequired: false,
          providers: PROVIDERS.map(option),
          suggested: { provider: "anthropic", model: "m", profile: "auto", level: "standard" },
        }),
    });
    render(
      <TranslationProvider>
        <OnboardingApp />
      </TranslationProvider>,
    );

    const field = await screen.findByPlaceholderText<HTMLInputElement>(EN["settings.pasteKey"]);
    await userEvent.type(field, "first-key");
    await userEvent.click(screen.getByRole("button", { name: EN["onboarding.verifyAndSave"] }));
    await userEvent.clear(field);
    await userEvent.type(field, "second-key");
    await finish();

    await waitFor(() => {
      expect(screen.getByPlaceholderText<HTMLInputElement>(EN["settings.pasteKey"]).value).toBe(
        "second-key",
      );
    });
  });
});
