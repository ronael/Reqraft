import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeReprompt, type ExecuteRepromptInput } from "@/application/reprompt.js";
import { getUsageDir } from "@/config/paths.js";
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

  it("has a cost for an answer that came back empty", async () => {
    fetchMock.mockResolvedValue(anthropicAnswer(""));
    await expect(execute()).rejects.toThrow();

    expect(recordUsage.mock.calls[0]?.[0]).toMatchObject({ outcome: "failed", costUsd: 0.0032 });
  });

  it("has no cost when the provider refused the request", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    await expect(execute()).rejects.toThrow();

    const record = recordUsage.mock.calls[0]?.[0];
    expect(record?.outcome).toBe("failed");
    expect(record?.costUsd).toBeUndefined();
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
    person.abort();
    await expect(cancelled).rejects.toThrow();
    await expect(execute({ timeoutMs: 20 })).rejects.toThrow();

    const records = recordUsage.mock.calls.map(([record]) => record);
    expect(records.map(({ outcome, costUsd }) => [outcome, costUsd])).toEqual([
      ["interrupted", undefined],
      ["interrupted", undefined],
    ]);
  });

  it("says so too of an answer whose connection was lost on its way", async () => {
    const event = { type: "content_block_delta", delta: { type: "text_delta", text: "Écris" } };
    let hasBegun = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (hasBegun) controller.error(new TypeError("terminated"));
        else controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
        hasBegun = true;
      },
    });
    fetchMock.mockResolvedValue(new Response(body));
    const onDelta = vi.fn();
    await expect(execute({ stream: true, onDelta })).rejects.toThrow();

    expect(onDelta).toHaveBeenCalledWith("Écris");
    const record = recordUsage.mock.calls[0]?.[0];
    expect(record?.outcome).toBe("interrupted");
    expect(record?.costUsd).toBeUndefined();
  });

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
    fetchMock.mockResolvedValue(anthropicAnswer());
    const { result } = await execute({ config: ConfigSchema.parse({ usageLog: false }) });

    expect(recordUsage).not.toHaveBeenCalled();
    expect(result.usage).toMatchObject({ estimatedCost: 0.0032 });
  });

  it("is nothing when no request was sent, nor for the test provider", async () => {
    await expect(execute({ env: {} })).rejects.toThrow();
    await execute({ providerId: "mock", defaultModel: "mock-model" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });
});
