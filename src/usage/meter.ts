import { RequestCancelledError, RequestTimeoutError } from "@/core/errors.js";
import type { ProviderAdapter, TokenUsage } from "@/core/types.js";
import { estimateCost } from "@/models/pricing.js";
import { ProviderError } from "@/providers/errors.js";
import type { BuiltinProvider } from "@/providers/catalog.js";
import type { UsageOutcome } from "./record.js";

interface SentRequest {
  at: Date;
  durationMs: number;
  usage?: TokenUsage;
  /** The answer had begun, and its end never came. */
  isCut?: boolean;
}

export interface RequestMeter {
  /** The provider to hand to the engine. */
  provider: ProviderAdapter;
  /** The request it sent, if it came to that. */
  sent(): SentRequest | undefined;
  /** What that request cost, when it can be known. */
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
        let hasBegun = false;
        const onDelta = (chunk: string): void => {
          hasBegun = true;
          options.onDelta?.(chunk);
        };
        const finish = (end: Pick<SentRequest, "usage" | "isCut">): void => {
          sent = { at, durationMs: Date.now() - at.getTime(), ...end };
        };
        try {
          const response = await provider.generate({ ...options, onDelta });
          finish({ usage: response.usage });
          return response;
        } catch (error) {
          const usage = error instanceof ProviderError ? error.usage : undefined;
          finish({ usage, isCut: hasBegun });
          throw error;
        }
      },
    },
    sent: () => sent,
    costUsd: () => {
      if (sent === undefined) return undefined;
      // Whoever owns the machine pays no one for the request.
      if (provider.local === true) return 0;
      const { at, usage } = sent;
      return (
        usage && estimateCost({ provider: request.providerId, model: request.model, usage, at })
      );
    },
  };
}

/** How a request ended that gave no result. */
export function outcomeOf(error: unknown, sent: SentRequest | undefined): UsageOutcome {
  const isInterrupted =
    error instanceof RequestCancelledError ||
    error instanceof RequestTimeoutError ||
    sent?.isCut === true;
  return isInterrupted ? "interrupted" : "failed";
}
