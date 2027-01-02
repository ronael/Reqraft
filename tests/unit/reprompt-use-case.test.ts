import { afterEach, describe, expect, it, vi } from "vitest";
import { executeReprompt } from "@/application/reprompt.js";
import { MockProvider } from "@/providers/mock.js";
import type { EngineOptions } from "@/core/engine.js";
import { REPROMPT_POLICY, resolveOutputTokenBudget } from "@/core/reprompt-policy.js";
import type { RepromptResult } from "@/core/types.js";
import { getProviderEnvName, listCredentialProviders } from "@/providers/catalog.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

function makeResult(overrides: Partial<RepromptResult> = {}): RepromptResult {
  return {
    original: "input",
    rewritten: "output",
    profile: "clean",
    level: "standard",
    provider: "mock",
    model: "mock-model",
    changes: [],
    quality: { status: "good", signals: [] },
    ...overrides,
  };
}

describe("reprompt use case", () => {
  it("executes the shared generation path with mock provider", async () => {
    const hydrateCredentials = vi.fn().mockResolvedValue(undefined);

    const { result, detectedProfile } = await executeReprompt(
      {
        input: "corrige ça",
        origin: "terminal",
        profileId: "clean",
        level: "standard",
        providerId: "mock",
        requestedModel: "mock-model",
        defaultModel: "mock-model",
        env: {},
      },
      {
        hydrateCredentials,
        resolveProviderRuntime: (input) => ({
          providerId: "mock",
          provider: new MockProvider(),
          model: input.requestedModel ?? input.defaultModel,
        }),
        rewrite: (options) =>
          Promise.resolve(
            makeResult({
              original: options.input,
              rewritten: `[mock] ${options.input}`,
              profile: options.profile === "auto" ? "auto" : options.profile.id,
              changes: ["Mock reformulation applied"],
            }),
          ),
      },
    );

    expect(hydrateCredentials).toHaveBeenCalledOnce();
    expect(result.rewritten).toContain("[mock] corrige ça");
    expect(result.changes).toEqual(["Mock reformulation applied"]);
    expect(detectedProfile).toBe(false);
  });

  it("returns auto profile detection metadata to callers", async () => {
    // Detection now happens inside the same generation call, not as a local,
    // synchronous pre-step: the fake `rewrite` below stands in for "the model,
    // given the auto-detect prompt, decided frontend and reported it" — see
    // core/prompt-builder.ts#buildAutoDetectPrompt and
    // core/result-parser.ts#resolveDetectedProfileId.
    let capturedProfile: EngineOptions["profile"] | undefined;

    const { result, detectedProfile } = await executeReprompt(
      {
        input: "corrige Dashboard.tsx",
        origin: "terminal",
        profileId: "auto",
        level: "standard",
        providerId: "mock",
        requestedModel: "mock-model",
        defaultModel: "mock-model",
        env: {},
      },
      {
        hydrateCredentials: vi.fn().mockResolvedValue(undefined),
        resolveProviderRuntime: (input) => ({
          providerId: "mock",
          provider: new MockProvider(),
          model: input.requestedModel ?? input.defaultModel,
        }),
        rewrite: (options) => {
          capturedProfile = options.profile;
          return Promise.resolve(makeResult({ profile: "frontend" }));
        },
      },
    );

    expect(capturedProfile).toBe("auto");
    expect(result.profile).toBe("frontend");
    expect(detectedProfile).toBe(true);
  });

  it("propagates stream preference to the engine options", async () => {
    let captured: EngineOptions | undefined;

    await executeReprompt(
      {
        input: "corrige ça",
        origin: "terminal",
        profileId: "clean",
        level: "standard",
        providerId: "mock",
        requestedModel: "mock-model",
        defaultModel: "mock-model",
        env: {},
        stream: true,
      },
      {
        hydrateCredentials: vi.fn().mockResolvedValue(undefined),
        resolveProviderRuntime: () => ({
          providerId: "mock",
          provider: new MockProvider(),
          model: "mock-model",
        }),
        rewrite: (options) => {
          captured = options;
          return Promise.resolve(makeResult());
        },
      },
    );

    expect(captured?.stream).toBe(true);
  });

  it("keeps its own steps where a surface overrides only the key hydration", async () => {
    // The desktop passes its hydration alone: a keychain that does not answer
    // means no stored key there. Provider resolution and generation stay the
    // shared ones.
    const hydrateCredentials = vi.fn().mockResolvedValue(undefined);

    const { result } = await executeReprompt(
      {
        input: "corrige ça",
        origin: "terminal",
        profileId: "clean",
        level: "standard",
        providerId: "mock",
        requestedModel: "mock-model",
        defaultModel: "mock-model",
        env: {},
        stream: false,
      },
      { hydrateCredentials },
    );

    expect(hydrateCredentials).toHaveBeenCalledOnce();
    expect(result.provider).toBe("mock");
    expect(result.rewritten).not.toBe("");
  });
});

/**
 * From the model's name to what its adapter sends: the preset, the engine and
 * the adapter each have a say in the room left to think.
 */
describe("reprompt use case, room for the model to think", () => {
  const INPUT = "corrige ça";
  const RESERVE = REPROMPT_POLICY.generation.reasoningReserveTokens;

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function outputLimitSent(providerId: string, model: string): Promise<unknown> {
    const text = '{"rewritten":"ok"}';
    const answer =
      providerId === "anthropic"
        ? { content: [{ type: "text", text }] }
        : { choices: [{ message: { content: text } }] };
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify(answer))),
    );
    vi.stubGlobal("fetch", fetchMock);

    await executeReprompt(
      {
        input: INPUT,
        origin: "terminal",
        profileId: "clean",
        level: "standard",
        providerId,
        requestedModel: model,
        defaultModel: model,
        env: { OPENAI_API_KEY: "test-key", ANTHROPIC_API_KEY: "test-key" },
      },
      { hydrateCredentials: vi.fn().mockResolvedValue(undefined) },
    );

    const body = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string) as Record<
      string,
      unknown
    >;
    return body.max_completion_tokens ?? body.max_tokens;
  }

  it.each([
    // Always think, and no preset says how much: only their capabilities tell.
    { providerId: "openai", model: "gpt-5-2025-08-07", reserve: RESERVE },
    { providerId: "openai", model: "o4-mini", reserve: RESERVE },
    { providerId: "openai", model: "gpt-6.1-sol", reserve: RESERVE },
    // The reserve comes with the preset's effort, then from the adapter: once each.
    { providerId: "openai", model: "gpt-6.2-sol", reserve: RESERVE },
    { providerId: "anthropic", model: "claude-opus-5-5", reserve: RESERVE },
    // Told not to think by its preset, then two that do not think by themselves.
    { providerId: "openai", model: "gpt-6-luna", reserve: 0 },
    { providerId: "openai", model: "gpt-4.1-mini", reserve: 0 },
    { providerId: "anthropic", model: "claude-haiku-4-5", reserve: 0 },
  ])("adds $reserve tokens to the budget of $model", async ({ providerId, model, reserve }) => {
    const visible = resolveOutputTokenBudget({ input: INPUT, level: "standard" });

    expect(await outputLimitSent(providerId, model)).toBe(visible + reserve);
  });
});

/** A request that can only be refused keeps the person's text on their machine. */
describe("reprompt use case, before anything is sent", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** `isStored`: what secure storage says of the provider's key. */
  async function run(providerId: string, env: NodeJS.ProcessEnv, isStored = false) {
    const text = '{"rewritten":"ok"}';
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: text } }] }))),
    );
    vi.stubGlobal("fetch", fetchMock);
    const outcome = await executeReprompt(
      {
        input: "corrige ça",
        origin: "terminal",
        profileId: "clean",
        level: "standard",
        providerId,
        defaultModel: "m",
        env,
      },
      {
        hydrateCredentials: vi.fn().mockResolvedValue(undefined),
        isCredentialStored: () => Promise.resolve(isStored),
      },
    ).catch((error: unknown) => error);
    return { outcome, requests: fetchMock.mock.calls.length };
  }

  it.each(listCredentialProviders().map(({ id }) => id))(
    "stops a request to %s without a key, and names the key",
    async (providerId) => {
      const { outcome, requests } = await run(providerId, {});

      expect(requests).toBe(0);
      expect(outcome).toMatchObject({
        errorCode: "provider.missing_configuration",
        exitCode: EXIT_CODES.AUTHENTICATION,
        params: { provider: providerId, missing: getProviderEnvName(providerId) },
      });
    },
  );

  // A locked keychain, or a refusal to the prompt of the system.
  it("tells a key that secure storage kept to itself from one it does not have", async () => {
    const { outcome, requests } = await run("openai", {}, true);

    expect(requests).toBe(0);
    expect(outcome).toMatchObject({
      errorCode: "credential.storage_locked",
      exitCode: EXIT_CODES.INVALID_CONFIGURATION,
      params: { provider: "openai" },
    });
    expect((await run("openai", {}, false)).outcome).toMatchObject({
      errorCode: "provider.missing_configuration",
    });
  });

  it("stops a request to a compatible endpoint without an address", async () => {
    const { outcome, requests } = await run("openai-compatible", {});

    expect(requests).toBe(0);
    expect(outcome).toMatchObject({
      errorCode: "provider.missing_configuration",
      exitCode: EXIT_CODES.INVALID_CONFIGURATION,
      params: { provider: "openai-compatible", missing: "baseUrl" },
    });
  });

  it("stops a request to an address without http://, which nothing can reach", async () => {
    const { outcome, requests } = await run("openai-compatible", {
      RP_OPENAI_COMPATIBLE_BASE_URL: "localhost:11434/v1",
    });

    expect(requests).toBe(0);
    expect(outcome).toMatchObject({
      errorCode: "provider.endpoint_invalid",
      exitCode: EXIT_CODES.INVALID_CONFIGURATION,
      params: { provider: "openai-compatible" },
    });
  });

  it("lets a local endpoint answer without a key", async () => {
    const { outcome, requests } = await run("openai-compatible", {
      RP_OPENAI_COMPATIBLE_BASE_URL: "http://localhost:11434/v1",
    });

    expect(requests).toBe(1);
    expect(outcome).toMatchObject({ result: { rewritten: "ok" } });
  });
});
