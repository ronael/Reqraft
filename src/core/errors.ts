export type RequigamiErrorCode =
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

export type RequigamiErrorParams = Record<string, string | number | string[]>;

export class RequigamiError extends Error {
  readonly errorCode: RequigamiErrorCode;
  readonly exitCode: number;
  readonly params?: RequigamiErrorParams;
  readonly detail?: string;

  constructor(
    errorCode: RequigamiErrorCode,
    exitCode: number,
    options: {
      params?: RequigamiErrorParams;
      detail?: string;
      cause?: unknown;
    } = {},
  ) {
    super(errorCode, { cause: options.cause });
    this.name = "RequigamiError";
    this.errorCode = errorCode;
    this.exitCode = exitCode;
    this.params = options.params;
    this.detail = options.detail;
  }
}

export class RequestCancelledError extends RequigamiError {
  constructor() {
    super("request.cancelled", 0);
    this.name = "RequestCancelledError";
  }
}

export class RequestTimeoutError extends RequigamiError {
  constructor(readonly timeoutMs: number) {
    super("request.timeout", 4, { params: { timeoutMs } });
    this.name = "RequestTimeoutError";
  }
}

export function normalizeRequigamiError(error: unknown): RequigamiError {
  if (error instanceof RequigamiError) return error;
  return new RequigamiError("internal.unexpected", 1, { cause: error });
}
