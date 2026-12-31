import { describe, expect, it } from "vitest";
import { REPROMPT_POLICY, resolveOutputTokenBudget } from "@/core/reprompt-policy.js";

describe("reprompt generation policy", () => {
  it("allocates more output room when the source text is longer", () => {
    const shortBudget = resolveOutputTokenBudget({
      input: "corrige cette phrase",
      level: "standard",
    });
    const longBudget = resolveOutputTokenBudget({
      input: "architecture ".repeat(800),
      level: "standard",
    });

    expect(longBudget).toBeGreaterThan(shortBudget);
  });

  it("never exceeds a model capability declared by the registry", () => {
    const budget = resolveOutputTokenBudget({
      input: "architecture ".repeat(800),
      level: "complete",
      modelMaxOutputTokens: 1_200,
    });

    expect(budget).toBe(1_200);
  });

  it("honors an explicit user budget within the model capability", () => {
    const budget = resolveOutputTokenBudget({
      input: "architecture ".repeat(800),
      level: "complete",
      requestedMaxOutputTokens: 2_000,
      modelMaxOutputTokens: 4_000,
    });

    expect(budget).toBe(2_000);
  });

  it("reduces an explicit user budget only to a limit known for the model", () => {
    const request = {
      input: "corrige cette phrase",
      level: "standard",
      requestedMaxOutputTokens: 20_000,
    } as const;

    expect(resolveOutputTokenBudget(request)).toBe(20_000);
    expect(resolveOutputTokenBudget({ ...request, modelMaxOutputTokens: 4_000 })).toBe(4_000);
  });

  it("keeps the fallback limit for a budget nobody chose", () => {
    const budget = resolveOutputTokenBudget({
      input: "architecture ".repeat(4_000),
      level: "standard",
    });

    expect(budget).toBe(REPROMPT_POLICY.generation.fallbackModelMaxOutputTokens);
  });

  it.each([
    { script: "plain ASCII", text: "a".repeat(401), tokens: 101 },
    { script: "accented Latin", text: "é".repeat(100), tokens: 100 },
    { script: "Cyrillic", text: "ж".repeat(100), tokens: 100 },
    { script: "Chinese", text: "请".repeat(100), tokens: 150 },
    { script: "emoji", text: "🙂".repeat(100), tokens: 200 },
    // 13 ASCII characters and 2 others: 3.25 and 2 tokens, rounded up once.
    { script: "mixed", text: "relis le résumé", tokens: 6 },
  ])("leaves $tokens tokens for a source text in $script", ({ text, tokens }) => {
    const budget = (input: string): number =>
      resolveOutputTokenBudget({ input, level: "standard" });

    expect(budget(text) - budget("")).toBe(tokens);
  });

  it("keeps policy values centralized and ordered by level", () => {
    const { levels, developLevels } = REPROMPT_POLICY.generation;
    for (const reserves of [levels, developLevels]) {
      expect(reserves.minimal.structuralReserveTokens).toBeLessThan(
        reserves.standard.structuralReserveTokens,
      );
      expect(reserves.standard.structuralReserveTokens).toBeLessThan(
        reserves.complete.structuralReserveTokens,
      );
    }
    expect(REPROMPT_POLICY.runtime.defaultTimeoutMs).toBeGreaterThan(0);
  });
});
