import type { ExecuteRepromptInput } from "@/application/reprompt.js";
import { applySecretPolicy, type RepromptCliOptions } from "@/apps/cli/commands/reprompt.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import type { Config } from "@/config/schema.js";
import type { Translator } from "@/i18n/translate.js";
import type { UiError } from "@/shared/errors.js";
import type { AppState } from "./app-state.js";

/**
 * What the editor sends, or why it sends nothing.
 *
 * It follows the secret policy of `rp "<text>"`, with the options that opened
 * it: `rp --redact-secrets` masks the secrets of what is typed there. Without
 * them a secret stops the send before anything leaves the machine, and the
 * error names what was found and how to go on.
 */
export function prepareInput(
  input: string,
  options: RepromptCliOptions,
  t: Translator,
): { input: string } | { refusal: UiError } {
  const policy = applySecretPolicy(input, options);
  if ("input" in policy) return policy;
  return {
    refusal: {
      title: t("tui.secret.title"),
      message: t("tui.secret.message", { kinds: policy.secrets.join(", ") }),
      nextAction: t("tui.secret.action"),
    },
  };
}

export function createUiRepromptInput(
  state: AppState,
  config: Config | null,
  env: NodeJS.ProcessEnv,
): ExecuteRepromptInput {
  return {
    input: state.input,
    origin: "terminal",
    profileId: state.profile,
    level: state.level,
    providerId: state.provider,
    requestedModel: state.model,
    defaultModel: state.model,
    env,
    config: config ?? undefined,
    stream: resolveUiStreamPreference(config),
    fidelityMode: config?.fidelityMode,
    timeoutMs: config?.timeoutMs,
    maxOutputTokens: config?.maxOutputTokens,
    outputLanguage:
      config?.outputLanguage && config.outputLanguage !== "auto"
        ? config.outputLanguage
        : undefined,
  };
}

export function resolveUiStreamPreference(config: Config | null): boolean {
  return config?.stream ?? DEFAULT_CONFIG.stream;
}
