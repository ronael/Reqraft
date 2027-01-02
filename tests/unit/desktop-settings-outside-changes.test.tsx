// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ProfileCatalogEntry,
  ProviderStatus,
  RequigamiBridge,
  SafeConfig,
} from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { createDesktopTranslator } from "@/i18n/desktop/index.js";
import { comeBack, openSettings } from "./desktop-settings-harness.js";

/**
 * Settings, while the command line writes the same files.
 *
 * `rp profiles` and `rp config set` share them with the application. What they
 * changed only showed at the next opening of the window.
 */

const t = createDesktopTranslator("en");

function profile(id: string, origin: ProfileCatalogEntry["origin"]): ProfileCatalogEntry {
  return { id, name: id, description: `About ${id}.`, origin };
}

function openai(source: ProviderStatus["source"]): ProviderStatus {
  return {
    id: "openai",
    label: "OpenAI",
    configured: source !== "not_configured",
    source,
    models: [],
    requiresApiKey: true,
    supportsSecureAuth: true,
    envName: "OPENAI_API_KEY",
  };
}

/** The files, as the command line leaves them. */
interface Files {
  profiles: ProfileCatalogEntry[];
  config: SafeConfig;
}

function openOver(files: Files, tab: string, overrides: Partial<RequigamiBridge> = {}) {
  return openSettings(tab, {
    readConfig: () => Promise.resolve(files.config),
    profileCatalog: () =>
      Promise.resolve({
        entries: files.profiles,
        problems: [],
        defaultProfile: files.config.defaultProfile,
      }),
    ...overrides,
  });
}

const row = (name: string): HTMLElement =>
  screen
    .getByText(name, { selector: ".profile-name-text" })
    .closest<HTMLElement>("[role=listitem]") ?? document.body;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("coming back to Settings after the command line", () => {
  it("lists the profile it created, and marks the default one it chose", async () => {
    const files: Files = {
      profiles: [profile("clean", "builtin")],
      config: { ...DEFAULT_CONFIG, defaultProfile: "clean" },
    };
    openOver(files, "profiles");
    await waitFor(() => {
      expect(row("clean").className).toContain("profile-row-active");
    });

    files.profiles = [profile("clean", "builtin"), profile("support", "local")];
    files.config = { ...DEFAULT_CONFIG, defaultProfile: "support" };
    await comeBack();

    await waitFor(() => {
      expect(row("support").className).toContain("profile-row-active");
    });
    expect(row("clean").className).not.toContain("profile-row-active");
  });

  it("shows the values it wrote, and does not save the old ones over them", async () => {
    const files: Files = { profiles: [], config: { ...DEFAULT_CONFIG, timeoutMs: 60_000 } };
    const writeConfig = vi.fn<RequigamiBridge["writeConfig"]>();
    const user = openOver(files, "preferences", { writeConfig });
    const field = (label: string): HTMLInputElement =>
      screen.getByLabelText<HTMLInputElement>(t(label));
    await screen.findByLabelText(t("settings.timeout"));
    expect(field("settings.timeout").value).toBe("60");

    files.config = {
      ...DEFAULT_CONFIG,
      timeoutMs: 90_000,
      maxOutputTokens: 2048,
      outputLanguage: "Spanish",
    };
    await comeBack();

    await waitFor(() => {
      expect(field("settings.timeout").value).toBe("90");
    });
    expect(field("settings.maxOutputTokens").value).toBe("2048");
    expect(field("settings.outputLanguageCustomLabel").value).toBe("Spanish");
    for (const label of [
      "settings.timeout",
      "settings.maxOutputTokens",
      "settings.outputLanguageCustomLabel",
    ]) {
      await user.click(field(label));
      await user.tab();
    }
    expect(writeConfig).not.toHaveBeenCalled();
  });

  it("shows the settings of a file that can be read again", async () => {
    const readConfig = vi
      .fn<RequigamiBridge["readConfig"]>(() => Promise.resolve({ ...DEFAULT_CONFIG }))
      .mockRejectedValueOnce(new Error("The configuration file is invalid: config.json."));
    openSettings("preferences", { readConfig });
    await screen.findByRole("alert");

    await comeBack();

    expect(await screen.findByLabelText(t("settings.timeout"))).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps what it shows when the file cannot be read any more", async () => {
    const readConfig = vi.fn<RequigamiBridge["readConfig"]>(() =>
      Promise.resolve({ ...DEFAULT_CONFIG }),
    );
    openSettings("preferences", { readConfig });
    await screen.findByLabelText(t("settings.timeout"));

    readConfig.mockRejectedValue(new Error("The configuration file is invalid: config.json."));
    await comeBack();

    expect(readConfig).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText(t("settings.timeout"))).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says that a key it removed is only in memory, and that a new one is kept", async () => {
    let source: ProviderStatus["source"] = "keychain";
    const providersStatus = vi.fn<RequigamiBridge["providersStatus"]>(() =>
      Promise.resolve([openai(source)]),
    );
    openSettings("providers", { providersStatus });
    await screen.findByText(t("settings.keyInKeychain"));

    source = "memory";
    await comeBack();
    expect(screen.getByText(t("settings.keyInMemory"))).toBeDefined();

    providersStatus.mockRejectedValueOnce(new Error("The configuration file is invalid."));
    await comeBack();
    expect(screen.getByText(t("settings.keyInMemory"))).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();

    source = "keychain";
    await comeBack();
    expect(screen.getByText(t("settings.keyInKeychain"))).toBeDefined();
  });

  it("shows the provider it chose after one was typed here with its model", async () => {
    const files: Files = {
      profiles: [],
      config: {
        ...DEFAULT_CONFIG,
        defaultProvider: "openai",
        defaultModel: "gpt-x",
        providers: { local: { type: "openai-compatible", baseUrl: "http://localhost:11434/v1" } },
      },
    };
    const compatible: ProviderStatus = {
      id: "openai-compatible",
      label: "OpenAI-compatible",
      configured: true,
      source: "config",
      models: [],
      requiresApiKey: false,
      supportsSecureAuth: false,
    };
    const user = openOver(files, "models", {
      providersStatus: () =>
        Promise.resolve([
          {
            ...openai("keychain"),
            models: [{ id: "gpt-x", name: "GPT-X", description: "", recommended: true }],
          },
          compatible,
        ]),
      listModels: ({ id }) =>
        Promise.resolve({ id, outcome: "error", models: [], truncated: false }),
      writeConfig: (patch) => {
        files.config = { ...files.config, ...patch };
        return Promise.resolve(files.config);
      },
    });
    const name = t("settings.defaultProvider");
    await user.click(await screen.findByRole("combobox", { name }));
    await user.click(await screen.findByRole("option", { name: compatible.label }));
    await user.type(await screen.findByLabelText(new RegExp(t("settings.modelId"))), "llama3.2");
    await user.tab();
    await waitFor(() => {
      expect(files.config.defaultProvider).toBe("openai-compatible");
    });

    files.config = { ...files.config, defaultProvider: "openai", defaultModel: "gpt-x" };
    await comeBack();

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name }).textContent).toBe("OpenAI");
    });
    expect(screen.queryByText(t("settings.modelIdNeeded"))).toBeNull();
  });
});

describe("something saved while Settings is still reading", () => {
  it("does not bring back a key removed while it was reading", async () => {
    const answers: ((providers: ProviderStatus[]) => void)[] = [];
    const user = openSettings("providers", {
      providersStatus: () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
      deleteCredential: () => Promise.resolve({ providers: [openai("not_configured")] }),
    });
    await waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    answers[0]?.([openai("keychain")]);
    await user.click(await screen.findByRole("button", { name: t("settings.remove") }));

    await comeBack();
    await user.click(screen.getByRole("button", { name: t("settings.deleteForever") }));
    await screen.findByText(t("settings.noKeyStored"));
    answers[1]?.([openai("keychain")]);
    await comeBack();

    expect(screen.getByText(t("settings.noKeyStored"))).toBeDefined();
  });

  it("does not undo a choice made while it was reading", async () => {
    const answers: ((config: SafeConfig) => void)[] = [];
    const user = openSettings("preferences", {
      readConfig: () =>
        new Promise<SafeConfig>((resolve) => {
          answers.push(resolve);
        }),
      writeConfig: (patch) => Promise.resolve({ ...DEFAULT_CONFIG, ...patch } as SafeConfig),
    });
    await waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    answers[0]?.({ ...DEFAULT_CONFIG });
    const name = t("settings.keepOpenOnBlur");
    await screen.findByRole("combobox", { name });

    await comeBack();
    await user.click(screen.getByRole("combobox", { name }));
    await user.click(screen.getByRole("option", { name: t("settings.keepOpenOnBlurHide") }));
    answers[1]?.({ ...DEFAULT_CONFIG });
    await comeBack();

    expect(screen.getByRole("combobox", { name }).textContent).toBe(
      t("settings.keepOpenOnBlurHide"),
    );
  });

  it.each([
    { when: "the window opens", returns: 0 },
    { when: "the person comes back", returns: 1 },
  ])("shows the keys although a setting is saved while $when", async ({ returns }) => {
    const answers: ((providers: ProviderStatus[]) => void)[] = [];
    const user = openSettings("preferences", {
      providersStatus: () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
      writeConfig: (patch) => Promise.resolve({ ...DEFAULT_CONFIG, ...patch } as SafeConfig),
    });
    const name = t("settings.keepOpenOnBlur");
    await screen.findByRole("combobox", { name });
    if (returns === 1) {
      answers[0]?.([openai("keychain")]);
      await comeBack();
    }
    expect(answers).toHaveLength(returns + 1);

    await user.click(screen.getByRole("combobox", { name }));
    await user.click(screen.getByRole("option", { name: t("settings.keepOpenOnBlurHide") }));
    await act(async () => {
      answers.at(-1)?.([openai("memory")]);
      await new Promise((done) => setTimeout(done, 0));
    });

    await user.click(screen.getByRole("button", { name: t("settings.nav.providers") }));
    expect(screen.getByText(t("settings.keyInMemory"))).toBeDefined();
  });
});
