import { supportsSecureCredentialStorage } from "@/auth/credentials.js";
import { getConfigPath } from "@/config/paths.js";
import { configKeys, MODEL_ID, POSITIVE_INTEGER } from "@/config/schema.js";
import {
  getProviderDefinition,
  getProviderEnvName,
  isBuiltinProvider,
  isCredentialProvider,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "@/providers/catalog.js";
import { ProviderError } from "@/providers/errors.js";
import { ReqraftError, type ReqraftErrorCode } from "@/core/errors.js";
import { profileProblemText } from "@/i18n/catalog-labels.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { ProfileFileError } from "@/profiles/local-store.js";

/**
 * A failure presented to the user.
 *
 * Always carries a title, a message, and the next action when one exists.
 * Never carries a stack trace, a payload, a header or a key: `--verbose` puts
 * technical detail on stderr instead.
 */
export interface UiError {
  title: string;
  message: string;
  cause?: string;
  nextAction?: string;
}

/**
 * Where a provider failure sends the person to fix it.
 *
 * These next actions depend on the surface: a terminal names a command
 * (`rp auth login`, `rp doctor`), a window names the settings tab that does
 * the same. A surface passes its own; without one, the catalogue's wording,
 * written for the terminal, applies.
 */
export interface ProviderAdvice {
  /** The provider refused the key (401). */
  keyRejected(provider: string): string;
  /** The same for a compatible endpoint, whose key comes from a variable. */
  endpointKeyRejected(): string;
  /** No key is configured for the provider, whose variable is `envName`. */
  keyMissing(provider: string, envName: string): string;
  /** No address is configured for the compatible endpoint. */
  endpointMissing(): string;
  /** The address of the compatible endpoint is not one a request can go to. */
  endpointInvalid(): string;
  /** The compatible endpoint finds nothing at its address, or has no such model. */
  endpointNotFound(): string;
  /** The provider does not have the model asked for. */
  modelUnknown(provider: string): string;
  /** The model does not accept the output limit asked for. */
  outputLimitRefused(): string;
  /** Any other refusal: the model or the configuration. */
  requestRejected(): string;
  /** Ollama does not have the model: pull it, or pick an installed one. */
  modelNotPulled(model: string): string;
  /** A local model never started answering: wait, or raise the timeout. */
  localModelSilent(): string;
  /**
   * The person's own configuration file is refused, because of these keys if
   * any. A window has nothing to add: its own dialog offers to start over.
   */
  configInvalid?(keys: readonly string[]): string;
  /** The profile or the provider does not exist. A window shows the list. */
  notInList?(list: "profiles" | "providers"): string;
}

const DEFAULT_TRANSLATOR = createTranslator("fr");

/** The catalogue's advice, written for the CLI and the TUI. */
function terminalAdvice(t: Translator): ProviderAdvice {
  return {
    keyRejected: (provider) =>
      variableAdvice(provider, t) ?? t("error.apiKeyRejected.action", { provider }),
    endpointKeyRejected: () => t("error.apiKeyRejected.endpointAction"),
    keyMissing: (provider, envName) =>
      variableAdvice(provider, t) ?? t("error.missingKey.action", { provider, envName }),
    endpointMissing: () => t("error.missingEndpoint.action"),
    endpointInvalid: () => t("error.endpointInvalid.action"),
    endpointNotFound: () => t("error.endpointNotFound.action"),
    modelUnknown: (provider) => {
      const action = t("error.modelUnknown.action");
      // `rp models` lists the providers' models, not what an endpoint serves.
      return isCredentialProvider(provider) ? `${action} ${t("error.modelUnknown.list")}` : action;
    },
    outputLimitRefused: () => t("error.outputLimitRefused.action"),
    requestRejected: () => t("error.rejected.action"),
    modelNotPulled: (model) => t("error.modelNotPulled.action", { model }),
    localModelSilent: () => t("error.request.timeoutLocalAction"),
    configInvalid: (keys) => {
      const key = configKeys().find((known) => keys.length === 1 && known === keys[0]);
      return key === undefined ? t("error.config.correct") : t("error.config.setAgain", { key });
    },
    notInList: (command) => t("error.listedBy", { command }),
  };
}

/** On Windows, `auth login` has nowhere to store a key: only the variable works. */
function variableAdvice(provider: string, t: Translator): string | undefined {
  if (supportsSecureCredentialStorage() || !isCredentialProvider(provider)) return undefined;
  return t("error.apiKey.variableAction", { envName: getProviderEnvName(provider) });
}

function createBasicError(message: string, t: Translator): UiError {
  return { title: t("common.error"), message };
}

function refusedKeys(error: ReqraftError): string[] {
  const keys = error.params?.keys;
  return Array.isArray(keys) ? keys : [];
}

type ErrorMessageResolver = (error: ReqraftError, providerName: string, t: Translator) => string;

const ERROR_MESSAGE_RESOLVERS: Partial<Record<ReqraftErrorCode, ErrorMessageResolver>> = {
  "request.cancelled": (_error, _provider, t) => t("error.request.cancelled"),
  "request.timeout": ({ params }, _provider, t) => {
    const timeoutMs = params?.timeoutMs;
    if (typeof timeoutMs !== "number") return t("error.request.timeoutUnknown");
    return params?.phase === "idle"
      ? t("error.request.stalled", { timeoutMs })
      : t("error.request.timeout", { timeoutMs });
  },
  "result.empty": (_error, _provider, t) => t("error.result.empty"),
  "clipboard.read_failed": (_error, _provider, t) => t("error.clipboard.read"),
  "clipboard.write_failed": (_error, _provider, t) => t("error.clipboard.write"),
  "input.file_unreadable": (error, _provider, t) =>
    t("error.input.file", { path: String(error.params?.path ?? "") }),
  "input.file_unwritable": (error, _provider, t) =>
    t("profiles.export.unwritable", { path: String(error.params?.path ?? "") }),
  "input.not_text": (error, _provider, t) => {
    const path = error.params?.path;
    // No path: the text came through standard input.
    return typeof path === "string"
      ? t("error.input.fileNotText", { path })
      : t("error.input.stdinNotText");
  },
  "config.invalid": (error, _provider, t) => {
    const path = String(error.params?.path ?? "config.json");
    if (error instanceof ProfileFileError) {
      return t("error.profile.unusable", { path, reason: profileProblemText(error.reason, t) });
    }
    const keys = refusedKeys(error);
    return keys.length > 0
      ? t("error.config.invalidKeys", { keys: keys.join(", "), path })
      : t("error.config.invalid", { path });
  },
  "config.value_invalid": (error, _provider, t) =>
    t("error.config.valueInvalid", {
      key: String(error.params?.key ?? ""),
      expected: String(error.params?.expected ?? "")
        .replace(POSITIVE_INTEGER, t("error.config.positiveInteger"))
        .replace(MODEL_ID, t("error.config.modelId")),
    }),
  "config.not_saved": (_error, _provider, t) => t("init.savedMismatch"),
  "runtime.option_invalid": (error, _provider, t) =>
    t("error.runtime.optionInvalid", {
      label: error.params?.option === "timeout" ? t("reprompt.timeout") : t("reprompt.outputLimit"),
    }),
  "alias.name_empty": (_error, _provider, t) => t("error.alias.nameEmpty"),
  "alias.name_invalid": (error, _provider, t) =>
    t("error.alias.nameInvalid", { name: String(error.params?.name ?? "") }),
  "alias.name_reserved": (error, _provider, t) =>
    t("error.alias.nameReserved", { name: String(error.params?.name ?? "") }),
  "alias.exists": (error, _provider, t) =>
    t("error.alias.exists", {
      name: String(error.params?.name ?? ""),
      path: String(error.params?.path ?? ""),
    }),
  "alias.name_taken": (error, _provider, t) =>
    t("error.alias.nameTaken", {
      name: String(error.params?.name ?? ""),
      path: String(error.params?.path ?? ""),
      line: Number(error.params?.line ?? 1),
      text: String(error.params?.text ?? ""),
    }),
  "alias.not_found": (error, _provider, t) =>
    t("error.alias.notFound", {
      name: String(error.params?.name ?? ""),
      path: String(error.params?.path ?? ""),
    }),
  "agents.shell_unknown": (_error, _provider, t) => t("error.agents.shellUnknown"),
  "agents.unknown": (error, _provider, t) =>
    t("error.agents.unknown", { agent: String(error.params?.agent ?? "") }),
  "agents.unsupported": (error, _provider, t) =>
    t("error.agents.unsupported", { agent: String(error.params?.agent ?? "") }),
  "agents.command_defined": (error, _provider, t) =>
    t("error.agents.commandDefined", {
      command: String(error.params?.command ?? ""),
      variable: String(error.params?.variable ?? ""),
      path: String(error.params?.path ?? ""),
      line: Number(error.params?.line ?? 1),
    }),
  "shell.file_encoding": (error, _provider, t) =>
    t("error.shell.fileEncoding", {
      path: String(error.params?.path ?? ""),
      line: Number(error.params?.line ?? 1),
    }),
  "shell.file_unwritable": (error, _provider, t) =>
    t("error.shell.fileUnwritable", { path: String(error.params?.path ?? "") }),
  "shell.block_damaged": (error, _provider, t) =>
    t("error.shell.blockDamaged", {
      path: String(error.params?.path ?? ""),
      line: Number(error.params?.line ?? 1),
      begin: String(error.params?.begin ?? ""),
      end: String(error.params?.end ?? ""),
    }),
  "profile.unknown": (error, _provider, t) =>
    t("error.profile.unknown", { profile: String(error.params?.profile ?? "") }),
  "profile.id_taken": (error, _provider, t) =>
    t("profiles.add.idTaken", { id: String(error.params?.profile ?? "") }),
  "profile.file_exists": (error, _provider, t) =>
    t("error.profile.fileExists", { path: String(error.params?.path ?? "") }),
  "profile.not_written": (error, _provider, t) =>
    t("profiles.export.unwritable", { path: String(error.params?.path ?? "") }),
  "profile.not_deleted": (error, _provider, t) =>
    t("error.profile.notDeleted", { path: String(error.params?.path ?? "") }),
  "profile.not_opened": (error, _provider, t) =>
    t("error.profile.notOpened", { path: String(error.params?.path ?? "") }),
  "level.invalid": (error, _provider, t) =>
    t("error.level.invalid", { level: String(error.params?.level ?? "") }),
  "fidelity.invalid": (error, _provider, t) =>
    t("error.fidelity.invalid", { fidelity: String(error.params?.fidelity ?? "") }),
  "provider.unsupported": (error, _provider, t) =>
    t("error.provider.unsupported", { provider: String(error.params?.provider ?? "") }),
  "provider.none_available": (_error, _provider, t) => t("init.noProvider"),
  "credential.empty": (_error, _provider, t) => t("auth.login.missing"),
  "credential.placeholder": (error, _provider, t) => {
    const envName = error.params?.envName;
    if (error.params?.reason === "control-character") {
      return typeof envName === "string"
        ? t("error.credential.controlCharacterEnv", { envName })
        : t("error.credential.controlCharacter");
    }
    return typeof envName === "string"
      ? t("error.credential.placeholderEnv", { envName })
      : t("error.credential.placeholder");
  },
  "credential.storage_unavailable": (error, providerName, t) =>
    t("error.credential.storage", {
      provider: providerName,
      envName: String(error.params?.envName ?? ""),
    }),
  "credential.storage_timeout": (error, providerName, t) =>
    t("error.credential.storageTimeout", {
      provider: providerName,
      seconds: Number(error.params?.seconds ?? 0),
    }),
  "provider.silent": (_error, providerName, t) =>
    t("error.provider.silent", { provider: providerName }),
  "provider.request_failed": (_error, providerName, t) =>
    t("error.provider.network", { provider: providerName }),
  "command.extra_arguments": (error, _provider, t) => {
    const { command, extra, commands, firstWord } = error.params ?? {};
    return [
      t("error.command.extraArguments", { command: String(command), extra: String(extra) }),
      ...(Array.isArray(commands) && commands.length > 0
        ? [t("error.command.available", { commands: commands.join(", ") })]
        : []),
      t("error.command.quoteText", { firstWord: String(firstWord) }),
    ].join(" ");
  },
  "command.key_argument": (error, _provider, t) =>
    t("error.command.keyArgument", { command: String(error.params?.command) }),
  "interactive.bun_missing": (_error, _provider, t) => t("opentui.bunRequired"),
  "interactive.entry_missing": (_error, _provider, t) => t("opentui.entryMissing"),
};

/** A provider as a sentence names it; a command takes its id. */
function displayName(provider: string): string {
  return isBuiltinProvider(provider) ? getProviderDefinition(provider).label : provider;
}

/** What the provider lacks to be called: its key, or an endpoint's address. */
function describeMissingConfiguration(
  { params }: ReqraftError,
  t: Translator,
  advice: ProviderAdvice,
): UiError {
  const provider = String(params?.provider ?? "");
  if (provider === OPENAI_COMPATIBLE_PROVIDER_ID) {
    return {
      title: t("error.missingEndpoint.title"),
      message: t("error.missingEndpoint.message"),
      nextAction: advice.endpointMissing(),
    };
  }
  return {
    title: t("error.missingKey.title"),
    message: t("error.missingKey.message", { provider: displayName(provider) }),
    nextAction: advice.keyMissing(provider, String(params?.missing ?? "")),
  };
}

/** A key that the keychain holds: there is nothing to add, on any surface. */
function describeLockedKey({ params }: ReqraftError, t: Translator): UiError {
  const provider = displayName(String(params?.provider ?? ""));
  return {
    title: t("error.keyLocked.title"),
    message: t("error.keyLocked.message", { provider }),
    nextAction: t("error.keyLocked.action"),
  };
}

function describeReqraftError(
  error: ReqraftError,
  provider: string,
  t: Translator,
  advice: ProviderAdvice,
): UiError {
  if (error.errorCode === "provider.missing_configuration") {
    return describeMissingConfiguration(error, t, advice);
  }
  if (error.errorCode === "credential.storage_locked") return describeLockedKey(error, t);
  if (error.errorCode === "provider.endpoint_invalid") {
    return {
      title: t("error.endpointInvalid.title"),
      message: t("error.endpointInvalid.message"),
      nextAction: advice.endpointInvalid(),
    };
  }
  const providerName = displayName(providerNamedBy(error) ?? provider);
  const missingTarget = describeMissingTarget(error, provider, providerName, t, advice);
  if (missingTarget !== undefined) return missingTarget;
  const message = ERROR_MESSAGE_RESOLVERS[error.errorCode]?.(error, providerName, t);
  const described = createBasicError(message ?? t("error.internal.unexpected"), t);
  const nextAction = nextActionFor(error, provider, advice);
  return nextAction === undefined ? described : { ...described, nextAction };
}

function nextActionFor(
  error: ReqraftError,
  provider: string,
  advice: ProviderAdvice,
): string | undefined {
  // A model loading on a local server is what a compatible endpoint that
  // never started answering most often means; elsewhere it is the network.
  if (
    error.errorCode === "request.timeout" &&
    error.params?.phase !== "idle" &&
    provider === OPENAI_COMPATIBLE_PROVIDER_ID
  ) {
    return advice.localModelSilent();
  }
  if (error.errorCode === "profile.unknown") return advice.notInList?.("profiles");
  if (error.errorCode === "provider.unsupported") return advice.notInList?.("providers");
  // A project's file and a profile's raise the same error, and neither
  // `rp config set` nor `rp init` writes them.
  const isOwnConfig =
    error.errorCode === "config.invalid" && error.params?.path === getConfigPath();
  return isOwnConfig ? advice.configInvalid?.(refusedKeys(error)) : undefined;
}

/** A request sent to a model, or to an address, that is not there. */
function describeMissingTarget(
  error: unknown,
  provider: string,
  providerName: string,
  t: Translator,
  advice: ProviderAdvice,
): UiError | undefined {
  if (!(error instanceof ReqraftError)) return undefined;
  if (error.errorCode === "provider.model_unknown") {
    const model = String(error.params?.model ?? "");
    const server = error.params?.server;
    return {
      title: t("error.modelUnknown.title"),
      message:
        server === undefined
          ? t("error.modelUnknown.message", { provider: providerName, model })
          : t("error.modelNotInstalled.message", { provider: providerName, model }),
      // Ollama installs a model with one command; elsewhere, one of its own is picked.
      nextAction:
        server === "ollama" ? advice.modelNotPulled(model) : advice.modelUnknown(provider),
    };
  }
  if (error.errorCode === "provider.endpoint_not_found") {
    const httpStatus = error.params?.httpStatus;
    return {
      title: t("error.endpointNotFound.title"),
      message: t("error.endpointNotFound.message", {
        provider: providerName,
        httpStatus: typeof httpStatus === "number" ? httpStatus : undefined,
      }),
      nextAction: advice.endpointNotFound(),
    };
  }
  return undefined;
}

/**
 * What the adapter read in the body of a refusal, and its status hides.
 *
 * An account out of credit answers 429 at OpenAI and 400 at Anthropic, not 402;
 * a text too long answers 400, and 413 only from a gateway. Neither a spending
 * limit nor an output limit has a status of its own.
 */
function describeReadRefusal(
  errorCode: ReqraftErrorCode | undefined,
  status: number,
  providerName: string,
  t: Translator,
  advice: ProviderAdvice,
): UiError | undefined {
  if (status === 402 || errorCode === "provider.insufficient_credit") {
    return {
      title: t("error.credit.title"),
      message: t("error.credit.message", { provider: providerName }),
      nextAction: t("error.credit.action"),
    };
  }
  if (errorCode === "provider.spend_limit_reached") {
    return {
      title: t("error.spendLimit.title"),
      message: t("error.spendLimit.message", { provider: providerName }),
      nextAction: t("error.spendLimit.action"),
    };
  }
  if (status === 413 || errorCode === "provider.text_too_long") {
    return {
      title: t("error.textTooLong.title"),
      message: t("error.textTooLong.message"),
      nextAction: t("error.textTooLong.action"),
    };
  }
  if (errorCode === "provider.output_limit_refused") {
    return {
      title: t("error.outputLimitRefused.title"),
      message: t("error.outputLimitRefused.message"),
      nextAction: advice.outputLimitRefused(),
    };
  }
  return undefined;
}

/**
 * A provider's HTTP refusal, as the person reads it.
 *
 * The status speaks once the error's code has nothing to add. A 401 is the
 * key's, wrong or without the permission. A 403 can be: OpenAI sends one to a
 * country it does not serve, a gateway to a text it flags or a budget that is
 * spent.
 */
function describeHttpError(
  error: unknown,
  status: number,
  provider: string,
  t: Translator,
  advice: ProviderAdvice,
): UiError {
  const errorCode = error instanceof ReqraftError ? error.errorCode : undefined;
  // A compatible endpoint's error carries the name the person gave it.
  const providerName = displayName(providerNamedBy(error) ?? provider);
  const read =
    describeMissingTarget(error, provider, providerName, t, advice) ??
    describeReadRefusal(errorCode, status, providerName, t, advice);
  if (read !== undefined) return read;
  const isAccessDenied = status === 403 || errorCode === "provider.access_denied";
  if (status === 401 && !isAccessDenied) {
    return {
      title: t("error.apiKeyRejected.title"),
      message: t("error.apiKeyRejected.message", { provider: providerName }),
      // A compatible endpoint has no stored key (`rp auth login` does not
      // take one): its key comes from the variable configured for it.
      nextAction:
        provider === OPENAI_COMPATIBLE_PROVIDER_ID
          ? advice.endpointKeyRejected()
          : advice.keyRejected(provider),
    };
  }
  if (status === 429) {
    return {
      title: t("error.rateLimit.title"),
      message: t("error.rateLimit.message", { provider: providerName }),
      nextAction: t("error.rateLimit.action"),
    };
  }
  if (status >= 500 && status <= 599) {
    return {
      title: t("error.unavailable.title"),
      message: t("error.unavailable.message", { provider: providerName }),
      nextAction: t("error.unavailable.action"),
    };
  }
  return {
    title: t("error.rejected.title"),
    message: t("error.rejected.message", { provider: providerName, httpStatus: status }),
    nextAction: isAccessDenied
      ? t("error.accessDenied.action", { provider: providerName })
      : advice.requestRejected(),
  };
}

/**
 * A failure, as a surface shows it.
 *
 * `advice` words the next actions that name somewhere to go; the CLI and the
 * TUI keep the catalogue's, the desktop passes its settings tabs.
 */
export function describeUiError(
  error: unknown,
  provider: string,
  t: Translator = DEFAULT_TRANSLATOR,
  advice: ProviderAdvice = terminalAdvice(t),
): UiError {
  const message = error instanceof Error ? error.message : String(error);
  const status = getProviderHttpStatus(error, message);

  if (status !== undefined) {
    // The raw body is dropped on purpose: it can echo the prompt or the key.
    return describeHttpError(error, status, provider, t, advice);
  }

  if (error instanceof ReqraftError) {
    return describeReqraftError(error, provider, t, advice);
  }

  return createBasicError(t("error.internal.unexpected"), t);
}

/**
 * The provider a failure names, if it carries one.
 *
 * For the surfaces that do not know which provider they were talking to — an
 * error that reaches the top of the CLI — so the advice names a real one.
 */
export function providerNamedBy(error: unknown): string | undefined {
  const provider = error instanceof ReqraftError ? error.params?.provider : undefined;
  return typeof provider === "string" ? provider : undefined;
}

/** Flattens a UiError for surfaces that only accept a single line. */
export function formatUiError(
  error: unknown,
  provider: string,
  t: Translator = DEFAULT_TRANSLATOR,
): string {
  const described = describeUiError(error, provider, t);
  return [described.message, described.cause, described.nextAction]
    .filter((part): part is string => part !== undefined)
    .join(" ");
}

/** A failure on one line, the way the command prints it: “Error: no key.” */
export function formatErrorLine(message: string, t: Translator = DEFAULT_TRANSLATOR): string {
  return `${t("common.label", { label: t("common.error") })} ${message}`;
}

function getProviderHttpStatus(error: unknown, message: string): number | undefined {
  if (error instanceof ProviderError) {
    return error.httpStatus;
  }
  const legacyStatus = /Provider error (\d{3})/.exec(message)?.[1];
  return legacyStatus === undefined ? undefined : Number(legacyStatus);
}
