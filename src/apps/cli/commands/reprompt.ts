import { existsSync, fstatSync } from "node:fs";
import { nodeAgentsPorts } from "@/agents/node-ports.js";
import { enableCandidates, readAgentsStatus } from "@/agents/setup.js";
import process from "node:process";
import { FIDELITY_MODES, type FidelityMode, type RepromptResult } from "@/core/types.js";
import { parseLevel } from "@/core/levels.js";
import { resolveEffectiveLevel } from "@/profiles/level.js";
import { readClipboard, writeClipboard } from "@/apps/cli/clipboard/clipboard.js";
import { readFileContent, readStdin } from "@/utils/input.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import {
  configPath,
  DEFAULT_CONFIG,
  loadConfig,
  loadUserConfig,
  saveConfig,
} from "@/config/loader.js";
import { detectSecretKinds } from "@/core/secret-detector.js";
import { redactSecrets } from "@/utils/redaction.js";
import { executeReprompt, type ExecuteRepromptInput } from "@/application/reprompt.js";
import type { Config } from "@/config/schema.js";
import { getFallbackModelForProvider } from "@/models/presets.js";
import { resolveProfile } from "@/profiles/registry.js";
import { resolveProviderRuntime } from "@/providers/runtime.js";
import {
  formatCost,
  formatDuration,
  formatTokenValue,
  qualityLabel,
} from "@/apps/cli/ui/formatters.js";
import { ansi, ANSI, type AnsiStyleOptions } from "@/apps/cli/ui/ansi.js";
import { detectCapabilities } from "@/shared/terminal/capabilities.js";
import { describeQualitySignal, visibleQualitySignals } from "@/apps/cli/ui/quality.js";
import { formatDiff } from "@/apps/cli/ui/result-view.js";
import { serializeJsonError, serializeJsonSuccess } from "@/apps/cli/presentation/json-contract.js";
import { normalizeRequigamiError, RequigamiError, RequestCancelledError } from "@/core/errors.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { formatErrorLine, formatUiError } from "@/shared/errors.js";
import { currentShellEnvironment } from "@/shell/detector.js";

export interface RepromptCliOptions {
  text?: string;
  profile?: string;
  level?: string;
  provider?: string;
  model?: string;
  copy?: boolean;
  clipboard?: boolean;
  file?: string;
  json?: boolean;
  diff?: boolean;
  explain?: boolean;
  stats?: boolean;
  fidelity?: string;
  stream?: boolean;
  timeout?: string;
  maxOutputTokens?: string;
  failOnQuality?: boolean;
  verbose?: boolean;
  force?: boolean;
  redactSecrets?: boolean;
  outputLanguage?: string;
  /** Set by `rp edit`: its screen is no place for the one-time tip. */
  skipAgentsTip?: boolean;
}

interface RepromptOutput {
  log(message: string): void;
  error(message: string): void;
}

const DEFAULT_TRANSLATOR = createTranslator("fr");

/**
 * A run stopped before anything is sent: the error a script reads under
 * --json, and the explanation a person reads otherwise.
 */
interface Refusal {
  error: RequigamiError;
  explanation: string[];
}

/**
 * The local secret policy, applied before any text leaves the machine: the text
 * to send, or the kinds of secret that stop it, each kind once.
 *
 * --redact-secrets sends the text redacted, --force sends it unchanged. Given
 * both, the secrets stay out.
 */
export function applySecretPolicy(
  input: string,
  options: RepromptCliOptions,
): { input: string } | { secrets: string[] } {
  const secrets = detectSecretKinds(input);
  if (secrets.length === 0) return { input };
  if (options.redactSecrets) return { input: redactSecrets(input) };
  return options.force ? { input } : { secrets };
}

function refuseSecrets(types: string[], t: Translator): Refusal {
  return {
    error: new RequigamiError("input.secret_detected", EXIT_CODES.SECRET_DETECTED, {
      params: { types },
    }),
    explanation: [
      t("reprompt.secretDetected"),
      ...types.map((type) => `  - ${type}`),
      t("reprompt.secretAdvice"),
    ],
  };
}

function reportRefusal(
  refusal: Refusal,
  options: RepromptCliOptions,
  output: RepromptOutput,
): number {
  if (options.json) {
    output.log(serializeJsonError(refusal.error));
  } else {
    for (const line of refusal.explanation) {
      output.error(line);
    }
  }
  return refusal.error.exitCode;
}

function reportFatalError(
  error: unknown,
  verbose: boolean,
  output: RepromptOutput,
  provider: string,
  t: Translator,
): number {
  output.error(formatErrorLine(formatUiError(error, provider, t), t));
  if (verbose && error instanceof RequigamiError && error.detail) {
    output.error(error.detail);
  }
  return error instanceof RequigamiError ? error.exitCode : EXIT_CODES.GENERAL_ERROR;
}

/** 128 and the number of SIGINT: what a shell reads of a command that Ctrl+C ended. */
const CTRL_C_EXIT_CODE = 130;

/**
 * Runs a request that Ctrl+C stops, then ends the process as Ctrl+C does.
 *
 * Left to end it at once, the request went unrecorded, when its provider may
 * charge for it. A second Ctrl+C waits for nothing.
 */
async function untilCtrlC<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const stop = (): void => {
    controller.abort();
  };
  process.once("SIGINT", stop);
  try {
    return await run(controller.signal);
  } finally {
    process.off("SIGINT", stop);
    // The signal again, not an exit code alone: a loop in a shell stops only
    // for a command that the signal ended.
    if (controller.signal.aborted) process.kill(process.pid, "SIGINT");
  }
}

export async function runReprompt(
  options: RepromptCliOptions,
  output: RepromptOutput = console,
  t: Translator = DEFAULT_TRANSLATOR,
): Promise<number> {
  // Named in the error messages: --provider when given, the configured one
  // otherwise, so the advice names a command that exists.
  let providerId = options.provider;
  try {
    const config = await loadConfig();
    providerId ??= config.defaultProvider;
    const rawInput = await resolveInput(options);
    reportUnreadInput(options, output, t);
    if (!rawInput) {
      return reportRefusal(
        {
          error: new RequigamiError("input.missing", EXIT_CODES.INVALID_INPUT),
          explanation: [t("reprompt.inputMissing")],
        },
        options,
        output,
      );
    }

    const policy = applySecretPolicy(rawInput, options);
    if ("secrets" in policy) {
      return reportRefusal(refuseSecrets(policy.secrets, t), options, output);
    }
    const request = createCliRepromptInput(policy.input, config, options, process.env);
    const { result, detectedProfile } = await untilCtrlC((signal) =>
      executeReprompt({
        ...request,
        fallbackLanguage: t("reprompt.interfaceLanguage"),
        signal,
      }),
    );

    if (detectedProfile && options.verbose) {
      output.error(t("reprompt.profileDetected", { profile: result.profile }));
    }

    const code = await outputResult(result, options, applyRunOptions(config, options), output, t);
    if (code === EXIT_CODES.SUCCESS && options.json !== true && options.skipAgentsTip !== true) {
      await maybeShowAgentsTip(config, output, t);
    }
    return code;
  } catch (error) {
    if (error instanceof RequestCancelledError) return CTRL_C_EXIT_CODE;
    if (options.json) {
      const normalized = normalizeRequigamiError(error);
      output.log(serializeJsonError(normalized));
      return normalized.exitCode;
    }
    return reportFatalError(error, options.verbose ?? false, output, providerId ?? "provider", t);
  }
}

/**
 * Once, after the update that brought `rp agents`: someone who rewrites in a
 * terminal is who Ctrl+G in Codex or Claude Code helps. Only for a person at a
 * terminal, only while an installed agent is not connected, then remembered.
 * A tip never fails a rewrite.
 *
 * Remembered in the settings file, and never where there is none yet: that file
 * is what says the setup is done, and it is not a tip's to say.
 */
async function maybeShowAgentsTip(
  config: Config,
  output: RepromptOutput,
  t: Translator,
): Promise<void> {
  if (config.cliAgentsTipShown === true || !process.stdout.isTTY || !process.stderr.isTTY) return;
  if (!existsSync(configPath())) return;
  try {
    const status = await readAgentsStatus(
      nodeAgentsPorts(process.env.PATH),
      currentShellEnvironment(),
    );
    if (enableCandidates(status).length === 0) return;
    output.error("");
    output.error(t("agents.tip"));
    await saveConfig({ ...(await loadUserConfig()), cliAgentsTipShown: true });
  } catch {
    // The rewrite already succeeded; the tip can wait for another run.
  }
}

/** The configuration as the options of this run change it. */
export function applyRunOptions(config: Config, options: RepromptCliOptions): Config {
  return {
    ...config,
    copyAfterGeneration: options.copy ?? config.copyAfterGeneration,
    showStats: options.stats ?? config.showStats,
    stream: options.stream ?? config.stream,
    fidelityMode: parseFidelity(options.fidelity) ?? config.fidelityMode,
    timeoutMs: parsePositiveInteger("timeout", options.timeout) ?? config.timeoutMs,
    maxOutputTokens:
      parsePositiveInteger("maxOutputTokens", options.maxOutputTokens) ?? config.maxOutputTokens,
    outputLanguage: options.outputLanguage ?? config.outputLanguage,
  };
}

/** Refuses the options no run can follow, before the interface takes the screen. */
export function checkRunOptions(options: RepromptCliOptions): void {
  const run = createCliRepromptInput("", DEFAULT_CONFIG, options, {});
  resolveProfile(run.profileId);
  resolveProviderRuntime(run);
}

export function createCliRepromptInput(
  input: string,
  config: Config,
  options: RepromptCliOptions,
  env: NodeJS.ProcessEnv,
): ExecuteRepromptInput {
  const run = applyRunOptions(config, options);
  const profileId = options.profile ?? config.defaultProfile;
  return {
    input,
    origin: "terminal",
    profileId,
    // `--level` wins; otherwise the chosen profile's own level applies, and the
    // configured default is the last word.
    level: resolveEffectiveLevel({
      requested: options.level === undefined ? undefined : parseLevel(options.level),
      profileId,
      configured: config.defaultLevel,
    }),
    providerId: options.provider ?? config.defaultProvider,
    requestedModel: resolveRequestedModel(config, options),
    defaultModel: config.defaultModel,
    env,
    config,
    stream: run.stream,
    fidelityMode: run.fidelityMode,
    timeoutMs: run.timeoutMs,
    maxOutputTokens: run.maxOutputTokens,
    outputLanguage: run.outputLanguage === "auto" ? undefined : run.outputLanguage,
  };
}

function resolveRequestedModel(config: Config, options: RepromptCliOptions): string {
  const asked = options.model?.trim();
  if (asked) return asked;
  if (options.provider && options.provider !== config.defaultProvider) {
    return getFallbackModelForProvider(options.provider) ?? config.defaultModel;
  }
  return config.defaultModel;
}

function parseFidelity(option: string | undefined): FidelityMode | undefined {
  if (option === undefined) return undefined;
  const mode = FIDELITY_MODES.find((known) => known === option);
  if (mode === undefined) {
    throw new RequigamiError("fidelity.invalid", EXIT_CODES.INVALID_INPUT, {
      params: { fidelity: option, allowed: [...FIDELITY_MODES] },
    });
  }
  return mode;
}

function parsePositiveInteger(
  optionName: "timeout" | "maxOutputTokens",
  option: string | undefined,
): number | undefined {
  if (option === undefined) return undefined;
  const value = Number(option);
  if (!Number.isInteger(value) || value <= 0) {
    throw new RequigamiError("runtime.option_invalid", EXIT_CODES.INVALID_INPUT, {
      params: { option: optionName, expected: "positive_integer" },
    });
  }
  return value;
}

async function resolveInput(options: RepromptCliOptions): Promise<string> {
  if (options.clipboard) {
    return await readClipboard();
  }
  if (options.file) {
    return await readFileContent(options.file);
  }
  const text = options.text?.trim();
  if (text) {
    return text;
  }
  if (!process.stdin.isTTY) {
    return await readStdin();
  }
  return "";
}

/** One source gives the request: names the others, in the order they win. */
function reportUnreadInput(
  options: RepromptCliOptions,
  output: RepromptOutput,
  t: Translator,
): void {
  const [read, ...unread] = [
    options.clipboard ? t("reprompt.source.clipboard") : "",
    options.file ? t("reprompt.source.file") : "",
    options.text?.trim() ? t("reprompt.source.argument") : "",
    holdsRedirectedInput() ? t("reprompt.source.stdin") : "",
  ].filter(Boolean);
  if (read !== undefined && unread.length > 0) {
    output.error(t("reprompt.unreadInput", { read, unread: unread.join(", ") }));
  }
}

/**
 * Whether the shell sent something to standard input. It is not read to find
 * out: a pipe may stay open for ever.
 */
function holdsRedirectedInput(): boolean {
  try {
    const stdin = fstatSync(process.stdin.fd);
    return stdin.isFIFO() || (stdin.isFile() && stdin.size > 0);
  } catch {
    return false;
  }
}

/**
 * Writes the prompt itself.
 *
 * The rewritten prompt, or its diff, always goes to stdout so the command
 * stays pipeable; only explanations are pushed to stderr. --explain applies to
 * both forms: it also carries the quality warnings, which nothing else prints
 * once it is set.
 */
function writePrimaryOutput(
  result: RepromptResult,
  options: RepromptCliOptions,
  output: RepromptOutput,
  t: Translator,
): void {
  if (options.json) {
    output.log(serializeJsonSuccess(result));
    return;
  }
  output.log(
    options.diff
      ? formatDiff(result.original, result.rewritten, styleFor(process.stdout))
      : result.rewritten,
  );
  if (options.explain) {
    output.error(formatExplain(result, styleFor(process.stderr), t));
  }
}

async function outputResult(
  result: RepromptResult,
  options: RepromptCliOptions,
  config: Config,
  output: RepromptOutput,
  t: Translator,
): Promise<number> {
  writePrimaryOutput(result, options, output, t);

  const showsDetailedQuality =
    !options.json && !options.explain && visibleQualitySignals(result.quality).length > 0;
  if (showsDetailedQuality) {
    output.error("");
    output.error(formatQuality(result, styleFor(process.stderr), t));
  }

  if (!options.json && config.showStats) {
    output.error("");
    output.error(
      formatStats(
        result,
        {
          ...styleFor(process.stderr),
          includeQuality: !showsDetailedQuality,
        },
        t,
      ),
    );
  }

  if (config.copyAfterGeneration) {
    try {
      await writeClipboard(result.rewritten);
    } catch (error) {
      // The result is out already: a JSON error after it would be a second document.
      return reportFatalError(error, options.verbose ?? false, output, result.provider, t);
    }
    output.error(t("reprompt.copied"));
  }

  if (options.failOnQuality && result.quality.status !== "good") {
    return EXIT_CODES.QUALITY_REVIEW;
  }
  return EXIT_CODES.SUCCESS;
}

export function formatStats(
  result: RepromptResult,
  options: AnsiStyleOptions & { includeQuality?: boolean } = {},
  t: Translator = DEFAULT_TRANSLATOR,
): string {
  const color = options.color ?? false;
  const metric = (label: string, value: string): string =>
    `${ansi(label, ANSI.dim, color)} ${value}`;
  const lines = [ansi(t("stats.title"), ANSI.boldAccent, color)];
  if (result.latencyMs !== undefined) {
    lines.push(metric(t("stats.duration"), formatDuration(result.latencyMs)));
  }
  lines.push(metric(t("stats.input"), formatTokenValue(result.usage?.inputTokens, t)));
  lines.push(
    metric(t("stats.visibleOutput"), formatTokenValue(result.usage?.visibleOutputTokens, t)),
  );
  lines.push(metric(t("stats.reasoning"), formatTokenValue(result.usage?.reasoningTokens, t)));
  lines.push(metric(t("stats.totalOutput"), formatTokenValue(result.usage?.outputTokens, t)));

  if (result.usage?.estimatedCost !== undefined) {
    lines.push(
      metric(
        t("stats.estimatedCost"),
        formatCost(result.usage.estimatedCost, result.usage.currency),
      ),
    );
  }

  lines.push(
    `${ansi(t("stats.provider"), ANSI.dim, color)} ${ansi(result.provider, ANSI.accent, color)} · ${ansi(t("stats.model"), ANSI.dim, color)} ${ansi(result.model, ANSI.accent, color)}`,
  );
  if (options.includeQuality ?? true) {
    const qualityColor = result.quality.status === "good" ? ANSI.success : ANSI.warning;
    lines.push(
      `${ansi(t("stats.quality"), ANSI.dim, color)} ${ansi(qualityLabel(result.quality.status, t), qualityColor, color)}`,
    );
  }
  return lines.join("\n");
}

export function formatQuality(
  result: RepromptResult,
  options: AnsiStyleOptions = {},
  t: Translator = DEFAULT_TRANSLATOR,
): string {
  const color = options.color ?? false;
  const separatorCharacter = options.unicode === false ? "-" : "─";
  const lines = [
    ansi(separatorCharacter.repeat(40), ANSI.dim, color),
    ansi(
      result.quality.status === "risky" ? t("quality.risky") : t("quality.review"),
      ANSI.boldWarning,
      color,
    ),
  ];
  for (const signal of visibleQualitySignals(result.quality)) {
    lines.push(`${ansi("!", ANSI.warning, color)} ${describeQualitySignal(signal, t)}`);
  }
  return lines.join("\n");
}

export function formatExplain(
  result: RepromptResult,
  options: AnsiStyleOptions = {},
  t: Translator = DEFAULT_TRANSLATOR,
): string {
  const color = options.color ?? false;
  const bullet = options.unicode === false ? ">" : "›";
  const lines = [t("common.label", { label: ansi(t("explain.changes"), ANSI.boldAccent, color) })];
  for (const change of result.changes) {
    lines.push(`${ansi(bullet, ANSI.accent, color)} ${change}`);
  }
  const signals = visibleQualitySignals(result.quality);
  if (signals.length > 0) {
    lines.push("");
    lines.push(t("common.label", { label: ansi(t("explain.warnings"), ANSI.warning, color) }));
    for (const signal of signals) {
      lines.push(`${ansi("!", ANSI.warning, color)} ${describeQualitySignal(signal, t)}`);
    }
  }
  return lines.join("\n");
}

/** Each output has its own: one may be the terminal while the other goes to a file. */
function styleFor(stream: NodeJS.WriteStream): Required<AnsiStyleOptions> {
  return detectCapabilities(process.env, stream.isTTY, process.platform);
}
