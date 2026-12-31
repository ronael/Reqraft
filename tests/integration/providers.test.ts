import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import { AnthropicProvider } from "@/providers/anthropic.js";
import { OpenAIProvider } from "@/providers/openai.js";
import { MistralProvider } from "@/providers/mistral.js";
import { DeepSeekProvider } from "@/providers/deepseek.js";
import { createProvider } from "@/providers/registry.js";
import type { ProviderError } from "@/providers/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

function mockFetch(response: Response): void {
  globalThis.fetch = vi.fn().mockResolvedValue(response);
}

function restoreFetch(): void {
  vi.restoreAllMocks();
}

/** A request whose answer the tests replace with an empty one. */
const EMPTY_CHECK_REQUEST = {
  model: "test-model",
  systemPrompt: "sys",
  userPrompt: "user",
  temperature: 0.2,
  maxOutputTokens: 100,
  stream: false,
};

describe("OpenAI provider", () => {
  beforeEach(() => {
    mockFetch(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"rewritten":"ok"}' }, finish_reason: "stop" }],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 5,
            completion_tokens_details: { reasoning_tokens: 2 },
          },
          model: "gpt-5-mini",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  });
  afterEach(restoreFetch);

  it("sends a GPT-5-compatible payload", async () => {
    const provider = new OpenAIProvider("test-key");
    const result = await provider.generate({
      model: "gpt-5-mini",
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: false,
      reasoningEffort: "none",
    });

    expect(result.text).toBe('{"rewritten":"ok"}');
    expect(result.model).toBe("gpt-5-mini");
    expect(result.usage?.inputTokens).toBe(10);
    expect(result.usage?.reasoningTokens).toBe(2);
    expect(result.usage?.visibleOutputTokens).toBe(3);

    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    if (!call?.[1]) throw new Error("fetch not called");
    const requestUrl = call[0] as string;
    expect(requestUrl).toBe("https://api.openai.com/v1/chat/completions");
    const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
    expect(body.model).toBe("gpt-5-mini");
    expect(body.max_completion_tokens).toBe(100);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("reasoning_effort");
  });

  it("does not send unsupported reasoning effort for GPT-5 mini", async () => {
    const provider = new OpenAIProvider("test-key");
    await provider.generate({
      model: "gpt-5-mini",
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: false,
      reasoningEffort: "none",
    });

    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    if (!call?.[1]) throw new Error("fetch not called");
    const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
    expect(body).not.toHaveProperty("reasoning_effort");
    expect(body).not.toHaveProperty("temperature");
  });

  it("sends low reasoning effort for GPT-5 mini when requested", async () => {
    const provider = new OpenAIProvider("test-key");
    await provider.generate({
      model: "gpt-5-mini",
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: false,
      reasoningEffort: "low",
    });

    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    if (!call?.[1]) throw new Error("fetch not called");
    const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
    expect(body.reasoning_effort).toBe("low");
    expect(body).not.toHaveProperty("temperature");
  });

  it("keeps custom GPT-5 family model ids while using safe defaults", async () => {
    const provider = new OpenAIProvider("test-key");
    await provider.generate({
      model: "gpt-5.6-terra",
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: false,
      reasoningEffort: "none",
    });

    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    if (!call?.[1]) throw new Error("fetch not called");
    const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
    expect(body.model).toBe("gpt-5.6-terra");
    expect(body.max_completion_tokens).toBe(100);
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
  });

  it("keeps temperature for legacy chat models", async () => {
    const provider = new OpenAIProvider("test-key");
    await provider.generate({
      model: "gpt-4o-mini",
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: false,
    });

    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    if (!call?.[1]) throw new Error("fetch not called");
    const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
    expect(body.temperature).toBeCloseTo(0.2, 10);
  });

  it.each([
    {
      kind: "an exhausted quota",
      error: { message: "You exceeded your current quota.", type: "insufficient_quota" },
      errorCode: "provider.insufficient_credit",
    },
    {
      kind: "a rate limit",
      error: { message: "Rate limit reached.", type: "requests", code: "rate_limit_exceeded" },
      errorCode: "provider.rate_limited",
    },
  ])("tells $kind from another HTTP 429", async ({ error, errorCode }) => {
    mockFetch(new Response(JSON.stringify({ error }), { status: 429 }));

    await expect(
      new OpenAIProvider("test-key").generate(EMPTY_CHECK_REQUEST),
    ).rejects.toMatchObject({ errorCode, httpStatus: 429 });
  });

  it("reports an answer without choices as an empty result", async () => {
    mockFetch(
      new Response(JSON.stringify({ choices: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(
      new OpenAIProvider("test-key").generate(EMPTY_CHECK_REQUEST),
    ).rejects.toMatchObject({ errorCode: "result.empty", exitCode: EXIT_CODES.PARSING_ERROR });
  });

  it("normalizes network failures before any HTTP response", async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError("fetch failed"));

    const provider = new OpenAIProvider("test-key");
    await expect(
      provider.generate({
        model: "gpt-4.1-mini",
        systemPrompt: "sys",
        userPrompt: "user",
        temperature: 0.2,
        maxOutputTokens: 100,
        stream: false,
      }),
    ).rejects.toMatchObject({
      name: "ProviderError",
      errorCode: "provider.request_failed",
      params: { provider: "OpenAI" },
    } satisfies Partial<ProviderError>);
  });
});

/** A Messages answer holding `content`. */
function mockAnthropicAnswer(
  content: unknown[] = [{ type: "text", text: '{"rewritten":"ok"}' }],
): void {
  mockFetch(
    new Response(
      JSON.stringify({
        content,
        usage: { input_tokens: 8, output_tokens: 4 },
        model: "claude-haiku-4-5",
        stop_reason: "end_turn",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  );
}

describe("Anthropic provider", () => {
  beforeEach(() => {
    mockAnthropicAnswer();
  });
  afterEach(restoreFetch);

  it("sends correct payload", async () => {
    const provider = new AnthropicProvider("test-key");
    const result = await provider.generate({
      model: "claude-haiku-4-5",
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: false,
    });

    expect(result.text).toBe('{"rewritten":"ok"}');
    expect(result.model).toBe("claude-haiku-4-5");

    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    if (!call?.[1]) throw new Error("fetch not called");
    const requestUrl = call[0] as string;
    expect(requestUrl).toBe("https://api.anthropic.com/v1/messages");
    const body = JSON.parse(call[1].body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "claude-haiku-4-5",
      max_tokens: 100,
      temperature: 0.2,
      system: "sys",
      stream: false,
    });
  });

  // Anthropic gives twenty by default, the newest first: the older ones were missing.
  it("asks for its whole list of models", async () => {
    mockFetch(
      new Response(JSON.stringify({ data: [{ id: "claude-haiku-4-5" }], has_more: false })),
    );

    await new AnthropicProvider("test-key").listModels();

    expect(vi.mocked(globalThis.fetch).mock.calls[0]?.[0]).toBe(
      "https://api.anthropic.com/v1/models?limit=1000",
    );
  });

  it("collects text and usage from a streaming Messages response", async () => {
    mockFetch(
      new Response(
        [
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":8}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"{\\"rewritten\\":\\"ok"}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"\\"}"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":4},"delta":{"stop_reason":"end_turn"}}\n\n',
        ].join(""),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    );

    const provider = new AnthropicProvider("test-key");
    const result = await provider.generate({
      model: "claude-haiku-4-5",
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: true,
    });

    expect(result).toMatchObject({
      text: '{"rewritten":"ok"}',
      model: "claude-haiku-4-5",
      finishReason: "end_turn",
      usage: { inputTokens: 8, outputTokens: 4, visibleOutputTokens: 4 },
    });
  });

  it.each([
    {
      answer: "a message without content",
      body: JSON.stringify({ content: [] }),
      stream: false,
    },
    {
      answer: "an empty text block",
      body: JSON.stringify({ content: [{ type: "text", text: "" }] }),
      stream: false,
    },
    {
      answer: "a stream without text",
      body: [
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":8}}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":100},"delta":{"stop_reason":"max_tokens"}}\n\n',
      ].join(""),
      stream: true,
    },
  ])("reports $answer as an empty result, not as a network failure", async ({ body, stream }) => {
    mockFetch(new Response(body, { status: 200 }));

    await expect(
      new AnthropicProvider("test-key").generate({ ...EMPTY_CHECK_REQUEST, stream }),
    ).rejects.toMatchObject({ errorCode: "result.empty", exitCode: EXIT_CODES.PARSING_ERROR });
  });

  it.each([
    {
      kind: "a credit balance too low",
      message:
        "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
      errorCode: "provider.insufficient_credit",
    },
    {
      kind: "an output limit above the model's own",
      message: "max_tokens: 999999 > 64000, which is the maximum allowed",
      errorCode: "provider.output_limit_refused",
    },
    {
      kind: "a rejected request",
      message: "messages: at least one message is required",
      errorCode: "provider.request_failed",
    },
  ])("tells $kind from another HTTP 400", async ({ message, errorCode }) => {
    mockFetch(
      new Response(
        JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }),
        { status: 400 },
      ),
    );

    await expect(
      new AnthropicProvider("test-key").generate(EMPTY_CHECK_REQUEST),
    ).rejects.toMatchObject({ errorCode, httpStatus: 400 });
  });

  it("raises a provider error emitted by a streaming response", async () => {
    mockFetch(
      new Response('event: error\ndata: {"type":"error","error":{"message":"overloaded"}}\n\n', {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const provider = new AnthropicProvider("test-key");
    await expect(
      provider.generate({
        model: "claude-haiku-4-5",
        systemPrompt: "sys",
        userPrompt: "user",
        temperature: 0.2,
        maxOutputTokens: 100,
        stream: true,
      }),
    ).rejects.toThrow("overloaded");
  });
});

// What each family of Claude models accepts: `resolveAnthropicCapabilities`.
describe("Anthropic provider, per model", () => {
  beforeEach(() => {
    mockAnthropicAnswer();
  });
  afterEach(restoreFetch);

  /** The body sent for a run of `model` with a 100-token budget and a 0.2 temperature. */
  async function bodySentFor(model: string): Promise<Record<string, unknown>> {
    await new AnthropicProvider("test-key").generate({
      model,
      systemPrompt: "sys",
      userPrompt: "user",
      temperature: 0.2,
      maxOutputTokens: 100,
      stream: false,
    });
    const call = vi.mocked(globalThis.fetch).mock.calls[0];
    if (!call?.[1]) throw new Error("fetch not called");
    return JSON.parse(call[1].body as string) as Record<string, unknown>;
  }

  const DISABLED = { thinking: { type: "disabled" } };
  const AS_LITTLE_THINKING_AS_POSSIBLE = {
    max_tokens: 100 + REPROMPT_POLICY.generation.reasoningReserveTokens,
    output_config: { effort: "low" },
  };

  it.each([
    {
      family: "Haiku 4.5",
      model: "claude-haiku-4-5",
      fields: { max_tokens: 100, temperature: 0.2 },
    },
    { family: "Opus 4.7", model: "claude-opus-4-7", fields: { max_tokens: 100 } },
    { family: "Sonnet 5", model: "claude-sonnet-5", fields: { max_tokens: 100, ...DISABLED } },
    {
      family: "a dated Sonnet 5",
      model: "claude-sonnet-5-20261015",
      fields: { max_tokens: 100, ...DISABLED },
    },
    { family: "Opus 5", model: "claude-opus-5", fields: { max_tokens: 100, ...DISABLED } },
    { family: "Haiku 5.5", model: "claude-haiku-5-5", fields: { max_tokens: 100, ...DISABLED } },
    {
      family: "Sonnet 5.5",
      model: "claude-sonnet-5-5",
      fields: { max_tokens: 100, thinking: { type: "between_tools" } },
    },
    { family: "Opus 5.5", model: "claude-opus-5-5", fields: AS_LITTLE_THINKING_AS_POSSIBLE },
    { family: "Fable", model: "claude-fable-5-2", fields: AS_LITTLE_THINKING_AS_POSSIBLE },
    { family: "Mythos", model: "claude-mythos-5-2", fields: AS_LITTLE_THINKING_AS_POSSIBLE },
    {
      family: "an unknown id",
      model: "claude-opus-6",
      fields: { max_tokens: 100 + REPROMPT_POLICY.generation.reasoningReserveTokens },
    },
  ])("sends $family only what it accepts", async ({ model, fields }) => {
    expect(await bodySentFor(model)).toEqual({
      model,
      ...fields,
      system: "sys",
      messages: [{ role: "user", content: "user" }],
      stream: false,
    });
  });

  it("reads the text after the thinking block of a model that kept thinking", async () => {
    mockAnthropicAnswer([
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "text", text: '{"rewritten":"ok"}' },
    ]);

    const result = await new AnthropicProvider("test-key").generate({
      ...EMPTY_CHECK_REQUEST,
      model: "claude-opus-5-5",
    });

    expect(result.text).toBe('{"rewritten":"ok"}');
  });
});

describe("Anthropic provider, an answer in several blocks", () => {
  it("joins its texts, as when it is streamed", async () => {
    mockAnthropicAnswer([
      { type: "text", text: '{"rewritten":' },
      { type: "text", text: '"ok"}' },
    ]);

    const result = await new AnthropicProvider("test-key").generate(EMPTY_CHECK_REQUEST);

    expect(result.text).toBe('{"rewritten":"ok"}');
  });
});

describe("Provider configuration health", () => {
  it("OpenAI reports missing key", async () => {
    const provider = createProvider("openai", {});
    const health = await provider.validateConfiguration();
    expect(health.ok).toBe(false);
    expect(health.missingConfiguration).toContain("OPENAI_API_KEY");
  });

  it("Mistral reports missing key", async () => {
    const provider = new MistralProvider("");
    const health = await provider.validateConfiguration();
    expect(health.ok).toBe(false);
  });

  it("DeepSeek reports missing key", async () => {
    const provider = new DeepSeekProvider("");
    const health = await provider.validateConfiguration();
    expect(health.ok).toBe(false);
  });
});
