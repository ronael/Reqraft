import { existsSync } from "node:fs";
import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeReprompt, type ExecuteRepromptInput } from "@/application/reprompt.js";
import { DEFAULT_CONFIG, saveConfig } from "@/config/loader.js";
import { getConfigPath, getUsageDir } from "@/config/paths.js";
import { ConfigSchema } from "@/config/schema.js";
import { readUsage } from "@/usage/log.js";
import type { UsageRecord } from "@/usage/record.js";

const TEXT = "relance le client Dupont pour sa facture";
const REWRITTEN = "Écris un message de relance à M. Dupont.";
const USAGE = { input_tokens: 1_700, output_tokens: 300 };

const fetchMock = vi.fn<typeof fetch>();
const recordUsage = vi.fn<(record: UsageRecord) => Promise<void>>();

beforeEach(() => {
  fetchMock.mockReset();
  recordUsage.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(getUsageDir(), { recursive: true, force: true });
  await rm(getConfigPath(), { force: true });
});

function request(overrides: Partial<ExecuteRepromptInput> = {}): ExecuteRepromptInput {
  return {
    input: TEXT,
    origin: "app",
    profileId: "clean",
    level: "standard",
    providerId: "anthropic",
    defaultModel: "claude-haiku-4-5",
    env: { ANTHROPIC_API_KEY: "test-key", OPENAI_API_KEY: "test-key" },
    stream: false,
    ...overrides,
  };
}

/** Everything real but the stored keys and where the record goes. */
function execute(
  overrides: Partial<ExecuteRepromptInput> = {},
): ReturnType<typeof executeReprompt> {
  return executeReprompt(request(overrides), {
    hydrateCredentials: () => Promise.resolve(),
    recordUsage,
  });
}

function anthropicAnswer(text = JSON.stringify({ rewritten: REWRITTEN })): Response {
  return new Response(JSON.stringify({ content: [{ type: "text", text }], usage: USAGE }));
}

/** What Node's fetch throws when it has no answer, and why. */
function unreachable(code: string): TypeError {
  return new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
}

function streamOf(...events: object[]): ReadableStream<Uint8Array> {
  return streamThen((controller) => {
    controller.close();
  }, events);
}

/** An answer whose connection closes after these events. */
function lostAfter(...events: object[]): ReadableStream<Uint8Array> {
  return streamThen((controller) => {
    controller.error(new TypeError("terminated"));
  }, events);
}

function streamThen(
  end: (controller: ReadableStreamDefaultController<Uint8Array>) => void,
  events: readonly object[],
): ReadableStream<Uint8Array> {
  const waiting = [...events];
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const event = waiting.shift();
      if (event === undefined) end(controller);
      else controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    },
  });
}

/** The provider may charge it, and never says how much. */
function expectInterrupted(record: UsageRecord | undefined): void {
  expect(record?.outcome).toBe("interrupted");
  expect(record?.costUsd).toBeUndefined();
}

describe("what a rewrite leaves in the usage log", () => {
  it("is what it used and what it cost", async () => {
    fetchMock.mockResolvedValue(anthropicAnswer());
    const { result } = await execute();

    expect(recordUsage).toHaveBeenCalledOnce();
    expect(recordUsage.mock.calls[0]?.[0]).toEqual({
      at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/) as string,
      origin: "app",
      provider: "anthropic",
      model: "claude-haiku-4-5",
      profile: "clean",
      level: "standard",
      outcome: "done",
      durationMs: expect.any(Number) as number,
      inputTokens: 1_700,
      outputTokens: 300,
      costUsd: 0.0032,
    });
    // The same amount as `rp --stats` and `rp --json`.
    expect(result.usage).toMatchObject({ estimatedCost: 0.0032, currency: "USD" });
  });

  it("is never the text, the result, a key nor an address", async () => {
    const hydrateCredentials = (): Promise<void> => Promise.resolve();
    fetchMock.mockResolvedValueOnce(anthropicAnswer());
    await executeReprompt(request(), { hydrateCredentials });
    fetchMock.mockResolvedValueOnce(new Response(`no: ${TEXT} test-key`, { status: 401 }));
    await expect(executeReprompt(request(), { hydrateCredentials })).rejects.toThrow();

    const [file = ""] = await readdir(getUsageDir());
    const content = await readFile(path.join(getUsageDir(), file), "utf8");
    expect(content.trim().split("\n")).toHaveLength(2);
    for (const secret of ["Dupont", "relance", "client", "test-key", "http", "error"]) {
      expect(content).not.toContain(secret);
    }
    const outcomes = (await readUsage(file.slice(0, 7))).map(({ outcome }) => outcome);
    expect(outcomes).toEqual(["done", "failed"]);
  });

  it("measures the wait, even when the clock is set back meanwhile", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMock.mockImplementation(() => {
      vi.setSystemTime(Date.now() - 3_600_000);
      return Promise.resolve(anthropicAnswer());
    });
    await execute();
    vi.useRealTimers();

    expect(recordUsage.mock.calls[0]?.[0].durationMs).toBeGreaterThanOrEqual(0);
  });

  it("has a cost for an answer that came back empty", async () => {
    fetchMock.mockResolvedValue(anthropicAnswer(""));
    await expect(execute()).rejects.toThrow();

    expect(recordUsage.mock.calls[0]?.[0]).toMatchObject({ outcome: "failed", costUsd: 0.0032 });
  });

  it("has an unknown cost for an empty answer whose price is not known", async () => {
    fetchMock.mockResolvedValue(anthropicAnswer(""));
    await expect(execute({ defaultModel: "claude-haiku-9" })).rejects.toThrow();

    const record = recordUsage.mock.calls[0]?.[0];
    expect(record).toMatchObject({ outcome: "failed", inputTokens: 1_700, outputTokens: 300 });
    expect(record?.costUsd).toBeUndefined();
  });

  it.each([
    ["the provider refused", () => Promise.resolve(new Response("{}", { status: 401 }))],
    ["never reached it", () => Promise.reject(unreachable("ECONNREFUSED"))],
  ])("costs nothing when %s the request", async (_why, answer) => {
    fetchMock.mockImplementation(answer);
    await expect(execute()).rejects.toThrow();

    expect(recordUsage.mock.calls[0]?.[0]).toMatchObject({ outcome: "failed", costUsd: 0 });
  });

  it.each([
    ["OpenAI", { providerId: "openai", defaultModel: "gpt-5.1" }],
    ["Anthropic", {}],
  ])("keeps the counts %s gives beside one it leaves null", async (_name, overrides) => {
    const usage = {
      prompt_tokens: 1_700,
      completion_tokens: 300,
      prompt_tokens_details: { cached_tokens: null },
      completion_tokens_details: null,
      input_tokens: 1_700,
      output_tokens: null,
    };
    const choices = [{ message: { content: REWRITTEN }, finish_reason: "stop" }];
    const content = [{ type: "text", text: REWRITTEN }];
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ choices, content, usage })));
    await executeReprompt(request(overrides), { hydrateCredentials: () => Promise.resolve() });

    const [file = ""] = await readdir(getUsageDir());
    expect(await readUsage(file.slice(0, 7))).toMatchObject([{ inputTokens: 1_700 }]);
  });

  it("says that the request was interrupted, by the person or by the time limit", async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const fail = (): void => {
            reject(new DOMException("This operation was aborted", "AbortError"));
          };
          if (init?.signal?.aborted) fail();
          init?.signal?.addEventListener("abort", fail);
        }),
    );
    const person = new AbortController();
    const cancelled = execute({ signal: person.signal });
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce();
    });
    person.abort();
    await expect(cancelled).rejects.toThrow();
    await expect(execute({ timeoutMs: 20 })).rejects.toThrow();

    expect(recordUsage).toHaveBeenCalledTimes(2);
    for (const [record] of recordUsage.mock.calls) expectInterrupted(record);
  });

  it("is nothing when the person stopped it before it left", async () => {
    await expect(execute({ signal: AbortSignal.abort() })).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });

  const START = { type: "message_start", message: { model: "claude-haiku-4-5" } };
  const TEXT_DELTA = { type: "content_block_delta", delta: { type: "text_delta", text: "Écris" } };
  it.each([
    ["in the middle of its text", () => lostAfter(START, TEXT_DELTA)],
    ["before its first word", () => lostAfter(START)],
    ["before its first byte", () => lostAfter()],
    ["at its end, cut short without a word", () => streamOf(START)],
  ])("says so too of an answer lost %s", async (_when, answer) => {
    fetchMock.mockResolvedValue(new Response(answer()));
    await expect(execute({ stream: true })).rejects.toThrow();

    expectInterrupted(recordUsage.mock.calls[0]?.[0]);
  });

  it.each(["UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT"])(
    "says so too when the provider had the request and never answered (%s)",
    async (code) => {
      fetchMock.mockRejectedValue(unreachable(code));
      await expect(execute()).rejects.toThrow();

      expectInterrupted(recordUsage.mock.calls[0]?.[0]);
    },
  );

  it("costs nothing on the person's own machine, even without a count of tokens", async () => {
    const config = ConfigSchema.parse({
      providers: {
        ollama: { type: "openai-compatible", baseUrl: "http://localhost:11434/v1" },
      },
    });
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: REWRITTEN } }] })),
    );
    await execute({ providerId: "openai-compatible", defaultModel: "qwen3:8b", config });

    const record = recordUsage.mock.calls[0]?.[0];
    expect(record).toMatchObject({ provider: "openai-compatible", model: "qwen3:8b", costUsd: 0 });
    expect(record?.inputTokens).toBeUndefined();
  });

  it("is nothing once the person turned the log off, and the run still says its cost", async () => {
    await saveConfig({ ...DEFAULT_CONFIG, usageLog: false });
    fetchMock.mockResolvedValue(anthropicAnswer());
    const { result } = await executeReprompt(request(), {
      hydrateCredentials: () => Promise.resolve(),
    });

    expect(existsSync(getUsageDir())).toBe(false);
    expect(result.usage).toMatchObject({ estimatedCost: 0.0032 });
  });

  it("is nothing when no request was sent, nor for the test provider", async () => {
    await expect(execute({ env: {} })).rejects.toThrow();
    await execute({ providerId: "mock", defaultModel: "mock-model" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });
});
