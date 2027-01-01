import type { PromptProfile } from "@/profiles/types.js";
import { resolveModelCapabilities } from "@/models/capabilities.js";
import { RequestCancelledError, RequestTimeoutError } from "./errors.js";
import { assessDevelopment, assessFidelity, buildQualityAssessment } from "./fidelity.js";
import {
  buildAutoDetectPrompt,
  buildCompactPrompt,
  buildPrompt,
  type BuiltPrompt,
  type PromptVariant,
} from "./prompt-builder.js";
import { stripReasoning } from "./reasoning.js";
import { REPROMPT_POLICY, resolveOutputTokenBudget } from "./reprompt-policy.js";
import { startResponseDeadline } from "./response-deadline.js";
import {
  parseResult,
  resolveDetectedProfileId,
  resultJsonSchema,
  type ParsedResult,
} from "./result-parser.js";
import { previewRewritten } from "./stream-preview.js";
import { DEFAULT_FIDELITY_MODE } from "./types.js";
import type {
  ProviderAdapter,
  FidelityMode,
  ProviderRequest,
  ProviderResponse,
  QualitySignal,
  RepromptLevel,
  RepromptResult,
} from "./types.js";
import { assertNonEmptyResult } from "./validation.js";

export interface EngineOptions {
  input: string;
  /**
   * `"auto"` defers the profile choice to the model itself: the same call
   * that produces the rewrite also reports which profile it applied (see
   * `buildAutoDetectPrompt`). No separate classification round-trip.
   */
  profile: PromptProfile | "auto";
  level: RepromptLevel;
  provider: ProviderAdapter;
  model: string;
  outputLanguage?: string;
  /** The language of the interface, for an idea whose own words do not settle it. */
  fallbackLanguage?: string;
  includeChanges: boolean;
  stream?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high";
  fidelityMode?: FidelityMode;
  /**
   * How long the provider may stay silent: before its first token, then
   * between two pieces of its answer (`core/response-deadline.ts`).
   */
  timeoutMs?: number;
  /**
   * Which system prompt to send. Defaults to `compact` for a provider on the
   * user's own hardware (`ProviderAdapter.local`), `full` otherwise; the
   * benchmark sets it to compare both on the same model.
   */
  promptVariant?: PromptVariant;
  /** Caller-owned cancellation, combined with the timeout. */
  signal?: AbortSignal;
  /** Receives text as it arrives when streaming is enabled. */
  onDelta?: (chunk: string) => void;
}

/**
 * The profile id a result reports, and — for `"auto"` only — the signal that
 * makes a silent fallback observable instead of indistinguishable from a
 * confident "clean" choice by the model.
 *
 * Severity `info`, deliberately: this is not a sign that the rewrite itself
 * is unreliable, only that the profile guess defaulted. `info`-severity
 * signals are excluded from `visibleQualitySignals` (`ui/quality.ts`) and
 * from `resolveQualityStatus` (`core/fidelity.ts`), so this never turns an
 * otherwise-fine `status: "good"` result into a "needs review" one, or adds
 * warning-banner noise to every default `auto` run under a provider that
 * simply never fills in `profile` (the `mock` provider, always). It is still
 * fully present in `result.quality.signals` for anyone who checks — the
 * benchmark in `benchmark/auto-profile-runner.ts` does.
 */
function resolveResultProfile(
  requestedProfile: PromptProfile | "auto",
  parsedProfile: string | undefined,
): { profileId: string; fallbackSignal: QualitySignal | null } {
  if (requestedProfile !== "auto") {
    return { profileId: requestedProfile.id, fallbackSignal: null };
  }
  const detection = resolveDetectedProfileId(parsedProfile);
  return {
    profileId: detection.profileId,
    fallbackSignal: detection.fellBack
      ? { code: "profile_detection_fallback", severity: "info" }
      : null,
  };
}

function buildRequestPrompt(options: EngineOptions): BuiltPrompt {
  const { profile } = options;
  if (profile === "auto") {
    return isCompact(options)
      ? buildCompactPrompt({ ...options, profile })
      : buildAutoDetectPrompt({
          input: options.input,
          level: options.level,
          outputLanguage: options.outputLanguage,
          includeChanges: options.includeChanges,
        });
  }
  // A profile that develops an idea is its instructions: none can be left out.
  return isCompact(options) && profile.purpose !== "develop"
    ? buildCompactPrompt({ ...options, profile })
    : buildPrompt({
        input: options.input,
        profile,
        level: options.level,
        outputLanguage: options.outputLanguage,
        fallbackLanguage: options.fallbackLanguage,
        includeChanges: options.includeChanges,
      });
}

function isCompact({ promptVariant, provider }: EngineOptions): boolean {
  return (promptVariant ?? (provider.local ? "compact" : "full")) === "compact";
}

/** Why a provider stops before the end of the text: a limit, a filter or a refusal. */
const CUT_FINISH_REASONS: ReadonlySet<string | undefined> = new Set([
  "length",
  "max_tokens",
  "content_filter",
  "refusal",
  "model_context_window_exceeded",
  // Mistral's context limit, and DeepSeek running out of capacity halfway.
  "model_length",
  "insufficient_system_resource",
]);

/**
 * The parsed answer or, once cut, what it holds of the text.
 *
 * Some servers never say that a stream is over. An envelope that parsed is
 * whole, so only an answer without one is taken as cut for that alone.
 *
 * Cut JSON does not parse. Shown as received, it would put the envelope in
 * front of the user, down to the plan of a profile that develops an idea. The
 * result is what the live preview had reached, and nothing if it was waiting.
 */
function readAnswer(response: ProviderResponse): { parsed: ParsedResult; truncated: boolean } {
  const text = stripReasoning(assertNonEmptyResult(response.text));
  const parsed = parseResult(text);
  const whole = parsed.format === "structured";
  const truncated =
    CUT_FINISH_REASONS.has(response.finishReason) || (response.interrupted === true && !whole);
  if (!truncated || whole) return { parsed, truncated };

  const preview = previewRewritten(text);
  if (preview.kind === "prose") return { parsed, truncated };
  return {
    parsed: {
      ...parsed,
      rewritten: preview.kind === "envelope" ? preview.text : "",
      format: "structured",
    },
    truncated,
  };
}

export async function rewrite(options: EngineOptions): Promise<RepromptResult> {
  const start = Date.now();
  // `auto` only ever picks among the profiles that rewrite.
  const purpose = options.profile === "auto" ? undefined : options.profile.purpose;

  const { systemPrompt, userPrompt } = buildRequestPrompt(options);

  const timeoutMs = options.timeoutMs ?? REPROMPT_POLICY.runtime.defaultTimeoutMs;
  const deadline = startResponseDeadline({ firstTokenMs: timeoutMs, idleMs: timeoutMs });
  const signal = options.signal
    ? AbortSignal.any([deadline.signal, options.signal])
    : deadline.signal;
  const modelCapabilities = resolveModelCapabilities(options.provider.id, options.model);
  const providerRequest: ProviderRequest = {
    model: options.model,
    systemPrompt,
    userPrompt,
    temperature: options.temperature ?? REPROMPT_POLICY.generation.defaultTemperature,
    maxOutputTokens: resolveOutputTokenBudget({
      input: options.input,
      level: options.level,
      purpose,
      reasoningEffort: options.reasoningEffort,
      // A local thinking model may reason whatever it is asked: room is kept
      // for it, or the reasoning alone would exhaust the answer's budget.
      modelReasons:
        options.provider.local === true || modelCapabilities.reasoningEfforts.length > 0,
      requestedMaxOutputTokens: options.maxOutputTokens,
      modelMaxOutputTokens: modelCapabilities.maxOutputTokens,
    }),
    stream: options.stream ?? false,
    reasoningEffort: options.reasoningEffort,
    signal,
    onDelta: (chunk) => {
      deadline.touch();
      options.onDelta?.(chunk);
    },
    onActivity: () => {
      deadline.touch();
    },
    responseSchema: resultJsonSchema({
      profile: options.profile === "auto",
      changes: options.includeChanges,
      develop: purpose === "develop",
    }),
  };

  let response: ProviderResponse;
  try {
    response = await options.provider.generate(providerRequest);
  } catch (error) {
    // The caller's cancellation takes precedence: an interrupted run is not a
    // failure, and must not be reported as one.
    if (options.signal?.aborted) {
      throw new RequestCancelledError();
    }
    if (deadline.expired !== undefined) {
      throw new RequestTimeoutError(timeoutMs, deadline.expired);
    }
    throw error;
  } finally {
    deadline.dispose();
  }
  const { parsed, truncated } = readAnswer(response);
  const rewritten = assertNonEmptyResult(parsed.rewritten);
  const { profileId, fallbackSignal } = resolveResultProfile(options.profile, parsed.profile);

  const fidelityMode = options.fidelityMode ?? DEFAULT_FIDELITY_MODE;
  const fidelity =
    purpose === "develop"
      ? assessDevelopment(options.input, rewritten, fidelityMode)
      : assessFidelity(options.input, rewritten, fidelityMode, options.level);
  const completionSignals = truncated
    ? [
        {
          code: "output_truncated" as const,
          severity: "critical" as const,
        },
      ]
    : [];
  const modelSignals = parsed.modelWarnings.map((warning) => ({
    code: "model_warning" as const,
    severity: "warning" as const,
    detail: warning,
  }));
  const formatSignals =
    parsed.format === "raw"
      ? [
          {
            code: "unstructured_response" as const,
            severity: "warning" as const,
          },
        ]
      : [];
  const quality = buildQualityAssessment([
    ...fidelity.signals,
    ...completionSignals,
    ...modelSignals,
    ...formatSignals,
    ...(fallbackSignal ? [fallbackSignal] : []),
  ]);
  const latencyMs = Date.now() - start;

  return {
    original: options.input,
    rewritten,
    profile: profileId,
    level: options.level,
    provider: options.provider.id,
    model: response.model ?? options.model,
    changes: options.includeChanges ? parsed.changes : [],
    quality,
    usage: response.usage
      ? {
          inputTokens: response.usage.inputTokens,
          outputTokens: response.usage.outputTokens,
          reasoningTokens: response.usage.reasoningTokens,
          visibleOutputTokens: response.usage.visibleOutputTokens,
          estimatedCost: undefined,
          currency: undefined,
        }
      : undefined,
    latencyMs,
  };
}
