import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import { RequigamiError, type RequigamiErrorCode } from "@/core/errors.js";
import type { TokenUsage } from "@/core/types.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

export class ProviderError extends RequigamiError {
  readonly httpStatus?: number;
  /** What the request used all the same: an answer without a text is billed too. */
  readonly usage?: TokenUsage;
  /** The provider had the request, and its answer never came whole: it may bill it. */
  readonly isAnswerLost: boolean;

  constructor(
    message: string,
    readonly code: number,
    readonly cause?: unknown,
    options: {
      httpStatus?: number;
      provider?: string;
      errorCode?: RequigamiErrorCode;
      model?: string;
      reason?: string;
      usage?: TokenUsage;
      isAnswerLost?: boolean;
    } = {},
  ) {
    const { httpStatus, model, reason } = options;
    super(options.errorCode ?? providerErrorCode(httpStatus), code, {
      params: {
        ...(options.provider ? { provider: options.provider } : {}),
        ...(httpStatus === undefined ? {} : { httpStatus }),
        ...(model === undefined ? {} : { model }),
        ...(reason === undefined ? {} : { reason }),
      },
      cause,
    });
    this.name = "ProviderError";
    this.message = message;
    this.httpStatus = httpStatus;
    this.usage = options.usage;
    this.isAnswerLost = options.isAnswerLost ?? false;
  }
}

function providerErrorCode(status: number | undefined): RequigamiErrorCode {
  if (status === 401) return "provider.authentication_failed";
  if (status === 402) return "provider.insufficient_credit";
  if (status === 403) return "provider.access_denied";
  if (status === 413) return "provider.text_too_long";
  if (status === 429) return "provider.rate_limited";
  if (status !== undefined && status >= 500) return "provider.unavailable";
  return "provider.request_failed";
}

/**
 * An exchange that failed: no connection, one lost along the way, or an answer
 * that is not the provider's, such as the sign-in page of a public network.
 */
export function requestFailedError(
  provider: string,
  cause?: unknown,
  isAnswerLost = false,
): ProviderError {
  return new ProviderError("provider.request_failed", EXIT_CODES.PROVIDER_NETWORK, cause, {
    provider,
    isAnswerLost,
  });
}

/** What Node's fetch throws when nothing came for five minutes. */
const SILENCE_CODES = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

/** What Node, then Bun, throw when the other side closes once it has the request. */
const CLOSED_CODES = new Set(["UND_ERR_SOCKET", "ECONNRESET"]);

/**
 * A read of the network that failed, before the answer or in the middle of it.
 *
 * Node gives up on a silent connection after five minutes, whatever the time
 * limit of the request, and only its `undici` package can change that. The
 * provider was reached, so the person is not sent to check their network.
 */
export function networkError(
  provider: string,
  cause: unknown,
  hasAnswered: boolean,
): ProviderError {
  // Node puts the reason in the cause, Bun in the error itself.
  const reason = (cause as Error | undefined)?.cause ?? cause;
  const { code = "", syscall } = (reason ?? {}) as NodeJS.ErrnoException;
  if (SILENCE_CODES.has(code)) {
    return new ProviderError("provider.silent", EXIT_CODES.PROVIDER_NETWORK, cause, {
      provider,
      errorCode: "provider.silent",
      isAnswerLost: true,
    });
  }
  const wasConnected = CLOSED_CODES.has(code) || syscall === "read" || syscall === "write";
  return requestFailedError(provider, cause, hasAnswered || wasConnected);
}

/**
 * A provider that answered, but with no text to show.
 *
 * It was reached and it replied, so this is no transport failure: the person
 * is told the result came back empty rather than to check their network.
 */
export function emptyAnswerError(
  provider: string,
  message: string,
  usage?: TokenUsage,
): ProviderError {
  return new ProviderError(message, EXIT_CODES.PARSING_ERROR, undefined, {
    provider,
    errorCode: "result.empty",
    usage,
  });
}

/**
 * Maps a refusal to a CLI exit code: a refused key has its own, which asks to
 * sign in again, and every other refusal shares PROVIDER_NETWORK.
 */
function resolveExitCode(errorCode: RequigamiErrorCode): number {
  return errorCode === "provider.authentication_failed"
    ? EXIT_CODES.AUTHENTICATION
    : EXIT_CODES.PROVIDER_NETWORK;
}

/** Enough for any JSON error envelope; a longer body is not parsed at all. */
const MAX_CLASSIFIED_BODY_CHARACTERS = 4_096;

/** What Anthropic says when the account's prepaid credit has run out. */
const LOW_CREDIT_BALANCE = /credit balance is too low/i;

/** What OpenAI and the endpoints that copy it say in the same case. */
const OUT_OF_CREDIT_CODES: readonly unknown[] = ["insufficient_quota", "credit_balance_exhausted"];

/** OpenAI's spending limits, by what they were set for; the last is its own. */
const SPEND_LIMIT_CODES: readonly unknown[] = [
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
];

/** Anthropic's: the cap of the account's tier, then the limit the person set. */
const ANTHROPIC_SPEND_CAP = "enforced_spend_limit_reached";
const SPEND_LIMIT_REACHED = /^you have reached your specified (?:workspace )?api usage limits/i;

/** How OpenAI refuses a key it knows, restricted to other requests. */
const MISSING_SCOPE = /insufficient permissions for this operation/i;

/** The codes and types that say the text does not fit in the model. */
const TEXT_TOO_LONG_CODES: ReadonlySet<unknown> = new Set([
  "context_length_exceeded",
  "request_too_large",
  // Mistral and llama.cpp.
  "invalid_request_prompt_too_long",
  "exceed_context_size_error",
]);

/**
 * How those with no code for it say the same: Anthropic, DeepSeek, vLLM, and
 * OpenAI when one request is above what the account may send in a minute.
 */
const TEXT_TOO_LONG =
  /prompt is too long|maximum context length|exceeds the available context|^request too large for/i;

/** The parameters that carry the output limit. */
const OUTPUT_LIMIT_PARAMETERS: ReadonlySet<unknown> = new Set([
  "max_tokens",
  "max_completion_tokens",
]);

/** How those that name no parameter begin to refuse it: Anthropic, DeepSeek, Groq. */
const OUTPUT_LIMIT_REFUSED = /^(?:invalid )?\W?max_(?:completion_)?tokens\b/i;

/** The codes and types of a model that is not there: OpenAI and its copies, Mistral, Azure. */
const MODEL_UNKNOWN_CODES: ReadonlySet<unknown> = new Set([
  "model_not_found",
  "invalid_model",
  "DeploymentNotFound",
]);

/** How those with no code for it say the same: DeepSeek, vLLM and Ollama, OpenRouter. */
const MODEL_UNKNOWN =
  /model not exist|model \S+ (?:does not exist|not found)|not a valid model|no endpoints found/i;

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
  ...[...OUT_OF_CREDIT_CODES, ...SPEND_LIMIT_CODES].map((code) => [code, 429] as const),
  ["api_error", 500],
  ["server_error", 500],
  ["timeout_error", 504],
  ["overloaded_error", 529],
]);

/**
 * The `error` object of a JSON error body. Mistral and vLLM send it on its own,
 * and OpenAI sometimes refuses a restricted key with the message alone.
 */
function errorObjectOf(body: string): Record<string, unknown> | undefined {
  if (body.length > MAX_CLASSIFIED_BODY_CHARACTERS) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const answer = parsed as Record<string, unknown>;
    const error = answer.object === "error" ? answer : answer.error;
    if (typeof error === "string" && MISSING_SCOPE.test(error)) return { message: error };
    return typeof error === "object" && error !== null
      ? (error as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** What was asked, which says what a refusal is about. */
export interface RefusedRequest {
  /** The model asked for. A request for the list of models names none. */
  model?: string;
  /** The person typed the address: a page that is not there may be its mistake. */
  isCustomAddress?: boolean;
}

/**
 * Whether the key only lacks the permission for this request.
 *
 * Most often this comes with a 401, although the key itself is right, and the
 * code is not always there.
 */
function lacksPermission(error: Record<string, unknown> | undefined): boolean {
  const message = error?.message;
  return (
    error?.code === "missing_scope" || (typeof message === "string" && MISSING_SCOPE.test(message))
  );
}

/**
 * Whether the provider says that it has no such model.
 *
 * OpenAI answers 403 with the same code for a model the project may not use.
 * At the address of a provider, which Requigami wrote, a page not found is always
 * the model's; at an address the person typed, only when the answer speaks of
 * a model. A web page does not count: its menu may link to the models.
 */
function isModelUnknown(
  status: number,
  error: Record<string, unknown> | undefined,
  text: string,
  isCustomAddress: boolean,
): boolean {
  if (MODEL_UNKNOWN_CODES.has(error?.code) || MODEL_UNKNOWN_CODES.has(error?.type)) return true;
  const message = error?.message;
  if (status !== 403 && typeof message === "string" && MODEL_UNKNOWN.test(message)) return true;
  return status === 404 && (!isCustomAddress || /^(?!\s*<).*model/is.test(text));
}

/** A request sent to a model, or to an address, that is not there. */
function codeOfMissingTarget(
  status: number,
  error: Record<string, unknown> | undefined,
  text: string,
  { model, isCustomAddress = false }: RefusedRequest,
): RequigamiErrorCode | undefined {
  if (model === undefined || status === 401) return undefined;
  if (isModelUnknown(status, error, text, isCustomAddress)) return "provider.model_unknown";
  return isCustomAddress && (status === 404 || status === 405)
    ? "provider.endpoint_not_found"
    : undefined;
}

/**
 * What a refusal says that its status alone does not: an account with no
 * credit left or at its spending limit, a text too long for the model, or an
 * output limit it does not accept.
 *
 * A key that is refused stays refused (401), unless it only lacks a permission,
 * and anything unexpected in the body leaves the status to speak. Only this
 * classification is taken from the body; its text is never shown, since it can
 * echo a masked key.
 */
function codeFromBody(
  status: number,
  error: Record<string, unknown> | undefined,
): RequigamiErrorCode | undefined {
  if (lacksPermission(error)) return "provider.access_denied";
  if (error === undefined || status === 401) return undefined;
  // Before the credit: OpenAI gives both the type `insufficient_quota`.
  if (isAtSpendLimit(error)) return "provider.spend_limit_reached";
  if (isOutOfCredit(error)) return "provider.insufficient_credit";
  // Before the output limit: vLLM blames that limit when the text and the
  // answer together do not fit, however long either is.
  if (isTextTooLong(error)) return "provider.text_too_long";
  return isOutputLimitRefused(error) ? "provider.output_limit_refused" : undefined;
}

/**
 * OpenAI's exhausted quota comes as a 429 with `insufficient_quota`, as on the
 * compatible endpoints that copy it, and Anthropic's low credit balance as a
 * 400 `invalid_request_error`.
 */
function isOutOfCredit({ code, type, message }: Record<string, unknown>): boolean {
  if (OUT_OF_CREDIT_CODES.includes(code) || OUT_OF_CREDIT_CODES.includes(type)) return true;
  return (
    type === "invalid_request_error" &&
    typeof message === "string" &&
    LOW_CREDIT_BALANCE.test(message)
  );
}

function isAtSpendLimit({ code, message, details }: Record<string, unknown>): boolean {
  const { error_code: detail } = (details ?? {}) as Record<string, unknown>;
  if (SPEND_LIMIT_CODES.includes(code) || detail === ANTHROPIC_SPEND_CAP) return true;
  return typeof message === "string" && SPEND_LIMIT_REACHED.test(message);
}

function isTextTooLong({ code, type, message }: Record<string, unknown>): boolean {
  if (TEXT_TOO_LONG_CODES.has(code) || TEXT_TOO_LONG_CODES.has(type)) return true;
  return typeof message === "string" && TEXT_TOO_LONG.test(message);
}

/** A server that does not know the parameter refuses its name, whatever its value. */
function isOutputLimitRefused({ code, param, message }: Record<string, unknown>): boolean {
  if (code === "unsupported_parameter") return false;
  if (OUTPUT_LIMIT_PARAMETERS.has(param)) return true;
  return typeof message === "string" && OUTPUT_LIMIT_REFUSED.test(message);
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

/** The code of a refusal: what its body says when it is known, its status otherwise. */
function codeOfRefusal(
  status: number | undefined,
  error: Record<string, unknown> | undefined,
  text: string,
  request: RefusedRequest,
): RequigamiErrorCode {
  const isRequestAtFault = status !== undefined && status >= 400 && status < 500;
  const code = isRequestAtFault
    ? (codeOfMissingTarget(status, error, text, request) ?? codeFromBody(status, error))
    : undefined;
  return code ?? providerErrorCode(status);
}

/** A refusal, read from its status; `text` is kept for diagnosis and never shown. */
function refusalError(
  provider: string,
  status: number | undefined,
  error: Record<string, unknown> | undefined,
  text: string,
  request: RefusedRequest = {},
): ProviderError {
  const label = status === undefined ? "Provider error" : `Provider error ${String(status)}`;
  const errorCode = codeOfRefusal(status, error, text, request);
  return new ProviderError(
    `${label}: ${text.slice(0, REPROMPT_POLICY.runtime.maxProviderErrorBodyCharacters)}`,
    resolveExitCode(errorCode),
    undefined,
    {
      httpStatus: status,
      provider,
      errorCode,
      ...(errorCode === "provider.model_unknown" ? { model: request.model } : {}),
      ...(lacksPermission(error) ? { reason: "missing-permission" } : {}),
    },
  );
}

/** Whether the provider knows the key, and only keeps this request from it. */
export function isKeyRestricted(error: unknown): boolean {
  return error instanceof ProviderError && error.params?.reason === "missing-permission";
}

/** Raises an HTTP refusal; `request` lets the error name the model or the address. */
export function raiseProviderError(
  provider: string,
  response: Response,
  body: string,
  request?: RefusedRequest,
): never {
  throw refusalError(provider, response.status, errorObjectOf(body), body, request);
}

/** What LM Studio says, with a 200, of an address without its `/v1`. */
const UNEXPECTED_ENDPOINT = /^unexpected endpoint/i;

/**
 * Raises an error the provider sent after a 200, inside the answer itself.
 *
 * It is read as the HTTP error it would have been a moment earlier, so an
 * overload is never reported as a network problem. A type nobody documents
 * stays a plain request failure.
 */
export function raiseAnswerError(provider: string, error: unknown): never {
  if (typeof error === "string" && UNEXPECTED_ENDPOINT.test(error)) {
    throw new ProviderError("Unexpected endpoint", EXIT_CODES.PROVIDER_NETWORK, undefined, {
      provider,
      errorCode: "provider.endpoint_not_found",
    });
  }
  const details =
    typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  throw refusalError(
    provider,
    statusOfSentError(details),
    details,
    JSON.stringify(error ?? "no details"),
  );
}
