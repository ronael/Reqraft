import { requestFailedError } from "./errors.js";

/**
 * Runs one step of an exchange with a provider: the request, then each read of
 * the answer. A connection can be lost at any of them, and the person has the
 * same thing to check each time.
 *
 * A cancellation keeps its own error. So does the time limit of a generation:
 * the engine looks at its signal, not at what was thrown.
 */
export async function overNetwork<T>(providerName: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    throw requestFailedError(providerName, error);
  }
}

export function providerFetch(
  providerName: string,
  url: string,
  init?: RequestInit,
): Promise<Response> {
  return overNetwork(providerName, () => fetch(url, init));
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
