import type { TokenUsage } from "@/core/types.js";
import { isCredentialProvider, type CredentialProvider } from "@/providers/catalog.js";

/**
 * When the prices below were read, on the providers' own pages:
 *
 * - https://platform.claude.com/docs/en/about-claude/pricing
 * - https://developers.openai.com/api/docs/pricing
 * - https://api-docs.deepseek.com/quick_start/pricing
 * - https://docs.mistral.ai/inference/pricing
 */
export const MODEL_PRICES_UPDATED_AT = "2027-01-01";

/** The currency of every price below, as `RepromptResult.usage.currency` names it. */
export const PRICE_CURRENCY = "USD";

/** Dollars per million tokens: sent, sent again from the provider's cache, received. */
type Price = readonly [input: number, cachedInput: number, output: number];

/**
 * The models each provider sells for text, by the name a request gives.
 *
 * A dated snapshot has the price of its model (`priceOf`). Any other name that
 * is not here has none: a wrong amount would be worse than no amount.
 */
const PRICES: Readonly<Record<CredentialProvider, Readonly<Record<string, Price>>>> = {
  anthropic: {
    "claude-fable-5-2": [8, 0.2, 40],
    "claude-fable-5-1": [10, 0.25, 50],
    "claude-fable-5": [10, 1, 50],
    "claude-mythos-5-2": [8, 0.2, 40],
    "claude-mythos-5-1": [10, 0.25, 50],
    "claude-mythos-5": [10, 1, 50],
    "claude-opus-5-6": [4, 0.2, 20],
    "claude-opus-5-5": [4, 0.2, 20],
    "claude-opus-5": [5, 0.5, 25],
    "claude-opus-4-8": [5, 0.5, 25],
    "claude-opus-4-7": [5, 0.5, 25],
    "claude-opus-4-6": [5, 0.5, 25],
    "claude-opus-4-5": [5, 0.5, 25],
    "claude-sonnet-5-6": [2, 0.1, 10],
    "claude-sonnet-5-5": [2, 0.1, 10],
    "claude-sonnet-5": [2, 0.2, 10],
    "claude-sonnet-4-6": [3, 0.3, 15],
    "claude-haiku-5-5": [0.1, 0.01, 0.5],
    "claude-haiku-4-5": [1, 0.1, 5],
  },
  openai: {
    "gpt-6.3-astra": [8, 0.4, 40],
    "gpt-6.2-astra": [8, 0.4, 40],
    "gpt-6.2-sol": [2, 0.1, 10],
    "gpt-6.1-sol": [2, 0.1, 10],
    "gpt-6.1-terra": [1, 0.05, 5],
    "gpt-6-astra": [10, 1, 50],
    "gpt-6-sol": [2, 0.2, 10],
    "gpt-6-luna": [0.1, 0.01, 0.5],
    "gpt-5.6-sol": [5, 0.5, 30],
    "gpt-5.6-terra": [2, 0.2, 12],
    "gpt-5.6-luna": [0.2, 0.02, 1.2],
    "gpt-5.5": [5, 0.5, 30],
    "gpt-5.4": [2.5, 0.25, 15],
    "gpt-5.4-mini": [0.75, 0.075, 4.5],
    "gpt-5.4-nano": [0.2, 0.02, 1.25],
    "gpt-5.2": [1.75, 0.175, 14],
    "gpt-5.1": [1.25, 0.125, 10],
    "gpt-4.1": [2, 0.5, 8],
    "gpt-4.1-mini": [0.4, 0.1, 1.6],
    "gpt-4o": [2.5, 1.25, 10],
    "gpt-4o-mini": [0.15, 0.075, 0.6],
    "chat-latest": [5, 0.5, 30],
  },
  // Off-peak: see `isDeepSeekPeak`.
  deepseek: {
    "deepseek-flash": [0.15, 0.003, 0.6],
    // Its former name, still accepted and billed the same.
    "deepseek-v4-flash": [0.15, 0.003, 0.6],
    "deepseek-v4-pro": [0.66, 0.022, 1.98],
  },
  // Cached input is a tenth of the price, unless the page gives another one.
  mistral: {
    "mistral-5-flash": [0.21, 0.025, 0.6],
    "mistral-5-0-flash": [0.21, 0.025, 0.6],
    "mistral-5-nano": [0.105, 0.0125, 0.3],
    "mistral-5-0-nano": [0.105, 0.0125, 0.3],
    "mistral-large-4": [0.7, 0.07, 2.1],
    "mistral-large-4-0": [0.7, 0.07, 2.1],
    "mistral-large-latest": [0.7, 0.07, 2.1],
    "mistral-large-2512": [0.5, 0.05, 1.5],
    "mistral-medium-3-5": [1.5, 0.15, 7.5],
    "mistral-medium-latest": [1.5, 0.15, 7.5],
    "mistral-small-2603": [0.15, 0.015, 0.6],
    "mistral-small-latest": [0.15, 0.015, 0.6],
    "ministral-14b-2512": [0.2, 0.02, 0.2],
    "ministral-14b-latest": [0.2, 0.02, 0.2],
    "ministral-8b-2512": [0.15, 0.015, 0.15],
    "ministral-8b-latest": [0.15, 0.015, 0.15],
    "ministral-3b-2512": [0.1, 0.01, 0.1],
    "ministral-3b-latest": [0.1, 0.01, 0.1],
  },
};

/** `claude-haiku-4-5-20251001`, `gpt-5.1-2025-11-13`. */
const SNAPSHOT_DATE = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/;

/**
 * The longest prompt the prices above are for, in tokens: beyond it, the whole
 * request is charged at a higher rate.
 */
function longestPrompt(provider: string, model: string): number {
  if (provider === "openai") return 272_000;
  return model === "claude-haiku-5-5" ? 100_000 : Number.POSITIVE_INFINITY;
}

/** What OpenAI adds for a prompt it keeps in its cache, from GPT-5.6 on. */
const CACHE_WRITE_RATE = 1.25;

const TOKENS_PER_PRICE = 1_000_000;

/** The hours DeepSeek charges twice, UTC, on weekdays: from 1 to 4 and from 6 to 10. */
const DEEPSEEK_PEAK_HOURS = new Set([1, 2, 3, 6, 7, 8, 9]);
const WEEKEND = new Set([0, 6]);

/**
 * DeepSeek spares the public holidays of China, which are not known here: a
 * request sent at these hours on one of them counts twice its cost.
 */
function isDeepSeekPeak(at: Date): boolean {
  return DEEPSEEK_PEAK_HOURS.has(at.getUTCHours()) && !WEEKEND.has(at.getUTCDay());
}

function priceOf(provider: string, model: string): Price | undefined {
  // Any name can come here, `constructor` included.
  if (!isCredentialProvider(provider) || !Object.hasOwn(PRICES[provider], model)) return undefined;
  return PRICES[provider][model];
}

export interface BilledRequest {
  provider: string;
  model: string;
  usage: TokenUsage;
  /** When it was sent: DeepSeek's price depends on the hour. */
  at: Date;
}

/**
 * What a request costs in dollars, before tax, from what its provider counted.
 *
 * Nothing rather than a guess when the price or the tokens are not known.
 */
export function estimateCost({ provider, model, usage, at }: BilledRequest): number | undefined {
  const name = model.replace(SNAPSHOT_DATE, "");
  const price = priceOf(provider, name);
  const { inputTokens, outputTokens, cachedInputTokens = 0, cacheWriteTokens = 0 } = usage;
  if (price === undefined || inputTokens === undefined || outputTokens === undefined) {
    return undefined;
  }
  if (inputTokens > longestPrompt(provider, name)) return undefined;

  const [input, cachedInput, output] = price;
  const ordinaryTokens = Math.max(0, inputTokens - cachedInputTokens - cacheWriteTokens);
  const cost =
    ordinaryTokens * input +
    cachedInputTokens * cachedInput +
    cacheWriteTokens * input * CACHE_WRITE_RATE +
    outputTokens * output;
  const rate = provider === "deepseek" && isDeepSeekPeak(at) ? 2 : 1;
  return (cost * rate) / TOKENS_PER_PRICE;
}
