import { executeReprompt } from "@/application/reprompt.js";
import {
  hydrateCredentials,
  isPlaceholderCredential,
  type StoredKeyCheck,
} from "@/auth/credentials.js";
import { trackLaunchKeys, withLatestKey, type LaunchKeys } from "@/auth/launch-keys.js";
import type { ProviderCredentialSource } from "@/apps/desktop/shared/ipc-contract.js";
import type { Config } from "@/config/schema.js";
import {
  getProviderEnvName,
  listCredentialProviders,
  type CredentialProvider,
} from "@/providers/catalog.js";

/**
 * The desktop's credential hydration.
 *
 * A keychain that does not answer in time leaves that provider without its
 * key, where the CLI stops with an error: the desktop has to finish starting,
 * and its windows then say which key is locked.
 */
export function hydrateDesktopCredentials(env: NodeJS.ProcessEnv): Promise<void> {
  return hydrateCredentials(env, { onKeychainTimeout: "not-configured" });
}

/**
 * Where the key the app uses for a provider comes from.
 *
 * Secure storage is asked every time. `env` keeps a stored key until the app
 * quits, even one that `rp auth logout` removed since.
 */
export async function readKeySource(
  launchKeys: Pick<LaunchKeys, "env" | "inUse">,
  provider: CredentialProvider,
  isStored: StoredKeyCheck,
): Promise<ProviderCredentialSource> {
  if (launchKeys.inUse(provider)) return "environment";
  const stored = await isStored(provider);
  if (stored === true) return "keychain";
  if (!launchKeys.env[getProviderEnvName(provider)]) return "not_configured";
  // A storage that did not answer is no proof that the key is gone.
  return stored === false ? "memory" : "keychain";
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

/**
 * Runs rewrites with the keys of the running app.
 *
 * Each hydrates them again, the desktop's way: a keychain that does not answer
 * does not fail a run that may not even use that key. A key replaced since by
 * `rp auth login` is taken over once the provider refuses the one in use.
 */
export function withDesktopKeys(
  launchKeys: LaunchKeys,
  storage: {
    readonly hydrate: (env: NodeJS.ProcessEnv) => Promise<void>;
    readonly isStored: StoredKeyCheck;
  },
  execute: typeof executeReprompt = executeReprompt,
): (input: Parameters<typeof executeReprompt>[0]) => ReturnType<typeof executeReprompt> {
  return (input) =>
    withLatestKey(launchKeys, storage.hydrate, input.providerId, () =>
      execute(input, {
        hydrateCredentials: storage.hydrate,
        isCredentialStored: storage.isStored,
      }),
    );
}
