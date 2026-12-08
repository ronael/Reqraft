import type { Config } from "@/config/schema.js";
import { hydrateCredentials } from "@/auth/credentials.js";
import { rewrite, type EngineOptions } from "@/core/engine.js";
import { prepareRewriteOptions } from "@/core/rewrite-options.js";
import type { FidelityMode, RepromptLevel, RepromptResult } from "@/core/types.js";
import { resolveProfile } from "@/profiles/registry.js";
import {
  resolveProviderRuntime,
  type ProviderRuntime,
  type ProviderRuntimeInput,
} from "@/providers/runtime.js";

interface ExecuteRepromptDependencies {
  hydrateCredentials(env: NodeJS.ProcessEnv): Promise<void>;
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
  resolveProviderRuntime,
  rewrite,
};

/**
 * One rewrite, from the stored keys to the result.
 *
 * A surface overrides only the steps it handles its own way — the desktop,
 * for one, reads a keychain that does not answer as no stored key — and keeps
 * the others.
 */
export async function executeReprompt(
  input: ExecuteRepromptInput,
  overrides: Partial<ExecuteRepromptDependencies> = {},
): Promise<ExecuteRepromptResult> {
  const dependencies = { ...DEFAULT_DEPENDENCIES, ...overrides };
  await dependencies.hydrateCredentials(input.env);

  const { profile, detected } = resolveProfile(input.profileId);
  const { provider, model, reasoningEffort } = dependencies.resolveProviderRuntime({
    providerId: input.providerId,
    requestedModel: input.requestedModel,
    defaultModel: input.defaultModel,
    env: input.env,
    config: input.config,
  });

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
