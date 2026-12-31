import type { Config } from "@/config/schema.js";
import { commandName } from "@/i18n/command-name.js";
import type { Translator } from "@/i18n/translate.js";
import { findOtherOwnerOfModel, getFallbackModelForProvider } from "@/models/presets.js";
import { getProviderDefinition } from "@/providers/catalog.js";

/** Says that the configured model belongs to another provider, which answers HTTP 404. */
export function describeModelMismatch(config: Config, t: Translator): string | undefined {
  const { defaultProvider: provider, defaultModel: model } = config;
  const owner = findOtherOwnerOfModel(provider, model);
  if (owner === undefined) return undefined;
  const set = `${commandName()} config set`;
  return t("config.modelMismatch", {
    model,
    owner: getProviderDefinition(owner).label,
    provider: getProviderDefinition(provider).label,
    providerCommand: `${set} defaultProvider ${owner}`,
    modelCommand: `${set} defaultModel ${getFallbackModelForProvider(provider) ?? model}`,
  });
}
