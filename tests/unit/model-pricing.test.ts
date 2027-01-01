import { describe, expect, it } from "vitest";
import { MODEL_PRESETS } from "@/models/presets.js";
import { estimateCost } from "@/models/pricing.js";

/** Friday 1 January 2027, 15:00 UTC: no provider charges more at that hour. */
const AT = new Date("2027-01-01T15:00:00Z");
const MILLION = 1_000_000;

function cost(provider: string, model: string, usage: object, at = AT): number | undefined {
  return estimateCost({ provider, model, usage, at });
}

describe("what a request costs", () => {
  it("adds up what was sent and what came back, at the model's own prices", () => {
    // $1 and $5 per million tokens.
    expect(
      cost("anthropic", "claude-haiku-4-5", { inputTokens: 1_700, outputTokens: 300 }),
    ).toBeCloseTo(0.0032, 10);
  });

  it("gives a dated snapshot the price of its model", () => {
    const usage = { inputTokens: MILLION / 10, outputTokens: 0 };
    expect(cost("anthropic", "claude-haiku-4-5-20251001", usage)).toBeCloseTo(0.1, 10);
    expect(cost("openai", "gpt-5.1-2025-11-13", usage)).toBeCloseTo(0.125, 10);
  });

  it("charges each input token at one price: ordinary, kept or written by the cache", () => {
    // OpenAI's own example: 12,000 tokens, of which 4,000 read and 7,000 written.
    const usage = {
      inputTokens: 12_000,
      cachedInputTokens: 4_000,
      cacheWriteTokens: 7_000,
      outputTokens: 1_000,
    };
    const expected = (1_000 * 2 + 4_000 * 0.1 + 7_000 * 2.5 + 1_000 * 10) / MILLION;
    expect(cost("openai", "gpt-6.2-sol", usage)).toBeCloseTo(expected, 10);
  });

  it("doubles DeepSeek's price at its peak hours, and only then", () => {
    const usage = { inputTokens: 10_000, outputTokens: 1_000 };
    const at = (instant: string): number | undefined =>
      cost("deepseek", "deepseek-v4-flash", usage, new Date(instant));
    const offPeak = (10_000 * 0.15 + 1_000 * 0.6) / MILLION;

    expect(at("2027-01-01T02:00:00Z")).toBeCloseTo(offPeak * 2, 10);
    expect(at("2027-01-01T09:59:59Z")).toBeCloseTo(offPeak * 2, 10);
    expect(at("2027-01-01T04:00:00Z")).toBeCloseTo(offPeak, 10);
    expect(at("2027-01-01T10:00:00Z")).toBeCloseTo(offPeak, 10);
    // A Saturday, at an hour that is a peak on weekdays.
    expect(at("2027-01-02T02:00:00Z")).toBeCloseTo(offPeak, 10);
  });

  it("says nothing rather than a wrong amount", () => {
    const usage = { inputTokens: 1_000, outputTokens: 100 };
    expect(cost("openai", "gpt-5.1-codex", usage)).toBeUndefined();
    expect(cost("anthropic", "claude-haiku-4-5-fast", usage)).toBeUndefined();
    expect(cost("openai-compatible", "gpt-5.1", usage)).toBeUndefined();
    expect(cost("openai", "constructor", usage)).toBeUndefined();
    expect(cost("anthropic", "claude-haiku-4-5", { inputTokens: 1_000 })).toBeUndefined();
    expect(cost("anthropic", "claude-haiku-4-5", { outputTokens: 100 })).toBeUndefined();
  });

  it("does not price a prompt so long that it has other rates", () => {
    const longest = { inputTokens: 100_000, outputTokens: 0 };
    const tooLong = { inputTokens: 100_001, outputTokens: 0 };
    expect(cost("anthropic", "claude-haiku-5-5", longest)).toBeCloseTo(0.01, 10);
    expect(cost("anthropic", "claude-haiku-5-5", tooLong)).toBeUndefined();
    expect(cost("openai", "gpt-6-luna", { inputTokens: 272_001, outputTokens: 0 })).toBeUndefined();
  });

  it("knows the price of every model the applications offer", () => {
    // OpenAI stopped these two on 2026-12-11: a request for them is refused.
    const stopped = ["gpt-5-mini", "gpt-5-nano"];
    const unpriced = MODEL_PRESETS.filter(
      ({ provider, id }) => cost(provider, id, { inputTokens: 1, outputTokens: 1 }) === undefined,
    );
    expect(unpriced.map(({ id }) => id)).toEqual(stopped);
  });
});
