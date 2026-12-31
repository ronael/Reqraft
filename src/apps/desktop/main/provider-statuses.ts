import type { StoredKeyCheck } from "@/auth/credentials.js";
import type { LaunchKeys } from "@/auth/launch-keys.js";
import type { Config } from "@/config/schema.js";
import { getPresetModels } from "@/models/presets.js";
import {
  getProviderDefinition,
  getProviderEnvName,
  listCredentialProviders,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "@/providers/catalog.js";
import type { ProviderModelOption, ProviderStatus } from "@/apps/desktop/shared/ipc-contract.js";
import { readKeySource } from "./credential-environment.js";

export interface ProviderStatusSources {
  readonly launchKeys: LaunchKeys;
  readonly isStored: StoredKeyCheck;
  readonly load: () => Promise<Config>;
  /** Whether a key entered in the app can be kept by the system. */
  readonly secureCredentialStorage: boolean;
}

/**
 * The providers, as the settings and the first launch show them.
 *
 * Where each key comes from is asked again every time, so a key that
 * `rp auth` saved or removed since the app started shows as such. No key is
 * read for that, and none leaves the main process.
 */
export async function listProviderStatuses(
  sources: ProviderStatusSources,
): Promise<ProviderStatus[]> {
  const statuses: ProviderStatus[] = await Promise.all(
    listCredentialProviders().map(async ({ id }) => {
      const source = await readKeySource(sources.launchKeys, id, sources.isStored);
      return {
        id,
        label: getProviderDefinition(id).label,
        configured: source !== "not_configured",
        source,
        models: modelsForProvider(id),
        requiresApiKey: true,
        supportsSecureAuth: sources.secureCredentialStorage,
        envName: getProviderEnvName(id),
      };
    }),
  );

  const { providers = {} } = await sources.load();
  const hasCustom = Object.keys(providers).length > 0;
  statuses.push({
    id: OPENAI_COMPATIBLE_PROVIDER_ID,
    label: getProviderDefinition(OPENAI_COMPATIBLE_PROVIDER_ID).label,
    configured: hasCustom,
    source: hasCustom ? "config" : "not_configured",
    // A custom endpoint publishes no catalogue: its model is typed in.
    models: [],
    requiresApiKey: false,
    supportsSecureAuth: false,
  });
  return statuses;
}

/** The preset catalogue for one provider, in the shape the renderer reads. */
export function modelsForProvider(providerId: string): ProviderModelOption[] {
  return getPresetModels()
    .filter((preset) => preset.provider === providerId)
    .map((preset) => ({
      id: preset.id,
      name: preset.name,
      description: preset.description,
      recommended: preset.recommended === true,
    }));
}
