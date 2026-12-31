import { describe, expect, it } from "vitest";
import { registerIpcHandlers } from "@/apps/desktop/main/ipc.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { SafeConfig } from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import type { Config } from "@/config/schema.js";
import { createFakeSender, fakeClipboard, FakeIpcMain } from "./desktop-ipc-harness.js";
import { JOINED_NAMES, REFUSED_NAMES } from "./key-variable-names.js";

/** The variable of an endpoint, from the file to the window and back. */

const BASE_URL = "https://gateway.example.test/v1";
const [[, HIDDEN_NAME]] = REFUSED_NAMES;

interface Desktop {
  invoke(channel: string, payload?: unknown): Promise<unknown>;
  /** What the window is given to show. */
  shownVariable(): Promise<string | undefined>;
  /** What the file holds. */
  savedGateway(): unknown;
}

/** The main process, over a configuration that holds this endpoint. */
function withGateway(apiKeyEnv?: string): Desktop {
  const gateway = { type: "openai-compatible" as const, baseUrl: BASE_URL, apiKeyEnv };
  let config: Config = { ...DEFAULT_CONFIG, providers: { gateway } };
  const ipcMain = new FakeIpcMain();
  registerIpcHandlers({
    ipcMain,
    clipboard: fakeClipboard(),
    env: {},
    loadConfig: () => Promise.resolve(config),
    saveConfig: (next) => {
      config = next;
      return Promise.resolve();
    },
    hydrateCredentials: () => Promise.resolve(),
    isCredentialStored: () => Promise.resolve(false),
    configFileExists: () => true,
  });
  const invoke: Desktop["invoke"] = (channel, payload) =>
    ipcMain.invoke(channel, payload, createFakeSender().sender);
  return {
    invoke,
    shownVariable: async () => {
      const shown = (await invoke(IPC_CHANNELS.configRead)) as SafeConfig;
      return shown.providers?.gateway?.apiKeyEnv;
    },
    savedGateway: () => config.providers?.gateway,
  };
}

describe("the variable of an endpoint, from one save to the next", () => {
  const movedTo = "https://eu.gateway.example.test/v1";

  it.each(JOINED_NAMES)(
    "saves %s, shows it, and keeps it when the address changes",
    async (name) => {
      const desktop = withGateway();
      await desktop.invoke(IPC_CHANNELS.providerSave, {
        id: "gateway",
        baseUrl: BASE_URL,
        apiKeyEnv: name,
      });
      const apiKeyEnv = await desktop.shownVariable();
      expect(apiKeyEnv).toBe(name);

      // What the form sends back, once opened on that endpoint.
      await desktop.invoke(IPC_CHANNELS.providerSave, {
        id: "gateway",
        baseUrl: movedTo,
        apiKeyEnv,
      });

      expect(desktop.savedGateway()).toMatchObject({ baseUrl: movedTo, apiKeyEnv: name });
    },
  );

  it.each(REFUSED_NAMES)("keeps %s, which the window gets as ***", async (_what, name) => {
    const desktop = withGateway(name);
    const apiKeyEnv = await desktop.shownVariable();
    expect(apiKeyEnv).toBe("***");

    const request = { id: "gateway", baseUrl: movedTo, apiKeyEnv };
    const response = await desktop.invoke(IPC_CHANNELS.providerSave, request);

    expect(desktop.savedGateway()).toMatchObject({ baseUrl: movedTo, apiKeyEnv: name });
    expect(JSON.stringify(response)).not.toContain(name);
  });

  it.each([
    ["replaces the hidden name with the one typed", "GATEWAY_API_KEY"],
    ["removes the hidden name once its field is empty", undefined],
  ])("%s", async (_what, apiKeyEnv) => {
    const desktop = withGateway(HIDDEN_NAME);

    await desktop.invoke(IPC_CHANNELS.providerSave, {
      id: "gateway",
      baseUrl: BASE_URL,
      apiKeyEnv,
    });

    expect(desktop.savedGateway()).toEqual({
      type: "openai-compatible",
      baseUrl: BASE_URL,
      apiKeyEnv,
    });
  });

  it.each([
    ["an OpenAI key", `sk-proj-${"a1B2".repeat(12)}`],
    ["a Groq key, made of the characters of a name", `gsk_${"a1B2".repeat(13)}`],
  ])("does not save %s again when it was there instead", async (_what, key) => {
    const desktop = withGateway(key);
    const apiKeyEnv = await desktop.shownVariable();

    await desktop.invoke(IPC_CHANNELS.providerSave, { id: "gateway", baseUrl: movedTo, apiKeyEnv });

    expect(desktop.savedGateway()).toEqual({ type: "openai-compatible", baseUrl: movedTo });
  });
});

describe("a check that lacks the variable of an endpoint", () => {
  const check = { kind: "endpoint", id: "gateway" };

  it.each(JOINED_NAMES)("names %s", async (name) => {
    await expect(withGateway(name).invoke(IPC_CHANNELS.providerTest, check)).resolves.toEqual({
      id: "gateway",
      outcome: "missing_configuration",
      missing: [name],
    });
  });

  it("does not name the hidden one", async () => {
    await expect(
      withGateway(HIDDEN_NAME).invoke(IPC_CHANNELS.providerTest, check),
    ).resolves.toEqual({ id: "gateway", outcome: "missing_configuration" });
  });
});
