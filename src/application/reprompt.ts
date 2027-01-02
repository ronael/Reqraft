import type { Config } from "@/config/schema.js";
import { hydrateCredentials, isCredentialStored, type StoredKeyCheck } from "@/auth/credentials.js";
import { rewrite, type EngineOptions } from "@/core/engine.js";
import { RequigamiError, RequestCancelledError } from "@/core/errors.js";
import { prepareRewriteOptions } from "@/core/rewrite-options.js";
import type { FidelityMode, ProviderAdapter, RepromptLevel, RepromptResult } from "@/core/types.js";
import { resolveProfile } from "@/profiles/registry.js";
import {
  getProviderDefinition,
  isCredentialProvider,
  type BuiltinProvider,
} from "@/providers/catalog.js";
import {
  resolveProviderRuntime,
  type ProviderRuntime,
  type ProviderRuntimeInput,
} from "@/providers/runtime.js";
import { PRICE_CURRENCY } from "@/models/pricing.js";
import { recordUsage } from "@/usage/log.js";
import { meterRequest, outcomeOf, type RequestMeter } from "@/usage/meter.js";
import {
  localTimestamp,
  type UsageOrigin,
  type UsageOutcome,
  type UsageRecord,
} from "@/usage/record.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

interface ExecuteRepromptDependencies {
  hydrateCredentials(env: NodeJS.ProcessEnv): Promise<void>;
  isCredentialStored: StoredKeyCheck;
  resolveProviderRuntime(input: ProviderRuntimeInput): ProviderRuntime;
  rewrite(options: EngineOptions): Promise<RepromptResult>;
  /** Keeps what the request used. It must not fail the rewrite. */
  recordUsage(record: UsageRecord): Promise<void>;
}

export interface ExecuteRepromptInput {
  input: string;
  /** The application asking, for the usage log. */
  origin: UsageOrigin;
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
  recordUsage,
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
    throw new RequigamiError("provider.endpoint_invalid", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { provider: providerId },
    });
  }
  if (health.code !== "missing_configuration") return;
  if (isCredentialProvider(providerId) && (await isStored(providerId)) === true) {
    throw new RequigamiError("credential.storage_locked", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { provider: providerId },
    });
  }
  throw new RequigamiError(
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
  // Stopped while the keys were read: nothing was sent, and nothing will be.
  if (input.signal?.aborted) throw new RequestCancelledError();

  const meter = meterRequest(provider, { providerId, model });
  let outcome: UsageOutcome = "done";
  try {
    const result = await dependencies.rewrite(
      prepareRewriteOptions({
        input: input.input,
        profile,
        level: input.level,
        provider: meter.provider,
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
    return { result: withCost(result, meter.costUsd()), detectedProfile: detected };
  } catch (error) {
    outcome = outcomeOf(meter.sent());
    throw error;
  } finally {
    const record = usageRecord({ input, providerId, model, meter, outcome });
    if (record !== undefined) await dependencies.recordUsage(record);
  }
}

function withCost(result: RepromptResult, costUsd: number | undefined): RepromptResult {
  if (costUsd === undefined) return result;
  return {
    ...result,
    usage: { ...result.usage, estimatedCost: costUsd, currency: PRICE_CURRENCY },
  };
}

interface FinishedRequest {
  input: ExecuteRepromptInput;
  providerId: BuiltinProvider;
  model: string;
  meter: RequestMeter;
  outcome: UsageOutcome;
}

/**
 * What the log keeps of a request: nothing when none was sent, or for the test
 * provider, which nobody pays.
 */
function usageRecord(finished: FinishedRequest): UsageRecord | undefined {
  const { input, providerId, model, meter, outcome } = finished;
  const sent = meter.sent();
  if (sent === undefined || getProviderDefinition(providerId).isTest) return undefined;

  return {
    at: localTimestamp(sent.at),
    origin: input.origin,
    provider: providerId,
    model,
    profile: input.profileId,
    level: input.level,
    outcome,
    durationMs: sent.durationMs,
    inputTokens: sent.usage?.inputTokens,
    cachedInputTokens: sent.usage?.cachedInputTokens,
    cacheWriteTokens: sent.usage?.cacheWriteTokens,
    outputTokens: sent.usage?.outputTokens,
    costUsd: meter.costUsd(),
  };
}
