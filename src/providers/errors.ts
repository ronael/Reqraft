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
function resolveExitCode(status: number): number {
  if (status === 401 || status === 403) {
    return EXIT_CODES.AUTHENTICATION;
  }
  return EXIT_CODES.PROVIDER_NETWORK;
}

/** Enough for any JSON error envelope; a longer body is not parsed at all. */
const MAX_CLASSIFIED_BODY_CHARACTERS = 4_096;

/** What Anthropic says when the account's prepaid credit has run out. */
const LOW_CREDIT_BALANCE = /credit balance is too low/i;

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
function isOutOfCredit(status: number, body: string): boolean {
  if (status < 400 || status >= 500 || status === 401 || status === 403) {
    return false;
  }
  const error = errorObjectOf(body);
  if (!error) {
    return false;
  }
  if (error.code === "insufficient_quota" || error.type === "insufficient_quota") {
    return true;
  }
  return (
    error.type === "invalid_request_error" &&
    typeof error.message === "string" &&
    LOW_CREDIT_BALANCE.test(error.message)
  );
}

export function raiseProviderError(provider: string, response: Response, body: string): never {
  const code = resolveExitCode(response.status);
  throw new ProviderError(
    `Provider error ${String(response.status)}: ${body.slice(
      0,
      REPROMPT_POLICY.runtime.maxProviderErrorBodyCharacters,
    )}`,
    code,
    undefined,
    {
      httpStatus: response.status,
      provider,
      ...(isOutOfCredit(response.status, body)
        ? { errorCode: "provider.insufficient_credit" as const }
        : {}),
    },
  );
}
