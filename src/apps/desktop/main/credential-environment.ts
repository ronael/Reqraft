import { hydrateCredentials, isPlaceholderCredential } from "@/auth/credentials.js";
import type { Config } from "@/config/schema.js";
import { getProviderEnvName, listCredentialProviders } from "@/providers/catalog.js";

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

/** Build the credential environment owned by the Desktop process. */
export async function createDesktopCredentialEnvironment(
  source: NodeJS.ProcessEnv,
  config: Pick<Config, "desktopKeychainProviders">,
  hydrate: (env: NodeJS.ProcessEnv) => Promise<void> = hydrateDesktopCredentials,
): Promise<NodeJS.ProcessEnv> {
  const desktopEnv = { ...source };
  for (const provider of config.desktopKeychainProviders ?? []) {
    Reflect.deleteProperty(desktopEnv, getProviderEnvName(provider));
  }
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
  await hydrate(desktopEnv);
  return desktopEnv;
}
