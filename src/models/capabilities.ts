import type { ProviderRequest } from "@/core/types.js";
import { findPreset } from "./presets.js";

type ReasoningEffort = NonNullable<ProviderRequest["reasoningEffort"]>;

export interface ModelCapabilities {
  supportsTemperature: boolean;
  reasoningEfforts: readonly ReasoningEffort[];
  maxOutputTokens?: number;
}

const DEFAULT_CAPABILITIES: ModelCapabilities = {
  supportsTemperature: true,
  reasoningEfforts: [],
};

/**
 * The OpenAI models that take a temperature: those from before GPT-5, with
 * their snapshots and fine-tuned versions.
 *
 * The others refuse one when they reason, which most do by default. An id
 * Requigami does not know yet is one of those, since only newer models come out.
 */
const SAMPLED_OPENAI_MODEL = /^(?:ft:)?(?:chat)?gpt-(?:3\.5|4)/;

/** Those that can be told not to reason; GPT-6.2 Sol, for one, refuses it. */
const ANSWERS_AT_ONCE = /^gpt-(?:5\.1|6-luna)/;

export function resolveModelCapabilities(provider: string, model: string): ModelCapabilities {
  const preset = findPreset(provider, model);
  const outputLimit =
    preset?.maxOutputTokens === undefined ? {} : { maxOutputTokens: preset.maxOutputTokens };

  if (provider === "anthropic") {
    return {
      ...DEFAULT_CAPABILITIES,
      supportsTemperature: resolveAnthropicCapabilities(model).supportsTemperature,
      ...outputLimit,
    };
  }

  if (provider !== "openai" || SAMPLED_OPENAI_MODEL.test(model)) {
    return { ...DEFAULT_CAPABILITIES, ...outputLimit };
  }

  if (ANSWERS_AT_ONCE.test(model)) {
    return {
      supportsTemperature: false,
      reasoningEfforts: ["none", "low", "medium", "high"],
      ...outputLimit,
    };
  }

  return {
    supportsTemperature: false,
    reasoningEfforts: ["low", "medium", "high"],
    ...outputLimit,
  };
}

/**
 * What a Claude model accepts in a Messages request, and how its thinking is
 * kept out of the few hundred tokens a rewrite gets.
 *
 * As the Messages API behaves under `anthropic-version: 2023-06-01`, the
 * version Requigami sends.
 */
export interface AnthropicModelCapabilities {
  /** Whether a non-default `temperature` is accepted; the newer models answer 400. */
  readonly supportsTemperature: boolean;
  /**
   * The `thinking` that turns off what the model does by default. Absent when
   * the model only thinks when asked, or cannot stop.
   */
  readonly thinking?: { readonly type: "disabled" } | { readonly type: "between_tools" };
  /** The effort to ask for when thinking cannot be turned off: as little as possible. */
  readonly effort?: "low";
  /**
   * Whether the model may think anyway. Thinking tokens count against
   * `max_tokens`, so the budget then needs the reasoning reserve on top.
   */
  readonly thinksAnyway: boolean;
}

/** Thinks only when asked, and takes a temperature. */
const SAMPLED: AnthropicModelCapabilities = { supportsTemperature: true, thinksAnyway: false };
/** Thinks only when asked; a temperature other than the default is a 400. */
const UNSAMPLED: AnthropicModelCapabilities = { supportsTemperature: false, thinksAnyway: false };
/** Thinks by default until told `disabled`, which its default effort allows. */
const THINKING_DISABLED: AnthropicModelCapabilities = {
  supportsTemperature: false,
  thinking: { type: "disabled" },
  thinksAnyway: false,
};
/** Thinks by default and answers 400 to `disabled`; `between_tools` keeps it out of a reply. */
const THINKING_BETWEEN_TOOLS: AnthropicModelCapabilities = {
  supportsTemperature: false,
  thinking: { type: "between_tools" },
  thinksAnyway: false,
};
/** Always thinks: any explicit `disabled` is a 400, so only its effort goes down. */
const ALWAYS_THINKING: AnthropicModelCapabilities = {
  supportsTemperature: false,
  effort: "low",
  thinksAnyway: true,
};
/**
 * An id Requigami does not know yet. Nothing it might refuse is sent, and the
 * budget makes room in case it thinks: the newer the model, the likelier.
 */
const UNKNOWN_CLAUDE: AnthropicModelCapabilities = {
  supportsTemperature: false,
  thinksAnyway: true,
};

/**
 * Claude models by family, a family standing for its dated snapshots too.
 * `isSnapshotOf` already keeps a minor version out of its major's family;
 * the longer of two families sharing a prefix still comes first.
 */
const CLAUDE_FAMILIES: readonly (readonly [string, AnthropicModelCapabilities])[] = [
  ["claude-opus-5-6", ALWAYS_THINKING],
  ["claude-opus-5-5", ALWAYS_THINKING],
  ["claude-opus-5", THINKING_DISABLED],
  ["claude-sonnet-5-6", ALWAYS_THINKING],
  ["claude-sonnet-5-5", THINKING_BETWEEN_TOOLS],
  ["claude-sonnet-5", THINKING_DISABLED],
  ["claude-haiku-5-5", THINKING_DISABLED],
  ["claude-opus-4-8", UNSAMPLED],
  ["claude-opus-4-7", UNSAMPLED],
  ["claude-opus-4-6", SAMPLED],
  ["claude-sonnet-4-6", SAMPLED],
  ["claude-opus-4-5", SAMPLED],
  ["claude-sonnet-4-5", SAMPLED],
  ["claude-haiku-4-5", SAMPLED],
  ["claude-opus-4-1", SAMPLED],
  ["claude-opus-4-0", SAMPLED],
  ["claude-sonnet-4-0", SAMPLED],
  // The original Claude 4 ids, dated straight after the major version:
  // claude-opus-4-20250514.
  ["claude-opus-4", SAMPLED],
  ["claude-sonnet-4", SAMPLED],
];

/** Lines where every version shares the same rules: Claude 3, Fable, Mythos. */
const CLAUDE_LINES: readonly (readonly [string, AnthropicModelCapabilities])[] = [
  ["claude-fable-", ALWAYS_THINKING],
  ["claude-mythos-", ALWAYS_THINKING],
  ["claude-3-", SAMPLED],
];

/**
 * Whether `model` names `family` or one of its snapshots: the family itself,
 * or the family and a date (`claude-sonnet-5-20261015`) or a tag. A minor
 * version is another family: `claude-sonnet-5-5` is not a Sonnet 5, and an
 * unreleased `claude-sonnet-5-7` stays unknown instead of borrowing its rules.
 */
function isSnapshotOf(model: string, family: string): boolean {
  if (model === family) {
    return true;
  }
  if (!model.startsWith(`${family}-`)) {
    return false;
  }
  return !/^\d{1,2}(?:-|$)/.test(model.slice(family.length + 1));
}

/** The capabilities of a Claude model; an id it does not know gets the safe default. */
export function resolveAnthropicCapabilities(model: string): AnthropicModelCapabilities {
  const known =
    CLAUDE_FAMILIES.find(([family]) => isSnapshotOf(model, family)) ??
    CLAUDE_LINES.find(([prefix]) => model.startsWith(prefix));
  return known?.[1] ?? UNKNOWN_CLAUDE;
}
