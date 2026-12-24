import { describe, expect, it } from "vitest";
import { createDesktopCredentialEnvironment } from "@/apps/desktop/main/credential-environment.js";
import { registerIpcHandlers, type DesktopIpcDependencies } from "@/apps/desktop/main/ipc.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { ProviderStatus } from "@/apps/desktop/shared/ipc-contract.js";
import type { Config } from "@/config/schema.js";
import { getProviderEnvName, listCredentialProviders } from "@/providers/catalog.js";
import {
  createFakeSender,
  fakeClipboard,
  FakeIpcMain,
  MOCK_CONFIG,
} from "./desktop-ipc-harness.js";

/** What outlives the app: the same computer can start it twice. */
interface Computer {
  /** The environment the app is launched with. */
  readonly launch: NodeJS.ProcessEnv;
  /** Secure storage, where `rp auth login` saves its keys too. */
  readonly storage: Map<string, string>;
  config: Config;
}

/** The app as `main/index.ts` starts it, with `failing` in place of what works. */
async function start(
  computer: Computer,
  failing: Pick<DesktopIpcDependencies, "removeCredential" | "saveConfig"> = {},
) {
  // Like the real one, it only fills the variables that are missing.
  const hydrateCredentials = (env: NodeJS.ProcessEnv): Promise<void> => {
    for (const { id } of listCredentialProviders()) {
      const secret = computer.storage.get(id);
      if (secret !== undefined) env[getProviderEnvName(id)] ??= secret;
    }
    return Promise.resolve();
  };
  const launchKeys = await createDesktopCredentialEnvironment(
    computer.launch,
    computer.config,
    hydrateCredentials,
  );
  const ipcMain = new FakeIpcMain();
  const { sender } = createFakeSender();
  registerIpcHandlers({
    ipcMain,
    clipboard: fakeClipboard(),
    launchKeys,
    platform: "darwin",
    configFileExists: () => true,
    loadConfig: () => Promise.resolve(computer.config),
    saveConfig: (next) => {
      computer.config = next;
      return Promise.resolve();
    },
    hydrateCredentials,
    storeCredential: (provider, secret) => {
      computer.storage.set(provider, secret);
      return Promise.resolve();
    },
    removeCredential: (provider) => {
      computer.storage.delete(provider);
      return Promise.resolve();
    },
    ...failing,
  });
  return {
    env: launchKeys.env,
    removeKey: (provider: string) =>
      ipcMain.invoke(IPC_CHANNELS.credentialDelete, { provider }, sender),
    saveKey: (provider: string, secret: string) =>
      ipcMain.invoke(IPC_CHANNELS.credentialSave, { provider, secret }, sender),
    /** Where the settings say a provider's key comes from. */
    source: async (provider: string) => {
      const statuses = await ipcMain.invoke(IPC_CHANNELS.providersStatus, undefined, sender);
      return (statuses as ProviderStatus[]).find(({ id }) => id === provider)?.source;
    },
  };
}

/** A key saved in the app to take the place of the one the environment gives. */
function savedOverVariable(): Computer {
  return {
    launch: { ANTHROPIC_API_KEY: "variable-key" },
    storage: new Map([["anthropic", "saved-key"]]),
    config: { ...MOCK_CONFIG, desktopKeychainProviders: ["openai", "anthropic"] },
  };
}

describe("a key saved on this computer", () => {
  it("gives way to the environment variable once removed, at once and after a restart", async () => {
    const computer = savedOverVariable();
    const app = await start(computer);
    expect(app.env.ANTHROPIC_API_KEY).toBe("saved-key");
    expect(await app.source("anthropic")).toBe("keychain");

    await app.removeKey("anthropic");

    expect(app.env.ANTHROPIC_API_KEY).toBe("variable-key");
    expect(await app.source("anthropic")).toBe("environment");
    expect(computer.config.desktopKeychainProviders).toEqual(["openai"]);
    const restarted = await start(computer);
    expect(restarted.env.ANTHROPIC_API_KEY).toBe("variable-key");
    expect(await restarted.source("anthropic")).toBe("environment");
  });

  it("stays the one in use when it could not be removed", async () => {
    const computer = savedOverVariable();
    const app = await start(computer, {
      removeCredential: () => Promise.reject(new Error("The keychain is locked.")),
    });

    await expect(app.removeKey("anthropic")).rejects.toThrow("The keychain is locked.");

    expect(app.env.ANTHROPIC_API_KEY).toBe("saved-key");
    expect(await app.source("anthropic")).toBe("keychain");
    expect((await start(computer)).env.ANTHROPIC_API_KEY).toBe("saved-key");
  });

  it("gives way to the variable even when its removal cannot reach the settings file", async () => {
    const computer = savedOverVariable();
    const app = await start(computer, {
      saveConfig: () => Promise.reject(new Error("The disk is full.")),
    });

    await expect(app.removeKey("anthropic")).rejects.toThrow("The disk is full.");

    expect(app.env.ANTHROPIC_API_KEY).toBe("variable-key");
    expect((await start(computer)).env.ANTHROPIC_API_KEY).toBe("variable-key");
  });

  it("is shown as such, and can be removed, when `rp auth login` saved it", async () => {
    const app = await start({
      // A placeholder is not a key: it must not come back after the removal.
      launch: { ANTHROPIC_API_KEY: "your-api-key", OPENAI_API_KEY: "variable-key" },
      storage: new Map([
        ["anthropic", "saved-key"],
        ["openai", "saved-key"],
      ]),
      config: MOCK_CONFIG,
    });
    expect(await app.source("anthropic")).toBe("keychain");
    // An environment variable still wins over secure storage.
    expect(await app.source("openai")).toBe("environment");
    expect(app.env.OPENAI_API_KEY).toBe("variable-key");

    await app.removeKey("anthropic");

    expect(app.env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(await app.source("anthropic")).toBe("not_configured");
  });

  it("takes the place of an earlier one at once, but not of an environment variable", async () => {
    const app = await start({
      launch: { OPENAI_API_KEY: "variable-key" },
      storage: new Map([["anthropic", "earlier-key"]]),
      config: MOCK_CONFIG,
    });

    await app.saveKey("anthropic", "new-key");
    await app.saveKey("openai", "new-key");

    expect(app.env.ANTHROPIC_API_KEY).toBe("new-key");
    expect(app.env.OPENAI_API_KEY).toBe("variable-key");
    expect(await app.source("openai")).toBe("environment");
  });
});
