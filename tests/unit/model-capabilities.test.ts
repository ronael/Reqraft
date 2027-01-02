import { describe, expect, it } from "vitest";
import { resolveAnthropicCapabilities, resolveModelCapabilities } from "@/models/capabilities.js";

describe("model capabilities", () => {
  it("resolves GPT-5 family constraints for dated model identifiers", () => {
    const capabilities = resolveModelCapabilities("openai", "gpt-5-mini-2025-08-07");

    expect(capabilities.supportsTemperature).toBe(false);
    expect(capabilities.reasoningEfforts).toContain("low");
  });

  it.each([
    "gpt-4.1-mini",
    "gpt-4o-2024-08-06",
    "gpt-4",
    "gpt-3.5-turbo",
    "chatgpt-4o-latest",
    "ft:gpt-4o-mini-2024-07-18:me::abc",
  ])("keeps the legacy OpenAI chat model %s on temperature without reasoning", (model) => {
    const capabilities = resolveModelCapabilities("openai", model);

    expect(capabilities.supportsTemperature).toBe(true);
    expect(capabilities.reasoningEfforts).toEqual([]);
  });

  // The models since GPT-5 refuse a temperature when they reason.
  it.each(["gpt-6.1-sol", "chatgpt-6-latest", "ft:gpt-6-luna:me::abc", "o4-mini", "next-preview"])(
    "takes the OpenAI model %s for one that reasons",
    (model) => {
      const capabilities = resolveModelCapabilities("openai", model);

      expect(capabilities.supportsTemperature).toBe(false);
      expect(capabilities.reasoningEfforts).not.toEqual([]);
    },
  );

  it.each([
    { model: "gpt-5.1", takesNone: true },
    { model: "gpt-6-luna", takesNone: true },
    // OpenAI answers HTTP 400 when it is told not to reason.
    { model: "gpt-6.2-sol", takesNone: false },
  ])("knows whether $model can be told not to reason", ({ model, takesNone }) => {
    const capabilities = resolveModelCapabilities("openai", model);

    expect(capabilities.supportsTemperature).toBe(false);
    expect(capabilities.reasoningEfforts.includes("none")).toBe(takesNone);
  });
});

describe("Anthropic model capabilities", () => {
  const SAMPLED = { supportsTemperature: true, thinksAnyway: false };
  const UNSAMPLED = { supportsTemperature: false, thinksAnyway: false };
  const THINKING_DISABLED = { ...UNSAMPLED, thinking: { type: "disabled" } };
  const THINKING_BETWEEN_TOOLS = { ...UNSAMPLED, thinking: { type: "between_tools" } };
  const ALWAYS_THINKING = { supportsTemperature: false, effort: "low", thinksAnyway: true };
  const UNKNOWN = { supportsTemperature: false, thinksAnyway: true };

  it.each([
    { model: "claude-3-5-haiku-20241022", expected: SAMPLED },
    { model: "claude-3-7-sonnet-latest", expected: SAMPLED },
    { model: "claude-opus-4-20250514", expected: SAMPLED },
    { model: "claude-sonnet-4-0", expected: SAMPLED },
    { model: "claude-opus-4-1-20250805", expected: SAMPLED },
    { model: "claude-haiku-4-5", expected: SAMPLED },
    { model: "claude-sonnet-4-5-20250929", expected: SAMPLED },
    { model: "claude-opus-4-5", expected: SAMPLED },
    { model: "claude-sonnet-4-6", expected: SAMPLED },
    { model: "claude-opus-4-6", expected: SAMPLED },
    { model: "claude-opus-4-7", expected: UNSAMPLED },
    { model: "claude-opus-4-8", expected: UNSAMPLED },
    { model: "claude-sonnet-5", expected: THINKING_DISABLED },
    { model: "claude-sonnet-5-20261015", expected: THINKING_DISABLED },
    { model: "claude-opus-5", expected: THINKING_DISABLED },
    { model: "claude-haiku-5-5", expected: THINKING_DISABLED },
    { model: "claude-sonnet-5-5", expected: THINKING_BETWEEN_TOOLS },
    { model: "claude-sonnet-5-5-20261201", expected: THINKING_BETWEEN_TOOLS },
    { model: "claude-sonnet-5-6", expected: ALWAYS_THINKING },
    { model: "claude-opus-5-5", expected: ALWAYS_THINKING },
    { model: "claude-opus-5-6", expected: ALWAYS_THINKING },
    { model: "claude-fable-5-2", expected: ALWAYS_THINKING },
    { model: "claude-mythos-5-1", expected: ALWAYS_THINKING },
  ])("knows what $model accepts", ({ model, expected }) => {
    expect(resolveAnthropicCapabilities(model)).toEqual(expected);
  });

  // A minor version is a family of its own, not a snapshot of its major.
  it.each(["claude-sonnet-5-7", "claude-opus-4-9", "claude-opus-6", "claude-next-preview"])(
    "gives the unknown %s the safe default",
    (model) => {
      expect(resolveAnthropicCapabilities(model)).toEqual(UNKNOWN);
    },
  );

  it("reports the temperature rule through the generic capabilities too", () => {
    expect(resolveModelCapabilities("anthropic", "claude-haiku-4-5").supportsTemperature).toBe(
      true,
    );
    expect(resolveModelCapabilities("anthropic", "claude-opus-4-7").supportsTemperature).toBe(
      false,
    );
  });
});
