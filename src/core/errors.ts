export type ReqraftErrorCode =
  | "request.cancelled"
  | "request.timeout"
  | "result.empty"
  | "result.unparseable"
  | "input.missing"
  | "input.secret_detected"
  | "input.file_unreadable"
  | "input.file_unwritable"
  | "input.not_text"
  | "clipboard.read_failed"
  | "clipboard.write_failed"
  | "config.invalid"
  | "config.value_invalid"
  | "config.not_saved"
  | "runtime.option_invalid"
  | "alias.name_empty"
  | "alias.name_invalid"
  | "alias.name_reserved"
  | "alias.exists"
  | "alias.name_taken"
  | "alias.not_found"
  | "agents.shell_unknown"
  | "agents.unknown"
  | "agents.unsupported"
  | "agents.command_defined"
  | "shell.file_encoding"
  | "shell.file_unwritable"
  | "shell.block_damaged"
  | "profile.unknown"
  | "profile.id_taken"
  | "profile.file_exists"
  | "profile.not_written"
  | "profile.not_deleted"
  | "profile.not_opened"
  | "level.invalid"
  | "fidelity.invalid"
  | "provider.unsupported"
  | "provider.none_available"
  | "provider.missing_configuration"
  | "provider.endpoint_invalid"
  | "provider.authentication_failed"
  | "provider.access_denied"
  | "provider.model_unknown"
  | "provider.endpoint_not_found"
  | "provider.insufficient_credit"
  | "provider.spend_limit_reached"
  | "provider.text_too_long"
  | "provider.output_limit_refused"
  | "provider.rate_limited"
  | "provider.unavailable"
  | "provider.silent"
  | "provider.request_failed"
  | "credential.empty"
  | "credential.placeholder"
  | "credential.storage_unavailable"
  | "credential.storage_timeout"
  | "credential.storage_locked"
  | "command.extra_arguments"
  | "command.key_argument"
  | "interactive.bun_missing"
  | "interactive.entry_missing"
  | "internal.unexpected";

export type ReqraftErrorParams = Record<string, string | number | string[]>;

export class ReqraftError extends Error {
  readonly errorCode: ReqraftErrorCode;
  readonly exitCode: number;
  readonly params?: ReqraftErrorParams;
  readonly detail?: string;

  constructor(
    errorCode: ReqraftErrorCode,
    exitCode: number,
    options: {
      params?: ReqraftErrorParams;
      detail?: string;
      cause?: unknown;
    } = {},
  ) {
    super(errorCode, { cause: options.cause });
    this.name = "ReqraftError";
    this.errorCode = errorCode;
    this.exitCode = exitCode;
    this.params = options.params;
    this.detail = options.detail;
  }
}

export class RequestCancelledError extends ReqraftError {
  constructor() {
    super("request.cancelled", 0);
    this.name = "RequestCancelledError";
  }
}

/**
 * The provider stayed silent too long.
 *
 * `phase` says whether it never started answering (`first_token`, the case of
 * a model still loading on a local server) or stopped in the middle of an
 * answer (`idle`): the two call for different advice.
 */
export class RequestTimeoutError extends ReqraftError {
  constructor(
    /** Undefined where the limit was set by a caller that this error does not know. */
    readonly timeoutMs: number | undefined,
    readonly phase: "first_token" | "idle" = "first_token",
  ) {
    super("request.timeout", 4, {
      params: { ...(timeoutMs === undefined ? {} : { timeoutMs }), phase },
    });
    this.name = "RequestTimeoutError";
  }
}

export function normalizeReqraftError(error: unknown): ReqraftError {
  if (error instanceof ReqraftError) return error;
  return new ReqraftError("internal.unexpected", 1, { cause: error });
}
