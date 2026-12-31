import { afterEach, describe, expect, it, vi } from "vitest";
import { rewrite } from "@/core/engine.js";
import { RequestCancelledError, RequestTimeoutError } from "@/core/errors.js";
import { resolveProfile } from "@/profiles/registry.js";
import { OpenAICompatibleProvider } from "@/providers/openai-compatible.js";
import type { ProviderAdapter, ProviderRequest } from "@/core/types.js";

/** Provider that never answers until its request is aborted. */
function hangingProvider(): ProviderAdapter {
  return {
    id: "mock",
    name: "Mock",
    validateConfiguration: () => Promise.resolve({ ok: true }),
    generate: (request: ProviderRequest) =>
      new Promise((_resolve, reject) => {
        request.signal?.addEventListener("abort", () => {
          reject(new Error("aborted by signal"));
        });
      }),
  } as unknown as ProviderAdapter;
}

function run(
  signal: AbortSignal | undefined,
  timeoutMs: number,
  provider = hangingProvider(),
  stream = false,
): Promise<unknown> {
  const { profile } = resolveProfile("clean");
  return rewrite({
    input: "corrige ce texte",
    profile,
    level: "standard",
    provider,
    model: "mock-model",
    includeChanges: true,
    timeoutMs,
    signal,
    stream,
  });
}

/**
 * A `fetch` whose answer begins, then waits until its request is given up.
 * `whenReading` is called once the beginning has been read.
 */
function answerThatHangs(whenReading: () => void = () => undefined): typeof fetch {
  return (_url, init) => {
    const signal = init?.signal;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Bon"}}]}\n\n'),
        );
        signal?.addEventListener("abort", () => {
          controller.error(signal.reason);
        });
      },
      pull: whenReading,
    });
    return Promise.resolve(new Response(body));
  };
}

describe("generation cancellation", () => {
  it("reports an interrupt as a cancellation, not as a failure", async () => {
    const controller = new AbortController();
    const pending = run(controller.signal, 30_000);
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(RequestCancelledError);
  });

  it("still reports a timeout when the user did not interrupt", async () => {
    await expect(run(undefined, 20)).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  it("prefers the interrupt over the timeout when both fire", async () => {
    const controller = new AbortController();
    const pending = run(controller.signal, 10_000);
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(RequestCancelledError);
  });

  it("carries a message that does not read like an error", async () => {
    const controller = new AbortController();
    const pending = run(controller.signal, 30_000);
    controller.abort();

    await expect(pending).rejects.toMatchObject({ errorCode: "request.cancelled", exitCode: 0 });
  });
});

describe("an answer given up while it arrives", () => {
  const provider = new OpenAICompatibleProvider("Ollama", { baseUrl: "http://localhost:11434/v1" });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([true, false])("is cancelled by the person (stream: %s)", async (stream) => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      answerThatHangs(() => {
        controller.abort();
      }),
    );

    await expect(run(controller.signal, 30_000, provider, stream)).rejects.toBeInstanceOf(
      RequestCancelledError,
    );
  });

  it.each([true, false])("runs out of time (stream: %s)", async (stream) => {
    vi.stubGlobal("fetch", answerThatHangs());

    await expect(run(undefined, 20, provider, stream)).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  // These two run without the engine. Nobody can cancel them, and their time
  // limit already reads as an unreachable provider when no answer has begun.
  it.each([
    { check: "the model list", start: (signal: AbortSignal) => provider.listModels(signal) },
    {
      check: "the connection check",
      start: (signal: AbortSignal) =>
        provider.generate({
          model: "mock-model",
          systemPrompt: "sys",
          userPrompt: "user",
          temperature: 0,
          maxOutputTokens: 32,
          stream: false,
          signal,
        }),
    },
  ])("makes $check report an unreachable provider", async ({ start }) => {
    vi.stubGlobal("fetch", answerThatHangs());

    await expect(start(AbortSignal.timeout(20))).rejects.toMatchObject({
      errorCode: "provider.request_failed",
      params: { provider: "Ollama" },
    });
  });
});

describe("a provider that sends nothing for five minutes", () => {
  const provider = new OpenAICompatibleProvider("Ollama", { baseUrl: "http://localhost:11434/v1" });
  const TEN_MINUTES = 600_000;

  /** What Node's fetch throws: read on Node 24, with a server that stayed silent. */
  function nodeError(message: string, code: string): TypeError {
    return new TypeError(message, { cause: Object.assign(new Error("undici"), { code }) });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is said to be silent when no answer has begun", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.reject(nodeError("fetch failed", "UND_ERR_HEADERS_TIMEOUT")),
    );

    await expect(run(undefined, TEN_MINUTES, provider)).rejects.toMatchObject({
      errorCode: "provider.silent",
      exitCode: 4,
      params: { provider: "Ollama" },
    });
  });

  it.each([true, false])("is said to be silent in the middle (stream: %s)", async (stream) => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(nodeError("terminated", "UND_ERR_BODY_TIMEOUT"));
            },
          }),
        ),
      ),
    );

    await expect(run(undefined, TEN_MINUTES, provider, stream)).rejects.toMatchObject({
      errorCode: "provider.silent",
      params: { provider: "Ollama" },
    });
  });

  it("stays unreachable when the connection never opens", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.reject(nodeError("fetch failed", "UND_ERR_CONNECT_TIMEOUT")),
    );

    await expect(run(undefined, TEN_MINUTES, provider)).rejects.toMatchObject({
      errorCode: "provider.request_failed",
    });
  });

  it("is waited for as long as the person asked under Bun, which has a switch for it", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response("{}")));
    vi.stubGlobal("fetch", fetchMock);

    await provider.listModels().catch(() => undefined);

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ timeout: false });
  });
});
