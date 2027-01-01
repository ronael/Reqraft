import { RequigamiError, type RequigamiErrorCode } from "@/core/errors.js";
import {
  getProviderEnvName,
  isCredentialProvider,
  type CredentialProvider,
} from "@/providers/catalog.js";

/**
 * The keys given by the environment Requigami was launched with.
 *
 * A key is always read from `env`, and secure storage fills that same object.
 * This tells the two apart: the settings say where a key comes from, and a
 * variable that a stored key replaced comes back once that key is gone.
 */
export interface LaunchKeys {
  readonly env: NodeJS.ProcessEnv;
  /** Whether the provider's key in `env` is the one its launch variable gave. */
  readonly inUse: (provider: CredentialProvider) => boolean;
  /**
   * Hydrates `env`, the stored keys of `providers` taking the place of their
   * launch variables. One with nothing stored, or nothing readable, keeps its
   * variable: a key that exists is never hidden by one that does not.
   */
  readonly replaceWithStored: (
    providers: readonly CredentialProvider[],
    hydrate: (env: NodeJS.ProcessEnv) => Promise<void>,
  ) => Promise<void>;
  /** Forgets a provider's stored key, for its launch variable if it has one. */
  readonly restore: (provider: CredentialProvider) => void;
}

/** Tracks the keys `env` holds now as the ones the launch gave. */
export function trackLaunchKeys(env: NodeJS.ProcessEnv): LaunchKeys {
  const launch = { ...env };
  // Remembered rather than compared: a stored key can equal the variable.
  const replaced = new Set<CredentialProvider>();
  const restore = (provider: CredentialProvider): void => {
    const envName = getProviderEnvName(provider);
    replaced.delete(provider);
    if (launch[envName]) env[envName] = launch[envName];
    else Reflect.deleteProperty(env, envName);
  };
  return {
    env,
    inUse: (provider) => Boolean(launch[getProviderEnvName(provider)]) && !replaced.has(provider),
    async replaceWithStored(providers, hydrate) {
      for (const provider of providers) {
        Reflect.deleteProperty(env, getProviderEnvName(provider));
      }
      try {
        await hydrate(env);
      } finally {
        // Even when nothing could be read: the variables were taken away.
        for (const provider of providers) {
          if (env[getProviderEnvName(provider)]) replaced.add(provider);
          else restore(provider);
        }
      }
    },
    restore,
  };
}

/** The refusals another key can lift: this one is wrong, or may not do that. */
const REFUSALS_OF_A_KEY: ReadonlySet<RequigamiErrorCode> = new Set([
  "provider.authentication_failed",
  "provider.access_denied",
]);

/**
 * Sends a request, and sends it again when the provider refused a key that is
 * no longer the stored one: a running app keeps the keys it started with, and
 * `rp auth login` may have replaced that one since.
 */
export async function withLatestKey<T>(
  launchKeys: LaunchKeys,
  hydrate: (env: NodeJS.ProcessEnv) => Promise<void>,
  provider: string,
  send: () => Promise<T>,
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    const isKeyRefused = error instanceof RequigamiError && REFUSALS_OF_A_KEY.has(error.errorCode);
    // A storage that cannot be read leaves the refusal as the thing to say.
    const hasNewKey =
      isKeyRefused && (await takeStoredKey(launchKeys, hydrate, provider).catch(() => false));
    if (!hasNewKey) throw error;
    return await send();
  }
}

/** Uses the key secure storage has now, and says whether that changes anything. */
async function takeStoredKey(
  { env, inUse }: LaunchKeys,
  hydrate: (env: NodeJS.ProcessEnv) => Promise<void>,
  provider: string,
): Promise<boolean> {
  if (!isCredentialProvider(provider) || inUse(provider)) return false;
  const envName = getProviderEnvName(provider);
  const stored = { ...env };
  Reflect.deleteProperty(stored, envName);
  await hydrate(stored);
  const key = stored[envName];
  if (!key || key === env[envName]) return false;
  env[envName] = key;
  return true;
}
