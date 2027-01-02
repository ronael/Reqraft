import process from "node:process";
import { requireConfiguration } from "@/application/reprompt.js";
import { loadConfig, configPath as getConfigPath } from "@/config/loader.js";
import type { Config } from "@/config/schema.js";
import { normalizeRequigamiError } from "@/core/errors.js";
import type { ProviderAdapter, ProviderHealth } from "@/core/types.js";
import { resolveProfile } from "@/profiles/registry.js";
import { createProvider } from "@/providers/registry.js";
import { hydrateCredentials, isCredentialStored, type StoredKeyCheck } from "@/auth/credentials.js";
import { formatErrorLine, formatUiError } from "@/shared/errors.js";
import { printKeyValue, printScreen } from "@/shared/terminal/text.js";
import {
  getProviderEnvName,
  isCredentialProvider,
  listCredentialProviders,
  listProviderDefinitions,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  type BuiltinProvider,
} from "@/providers/catalog.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import { describeModelMismatch } from "./model-mismatch.js";

interface DoctorOutput {
  log(message: string): void;
  error(message: string): void;
}

interface DoctorDependencies {
  env?: NodeJS.ProcessEnv;
  output?: DoctorOutput;
  loadConfig?: () => Promise<Config>;
  configPath?: () => string;
  hydrateCredentials?: (env: NodeJS.ProcessEnv) => Promise<void>;
  isCredentialStored?: StoredKeyCheck;
  createProvider?: (
    id: BuiltinProvider,
    env: NodeJS.ProcessEnv,
    config?: Config,
  ) => ProviderAdapter;
}

const DEFAULT_TRANSLATOR = createTranslator("fr");

/**
 * Prints everything that can be read, then what stops a request, with the exit
 * code that request would have.
 */
export async function runDoctor(
  dependencies: DoctorDependencies = {},
  t: Translator = DEFAULT_TRANSLATOR,
): Promise<number> {
  const output = dependencies.output ?? console;
  const env = dependencies.env ?? process.env;
  const create = dependencies.createProvider ?? createProvider;
  const isStored = dependencies.isCredentialStored ?? isCredentialStored;
  const problems: unknown[] = [];
  const attempt = async <Result>(step: () => Result | Promise<Result>) => {
    try {
      return await step();
    } catch (error) {
      problems.push(error);
      return undefined;
    }
  };

  const config = await attempt(dependencies.loadConfig ?? loadConfig);
  const keysWereRead = await attempt(async () => {
    await (dependencies.hydrateCredentials ?? hydrateCredentials)(env);
    return true;
  });

  printScreen("requigami doctor", t("doctor.subtitle"), output);
  output.log(t("doctor.configuration"));
  printKeyValue(t("doctor.file"), (dependencies.configPath ?? getConfigPath)(), output);
  if (config !== undefined) printSettings(config, output, t);
  if (keysWereRead) {
    const lockedKeys = await findLockedKeys(env, isStored);
    printKeys(env, lockedKeys, output, t);
    await printProviders(env, config, create, lockedKeys, output, t);
  }

  // In the order of a request, whose exit code is the one of the first problem.
  if (config !== undefined) await attempt(() => resolveProfile(config.defaultProfile));
  if (config !== undefined && keysWereRead) {
    const { defaultProvider } = config;
    await attempt(() =>
      requireConfiguration(defaultProvider, create(defaultProvider, env, config), isStored),
    );
  }

  if (problems.length === 0) return EXIT_CODES.SUCCESS;
  output.log("");
  for (const problem of problems) {
    output.error(
      formatErrorLine(formatUiError(problem, config?.defaultProvider ?? "config", t), t),
    );
  }
  return normalizeRequigamiError(problems[0]).exitCode;
}

function printSettings(config: Config, output: DoctorOutput, t: Translator): void {
  printKeyValue(t("doctor.provider"), config.defaultProvider, output);
  printKeyValue(t("doctor.model"), config.defaultModel, output);
  printKeyValue(t("doctor.profile"), config.defaultProfile, output);
  printKeyValue(t("doctor.timeout"), `${String(config.timeoutMs)} ms`, output);
  printKeyValue(
    t("doctor.maxOutput"),
    config.maxOutputTokens === undefined
      ? t("doctor.adaptive")
      : `${String(config.maxOutputTokens)} tokens`,
    output,
  );
  const modelMismatch = describeModelMismatch(config, t);
  if (modelMismatch !== undefined) output.log(`\n${modelMismatch}`);
}

/** The providers whose key the keychain holds, and did not give. */
async function findLockedKeys(
  env: NodeJS.ProcessEnv,
  isStored: StoredKeyCheck,
): Promise<ReadonlySet<BuiltinProvider>> {
  const locked = new Set<BuiltinProvider>();
  for (const { id } of listCredentialProviders()) {
    if (!env[getProviderEnvName(id)] && (await isStored(id)) === true) locked.add(id);
  }
  return locked;
}

function printKeys(
  env: NodeJS.ProcessEnv,
  lockedKeys: ReadonlySet<BuiltinProvider>,
  output: DoctorOutput,
  t: Translator,
): void {
  output.log("");
  output.log(t("doctor.apiKeys"));
  for (const { id, label } of listCredentialProviders()) {
    const absent = lockedKeys.has(id) ? t("doctor.keyLocked") : t("doctor.notConfigured");
    const state = env[getProviderEnvName(id)] ? t("doctor.configured") : absent;
    output.log(`  ${label.padEnd(10)} : ${state}`);
  }
}

async function printProviders(
  env: NodeJS.ProcessEnv,
  config: Config | undefined,
  create: NonNullable<DoctorDependencies["createProvider"]>,
  lockedKeys: ReadonlySet<BuiltinProvider>,
  output: DoctorOutput,
  t: Translator,
): Promise<void> {
  output.log("");
  output.log(t("doctor.providers"));
  for (const definition of listProviderDefinitions()) {
    const { id } = definition;
    // Its address may be in the file that could not be read.
    if (id === OPENAI_COMPATIBLE_PROVIDER_ID && config === undefined) continue;
    try {
      const health = await create(id, env, config).validateConfiguration();
      const problem = lockedKeys.has(id) ? t("doctor.keyLocked") : describeHealth(id, health, t);
      output.log(`  ${definition.label.padEnd(20)} : ${health.ok ? "OK" : problem}`);
    } catch {
      output.log(`  ${id.padEnd(20)} : ${t("doctor.error")}`);
    }
  }
}

/** What keeps a provider from being called. */
function describeHealth(id: BuiltinProvider, health: ProviderHealth, t: Translator): string {
  if (health.code === "invalid_configuration") return t("doctor.addressInvalid");
  const value =
    health.missingConfiguration?.join(", ") ??
    (isCredentialProvider(id) ? getProviderEnvName(id) : t("doctor.configurationValue"));
  return t("doctor.missing", { value });
}
