import type { ProviderResponse, TokenUsage } from "@/core/types.js";
import { emptyAnswerError, raiseAnswerError, requestFailedError } from "./errors.js";
import { answerText, parseProviderJson, tokenCount } from "./http.js";
import { parseDataLine, streamLines } from "./sse.js";

/** Sentinel closing an OpenAI-compatible stream. */
const DONE = "[DONE]";

/** What an answer says it used. Any of it can be missing, or `null`. */
export interface ReportedUsage {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  prompt_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null;
  completion_tokens_details?: { reasoning_tokens?: unknown } | null;
}

interface ChatCompletionChunk {
  model?: string;
  choices?: {
    delta?: { content?: unknown };
    /** In a whole answer only. */
    message?: { content?: unknown };
    finish_reason?: string | null;
  }[];
  usage?: ReportedUsage | null;
}

/** Where an answer, or a chunk of one, says that it failed. */
interface ReportedFailure {
  error?: unknown;
  choices?: { error?: unknown; finish_reason?: string | null }[];
}

/**
 * Refuses an answer the provider gave up on after its 200, streamed or not.
 *
 * What came before is only a beginning, never the result. Some gateways say so
 * in the finish reason alone.
 */
export function assertNotFailed(providerName: string, answer: ReportedFailure): void {
  const choice = answer.choices?.[0];
  const error = answer.error ?? choice?.error;
  if (error || choice?.finish_reason === "error") {
    raiseAnswerError(providerName, error);
  }
}

/**
 * The tokens of an answer, streamed or not. OpenAI, DeepSeek and Mistral report
 * those with a price of their own in the same place, inside the total.
 */
export function readUsage(usage: ReportedUsage | null | undefined): TokenUsage {
  const outputTokens = tokenCount(usage?.completion_tokens);
  const reasoningTokens = tokenCount(usage?.completion_tokens_details?.reasoning_tokens);
  return {
    inputTokens: tokenCount(usage?.prompt_tokens),
    cachedInputTokens: tokenCount(usage?.prompt_tokens_details?.cached_tokens),
    cacheWriteTokens: tokenCount(usage?.prompt_tokens_details?.cache_write_tokens),
    outputTokens,
    reasoningTokens,
    visibleOutputTokens: visibleTokens(outputTokens, reasoningTokens),
  };
}

export interface ChatCompletionAccumulator {
  /** Visible text carried by this line, if any. */
  consume(line: string): string | undefined;
  finish(requestedModel: string): ProviderResponse;
}

/**
 * Assembles a `chat/completions` stream.
 *
 * Shared by the OpenAI adapter and every OpenAI-compatible one, so the four
 * providers speaking that dialect cannot drift apart.
 */
export function createChatCompletionAccumulator(providerName: string): ChatCompletionAccumulator {
  let text = "";
  let model: string | undefined;
  let finishReason: string | undefined;
  let usage: TokenUsage = {};
  let closed = false;

  return {
    consume(line) {
      const event = parseDataLine(line);
      const payload = event ?? wholeAnswerLine(line);
      if (payload === DONE) {
        closed = true;
        return undefined;
      }
      if (payload === undefined || payload === "") {
        return undefined;
      }

      const chunk = parseProviderJson(providerName, payload) as ChatCompletionChunk;
      assertNotFailed(providerName, chunk);
      model ??= chunk.model;
      if (chunk.usage) usage = readUsage(chunk.usage);

      const choice = chunk.choices?.[0];
      if (choice?.finish_reason) {
        finishReason = choice.finish_reason;
      }
      const { content } = (event === undefined ? choice?.message : choice?.delta) ?? {};
      const fragment = answerText(content);
      if (fragment === "") {
        return undefined;
      }
      text += fragment;
      return fragment;
    },
    finish(requestedModel) {
      const interrupted = !closed && finishReason === undefined;
      if (!text && interrupted) {
        // A page that is not the provider's names no model: nothing was lost.
        throw requestFailedError(providerName, undefined, model !== undefined);
      }
      if (!text) {
        throw emptyAnswerError(
          providerName,
          `${providerName} streaming response contained no text`,
          usage,
        );
      }
      return {
        text,
        usage,
        model: model ?? requestedModel,
        finishReason,
        ...(interrupted ? { interrupted } : {}),
      };
    },
  };
}

export async function consumeChatCompletionStream(
  body: ReadableStream<Uint8Array>,
  providerName: string,
  requestedModel: string,
  onDelta?: (chunk: string) => void,
): Promise<ProviderResponse> {
  const accumulator = createChatCompletionAccumulator(providerName);

  for await (const line of streamLines(body, providerName)) {
    const fragment = accumulator.consume(line);
    if (fragment !== undefined) {
      onDelta?.(fragment);
    }
  }

  return accumulator.finish(requestedModel);
}

/**
 * A line that is a JSON object, not an event: the whole answer of a server that
 * does not stream, or what LM Studio says of a wrong address. Any other line
 * without `data:` is no part of the answer.
 */
function wholeAnswerLine(line: string): string | undefined {
  if (!line.startsWith("{")) return undefined;
  try {
    JSON.parse(line);
    return line;
  } catch {
    return undefined;
  }
}

/**
 * Reasoning tokens are billed as output but never shown, so they are removed
 * from the visible count the stats report.
 */
function visibleTokens(total?: number, reasoning?: number): number | undefined {
  if (total === undefined) {
    return undefined;
  }
  return reasoning === undefined ? total : Math.max(0, total - reasoning);
}
