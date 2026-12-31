import type { Config } from "@/config/schema.js";
import { hydrateCredentials, isCredentialStored, type StoredKeyCheck } from "@/auth/credentials.js";
import { rewrite, type EngineOptions } from "@/core/engine.js";
import { ReqraftError } from "@/core/errors.js";
import { prepareRewriteOptions } from "@/core/rewrite-options.js";
import type { FidelityMode, ProviderAdapter, RepromptLevel, RepromptResult } from "@/core/types.js";
import { resolveProfile } from "@/profiles/registry.js";
import { isCredentialProvider, type BuiltinProvider } from "@/providers/catalog.js";
import {
  resolveProviderRuntime,
  type ProviderRuntime,
  type ProviderRuntimeInput,
} from "@/providers/runtime.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

interface ExecuteRepromptDependencies {
  hydrateCredentials(env: NodeJS.ProcessEnv): Promise<void>;
  isCredentialStored: StoredKeyCheck;
  resolveProviderRuntime(input: ProviderRuntimeInput): ProviderRuntime;
  rewrite(options: EngineOptions): Promise<RepromptResult>;
}

export interface ExecuteRepromptInput {
  input: string;
  profileId: string;
  level: RepromptLevel;
  providerId: string;
  requestedModel?: string;
  defaultModel: string;
  env: NodeJS.ProcessEnv;
  config?: Config;
  stream?: boolean;
  fidelityMode?: FidelityMode;
  timeoutMs?: number;
  maxOutputTokens?: number;
  outputLanguage?: string;
  /** The language of the interface (`EngineOptions.fallbackLanguage`). */
  fallbackLanguage?: string;
  /** Cancellation owned by the caller, for interactive interrupts. */
  signal?: AbortSignal;
  /** Receives text as it arrives when streaming is enabled. */
  onDelta?: (chunk: string) => void;
}

export interface ExecuteRepromptResult {
  result: RepromptResult;
  detectedProfile: boolean;
}

const DEFAULT_DEPENDENCIES: ExecuteRepromptDependencies = {
  hydrateCredentials,
  isCredentialStored,
  resolveProviderRuntime,
  rewrite,
};

/**
 * Stops a request the provider can only refuse, before the text leaves the machine.
 *
 * It was sent with an empty key, and the person read that their key had been
 * refused when they had given none.
 *
 * A key can also be missing because its storage kept it: a locked keychain, or
 * a prompt that was refused. Entering it again would change nothing.
 *
 * Only an endpoint's address can be there and unusable, and the network would
 * have been blamed for it.
 */
export async function requireConfiguration(
  providerId: BuiltinProvider,
  provider: ProviderAdapter,
  isStored: StoredKeyCheck = isCredentialStored,
): Promise<void> {
  const health = await provider.validateConfiguration();
  if (health.code === "invalid_configuration") {
    throw new ReqraftError("provider.endpoint_invalid", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { provider: providerId },
    });
  }
  if (health.code !== "missing_configuration") return;
  if (isCredentialProvider(providerId) && (await isStored(providerId)) === true) {
    throw new ReqraftError("credential.storage_locked", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { provider: providerId },
    });
  }
  throw new ReqraftError(
    "provider.missing_configuration",
    isCredentialProvider(providerId) ? EXIT_CODES.AUTHENTICATION : EXIT_CODES.INVALID_CONFIGURATION,
    { params: { provider: providerId, missing: health.missingConfiguration?.join(", ") ?? "" } },
  );
}

/**
 * One rewrite, from the stored keys to the result.
 *
 * A surface overrides only the steps it handles its own way — the desktop,
 * for one, does not stop at a keychain that does not answer for a provider this
 * request may not use — and keeps the others.
 */
export async function executeReprompt(
  input: ExecuteRepromptInput,
  overrides: Partial<ExecuteRepromptDependencies> = {},
): Promise<ExecuteRepromptResult> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...overrides };
  await dependencies.hydrateCredentials(input.env);

  const { profile, detected } = resolveProfile(input.profileId);
  const { providerId, provider, model, reasoningEffort } = dependencies.resolveProviderRuntime({
    providerId: input.providerId,
    requestedModel: input.requestedModel,
    defaultModel: input.defaultModel,
    env: input.env,
    config: input.config,
  });
  await requireConfiguration(providerId, provider, dependencies.isCredentialStored);

  const result = await dependencies.rewrite(
    prepareRewriteOptions({
      input: input.input,
      profile,
      level: input.level,
      provider,
      model,
      stream: input.stream,
      reasoningEffort,
      fidelityMode: input.fidelityMode,
      timeoutMs: input.timeoutMs,
      maxOutputTokens: input.maxOutputTokens,
      outputLanguage: input.outputLanguage,
      fallbackLanguage: input.fallbackLanguage,
      signal: input.signal,
      onDelta: input.onDelta,
    }),
  );

  return { result, detectedProfile: detected };
}
