import { describe, expect, it } from "vitest";
import { runDoctor } from "@/apps/cli/commands/doctor.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import type { Config } from "@/config/schema.js";
import { RequigamiError } from "@/core/errors.js";
import type { ProviderAdapter, ProviderRequest, ProviderResponse } from "@/core/types.js";
import { createTranslator } from "@/i18n/translate.js";
import type { BuiltinProvider } from "@/providers/catalog.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

type DoctorDependencies = NonNullable<Parameters<typeof runDoctor>[0]>;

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

function createHealthyProvider(id: BuiltinProvider): ProviderAdapter {
  return {
    id,
    name: id,
    generate(_request: ProviderRequest): Promise<ProviderResponse> {
      return Promise.resolve({ text: "ok" });
    },
    validateConfiguration() {
      return Promise.resolve({ ok: true });
    },
  };
}

describe("doctor command", () => {
  it("prints configuration, key sources and provider health from injected dependencies", async () => {
    const { output, logs } = captureOutput();

    await runDoctor({
      output,
      env: { OPENAI_API_KEY: "redacted" },
      loadConfig: () => Promise.resolve({ ...DEFAULT_CONFIG, defaultProvider: "openai" }),
      configPath: () => "/home/requigami/.config/requigami/config.json",
      hydrateCredentials: () => Promise.resolve(),
      createProvider: (id) => createHealthyProvider(id),
    });

    const report = logs.join("\n");
    expect(report).toContain("requigami doctor");
    expect(report).toContain("/home/requigami/.config/requigami/config.json");
    expect(report).toContain("Provider");
    expect(report).toContain("openai");
    expect(report).toContain("OpenAI     : configuré");
    expect(report).toContain("Anthropic  : non configuré");
    expect(report).toContain("OpenAI               : OK");
  });

  it.each([
    { defaultProvider: "openai", defaultModel: "claude-haiku-4-5", warns: true },
    { defaultProvider: "openai", defaultModel: "gpt-5-mini", warns: false },
    // A dated or unknown identifier may well be the provider's own.
    { defaultProvider: "openai", defaultModel: "gpt-7-preview", warns: false },
    // A gateway serves the models of several providers.
    { defaultProvider: "openai-compatible", defaultModel: "claude-haiku-4-5", warns: false },
  ] as const)(
    "checks that $defaultModel goes with $defaultProvider",
    async ({ defaultProvider, defaultModel, warns }) => {
      const { output, logs } = captureOutput();

      await runDoctor(
        {
          output,
          env: {},
          loadConfig: () => Promise.resolve({ ...DEFAULT_CONFIG, defaultProvider, defaultModel }),
          hydrateCredentials: () => Promise.resolve(),
          createProvider: (id) => createHealthyProvider(id),
        },
        createTranslator("en"),
      );

      expect(logs.join("\n").includes("is a model of Anthropic, and the provider is OpenAI")).toBe(
        warns,
      );
    },
  );
});

describe("rp doctor, when no request can succeed", () => {
  /** The real providers, with no key but those given, and no keychain. */
  async function diagnose(
    config: Partial<Config> | RequigamiError,
    dependencies: DoctorDependencies = {},
  ): Promise<{ code: number; report: string; errors: string[] }> {
    const { output, logs, errors } = captureOutput();
    const code = await runDoctor(
      {
        output,
        env: {},
        configPath: () => "/home/requigami/config.json",
        loadConfig: () =>
          config instanceof RequigamiError
            ? Promise.reject(config)
            : Promise.resolve({ ...DEFAULT_CONFIG, ...config }),
        hydrateCredentials: () => Promise.resolve(),
        isCredentialStored: () => Promise.resolve(false),
        ...dependencies,
      },
      createTranslator("en"),
    );
    return { code, report: logs.join("\n"), errors };
  }

  it("is satisfied when the provider in use has its key, whatever the others lack", async () => {
    const { code, report, errors } = await diagnose(
      { defaultProvider: "mistral" },
      { env: { MISTRAL_API_KEY: "redacted" } },
    );

    expect(errors).toEqual([]);
    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(report).toContain("OpenAI               : missing OPENAI_API_KEY");
  });

  it.each([
    [
      "the provider in use has no key",
      { defaultProvider: "mistral" },
      "No API key is configured for Mistral.",
      EXIT_CODES.AUTHENTICATION,
    ],
    [
      "the compatible endpoint has no address",
      { defaultProvider: "openai-compatible" },
      "No address is configured for the compatible endpoint.",
      EXIT_CODES.INVALID_CONFIGURATION,
    ],
    [
      "the address of the compatible endpoint has no http://",
      {
        defaultProvider: "openai-compatible",
        providers: { local: { type: "openai-compatible", baseUrl: "localhost:11434/v1" } },
      },
      "The address of the compatible endpoint must start with http:// or https://.",
      EXIT_CODES.INVALID_CONFIGURATION,
    ],
    [
      "the default profile does not exist",
      { defaultProvider: "mock", defaultProfile: "poetry" },
      "Unknown profile: poetry.",
      EXIT_CODES.INVALID_INPUT,
    ],
  ] as const)(
    "says that %s, and fails like a request",
    async (_what, config, message, exitCode) => {
      const { code, report, errors } = await diagnose(config);

      expect(errors).toEqual([expect.stringContaining(`Error: ${message}`)]);
      expect(code).toBe(exitCode);
      expect(report).toContain("Mock                 : OK");
    },
  );

  // A request looks at its profile before its key.
  it("fails like a request that has both problems", async () => {
    const { code, errors } = await diagnose({
      defaultProvider: "mistral",
      defaultProfile: "poetry",
    });

    expect(errors).toEqual([
      expect.stringContaining("Unknown profile: poetry."),
      expect.stringContaining("No API key is configured for Mistral."),
    ]);
    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
  });

  it("says what is wrong with an address in the list of providers", async () => {
    const { report } = await diagnose(
      { defaultProvider: "mock" },
      { env: { RP_OPENAI_COMPATIBLE_BASE_URL: "localhost:11434/v1" } },
    );

    expect(report).toContain("OpenAI Compatible    : address without http:// or https://");
  });

  it("does not call a key that the keychain kept to itself missing", async () => {
    const { code, report, errors } = await diagnose(
      { defaultProvider: "openai" },
      { isCredentialStored: (provider) => Promise.resolve(provider === "openai") },
    );

    expect(errors).toEqual([
      expect.stringContaining("The system keychain holds the OpenAI API key"),
    ]);
    expect(code).toBe(EXIT_CODES.INVALID_CONFIGURATION);
    expect(report).toContain("OpenAI     : locked in the system keychain");
    expect(report).toContain("OpenAI               : locked in the system keychain");
    expect(report).toContain("Mistral    : not configured");
  });

  it("shows the keys when the configuration file is refused", async () => {
    const refused = new RequigamiError("config.invalid", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { path: "/home/requigami/config.json", keys: ["defaultProvider"] },
    });

    const { code, report, errors } = await diagnose(refused, {
      env: { OPENAI_API_KEY: "redacted" },
    });

    expect(errors).toEqual([
      "Error: This version of Requigami cannot read defaultProvider in the configuration file: /home/requigami/config.json.",
    ]);
    expect(code).toBe(EXIT_CODES.INVALID_CONFIGURATION);
    expect(report).toContain("/home/requigami/config.json");
    expect(report).toContain("OpenAI     : configured");
    expect(report).toContain("OpenAI               : OK");
    // Its address may be in the file that cannot be read.
    expect(report).not.toContain("OpenAI Compatible");
  });

  it("shows the configuration when the keys cannot be read", async () => {
    const { code, report, errors } = await diagnose(
      { defaultProvider: "openai" },
      {
        hydrateCredentials: () =>
          Promise.reject(
            new RequigamiError("credential.placeholder", EXIT_CODES.INVALID_CONFIGURATION, {
              params: { envName: "ANTHROPIC_API_KEY" },
            }),
          ),
      },
    );

    expect(errors).toEqual([expect.stringContaining("ANTHROPIC_API_KEY")]);
    expect(code).toBe(EXIT_CODES.INVALID_CONFIGURATION);
    expect(report).toContain("openai");
    // Nobody looked for the key of OpenAI.
    expect(report).not.toContain("not configured");
    expect(report).not.toContain("missing OPENAI_API_KEY");
  });
});
