import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderRequest } from "@/core/types.js";
import { AnthropicProvider } from "@/providers/anthropic.js";
import { DeepSeekProvider } from "@/providers/deepseek.js";
import { MistralProvider } from "@/providers/mistral.js";
import { OpenAICompatibleProvider } from "@/providers/openai-compatible.js";
import { OpenAIProvider } from "@/providers/openai.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@/providers/catalog.js";
import { describeUiError, formatUiError } from "@/shared/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const REQUEST: ProviderRequest = {
  model: "test-model",
  systemPrompt: "sys",
  userPrompt: "user",
  temperature: 0.2,
  maxOutputTokens: 100,
  stream: true,
};

/** What another machine answers in the provider's place, with a 200. */
const SIGN_IN_PAGE = "<!doctype html>\n<html><body>Sign in to the hotel Wi-Fi</body></html>";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const event = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;

/** An answer that began with a 200: its parts arrive one by one, then it ends or fails. */
function answer(parts: readonly string[], failure?: unknown): Response {
  const encoder = new TextEncoder();
  const pending = [...parts];
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const part = pending.shift();
        if (part !== undefined) controller.enqueue(encoder.encode(part));
        else if (failure === undefined) controller.close();
        else controller.error(failure);
      },
    }),
  );
}

function localServer(): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider("Ollama", { baseUrl: "http://localhost:11434/v1" });
}

/** The same two moments of a stream, as each API writes them. */
const CHAT_COMPLETIONS = {
  text: event({ choices: [{ delta: { content: "Bon" } }] }),
  end: "data: [DONE]\n\n",
};
const MESSAGES = {
  text: event({ type: "content_block_delta", delta: { type: "text_delta", text: "Bon" } }),
  end: event({ type: "message_stop" }),
};

describe.each([
  { name: "OpenAI", adapter: new OpenAIProvider("test-key"), ...CHAT_COMPLETIONS },
  { name: "Anthropic", adapter: new AnthropicProvider("test-key"), ...MESSAGES },
  { name: "Mistral", adapter: new MistralProvider("test-key"), ...CHAT_COMPLETIONS },
  { name: "DeepSeek", adapter: new DeepSeekProvider("test-key"), ...CHAT_COMPLETIONS },
  { name: "Ollama", adapter: localServer(), ...CHAT_COMPLETIONS },
])("an answer from $name that goes wrong", ({ name, adapter, text, end }) => {
  /** The error of a connection that never opened. */
  const unreachable = {
    name: "ProviderError",
    errorCode: "provider.request_failed",
    exitCode: EXIT_CODES.PROVIDER_NETWORK,
    params: { provider: name },
  };

  it.each([true, false])("loses its connection on the way (stream: %s)", async (stream) => {
    fetchMock.mockResolvedValue(answer([text], new TypeError("terminated")));

    await expect(adapter.generate({ ...REQUEST, stream })).rejects.toMatchObject(unreachable);
  });

  it.each([true, false])("keeps a cancellation a cancellation (stream: %s)", async (stream) => {
    const abort = new DOMException("This operation was aborted", "AbortError");
    fetchMock.mockResolvedValue(answer([text], abort));

    await expect(adapter.generate({ ...REQUEST, stream })).rejects.toBe(abort);
  });

  it.each([true, false])("is not the provider's at all (stream: %s)", async (stream) => {
    fetchMock.mockResolvedValue(answer([SIGN_IN_PAGE]));

    await expect(adapter.generate({ ...REQUEST, stream })).rejects.toMatchObject(unreachable);
  });

  it("carries a line nobody can read", async () => {
    fetchMock.mockResolvedValue(answer([text, "data: {oops\n\n", end]));

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject(unreachable);
  });

  it.each([
    { kind: "a lost connection", response: () => answer(['{"da'], new TypeError("terminated")) },
    { kind: "a sign-in page", response: () => answer([SIGN_IN_PAGE]) },
    { kind: "JSON that lists nothing", response: () => answer(['{"status":"ok"}']) },
    { kind: "the JSON null", response: () => answer(["null"]) },
  ])("lists no models on $kind", async ({ response }) => {
    fetchMock.mockResolvedValue(response());

    await expect(adapter.listModels()).rejects.toMatchObject(unreachable);
  });

  it("is a refusal, which names the provider to sign in to", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response("{}", { status: 401 })));
    const refusal = {
      errorCode: "provider.authentication_failed",
      // Nobody signs in to a compatible endpoint: it keeps the name it was given.
      params: { provider: adapter.id === "openai-compatible" ? name : adapter.id },
    };

    await expect(adapter.listModels()).rejects.toMatchObject(refusal);
    await expect(adapter.generate(REQUEST)).rejects.toMatchObject(refusal);
  });

  it.each([true, false])("says it failed after a 200 (stream: %s)", async (stream) => {
    const failure = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
    fetchMock.mockResolvedValue(
      answer(stream ? [text, event(failure), end] : [JSON.stringify(failure)]),
    );

    await expect(adapter.generate({ ...REQUEST, stream })).rejects.toMatchObject({
      name: "ProviderError",
      errorCode: "provider.unavailable",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: 529,
    });
  });

  it("closes the connection of a stream it gives up on", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(event({ type: "error", error: {} })));
      },
      cancel,
    });
    fetchMock.mockResolvedValue(new Response(body));

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject(unreachable);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("stops without saying it was over", async () => {
    fetchMock.mockResolvedValue(answer([text]));

    await expect(adapter.generate(REQUEST)).resolves.toMatchObject({
      text: "Bon",
      interrupted: true,
    });
  });

  it("stops before any text, without saying it was over", async () => {
    fetchMock.mockResolvedValue(answer([event({ type: "ping" })]));

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject(unreachable);
  });

  it("is whole once its closing event is there", async () => {
    fetchMock.mockResolvedValue(answer([text, end]));

    expect(await adapter.generate(REQUEST)).not.toHaveProperty("interrupted");
  });
});

describe("the reason to stop, when no closing event follows it", () => {
  it.each([
    {
      adapter: localServer(),
      parts: [
        event({ choices: [{ delta: { content: "Bon" }, finish_reason: "stop" }] }),
        // Some servers repeat an empty reason on the chunks that follow.
        event({ choices: [{ delta: {}, finish_reason: "" }] }),
      ],
      finishReason: "stop",
    },
    {
      adapter: new AnthropicProvider("test-key"),
      parts: [MESSAGES.text, event({ type: "message_delta", delta: { stop_reason: "end_turn" } })],
      finishReason: "end_turn",
    },
  ])("is enough for $adapter.name", async ({ adapter, parts, finishReason }) => {
    fetchMock.mockResolvedValue(answer(parts));

    const response = await adapter.generate(REQUEST);

    expect(response).toMatchObject({ text: "Bon", finishReason });
    expect(response).not.toHaveProperty("interrupted");
  });
});

describe("an error sent inside an answer", () => {
  it.each([
    { error: { code: 502, message: "boom" }, httpStatus: 502, errorCode: "provider.unavailable" },
    { error: { code: "429" }, httpStatus: 429, errorCode: "provider.rate_limited" },
    {
      error: { type: "invalid_request_error", code: "context_length_exceeded" },
      httpStatus: 400,
      errorCode: "provider.text_too_long",
    },
    {
      error: { type: "authentication_error" },
      httpStatus: 401,
      errorCode: "provider.authentication_failed",
      exitCode: EXIT_CODES.AUTHENTICATION,
    },
    {
      error: { type: "billing_error" },
      httpStatus: 402,
      errorCode: "provider.insufficient_credit",
    },
    {
      error: { type: "permission_error" },
      httpStatus: 403,
      errorCode: "provider.access_denied",
    },
    { error: { type: "not_found_error" }, httpStatus: 404, errorCode: "provider.request_failed" },
    { error: { type: "request_too_large" }, httpStatus: 413, errorCode: "provider.text_too_long" },
    { error: { type: "rate_limit_error" }, httpStatus: 429, errorCode: "provider.rate_limited" },
    {
      error: { type: "requests", code: "rate_limit_exceeded" },
      httpStatus: 429,
      errorCode: "provider.rate_limited",
    },
    {
      error: { type: "mystery", code: "project_spend_limit_exceeded" },
      httpStatus: 429,
      errorCode: "provider.spend_limit_reached",
    },
    {
      error: { type: "mystery", code: "credit_balance_exhausted" },
      httpStatus: 429,
      errorCode: "provider.insufficient_credit",
    },
    {
      error: { type: "insufficient_quota", code: "insufficient_quota" },
      httpStatus: 429,
      errorCode: "provider.insufficient_credit",
    },
    {
      error: { type: "invalid_request_error", message: "Your credit balance is too low" },
      httpStatus: 400,
      errorCode: "provider.insufficient_credit",
    },
    { error: { type: "api_error" }, httpStatus: 500, errorCode: "provider.unavailable" },
    { error: { code: "server_error" }, httpStatus: 500, errorCode: "provider.unavailable" },
    { error: { type: "timeout_error" }, httpStatus: 504, errorCode: "provider.unavailable" },
    { error: { type: "overloaded_error" }, httpStatus: 529, errorCode: "provider.unavailable" },
    {
      error: { type: "mystery", code: 1000 },
      httpStatus: undefined,
      errorCode: "provider.request_failed",
    },
    { error: "boom", httpStatus: undefined, errorCode: "provider.request_failed" },
  ])(
    "reads $error as $errorCode",
    async ({ error, httpStatus, errorCode, exitCode = EXIT_CODES.PROVIDER_NETWORK }) => {
      fetchMock.mockResolvedValue(answer([CHAT_COMPLETIONS.text, event({ error })]));

      await expect(localServer().generate(REQUEST)).rejects.toMatchObject({
        name: "ProviderError",
        errorCode,
        httpStatus,
        exitCode,
      });
    },
  );

  it.each([
    { where: "nowhere else", error: undefined, errorCode: "provider.request_failed" },
    { where: "in the choice", error: { code: 503 }, errorCode: "provider.unavailable" },
  ])("may only show in the finish reason, its details $where", async ({ error, errorCode }) => {
    const choice = { finish_reason: "error", error };

    fetchMock.mockResolvedValue(
      answer([CHAT_COMPLETIONS.text, event({ choices: [{ ...choice, delta: { content: "" } }] })]),
    );
    await expect(localServer().generate(REQUEST)).rejects.toMatchObject({ errorCode });

    fetchMock.mockResolvedValue(
      answer([JSON.stringify({ choices: [{ ...choice, message: { content: "Bon" } }] })]),
    );
    await expect(localServer().generate({ ...REQUEST, stream: false })).rejects.toMatchObject({
      errorCode,
    });
  });

  it("is kept short, and out of what the person reads", async () => {
    const message = `Refused for sk-proj-leaked ${"x".repeat(5_000)}`;
    fetchMock.mockResolvedValue(answer([event({ error: { type: "mystery", message } })]));

    const failure: unknown = await localServer()
      .generate(REQUEST)
      .catch((error: unknown) => error);

    expect((failure as Error).message).toContain("Refused for");
    expect((failure as Error).message.length).toBeLessThan(300);
    expect(formatUiError(failure, "openai-compatible")).not.toContain("Refused for");
  });

  it("is not read in the null some servers send with every chunk", async () => {
    fetchMock.mockResolvedValue(
      answer([
        event({ error: null, choices: [{ delta: { content: "Bon" }, finish_reason: "stop" }] }),
      ]),
    );

    await expect(localServer().generate(REQUEST)).resolves.toMatchObject({ text: "Bon" });
  });
});

// A request that asks for a stream may get a plain JSON body all the same.
describe("a whole answer where a stream was asked for", () => {
  // LM Studio's, for an address without its `/v1`.
  const WRONG_ADDRESS = '{"error":"Unexpected endpoint or method. (POST /chat/completions)"}';

  it.each([true, false])("says that the address is wrong (stream: %s)", async (stream) => {
    fetchMock.mockResolvedValue(answer([WRONG_ADDRESS]));

    const failure: unknown = await localServer()
      .generate({ ...REQUEST, stream })
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({
      errorCode: "provider.endpoint_not_found",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: undefined,
    });
    expect(describeUiError(failure, OPENAI_COMPATIBLE_PROVIDER_ID)).toMatchObject({
      title: "Adresse introuvable",
      message: "Ollama ne trouve rien à l’adresse configurée.",
    });
  });

  it("is read, from a server that does not stream", async () => {
    fetchMock.mockResolvedValue(
      answer([
        JSON.stringify({
          model: "served",
          choices: [{ message: { role: "assistant", content: "Bon" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 4, completion_tokens: 1 },
        }),
      ]),
    );
    const onDelta = vi.fn();

    await expect(localServer().generate({ ...REQUEST, onDelta })).resolves.toEqual({
      text: "Bon",
      usage: { inputTokens: 4, outputTokens: 1, visibleOutputTokens: 1 },
      model: "served",
      finishReason: "stop",
    });
    expect(onDelta).toHaveBeenCalledExactlyOnceWith("Bon");
  });

  it("does not make a stray line stop a stream", async () => {
    fetchMock.mockResolvedValue(
      answer([CHAT_COMPLETIONS.text, "{ not json\n\n", CHAT_COMPLETIONS.end]),
    );

    await expect(localServer().generate(REQUEST)).resolves.toMatchObject({ text: "Bon" });
  });
});

describe("an overload at Mistral", () => {
  const overload = event({ error: { code: 503, message: "Service unavailable" } });

  it("gets a second try while nothing has been shown", async () => {
    fetchMock
      .mockResolvedValueOnce(answer([overload]))
      .mockResolvedValueOnce(answer([CHAT_COMPLETIONS.text, CHAT_COMPLETIONS.end]));

    await expect(
      new MistralProvider("test-key").generate({ ...REQUEST, onDelta: vi.fn() }),
    ).resolves.toMatchObject({ text: "Bon" });
  });

  it("is final once the live text has begun: a second answer would follow the first", async () => {
    fetchMock
      .mockResolvedValueOnce(answer([CHAT_COMPLETIONS.text, overload]))
      .mockResolvedValueOnce(answer([CHAT_COMPLETIONS.text, CHAT_COMPLETIONS.end]));
    const onDelta = vi.fn();

    await expect(
      new MistralProvider("test-key").generate({ ...REQUEST, onDelta }),
    ).rejects.toMatchObject({ errorCode: "provider.unavailable", httpStatus: 503 });
    expect(onDelta).toHaveBeenCalledExactlyOnceWith("Bon");
  });
});

describe("an answer without text", () => {
  it.each([
    { kind: "a refusal", message: { content: null, refusal: "I can't help with that." } },
    { kind: "a choice without a message", message: undefined },
  ])("comes back empty on $kind", async ({ message }) => {
    fetchMock.mockResolvedValue(
      answer([JSON.stringify({ choices: [{ message, finish_reason: "stop" }] })]),
    );

    await expect(
      new OpenAIProvider("test-key").generate({ ...REQUEST, stream: false }),
    ).resolves.toMatchObject({ text: "" });

    fetchMock.mockResolvedValue(
      answer([JSON.stringify({ choices: [{ message, finish_reason: "stop" }] })]),
    );
    await expect(localServer().generate({ ...REQUEST, stream: false })).resolves.toMatchObject({
      text: "",
    });
  });
});
