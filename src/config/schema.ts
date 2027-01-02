import { z } from "zod";
import { DEFAULT_REPROMPT_LEVEL, RepromptLevelSchema, type RepromptLevel } from "@/core/levels.js";
import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import { DEFAULT_FIDELITY_MODE, FIDELITY_MODES } from "@/core/types.js";
import { DEFAULT_MODEL_ID } from "@/models/presets.js";
import { AUTO_PROFILE_ID } from "@/profiles/profile-ids.js";
import {
  BUILTIN_PROVIDER_IDS,
  CREDENTIAL_PROVIDER_IDS,
  DEFAULT_PROVIDER_ID,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "@/providers/catalog.js";
import { UI_LOCALES } from "@/i18n/locale.js";
import { RequigamiError } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

export const DEFAULT_PROFILE_ID = AUTO_PROFILE_ID;

const BooleanConfigSchema = z.preprocess((value) => {
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}, z.boolean());

/**
 * Any integer, whatever its size.
 *
 * Zod 4's `.int()` also refuses integers beyond `Number.MAX_SAFE_INTEGER`,
 * which zod 3 accepted. `--timeout`, `--max-output-tokens` and the desktop
 * fields accept any `Number.isInteger` value, and a configuration file that
 * loaded before the upgrade must still load.
 */
const IntegerSchema = z.number().refine((value) => Number.isInteger(value));

export const OpenAICompatibleProviderConfigSchema = z
  .object({
    type: z.literal(OPENAI_COMPATIBLE_PROVIDER_ID),
    name: z.string().optional(),
    baseUrl: z.string().min(1),
    apiKeyEnv: z.string().min(1).optional(),
    customHeaders: z.record(z.string(), z.string()).optional(),
  })
  .strict();

/**
 * Desktop global shortcuts, as the configuration file records them.
 *
 * Named on its own so the desktop IPC contract can reuse the exact same shape
 * — in its strict flavour — rather than restating the intents. A second copy
 * would be one more place to forget when another one appears.
 */
export const DesktopShortcutsConfigSchema = z.object({
  capture: z.string().trim().min(1).optional(),
  input: z.string().trim().min(1).optional(),
  popover: z.string().trim().min(1).optional(),
  /** Capture, reformulate and replace in one go, without confirming with ⏎. */
  replace: z.string().trim().min(1).optional(),
  /** Capture, then ask for the profile and the level before reformulating. */
  choose: z.string().trim().min(1).optional(),
});

export const ConfigSchema = z
  .object({
    defaultProvider: z.enum(BUILTIN_PROVIDER_IDS).default(DEFAULT_PROVIDER_ID),
    defaultModel: z.string().default(DEFAULT_MODEL_ID),
    defaultProfile: z.string().default(DEFAULT_PROFILE_ID),
    defaultLevel: RepromptLevelSchema.default(DEFAULT_REPROMPT_LEVEL),
    copyAfterGeneration: z.boolean().default(false),
    stream: z.boolean().default(true),
    timeoutMs: IntegerSchema.positive().default(REPROMPT_POLICY.runtime.defaultTimeoutMs),
    maxOutputTokens: IntegerSchema.positive().optional(),
    showStats: BooleanConfigSchema.default(false),
    /**
     * Whether Requigami keeps, on this computer, what each request used and cost
     * (`usage/log.ts`). Never what it said.
     */
    usageLog: BooleanConfigSchema.default(true),
    fidelityMode: z.enum(FIDELITY_MODES).default(DEFAULT_FIDELITY_MODE),
    telemetry: z.boolean().default(false),
    uiLocale: z.enum(["auto", ...UI_LOCALES]).default("auto"),
    outputLanguage: z.string().trim().min(1).default("auto"),
    providers: z.record(z.string(), OpenAICompatibleProviderConfigSchema).optional(),
    /**
     * Desktop global shortcuts, when the user set them.
     *
     * Optional and absent by default: without it the application walks its own
     * candidate list, and writing the resolved value into the file would turn
     * a fallback into a decision the user never made.
     */
    desktopShortcuts: DesktopShortcutsConfigSchema.optional(),
    /**
     * Whether the capsule and the popover stay on screen when they lose the
     * focus. Absent means yes: clicking elsewhere to read or copy something no
     * longer throws the window away. `false` restores the transient behaviour.
     */
    desktopKeepOpenOnBlur: z.boolean().optional(),
    /** Version du parcours de bienvenue déjà terminé dans l'application Desktop. */
    desktopWelcomeTourVersion: IntegerSchema.nonnegative().optional(),
    /** Annonces de nouveautés déjà vues dans l'application Desktop. */
    desktopAnnouncementsSeen: z.array(z.string()).optional(),
    /** Ctrl+G dans un agent montre le brouillon dans la capsule quand l'app est ouverte. */
    desktopReviewAgentDrafts: z.boolean().optional(),
    /** L'astuce « rp agents » du CLI a déjà été montrée. */
    cliAgentsTipShown: z.boolean().optional(),
    /** Dernière version Desktop déjà annoncée par une notification native. */
    desktopNotifiedUpdateVersion: z.string().optional(),
    /** Fournisseurs pour lesquels le Desktop préfère explicitement le trousseau. */
    desktopKeychainProviders: z.array(z.enum(CREDENTIAL_PROVIDER_IDS)).optional(),
  })
  .loose();

type ConfigShape = typeof ConfigSchema.shape;
type WithoutDefault<Field> = Field extends z.ZodDefault<infer Inner> ? Inner : Field;

/**
 * Every field of `ConfigSchema`, without its default.
 *
 * The base of the schemas that read part of a configuration: a project file, a
 * desktop settings patch. Zod 4 applies a default even under `.optional()`, so
 * `ConfigSchema.pick(…).partial()` would fill every key the input leaves out
 * with its default — a patch naming one field would reset all the others.
 */
export const ConfigFieldsSchema = z.object(
  Object.fromEntries(
    Object.entries(ConfigSchema.shape).map(([key, field]) => [
      key,
      field instanceof z.ZodDefault ? field.unwrap() : field,
    ]),
  ) as { [Key in keyof ConfigShape]: WithoutDefault<ConfigShape[Key]> },
);

export type Config = z.infer<typeof ConfigSchema>;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

const CONFIG_KEYS = [
  "defaultProvider",
  "defaultModel",
  "defaultProfile",
  "defaultLevel",
  "copyAfterGeneration",
  "stream",
  "timeoutMs",
  "maxOutputTokens",
  "showStats",
  "usageLog",
  "fidelityMode",
  "telemetry",
  "uiLocale",
  "outputLanguage",
] as const;

const BOOLEAN_CONFIG_KEYS = [
  "copyAfterGeneration",
  "stream",
  "showStats",
  "usageLog",
  "telemetry",
] as const satisfies readonly ConfigKey[];

const NUMBER_CONFIG_KEYS = ["timeoutMs", "maxOutputTokens"] as const satisfies readonly ConfigKey[];

/** The keys that accept a closed list of values, and that list. */
const LISTED_CONFIG_VALUES: Partial<Record<ConfigKey, readonly string[]>> = {
  defaultProvider: BUILTIN_PROVIDER_IDS,
  defaultLevel: RepromptLevelSchema.options,
  fidelityMode: FIDELITY_MODES,
  uiLocale: ["auto", ...UI_LOCALES],
};

/** Stand for the values expected in `config.value_invalid`: each language has its words. */
export const POSITIVE_INTEGER = "positive-integer";
export const MODEL_ID = "model-id";

/** How `rp config` writes a key that has no value: only `maxOutputTokens` has no default. */
export const UNSET_CONFIG_VALUE = "auto";

export function mergeConfig(
  defaults: Config,
  fileConfig: Partial<Config>,
  envConfig: Partial<Config>,
  cliConfig: Partial<Config>,
): Config {
  return ConfigSchema.parse({
    ...defaults,
    ...fileConfig,
    ...envConfig,
    ...cliConfig,
  });
}

export function configKeys(): ConfigKey[] {
  return [...CONFIG_KEYS];
}

export function parseConfigValue(key: ConfigKey, value: string): unknown {
  if (BOOLEAN_CONFIG_KEYS.includes(key as (typeof BOOLEAN_CONFIG_KEYS)[number])) {
    if (value === "true") return true;
    if (value === "false") return false;
    throw invalidConfigValue(key, "true | false");
  }

  if (NUMBER_CONFIG_KEYS.includes(key as (typeof NUMBER_CONFIG_KEYS)[number])) {
    return parseConfigNumber(key, value);
  }

  const listed = LISTED_CONFIG_VALUES[key];
  if (listed !== undefined && !listed.includes(value)) {
    throw invalidConfigValue(key, listed.join(" | "));
  }

  if (key === "outputLanguage" && value.trim().length === 0) {
    throw invalidConfigValue(key, "auto | BCP 47");
  }

  // Never an empty one: every request would fail.
  if (key === "defaultModel") {
    const model = value.trim();
    if (model === "") throw invalidConfigValue(key, MODEL_ID);
    return model;
  }

  return value;
}

function parseConfigNumber(key: ConfigKey, value: string): number | undefined {
  const mayBeUnset = key === "maxOutputTokens";
  if (mayBeUnset && value === UNSET_CONFIG_VALUE) return undefined;
  const number = Number(value);
  if (IntegerSchema.positive().safeParse(number).success) return number;
  throw invalidConfigValue(
    key,
    mayBeUnset ? `${UNSET_CONFIG_VALUE} | ${POSITIVE_INTEGER}` : POSITIVE_INTEGER,
  );
}

export function invalidConfigValue(key: ConfigKey, expected: string): RequigamiError {
  return new RequigamiError("config.value_invalid", EXIT_CODES.INVALID_CONFIGURATION, {
    params: { key, expected },
  });
}

/** The keys a configuration file was refused for; none when it could not be read at all. */
export function refusedConfigKeys(error: unknown): string[] {
  if (!(error instanceof z.ZodError)) return [];
  const paths = error.issues.flatMap((issue) =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => [...issue.path, key])
      : [issue.path],
  );
  return [...new Set(paths.map((path) => path.join(".")))].filter((path) => path !== "");
}

export function isValidLevel(level: string): level is RepromptLevel {
  return RepromptLevelSchema.safeParse(level).success;
}
