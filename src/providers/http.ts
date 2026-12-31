import { RequestTimeoutError } from "@/core/errors.js";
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
 * A cancellation keeps its own error. A time limit that passes says so: a model
 * still loading on a local server is not a server that cannot be reached. The
 * caller that set the limit is the one that knows how long it was.
 */
export async function overNetwork<T>(providerName: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (isStoppedBy("AbortError", error)) throw error;
    if (isStoppedBy("TimeoutError", error)) throw new RequestTimeoutError(undefined);
    throw networkError(providerName, error);
  }
}

/** Whether the request's own signal stopped it: a person, or `AbortSignal.timeout`. */
function isStoppedBy(name: "AbortError" | "TimeoutError", error: unknown): boolean {
  return error instanceof DOMException && error.name === name;
}

export function providerFetch(
  providerName: string,
  url: string,
  init?: RequestInit,
): Promise<Response> {
  return overNetwork(providerName, () => fetch(url, { ...init, ...NO_SILENCE_LIMIT }));
}

/** The whole body of an answer. */
export function readBody(providerName: string, response: Response): Promise<string> {
  return overNetwork(providerName, () => response.text());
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
