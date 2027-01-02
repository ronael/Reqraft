import { networkError, requestFailedError } from "./errors.js";

/**
 * Bun too gives up on a silent connection after five minutes, but lets a
 * request ask for no such limit: `timeoutMs` then stands alone. Node ignores it.
 */
const NO_SILENCE_LIMIT = { timeout: false };

/**
 * Runs one step of an exchange with a provider: the request, then each read of
 * the answer. A connection can be lost at any of them, and the person has the
 * same thing to check each time.
 *
 * A cancellation keeps its own error. So does the time limit of a generation:
 * the engine looks at its signal, not at what was thrown.
 *
 * `hasAnswered` is for the reads of an answer: lost there, it may be billed.
 */
export async function overNetwork<T>(
  providerName: string,
  step: () => Promise<T>,
  hasAnswered = false,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    throw networkError(providerName, error, hasAnswered);
  }
}

export function providerFetch(
  providerName: string,
  url: string,
  init?: RequestInit,
): Promise<Response> {
  return overNetwork(providerName, () => fetch(url, { ...init, ...NO_SILENCE_LIMIT }));
}

/** The whole body of an answer, or of a refusal. */
export function readBody(providerName: string, response: Response): Promise<string> {
  return overNetwork(providerName, () => response.text(), response.ok);
}

/** A count of tokens, or nothing: a gateway can answer `null` for one it does not keep. */
export function tokenCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** The JSON object a provider answers with, as a whole body or as one event of a stream. */
export function parseProviderJson(providerName: string, text: string): object {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw requestFailedError(providerName, error);
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw requestFailedError(providerName);
  }
  return parsed;
}

interface AnswerPart {
  type?: string;
  text?: string;
}

/**
 * The text of an answer's `content`, or of a streamed fragment of it.
 *
 * It is a string, or a list of typed parts: always one at Anthropic, and at
 * Mistral for the models that think, whose thoughts stand beside the text.
 */
export function answerText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as (AnswerPart | null)[])
    .map((part) => (part?.type === "text" ? (part.text ?? "") : ""))
    .join("");
}

interface ListedModel {
  id: string;
  display_name?: string;
}

/** The entries of a `/models` answer, which every provider puts under `data`. */
export function parseModelList(providerName: string, text: string): ListedModel[] {
  const { data } = parseProviderJson(providerName, text) as { data?: ListedModel[] };
  if (!Array.isArray(data)) {
    throw requestFailedError(providerName);
  }
  return data;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
