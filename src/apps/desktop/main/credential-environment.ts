import { hydrateCredentials, isPlaceholderCredential } from "@/auth/credentials.js";
import type { Config } from "@/config/schema.js";
import {
  getProviderEnvName,
  listCredentialProviders,
  type CredentialProvider,
} from "@/providers/catalog.js";

/**
 * The desktop's credential hydration.
 *
 * A keychain that does not answer in time leaves that provider not
 * configured, where the CLI stops with an error: the desktop has to finish
 * starting, and its windows then say which key is missing.
 */
export function hydrateDesktopCredentials(env: NodeJS.ProcessEnv): Promise<void> {
  return hydrateCredentials(env, { onKeychainTimeout: "not-configured" });
}

/**
 * The keys given by the environment the app was launched with.
 *
 * The whole app reads its keys from `env`, and secure storage fills that same
 * object. This tells the two apart: the settings say where a key comes from,
 * and a variable that a stored key replaced comes back once that key is gone.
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
      await hydrate(env);
      for (const provider of providers) {
        if (env[getProviderEnvName(provider)]) replaced.add(provider);
        else restore(provider);
      }
    },
    restore,
  };
}

/** Build the credential environment owned by the Desktop process. */
export async function createDesktopCredentialEnvironment(
  source: NodeJS.ProcessEnv,
  config: Pick<Config, "desktopKeychainProviders">,
  hydrate: (env: NodeJS.ProcessEnv) => Promise<void> = hydrateDesktopCredentials,
): Promise<LaunchKeys> {
  const desktopEnv = { ...source };
  for (const { id: provider } of listCredentialProviders()) {
    const envName = getProviderEnvName(provider);
    // A placeholder such as `your-api-key` is not a key. The CLI refuses to
    // run with one; the desktop reads it as absent, so the provider shows as
    // not configured instead of the whole application failing to start. Every
    // later hydration starts from this environment, so none meets it again.
    const value = desktopEnv[envName];
    if (value !== undefined && isPlaceholderCredential(value)) {
      Reflect.deleteProperty(desktopEnv, envName);
    }
  }
  const launchKeys = trackLaunchKeys(desktopEnv);
  await launchKeys.replaceWithStored(config.desktopKeychainProviders ?? [], hydrate);
  return launchKeys;
}
