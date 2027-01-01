import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ConfigSchema } from "@/config/schema.js";
import {
  buildApiKeyStatus,
  buildShellInstructions,
  buildPostInitSecurityNote,
  buildSummary,
  createInitConfig,
  getInitProfileChoices,
  getInitProviderChoices,
} from "@/apps/cli/commands/first-run.js";
import { saveConfig } from "@/config/loader.js";
import { AUTO_PROFILE_ID } from "@/profiles/profile-ids.js";
import { listProfiles } from "@/profiles/registry.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("init assistant helpers", () => {
  it("does not expose the mock provider to users", () => {
    expect(getInitProviderChoices().map((choice) => choice.provider)).toEqual([
      "anthropic",
      "openai",
      "deepseek",
      "mistral",
      "openai-compatible",
      "openai-compatible",
    ]);
    expect(getInitProviderChoices().map((choice) => choice.label)).not.toContain("Mock");
  });

  it("uses the profile registry for init choices", () => {
    expect(getInitProfileChoices()).toEqual([
      AUTO_PROFILE_ID,
      ...listProfiles().map((profile) => profile.id),
    ]);
  });

  it("detects API key presence without exposing values", () => {
    const status = buildApiKeyStatus("anthropic", { ANTHROPIC_API_KEY: "secret-value" });

    expect(status.envName).toBe("ANTHROPIC_API_KEY");
    expect(status.detected).toBe(true);
    expect(JSON.stringify(status)).not.toContain("secret-value");
  });

  it("builds shell instructions without embedding a real key", () => {
    vi.stubEnv("ZDOTDIR", undefined);
    const instructions = buildShellInstructions("ANTHROPIC_API_KEY", "/bin/zsh");

    expect(instructions).toContain('export ANTHROPIC_API_KEY="ta-clé"');
    expect(instructions).toContain("~/.zshrc");
    expect(instructions).not.toContain("secret-value");
  });

  it("creates an OpenAI-compatible config without storing API keys", () => {
    const config = createInitConfig({
      provider: "openai-compatible",
      model: "custom-model",
      profile: "auto",
      level: "standard",
      copyAfterGeneration: false,
      stream: true,
      timeoutMs: 30000,
      compatibleProvider: {
        id: "openrouter",
        name: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKeyEnv: "OPENROUTER_API_KEY",
      },
    });

    expect(config.providers?.openrouter).toEqual({
      type: "openai-compatible",
      name: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKeyEnv: "OPENROUTER_API_KEY",
    });
    expect(JSON.stringify(config)).not.toContain('"apiKey":');
    expect(JSON.stringify(config)).not.toContain("secret-value");
  });

  it("puts the endpoint it configures first, where the registry looks for it", () => {
    const local = {
      type: "openai-compatible" as const,
      name: "Ollama",
      baseUrl: "http://localhost:11434/v1",
    };
    const choices = {
      provider: "openai-compatible" as const,
      model: "vendor/model-x",
      profile: "auto",
      level: "standard" as const,
      copyAfterGeneration: false,
      stream: true,
      timeoutMs: 30000,
    };
    const existing = ConfigSchema.parse({
      defaultProvider: "openai-compatible",
      providers: { local, gateway: { ...local, name: "Old gateway" } },
    });

    const config = createInitConfig({
      ...choices,
      compatibleProvider: { id: "gateway", baseUrl: "https://gateway.example.test/v1" },
      existing,
    });

    expect(Object.keys(config.providers ?? {})).toEqual(["gateway", "local"]);
    expect(config.providers?.gateway).toEqual({
      type: "openai-compatible",
      baseUrl: "https://gateway.example.test/v1",
    });
    expect(config.providers?.local).toEqual(local);
  });

  it("summarizes key state without exposing values", () => {
    const summary = buildSummary(
      createInitConfig({
        provider: "anthropic",
        model: "claude-haiku-4-5",
        profile: "auto",
        level: "standard",
        copyAfterGeneration: false,
        stream: true,
        timeoutMs: 30000,
      }),
      { envName: "ANTHROPIC_API_KEY", detected: true },
    );

    expect(summary).toContain("Clé API");
    expect(summary).toContain("détectée dans ANTHROPIC_API_KEY");
    expect(summary).toContain("Langue interface");
    expect(summary).toContain("Langue générée");
    expect(summary).not.toContain("secret-value");
  });

  it.each([
    { defaultProvider: "openai-compatible", shown: true },
    { defaultProvider: "anthropic", shown: false },
  ])("shows the endpoint declared, for $defaultProvider: $shown", ({ defaultProvider, shown }) => {
    const config = ConfigSchema.parse({
      defaultProvider,
      providers: {
        local: { type: "openai-compatible", name: "Ollama", baseUrl: "http://localhost:11434/v1" },
      },
    });

    const summary = buildSummary(config, { envName: "ANTHROPIC_API_KEY", detected: true });

    expect(summary.includes("http://localhost:11434/v1")).toBe(shown);
    expect(summary.includes("Ollama")).toBe(shown);
  });

  it("persists language preferences from init without coupling UI and output languages", () => {
    const config = createInitConfig({
      provider: "openai",
      model: "gpt-4.1-mini",
      profile: "auto",
      level: "standard",
      copyAfterGeneration: false,
      stream: true,
      timeoutMs: 30000,
      uiLocale: "fr",
      outputLanguage: "en",
    });

    expect(config.uiLocale).toBe("fr");
    expect(config.outputLanguage).toBe("en");
  });

  it("uses the Requigami hierarchy for an interactive colour summary", () => {
    const summary = buildSummary(
      createInitConfig({
        provider: "openai",
        model: "gpt-4.1-mini",
        profile: "auto",
        level: "standard",
        copyAfterGeneration: false,
        stream: true,
        timeoutMs: 30000,
      }),
      { envName: "OPENAI_API_KEY", detected: true },
      { color: true, unicode: true },
    );

    expect(summary).toContain("\u001b[1;38;2;167;139;250mConfiguration Requigami\u001b[0m");
    expect(summary).toContain("\u001b[2mProvider\u001b[0m");
    expect(summary).toContain("\u001b[38;2;167;139;250mOpenAI\u001b[0m");
    expect(summary).toContain("\u001b[38;2;52;211;153mdétectée dans OPENAI_API_KEY\u001b[0m");
  });

  it("recommends secure credential storage after init", () => {
    vi.spyOn(process, "platform", "get").mockReturnValue("darwin");

    const note = buildPostInitSecurityNote(
      {
        envName: "OPENAI_API_KEY",
        detected: false,
      },
      "/bin/zsh",
    );

    expect(note).toContain("rp auth login openai");
    expect(note).toContain("OPENAI_API_KEY");
    expect(note).toContain("export OPENAI_API_KEY");
    expect(note).not.toContain("secret-value");
  });

  // “unknown”: nothing in the environment says which shell started Requigami.
  it.each(["powershell", "unknown"])(
    "gives Windows the PowerShell commands only: it has no secure storage for the terminal (%s)",
    (shell) => {
      vi.spyOn(process, "platform", "get").mockReturnValue("win32");

      const note = buildPostInitSecurityNote({ envName: "OPENAI_API_KEY", detected: false }, shell);

      expect(note).toContain('$env:OPENAI_API_KEY="ta-clé"');
      expect(note).not.toContain("export ");
      expect(note).not.toContain("auth login");
    },
  );

  it("does not recommend secure auth for unknown custom API key variables", () => {
    const note = buildPostInitSecurityNote(
      {
        envName: "OPENROUTER_API_KEY",
        detected: false,
      },
      "/bin/zsh",
    );

    expect(note).not.toContain("rp auth login openai");
    expect(note).not.toContain("rp auth login");
    expect(note).toContain("OPENROUTER_API_KEY");
    expect(note).toContain("export OPENROUTER_API_KEY");
  });
});

describe("config schema and saving", () => {
  it("accepts custom OpenAI-compatible providers but rejects stored API keys", () => {
    expect(() =>
      ConfigSchema.parse({
        defaultProvider: "openai-compatible",
        defaultModel: "custom-model",
        defaultProfile: "auto",
        defaultLevel: "standard",
        copyAfterGeneration: false,
        stream: true,
        timeoutMs: 30000,
        telemetry: false,
        providers: {
          custom: {
            type: "openai-compatible",
            baseUrl: "https://example.com/v1",
            apiKeyEnv: "CUSTOM_API_KEY",
          },
        },
      }),
    ).not.toThrow();

    expect(() =>
      ConfigSchema.parse({
        providers: {
          custom: {
            type: "openai-compatible",
            baseUrl: "https://example.com/v1",
            apiKey: "secret-value",
          },
        },
      }),
    ).toThrow();
  });

  it("saves config atomically through a temporary file", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "rp-config-"));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));
    const target = path.join(dir, "config.json");

    await saveConfig(
      createInitConfig({
        provider: "anthropic",
        model: "claude-haiku-4-5",
        profile: "auto",
        level: "standard",
        copyAfterGeneration: false,
        stream: true,
        timeoutMs: 30000,
      }),
      target,
    );

    const saved = JSON.parse(await readFile(target, "utf8")) as unknown;
    expect(ConfigSchema.parse(saved).defaultProvider).toBe("anthropic");
  });
});

describe("the file that rp init sends a key to", () => {
  it("sends the key where zsh reads its configuration", () => {
    vi.stubEnv("ZDOTDIR", "/home/me/dotfiles");

    expect(buildShellInstructions("ANTHROPIC_API_KEY", "/bin/zsh")).toContain(
      `>> "$ZDOTDIR/.zshrc"`,
    );
  });

  it.each([
    { platform: "darwin", file: "~/.bash_profile" },
    { platform: "linux", file: "~/.bashrc" },
  ] as const)("sends the key where a new bash window reads it on $platform", (system) => {
    vi.spyOn(process, "platform", "get").mockReturnValue(system.platform);
    vi.stubEnv("HOME", path.join(os.tmpdir(), "requigami-no-such-home"));

    expect(buildShellInstructions("ANTHROPIC_API_KEY", "/bin/bash")).toContain(`>> ${system.file}`);
  });
});
