import { describe, expect, it } from "vitest";
import type { UsageRecord } from "@/usage/record.js";
import { summarizeUsage } from "@/usage/summary.js";

function request(overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    at: "2027-01-14T09:30:00+01:00",
    origin: "app",
    provider: "anthropic",
    model: "claude-haiku-4-5",
    profile: "auto",
    level: "standard",
    outcome: "done",
    durationMs: 1_000,
    inputTokens: 1_000,
    outputTokens: 100,
    costUsd: 0.25,
    ...overrides,
  };
}

const UNKNOWN = { costUsd: undefined, inputTokens: undefined, outputTokens: undefined };

describe("the summary of a month", () => {
  it("adds up the requests, their tokens and what they cost", () => {
    expect(summarizeUsage([request(), request({ costUsd: 0.5 })]).total).toEqual({
      requests: 2,
      costUsd: 0.75,
      unpriced: 0,
      inputTokens: 2_000,
      outputTokens: 200,
    });
  });

  it("counts apart those that may have cost something nobody can tell", () => {
    const { total } = summarizeUsage([
      request(),
      request({ ...UNKNOWN, outcome: "interrupted" }),
      request({ provider: "openai-compatible", model: "my-gateway", costUsd: undefined }),
      // Refused by the provider, which charges nothing for it.
      request({ ...UNKNOWN, outcome: "failed", costUsd: 0 }),
      // Answered, without a text and by a model whose price is not known.
      request({ model: "claude-haiku-9", outcome: "failed", costUsd: undefined }),
      // Answered by the person's own machine.
      request({ provider: "openai-compatible", model: "qwen3:8b", costUsd: 0 }),
    ]);

    expect(total).toMatchObject({ requests: 6, costUsd: 0.25, unpriced: 3 });
  });

  it("tells a cost nobody knows from nothing to pay", () => {
    const costOf = (record: UsageRecord): number | undefined =>
      summarizeUsage([record]).total.costUsd;

    expect(costOf(request({ ...UNKNOWN, outcome: "interrupted" }))).toBeUndefined();
    expect(costOf(request({ costUsd: 0 }))).toBe(0);
  });

  it("gives each day its share, in order, by the person's own clock", () => {
    const { days } = summarizeUsage([
      request({ at: "2027-01-15T00:10:00+01:00" }),
      // The same hour in UTC, but still the 14th where it was sent.
      request({ at: "2027-01-14T18:10:00-05:00" }),
      request({ at: "2027-01-14T09:00:00+01:00" }),
    ]);

    expect(days.map(({ date, requests }) => [date, requests])).toEqual([
      ["2027-01-14", 2],
      ["2027-01-15", 1],
    ]);
  });

  it("puts the most expensive model first, then the most used", () => {
    const { models } = summarizeUsage([
      request({ provider: "deepseek", model: "deepseek-v4-pro", costUsd: undefined }),
      request({ provider: "mistral", model: "mistral-small-2603", costUsd: undefined }),
      request({ provider: "mistral", model: "mistral-small-2603", costUsd: undefined }),
      request({ provider: "openai", model: "gpt-5.1", costUsd: 2 }),
      request({ costUsd: 1 }),
      request({ costUsd: 1.5 }),
    ]);

    expect(models.map(({ model, requests, costUsd }) => [model, requests, costUsd])).toEqual([
      ["claude-haiku-4-5", 2, 2.5],
      ["gpt-5.1", 1, 2],
      ["mistral-small-2603", 2, undefined],
      ["deepseek-v4-pro", 1, undefined],
    ]);
  });

  it("is empty for a month without a request", () => {
    expect(summarizeUsage([])).toEqual({
      total: { requests: 0, costUsd: 0, unpriced: 0, inputTokens: 0, outputTokens: 0 },
      days: [],
      models: [],
    });
  });
});
