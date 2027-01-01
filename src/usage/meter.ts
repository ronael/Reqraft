import type { ProviderAdapter, TokenUsage } from "@/core/types.js";
import { estimateCost } from "@/models/pricing.js";
import { ProviderError } from "@/providers/errors.js";
import type { BuiltinProvider } from "@/providers/catalog.js";
import type { UsageOutcome } from "./record.js";

interface SentRequest {
  at: Date;
  durationMs: number;
  /** What its provider counted: absent when no answer came, or not to its end. */
  usage: TokenUsage | undefined;
  /**
   * It was stopped, or its answer was lost: the provider may charge what it had
   * written, and never says how much.
   */
  isCut: boolean;
}

export interface RequestMeter {
  /** The provider to hand to the engine. */
  provider: ProviderAdapter;
  /** The request it sent, if it came to that. */
  sent(): SentRequest | undefined;
  /** What that request cost: undefined when nobody can tell. */
  costUsd(): number | undefined;
}

/**
 * Watches the one request a rewrite sends.
 *
 * Around the provider rather than on the result: an answer without a text is
 * charged like any other, and the engine only makes an error of it.
 */
export function meterRequest(
  provider: ProviderAdapter,
  request: { providerId: BuiltinProvider; model: string },
): RequestMeter {
  let sent: SentRequest | undefined;

  return {
    provider: {
      id: provider.id,
      name: provider.name,
      validateConfiguration: () => provider.validateConfiguration(),
      generate: async (options) => {
        const at = new Date();
        const start = performance.now();
        // `as boolean`: it changes in `onDelta`, which the compiler does not follow.
        let hasBegun = false as boolean;
        const onDelta = (chunk: string): void => {
          hasBegun = true;
          options.onDelta?.(chunk);
        };
        const finish = (usage: TokenUsage | undefined, isCut: boolean): void => {
          sent = { at, durationMs: Math.round(performance.now() - start), usage, isCut };
        };
        try {
          const response = await provider.generate({ ...options, onDelta });
          finish(response.usage ?? {}, false);
          return response;
        } catch (error) {
          const failure = error instanceof ProviderError ? error : undefined;
          const isStopped = options.signal?.aborted === true;
          finish(failure?.usage, isStopped || hasBegun || failure?.isAnswerLost === true);
          throw error;
        }
      },
    },
    sent: () => sent,
    costUsd: () => {
      if (sent === undefined) return undefined;
      // Whoever owns the machine pays no one for the request.
      if (provider.local === true) return 0;
      const { at, usage, isCut } = sent;
      if (usage !== undefined) {
        return estimateCost({ provider: request.providerId, model: request.model, usage, at });
      }
      // A provider does not charge for a request it refused, or never had.
      return isCut ? undefined : 0;
    },
  };
}

/** How a request ended that gave no result. */
export function outcomeOf(sent: SentRequest | undefined): UsageOutcome {
  return sent?.isCut ? "interrupted" : "failed";
}
