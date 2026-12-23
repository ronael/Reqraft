import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import { ReqraftError, type ReqraftErrorCode } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

export class ProviderError extends ReqraftError {
  readonly httpStatus?: number;

  constructor(
    message: string,
    readonly code: number,
    readonly cause?: unknown,
    options: { httpStatus?: number; provider?: string; errorCode?: ReqraftErrorCode } = {},
  ) {
    const httpStatus = options.httpStatus;
    super(options.errorCode ?? providerErrorCode(httpStatus), code, {
      params: {
        ...(options.provider ? { provider: options.provider } : {}),
        ...(httpStatus === undefined ? {} : { httpStatus }),
      },
      cause,
    });
    this.name = "ProviderError";
    this.message = message;
    this.httpStatus = httpStatus;
  }
}

function providerErrorCode(status: number | undefined): ReqraftErrorCode {
  if (status === 401 || status === 403) return "provider.authentication_failed";
  if (status === 402) return "provider.insufficient_credit";
  if (status === 429) return "provider.rate_limited";
  if (status !== undefined && status >= 500) return "provider.unavailable";
  return "provider.request_failed";
}

/**
 * An exchange that failed: no connection, one lost along the way, or an answer
 * that is not the provider's, such as the sign-in page of a public network.
 */
export function requestFailedError(provider: string, cause?: unknown): ProviderError {
  return new ProviderError("provider.request_failed", EXIT_CODES.PROVIDER_NETWORK, cause, {
    provider,
  });
}

/**
 * A provider that answered, but with no text to show.
 *
 * It was reached and it replied, so this is no transport failure: the person
 * is told the result came back empty rather than to check their network.
 */
export function emptyAnswerError(provider: string, message: string): ProviderError {
  return new ProviderError(message, EXIT_CODES.PARSING_ERROR, undefined, {
    provider,
    errorCode: "result.empty",
  });
}

/**
 * Maps an HTTP status to a CLI exit code.
 *
 * 401 and 403 are the only statuses that require a distinct action from the
 * user (re-authenticate). Rate limiting and 5xx are deliberately reported as
 * PROVIDER_NETWORK: they are transient and share the same remediation, retry.
 */
function resolveExitCode(status: number | undefined): number {
  if (status === 401 || status === 403) {
    return EXIT_CODES.AUTHENTICATION;
  }
  return EXIT_CODES.PROVIDER_NETWORK;
}

/** Enough for any JSON error envelope; a longer body is not parsed at all. */
const MAX_CLASSIFIED_BODY_CHARACTERS = 4_096;

/** What Anthropic says when the account's prepaid credit has run out. */
const LOW_CREDIT_BALANCE = /credit balance is too low/i;

/** What OpenAI and the endpoints that copy it say in the same case. */
const EXHAUSTED_QUOTA = "insufficient_quota";

/** The HTTP status each documented error type comes with, for those sent without one. */
const STATUS_BY_ERROR_TYPE: ReadonlyMap<unknown, number> = new Map<unknown, number>([
  ["invalid_request_error", 400],
  ["authentication_error", 401],
  ["billing_error", 402],
  ["permission_error", 403],
  ["not_found_error", 404],
  ["request_too_large", 413],
  ["rate_limit_error", 429],
  ["rate_limit_exceeded", 429],
  [EXHAUSTED_QUOTA, 429],
  ["api_error", 500],
  ["server_error", 500],
  ["timeout_error", 504],
  ["overloaded_error", 529],
]);

/** The `error` object of a JSON error body, if the body is one. */
function errorObjectOf(body: string): Record<string, unknown> | undefined {
  if (body.length > MAX_CLASSIFIED_BODY_CHARACTERS) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null || !("error" in parsed)) {
      return undefined;
    }
    const { error } = parsed;
    return typeof error === "object" && error !== null
      ? (error as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a refusal says the account has no credit left, which its status
 * alone does not: OpenAI's exhausted quota comes as a 429 with
 * `insufficient_quota`, as on the compatible endpoints that copy it, and
 * Anthropic's low credit balance as a 400 `invalid_request_error`.
 *
 * A key that is refused stays refused (401, 403), and anything unexpected in
 * the body leaves the status to speak. Only this classification is taken
 * from the body; its text is never shown, since it can echo a masked key.
 */
function isOutOfCredit(status: number, error: Record<string, unknown> | undefined): boolean {
  if (status < 400 || status >= 500 || status === 401 || status === 403) {
    return false;
  }
  if (!error) {
    return false;
  }
  if (error.code === EXHAUSTED_QUOTA || error.type === EXHAUSTED_QUOTA) {
    return true;
  }
  return (
    error.type === "invalid_request_error" &&
    typeof error.message === "string" &&
    LOW_CREDIT_BALANCE.test(error.message)
  );
}

/**
 * The status an error sent inside an answer stands for.
 *
 * Gateways put it in `code`. The providers name the type of error instead, in
 * `type` or, for some of OpenAI's, in `code`.
 */
function statusOfSentError(error: Record<string, unknown>): number | undefined {
  const code = Number(error.code);
  if (Number.isInteger(code) && code >= 400 && code <= 599) {
    return code;
  }
  return STATUS_BY_ERROR_TYPE.get(error.code) ?? STATUS_BY_ERROR_TYPE.get(error.type);
}

/** A refusal, read from its status; `text` is kept for diagnosis and never shown. */
function refusalError(
  provider: string,
  status: number | undefined,
  error: Record<string, unknown> | undefined,
  text: string,
): ProviderError {
  const label = status === undefined ? "Provider error" : `Provider error ${String(status)}`;
  return new ProviderError(
    `${label}: ${text.slice(0, REPROMPT_POLICY.runtime.maxProviderErrorBodyCharacters)}`,
    resolveExitCode(status),
    undefined,
    {
      httpStatus: status,
      provider,
      ...(status !== undefined && isOutOfCredit(status, error)
        ? { errorCode: "provider.insufficient_credit" as const }
        : {}),
    },
  );
}

export function raiseProviderError(provider: string, response: Response, body: string): never {
  throw refusalError(provider, response.status, errorObjectOf(body), body);
}

/**
 * Raises an error the provider sent after a 200, inside the answer itself.
 *
 * It is read as the HTTP error it would have been a moment earlier, so an
 * overload is never reported as a network problem. A type nobody documents
 * stays a plain request failure.
 */
export function raiseAnswerError(provider: string, error: unknown): never {
  const details =
    typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  throw refusalError(
    provider,
    statusOfSentError(details),
    details,
    JSON.stringify(error ?? "no details"),
  );
}
