import { withoutSecrets } from "@/config/display.js";
import { loadConfig, loadUserConfig, saveConfig, configPath } from "@/config/loader.js";
import {
  configKeys,
  invalidConfigValue,
  parseConfigValue,
  UNSET_CONFIG_VALUE,
  type Config,
  type ConfigKey,
} from "@/config/schema.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import {
  findOtherOwnerOfModel,
  findPreset,
  getFallbackModelForProvider,
} from "@/models/presets.js";
import { AUTO_PROFILE_ID } from "@/profiles/profile-ids.js";
import { getProfile, listProfiles } from "@/profiles/registry.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@/providers/catalog.js";
import { formatErrorLine, formatUiError } from "@/shared/errors.js";
import { describeModelMismatch } from "./model-mismatch.js";

interface ConfigOutput {
  log(message: string): void;
  error(message: string): void;
}

const DEFAULT_TRANSLATOR = createTranslator("fr");

export async function runConfig(
  action?: string,
  key?: string,
  value?: string,
  output: ConfigOutput = console,
  t: Translator = DEFAULT_TRANSLATOR,
): Promise<number> {
  try {
    switch (action) {
      case undefined:
      case "get":
        return await showConfig(key, output, t);
      case "set":
        if (!key || value === undefined) {
          output.error(t("config.setUsage"));
          return EXIT_CODES.INVALID_INPUT;
        }
        return await setConfig(key, value, output, t);
      case "path":
        output.log(configPath());
        return EXIT_CODES.SUCCESS;
      default:
        output.error(t("config.unknownAction", { action }));
        return EXIT_CODES.INVALID_INPUT;
    }
  } catch (error) {
    output.error(formatErrorLine(formatUiError(error, "config", t), t));
    return EXIT_CODES.INVALID_CONFIGURATION;
  }
}

async function showConfig(
  key: string | undefined,
  output: ConfigOutput,
  t: Translator,
): Promise<number> {
  const config = await loadConfig();
  if (key) {
    if (!isConfigKey(key)) {
      output.error(t("config.unknownKey", { key }));
      return EXIT_CODES.INVALID_CONFIGURATION;
    }
    output.log(String(config[key] ?? UNSET_CONFIG_VALUE));
  } else {
    output.log(JSON.stringify(withoutSecrets(config), null, 2));
  }
  return EXIT_CODES.SUCCESS;
}

async function setConfig(
  key: string,
  value: string,
  output: ConfigOutput,
  t: Translator,
): Promise<number> {
  if (!isConfigKey(key)) {
    output.error(t("config.unknownKey", { key }));
    return EXIT_CODES.INVALID_CONFIGURATION;
  }
  const parsedValue = parseConfigValue(key, value);
  if (key === "defaultProfile") requireKnownProfile(value);
  // La configuration utilisateur, pas l'effective : partir de l'effective
  // recopierait dans le fichier personnel ce que le projet impose, et ces
  // valeurs survivraient au projet.
  const updated = await loadUserConfig({ [key]: parsedValue });
  const before: ModelBefore = {
    // Nothing when the file is refused, which the value just set repairs.
    provider: await loadUserConfig().then(
      (config) => config.defaultProvider,
      () => undefined,
    ),
    model: updated.defaultModel,
  };
  if (key === "defaultProvider") {
    updated.defaultModel = modelAfterProviderChange(before, updated.defaultProvider);
  }
  await saveConfig(updated);
  output.log(`${key} = ${value}`);
  const note = describeModel(key, before, updated, t);
  if (note !== undefined) output.log(note);
  return EXIT_CODES.SUCCESS;
}

/** The provider and its model as they were before `defaultProvider` was set. */
interface ModelBefore {
  provider: Config["defaultProvider"] | undefined;
  model: string;
}

/** A profile nobody has would fail every request, far from where it was set. */
function requireKnownProfile(id: string): void {
  if (id === AUTO_PROFILE_ID || getProfile(id) !== undefined) return;
  const known = [AUTO_PROFILE_ID, ...listProfiles().map((profile) => profile.id)];
  throw invalidConfigValue("defaultProfile", known.join(" | "));
}

/**
 * The model that goes with a provider just set.
 *
 * The one of the previous provider would be refused by the new one at every
 * request. A model that may be the new provider's own is kept: one of its
 * presets, or any name when the provider did not change.
 */
function modelAfterProviderChange(
  { provider: previous, model }: ModelBefore,
  provider: Config["defaultProvider"],
): string {
  const sameProvider =
    provider === previous && findOtherOwnerOfModel(provider, model) === undefined;
  if (sameProvider || findPreset(provider, model)) return model;
  return getFallbackModelForProvider(provider) ?? model;
}

/** What to say about the model after `defaultProvider` or `defaultModel` was set. */
function describeModel(
  key: ConfigKey,
  before: ModelBefore,
  after: Config,
  t: Translator,
): string | undefined {
  if (key !== "defaultProvider") {
    return key === "defaultModel" ? describeModelMismatch(after, t) : undefined;
  }
  const model = after.defaultModel;
  if (model !== before.model) return t("config.modelFollows", { model });
  const changed = after.defaultProvider !== before.provider;
  // Only the person knows what their endpoint serves.
  return changed && after.defaultProvider === OPENAI_COMPATIBLE_PROVIDER_ID
    ? t("config.modelKept", { model })
    : undefined;
}

function isConfigKey(key: string): key is ConfigKey {
  return configKeys().includes(key as ConfigKey);
}
