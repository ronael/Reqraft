import { describe, expect, it } from "vitest";
import { executeReprompt } from "@/application/reprompt.js";
import {
  createDesktopCredentialEnvironment,
  withDesktopKeys,
} from "@/apps/desktop/main/credential-environment.js";
import { registerIpcHandlers, type DesktopIpcDependencies } from "@/apps/desktop/main/ipc.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  DoctorReport,
  ModelsListResponse,
  ProviderStatus,
  ProviderTestResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { Config } from "@/config/schema.js";
import { RequigamiError } from "@/core/errors.js";
import type { ProviderAdapter } from "@/core/types.js";
import {
  getProviderEnvName,
  isCredentialProvider,
  listCredentialProviders,
} from "@/providers/catalog.js";
import { ProviderError } from "@/providers/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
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
  /** Locked, it still says which keys it has, but gives none. */
  isLocked?: boolean;
  config: Config;
}

/** The app as `main/index.ts` starts it, with `failing` in place of what works. */
async function start(
  computer: Computer,
  failing: Pick<
    DesktopIpcDependencies,
    "isCredentialStored" | "removeCredential" | "saveConfig"
  > = {},
) {
  // Like the real one, it only fills the variables that are missing.
  const hydrateCredentials = (env: NodeJS.ProcessEnv): Promise<void> => {
    if (computer.isLocked === true) return Promise.resolve();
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
  /** The key OpenAI accepts, what it answers to the others, and those it was sent. */
  const openai = { accepts: "", refusal: 401, seen: [] as (string | undefined)[] };
  const callOpenAI = (key: string | undefined): Promise<void> => {
    openai.seen.push(key);
    return key === openai.accepts
      ? Promise.resolve()
      : Promise.reject(refusedRequest(openai.refusal));
  };
  const createProvider = (id: ProviderStatus["id"], env: NodeJS.ProcessEnv): ProviderAdapter => ({
    id,
    name: id,
    validateConfiguration: () =>
      Promise.resolve(
        isCredentialProvider(id) && !env[getProviderEnvName(id)]
          ? { ok: false, code: "missing_configuration" }
          : { ok: true },
      ),
    generate: () => Promise.reject(new Error("not used")),
    listModels: async () => {
      await callOpenAI(env.OPENAI_API_KEY);
      return [{ id: "gpt-5.1", name: "GPT-5.1", provider: id }];
    },
  });
  const isStored = (provider: string): Promise<boolean> =>
    Promise.resolve(computer.storage.has(provider));
  const rewriteWithKeys = withDesktopKeys(
    launchKeys,
    { hydrate: hydrateCredentials, isStored },
    (input, storage) =>
      executeReprompt(input, {
        ...storage,
        resolveProviderRuntime: ({ env }) => ({
          providerId: "openai",
          provider: createProvider("openai", env),
          model: "gpt-5.1",
        }),
        rewrite: async () => {
          await callOpenAI(input.env.OPENAI_API_KEY);
          return { rewritten: "", model: "gpt-5.1", provider: "openai" } as never;
        },
      }),
  );
  const ipcMain = new FakeIpcMain();
  const { sender } = createFakeSender();
  registerIpcHandlers({
    ipcMain,
    createProvider,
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
    isCredentialStored: isStored,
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
    openai,
    /** Sends a rewrite to OpenAI, and gives what the capsule would say of it. */
    rewrite: async () => {
      try {
        await rewriteWithKeys({
          input: "un texte",
          origin: "app",
          profileId: "auto",
          level: "standard",
          providerId: "openai",
          defaultModel: "gpt-5.1",
          config: computer.config,
          env: launchKeys.env,
        });
        return "ok";
      } catch (error) {
        return error instanceof RequigamiError ? error.errorCode : error;
      }
    },
    /** The answer of the Models tab for OpenAI. */
    models: async () => {
      const request = { kind: "builtin", id: "openai" };
      const list = await ipcMain.invoke(IPC_CHANNELS.modelsList, request, sender);
      return (list as ModelsListResponse).outcome;
    },
    /** The answer of the “Test” button of the settings for OpenAI. */
    test: async () => {
      const request = { kind: "builtin", id: "openai" };
      const verdict = await ipcMain.invoke(IPC_CHANNELS.providerTest, request, sender);
      return (verdict as ProviderTestResponse).outcome;
    },
    removeKey: (provider: string) =>
      ipcMain.invoke(IPC_CHANNELS.credentialDelete, { provider }, sender),
    saveKey: (provider: string, secret: string) =>
      ipcMain.invoke(IPC_CHANNELS.credentialSave, { provider, secret }, sender),
    /** Where the settings say a provider's key comes from. */
    source: async (provider: string) => {
      const statuses = await ipcMain.invoke(IPC_CHANNELS.providersStatus, undefined, sender);
      return (statuses as ProviderStatus[]).find(({ id }) => id === provider)?.source;
    },
    /** What the Diagnostic says of the provider the app uses. */
    diagnosis: async () => {
      const report = await ipcMain.invoke(IPC_CHANNELS.doctorRun, undefined, sender);
      return (report as DoctorReport).checks.find(({ id }) => id.startsWith("provider:"));
    },
  };
}

function refusedRequest(httpStatus: number): ProviderError {
  return new ProviderError("Refused", EXIT_CODES.PROVIDER_NETWORK, undefined, { httpStatus });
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

describe("a stored key that something else removes while the app runs", () => {
  /** An OpenAI key saved on this computer, then removed by `rp auth logout`. */
  async function losingItsKey(failing: Parameters<typeof start>[1] = {}) {
    const computer: Computer = {
      launch: {},
      storage: new Map([["openai", "saved-key"]]),
      config: { ...MOCK_CONFIG, defaultProvider: "openai", defaultModel: "gpt-5.1" },
    };
    const app = await start(computer, failing);
    expect(await app.source("openai")).toBe("keychain");
    expect(await app.diagnosis()).toEqual({ id: "provider:openai", ok: true });
    computer.storage.delete("openai");
    return { app, computer };
  }

  it("is still used, and said to be only in memory: quitting would lose it", async () => {
    const { app, computer } = await losingItsKey();

    expect(app.env.OPENAI_API_KEY).toBe("saved-key");
    expect(await app.source("openai")).toBe("memory");
    expect(await app.diagnosis()).toMatchObject({ ok: false, remedy: "save-key-again" });
    expect(await (await start(computer)).source("openai")).toBe("not_configured");
  });

  it("is kept once it is saved again", async () => {
    const { app, computer } = await losingItsKey();

    await app.saveKey("openai", "saved-key");

    expect(await app.source("openai")).toBe("keychain");
    expect(await app.diagnosis()).toEqual({ id: "provider:openai", ok: true });
    expect(await (await start(computer)).source("openai")).toBe("keychain");
  });

  it("is forgotten once it is removed in the settings too", async () => {
    const { app } = await losingItsKey();

    await app.removeKey("openai");

    expect(app.env).not.toHaveProperty("OPENAI_API_KEY");
    expect(await app.source("openai")).toBe("not_configured");
  });

  it("is not said to be lost by a storage that does not answer", async () => {
    const { app } = await losingItsKey({ isCredentialStored: () => Promise.resolve(undefined) });

    expect(await app.source("openai")).toBe("keychain");
    expect(await app.source("anthropic")).toBe("not_configured");
    expect(await app.diagnosis()).toEqual({ id: "provider:openai", ok: true });
  });
});

// Its prompt was refused, or nobody answered it.
describe("a stored key that a locked keychain does not give", () => {
  const computer = (storage: Computer["storage"]): Computer => ({
    launch: {},
    storage,
    isLocked: true,
    config: { ...MOCK_CONFIG, defaultProvider: "openai", defaultModel: "gpt-5.1" },
  });

  it("is said to be locked wherever it is missed, never absent", async () => {
    const app = await start(computer(new Map([["openai", "saved-key"]])));

    expect(await app.source("openai")).toBe("keychain");
    expect(await app.rewrite()).toBe("credential.storage_locked");
    expect(await app.test()).toBe("key_locked");
    expect(await app.models()).toBe("key_locked");
    expect(await app.diagnosis()).toMatchObject({ ok: false, remedy: "unlock-keychain" });
  });

  it("is used once the keychain is unlocked", async () => {
    const unlocked = computer(new Map([["openai", "saved-key"]]));
    const app = await start(unlocked);
    app.openai.accepts = "saved-key";

    unlocked.isLocked = false;

    expect(await app.rewrite()).toBe("ok");
    expect(await app.test()).toBe("ok");
    expect(await app.models()).toBe("ok");
    expect(await app.diagnosis()).toEqual({ id: "provider:openai", ok: true });
  });

  it("is not confused with a key that nobody saved", async () => {
    const app = await start(computer(new Map()));

    expect(await app.rewrite()).toBe("provider.missing_configuration");
    expect(await app.test()).toBe("missing_configuration");
    expect(await app.models()).toBe("missing_configuration");
    expect(await app.diagnosis()).toMatchObject({ ok: false, remedy: "configure-provider" });
  });
});

it("shows a key that `rp auth login` saves while the app runs", async () => {
  const computer: Computer = { launch: {}, storage: new Map(), config: MOCK_CONFIG };
  const app = await start(computer);
  expect(await app.source("mistral")).toBe("not_configured");

  computer.storage.set("mistral", "saved-key");

  expect(await app.source("mistral")).toBe("keychain");
});

describe("a stored key that `rp auth login` replaces while the app runs", () => {
  /** The app opened with a stored key, for an account whose key is now `accepted`. */
  async function open(accepted: string, launch: NodeJS.ProcessEnv = {}) {
    const computer = {
      launch,
      storage: new Map([["openai", "earlier-key"]]),
      config: MOCK_CONFIG,
    } satisfies Computer;
    const app = await start(computer);
    app.openai.accepts = accepted;
    return { app, storage: computer.storage };
  }

  // 403: the earlier key exists, but may not do this.
  it.each([401, 403])(
    "is used as soon as the provider refuses the earlier one (%i)",
    async (refusal) => {
      const { app, storage } = await open("new-key");
      app.openai.refusal = refusal;
      storage.set("openai", "new-key");

      expect(await app.rewrite()).toBe("ok");
      expect(await app.rewrite()).toBe("ok");
      expect(app.openai.seen).toEqual(["earlier-key", "new-key", "new-key"]);
    },
  );

  // Reading it again could make a locked keychain ask for its password.
  it("is left alone by a failure that has nothing to do with it", async () => {
    const { app, storage } = await open("new-key");
    app.openai.refusal = 500;
    storage.set("openai", "new-key");

    expect(await app.rewrite()).toBe("provider.unavailable");
    expect(app.openai.seen).toEqual(["earlier-key"]);
  });

  it("is used by the Models tab too", async () => {
    const { app, storage } = await open("new-key");
    storage.set("openai", "new-key");

    expect(await app.models()).toBe("ok");
    expect(app.openai.seen).toEqual(["earlier-key", "new-key"]);
  });

  it("is not sent twice when it is the one refused", async () => {
    const { app } = await open("another-key");

    expect(await app.rewrite()).toBe("provider.authentication_failed");
    expect(await app.models()).toBe("error");
    expect(app.openai.seen).toEqual(["earlier-key", "earlier-key"]);
  });

  it("stays in use when nothing is stored any more", async () => {
    const { app, storage } = await open("another-key");
    storage.delete("openai");

    expect(await app.rewrite()).toBe("provider.authentication_failed");
    expect(app.env.OPENAI_API_KEY).toBe("earlier-key");
  });

  it("does not take the place of an environment variable", async () => {
    const { app } = await open("earlier-key", { OPENAI_API_KEY: "variable-key" });

    expect(await app.rewrite()).toBe("provider.authentication_failed");
    expect(app.openai.seen).toEqual(["variable-key"]);
  });
});
