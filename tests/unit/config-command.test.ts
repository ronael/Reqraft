import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commandName } from "@/i18n/command-name.js";
import { runConfig } from "@/apps/cli/commands/config.js";
import { configPath, loadUserConfig } from "@/config/loader.js";
import { FIDELITY_MODES } from "@/core/types.js";
import { createTranslator } from "@/i18n/translate.js";
import { getFallbackModelForProvider } from "@/models/presets.js";
import { listProfiles } from "@/profiles/registry.js";
import { BUILTIN_PROVIDER_IDS } from "@/providers/catalog.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import { JOINED_NAMES } from "./key-variable-names.js";

function captureOutput(): {
  output: { log(message: string): void; error(message: string): void };
  logs: string[];
  errors: string[];
} {
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    output: {
      log(message: string): void {
        logs.push(message);
      },
      error(message: string): void {
        errors.push(message);
      },
    },
    logs,
    errors,
  };
}

describe("config command", () => {
  it("returns invalid input without exiting the process when set arguments are missing", async () => {
    const { output, errors } = captureOutput();

    await expect(runConfig("set", undefined, undefined, output)).resolves.toBe(
      EXIT_CODES.INVALID_INPUT,
    );
    expect(errors).toEqual([`Usage : ${commandName()} config set <clé> <valeur>`]);
  });

  it("returns invalid configuration for unknown keys", async () => {
    const { output, errors } = captureOutput();

    await expect(runConfig("get", "unknown", undefined, output)).resolves.toBe(
      EXIT_CODES.INVALID_CONFIGURATION,
    );
    expect(errors).toEqual(["Clé inconnue : unknown"]);
  });

  it("names every action when it does not know the one given", async () => {
    const { output, errors } = captureOutput();

    await expect(runConfig("ste", "stream", "false", output)).resolves.toBe(
      EXIT_CODES.INVALID_INPUT,
    );
    expect(errors).toEqual(["Action inconnue : ste. Actions : get, set, path, setup"]);
  });
});

describe("config, without a key", () => {
  let home = "";

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "rq-config-"));
    for (const name of ["HOME", "USERPROFILE", "APPDATA", "XDG_CONFIG_HOME"]) {
      vi.stubEnv(name, home);
    }
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });

  it("shows the whole configuration, except what may hold a key", async () => {
    const pastedKey = `sk-proj-${"a1B2".repeat(12)}`;
    await mkdir(path.dirname(configPath()), { recursive: true });
    await writeFile(
      configPath(),
      JSON.stringify({
        providers: {
          gateway: {
            type: "openai-compatible",
            baseUrl: "https://gateway.example.test/v1",
            apiKeyEnv: "GATEWAY_API_KEY",
            customHeaders: { Authorization: `Bearer ${pastedKey}` },
          },
          // Written by an earlier `rp init`, which took any answer.
          local: {
            type: "openai-compatible",
            baseUrl: "http://localhost:11434/v1",
            apiKeyEnv: pastedKey,
          },
        },
      }),
    );
    const { output, logs } = captureOutput();

    expect(await runConfig(undefined, undefined, undefined, output)).toBe(EXIT_CODES.SUCCESS);

    expect(logs.join("\n")).not.toContain(pastedKey);
    expect(JSON.parse(logs.join("\n"))).toMatchObject({
      defaultProvider: "anthropic",
      providers: {
        gateway: { apiKeyEnv: "GATEWAY_API_KEY", customHeaders: { Authorization: "***" } },
        local: { baseUrl: "http://localhost:11434/v1", apiKeyEnv: "***" },
      },
    });
  });

  it.each(JOINED_NAMES)("names the variable %s of an endpoint", async (apiKeyEnv) => {
    const baseUrl = "https://gateway.example.test/v1";
    await mkdir(path.dirname(configPath()), { recursive: true });
    await writeFile(
      configPath(),
      JSON.stringify({ providers: { gateway: { type: "openai-compatible", baseUrl, apiKeyEnv } } }),
    );
    const { output, logs } = captureOutput();

    expect(await runConfig(undefined, undefined, undefined, output)).toBe(EXIT_CODES.SUCCESS);

    expect(JSON.parse(logs.join("\n"))).toMatchObject({ providers: { gateway: { apiKeyEnv } } });
  });
});

describe("config set", () => {
  const en = createTranslator("en");
  let home = "";

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "rq-config-"));
    for (const name of ["HOME", "USERPROFILE", "APPDATA", "XDG_CONFIG_HOME"]) {
      vi.stubEnv(name, home);
    }
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });

  async function set(key: string, value: string): Promise<string[]> {
    const { output, logs, errors } = captureOutput();
    expect(await runConfig("set", key, value, output, en)).toBe(EXIT_CODES.SUCCESS);
    expect(errors).toEqual([]);
    return logs;
  }

  it.each([
    ["defaultLevel", "max", "minimal | standard | complete"],
    ["defaultProvider", "foo", BUILTIN_PROVIDER_IDS.join(" | ")],
    ["fidelityMode", "x", FIDELITY_MODES.join(" | ")],
    ["uiLocale", "de", "auto | en | fr"],
    ["timeoutMs", "abc", "a whole number above 0"],
    ["timeoutMs", "0", "a whole number above 0"],
    ["maxOutputTokens", "1.5", "auto | a whole number above 0"],
    ["defaultProfile", "nobody", ["auto", ...listProfiles().map(({ id }) => id)].join(" | ")],
    // Every request would fail with it, and the app refuses it too.
    ["defaultModel", "", "the id of a model"],
    ["defaultModel", "   ", "the id of a model"],
  ])("refuses %s = %s, and names what it accepts", async (key, value, expected) => {
    const { output, logs, errors } = captureOutput();

    expect(await runConfig("set", key, value, output, en)).toBe(EXIT_CODES.INVALID_CONFIGURATION);

    expect(errors).toEqual([`Error: Invalid value for ${key}. Expected: ${expected}.`]);
    expect(logs).toEqual([]);
  });

  it.each([
    ["defaultLevel", "complete", "complete"],
    ["defaultProfile", "auto", "auto"],
    ["defaultProfile", "clean", "clean"],
    ["timeoutMs", "90000", 90_000],
    ["maxOutputTokens", "800", 800],
    ["defaultModel", " claude-custom ", "claude-custom"],
  ])("keeps %s = %s", async (key, value, saved) => {
    expect(await set(key, value)).toEqual([`${key} = ${value}`]);
    expect(await loadUserConfig()).toMatchObject({ [key]: saved });
  });

  it("returns to the automatic output limit, which it shows as such", async () => {
    const limit = async () => {
      const { output, logs } = captureOutput();
      await runConfig("get", "maxOutputTokens", undefined, output, en);
      return logs;
    };

    expect(await limit()).toEqual(["auto"]);
    await set("maxOutputTokens", "800");
    expect(await limit()).toEqual(["800"]);

    expect(await set("maxOutputTokens", "auto")).toEqual(["maxOutputTokens = auto"]);
    expect(await limit()).toEqual(["auto"]);
    expect(await readFile(configPath(), "utf8")).not.toContain("maxOutputTokens");
  });

  it.each(["openai", "deepseek", "mistral"])(
    "gives %s a model of its own, and says so",
    async (provider) => {
      const model = getFallbackModelForProvider(provider);

      expect(await set("defaultProvider", provider)).toEqual([
        `defaultProvider = ${provider}`,
        `defaultModel = ${model ?? ""} (the model recommended for this provider)`,
      ]);
      expect(await loadUserConfig()).toMatchObject({
        defaultProvider: provider,
        defaultModel: model,
      });
    },
  );

  it("keeps a model chosen for the new provider beforehand", async () => {
    await set("defaultModel", "gpt-5-mini");

    expect(await set("defaultProvider", "openai")).toEqual(["defaultProvider = openai"]);
    expect((await loadUserConfig()).defaultModel).toBe("gpt-5-mini");
  });

  it("keeps a model typed by hand when the provider does not change", async () => {
    await set("defaultModel", "claude-custom");

    expect(await set("defaultProvider", "anthropic")).toEqual(["defaultProvider = anthropic"]);
    expect((await loadUserConfig()).defaultModel).toBe("claude-custom");
  });

  it("asks for the model of a compatible endpoint, which none can be guessed for", async () => {
    expect(await set("defaultProvider", "openai-compatible")).toEqual([
      "defaultProvider = openai-compatible",
      `defaultModel is still claude-haiku-4-5. Set the model your endpoint serves with “${commandName()} config set defaultModel <model>”.`,
    ]);
  });

  it("asks for it in French too", async () => {
    const { output, logs } = captureOutput();

    await runConfig("set", "defaultProvider", "openai-compatible", output, createTranslator("fr"));

    expect(logs.at(-1)).toContain(`« ${commandName()} config set defaultModel <modèle> »`);
  });

  it("asks for nothing when the provider needs no model", async () => {
    expect(await set("defaultProvider", "mock")).toEqual(["defaultProvider = mock"]);
  });

  it("says that a model belongs to another provider", async () => {
    expect(await set("defaultModel", "gpt-5-mini")).toEqual([
      "defaultModel = gpt-5-mini",
      `gpt-5-mini is a model of OpenAI, and the provider is Anthropic. Change one of them with “${commandName()} config set defaultProvider openai” or “${commandName()} config set defaultModel claude-haiku-4-5”.`,
    ]);
  });
});

describe("a configuration file with a value this version does not know", () => {
  const en = createTranslator("en");
  const command = commandName();
  let home = "";

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "rq-config-"));
    for (const name of ["HOME", "USERPROFILE", "APPDATA", "XDG_CONFIG_HOME"]) {
      vi.stubEnv(name, home);
    }
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });

  async function write(content: string): Promise<void> {
    await mkdir(path.dirname(configPath()), { recursive: true });
    await writeFile(configPath(), content);
  }

  async function run(action: string, key?: string, value?: string) {
    const { output, logs, errors } = captureOutput();
    const exitCode = await runConfig(action, key, value, output, en);
    return { exitCode, logs, errors };
  }

  it.each([
    [
      "names the key, and the command that sets it",
      '{"defaultProvider":"gemini"}',
      `This version of Requigami cannot read defaultProvider in the configuration file: PATH. Set it again with “${command} config set defaultProvider <value>”, or start over with “${command} init --reset”.`,
    ],
    [
      "names every key, and the way to start over",
      '{"defaultProvider":"gemini","defaultLevel":"max"}',
      `This version of Requigami cannot read defaultProvider, defaultLevel in the configuration file: PATH. Correct the file, or start over with “${command} init --reset”.`,
    ],
    [
      "names a key inside another",
      '{"providers":{"local":{"type":"openai-compatible","baseUrl":""}}}',
      `This version of Requigami cannot read providers.local.baseUrl in the configuration file: PATH. Correct the file, or start over with “${command} init --reset”.`,
    ],
    [
      "says how to start over when nothing can be read",
      "{ not json",
      `The configuration file is invalid: PATH. Correct the file, or start over with “${command} init --reset”.`,
    ],
  ])("%s", async (_what, content, expected) => {
    await write(content);

    const { exitCode, errors } = await run("get");

    expect(errors).toEqual([`Error: ${expected.replace("PATH", configPath())}`]);
    expect(exitCode).toBe(EXIT_CODES.INVALID_CONFIGURATION);
  });

  it("is repaired by setting that key, with a model that goes with it", async () => {
    await write('{"defaultProvider":"gemini","defaultModel":"gemini-3-pro","stream":false}');

    const { exitCode, logs, errors } = await run("set", "defaultProvider", "openai");

    expect(errors).toEqual([]);
    expect(exitCode).toBe(EXIT_CODES.SUCCESS);
    const model = getFallbackModelForProvider("openai");
    expect(logs).toEqual([
      "defaultProvider = openai",
      `defaultModel = ${model ?? ""} (the model recommended for this provider)`,
    ]);
    expect(await loadUserConfig()).toMatchObject({
      defaultProvider: "openai",
      defaultModel: model,
      stream: false,
    });
  });

  it("is left alone when another key is set", async () => {
    const content = '{"defaultProvider":"gemini"}';
    await write(content);

    const { exitCode, errors } = await run("set", "stream", "false");

    expect(exitCode).toBe(EXIT_CODES.INVALID_CONFIGURATION);
    expect(errors[0]).toContain("cannot read defaultProvider");
    expect(await readFile(configPath(), "utf8")).toBe(content);
  });

  // `rp init` wrote it in every file, and nothing has read it for a long time.
  it.each([true, "yes"])(
    "still loads with showChanges = %j, which is no longer a setting",
    async (value) => {
      await write(JSON.stringify({ showChanges: value }));

      expect(await run("set", "showChanges", "false")).toEqual({
        exitCode: EXIT_CODES.INVALID_CONFIGURATION,
        logs: [],
        errors: ["Unknown key: showChanges"],
      });
      expect((await run("set", "stream", "false")).exitCode).toBe(EXIT_CODES.SUCCESS);
      expect(await loadUserConfig()).toMatchObject({ showChanges: value, stream: false });
    },
  );
});
