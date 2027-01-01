import process from "node:process";
import readline from "node:readline";
import { execFile, type ExecFileException } from "node:child_process";
import { promisify } from "node:util";
import { isKeyRestricted } from "@/providers/errors.js";
import { createProvider } from "@/providers/registry.js";
import { printScreen } from "@/shared/terminal/text.js";
import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import {
  type CredentialProvider,
  getProviderDefinition,
  getProviderEnvName,
  listCredentialProviders,
} from "@/providers/catalog.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { RequigamiError } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const execFileAsync = promisify(execFile);
const DEFAULT_TRANSLATOR = createTranslator("fr");

/** Linux Secret Service CLI. */
const SECRET_TOOL = "secret-tool";

/** What a key is filed under in secure storage, with its provider. */
const KEY_OWNER = "requigami";
/**
 * The same up to version 0.6.5, when Requigami was called Reqraft.
 *
 * A key filed then is still found. Logging out removes both: left there, it
 * would come back once the newer one is gone.
 */
const FORMER_KEY_OWNER = "reqraft";
type KeyOwner = typeof KEY_OWNER | typeof FORMER_KEY_OWNER;

/**
 * How long a keychain command may run before Requigami stops it.
 *
 * A locked keychain answers with its unlock prompt and waits on it for as long
 * as nobody answers: the CLI hung, and the desktop never finished starting. On
 * Linux that prompt is an ordinary step, which leaves time to type a password.
 */
const KEYCHAIN_TIMEOUT_MS = { security: 10_000, [SECRET_TOOL]: 30_000 } as const;
type KeychainTool = keyof typeof KEYCHAIN_TIMEOUT_MS;

/**
 * The longest line `security -i` reads, in bytes. It would store the beginning
 * of a longer key, then run the rest of it as another command.
 */
const SECURITY_LINE_BYTES = 4_095;

/** What `security` exits with when the keychain has no such entry. */
const SECURITY_NOT_FOUND = 44;

/** Refuses a value that cannot be a key; the error's params say why. */
const NOT_A_KEY = "credential.placeholder";

const PLACEHOLDER_CREDENTIALS = new Set([
  "ta-cle",
  "ta-clé",
  "votre-cle",
  "votre-clé",
  "your-api-key",
  "your-key",
  "api-key",
]);

/** Whether Requigami has a native secure credential backend on this platform. */
export function supportsSecureCredentialStorage(
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "darwin" || platform === "linux";
}

export interface HydrateCredentialsOptions {
  /**
   * What a keychain that did not answer in time means.
   *
   * `"fail"`, the default and the CLI's, stops with `credential.storage_timeout`,
   * which tells the user to unlock the keychain. `"not-configured"`, the
   * desktop's, goes on without that provider's key: the app has to finish
   * starting. A request that needs the key then says that it is locked.
   */
  readonly onKeychainTimeout?: "fail" | "not-configured";
}

export async function hydrateCredentials(
  env: NodeJS.ProcessEnv,
  options: HydrateCredentialsOptions = {},
): Promise<void> {
  assertEnvironmentCredentials(env);
  for (const { id: provider } of listCredentialProviders()) {
    const envName = getProviderEnvName(provider);
    const envCredential = env[envName];
    if (!envCredential) {
      const secret = await readStoredCredential(provider, options.onKeychainTimeout ?? "fail");
      if (secret) env[envName] = secret;
    }
  }
}

async function readStoredCredential(
  provider: CredentialProvider,
  onKeychainTimeout: NonNullable<HydrateCredentialsOptions["onKeychainTimeout"]>,
): Promise<string | undefined> {
  try {
    return await getCredential(provider);
  } catch (error) {
    if (onKeychainTimeout === "not-configured" && isKeychainTimeout(error)) return undefined;
    throw error;
  }
}

interface CredentialOutput {
  log(message: string): void;
}

interface CredentialLoginOutput extends CredentialOutput {
  write(message: string): void;
}

interface LoginDependencies {
  env?: NodeJS.ProcessEnv;
  output?: CredentialLoginOutput;
  readSecret?: (question: string) => Promise<string>;
  validateCredential?: (provider: CredentialProvider, secret: string) => Promise<void>;
  setCredential?: (provider: CredentialProvider, secret: string) => Promise<void>;
}

interface LogoutDependencies {
  output?: CredentialOutput;
  /** Says whether there was a key to remove. */
  deleteCredential?: (provider: CredentialProvider) => Promise<boolean>;
}

export async function login(
  provider: CredentialProvider,
  dependencies: LoginDependencies = {},
  t: Translator = DEFAULT_TRANSLATOR,
): Promise<void> {
  const output = dependencies.output ?? {
    log: console.log,
    write: process.stdout.write.bind(process.stdout),
  };
  const env = dependencies.env ?? process.env;
  // Said before the key is typed, not after it was checked online.
  if (dependencies.setCredential === undefined && !supportsSecureCredentialStorage()) {
    throw storageFailure(provider, undefined);
  }
  const { label } = getProviderDefinition(provider);
  printScreen(t("auth.login.title", { provider: label }), t("auth.login.subtitle"), output);
  output.log(t("auth.login.configNote"));
  const answer = await (dependencies.readSecret ?? readSecret)(
    t("auth.login.prompt", { provider: label }),
  );
  // A pasted key often comes with a space or a line break around it.
  const secret = answer.trim();
  if (!secret) throw new RequigamiError("credential.empty", EXIT_CODES.GENERAL_ERROR);
  assertCredentialIsNotPlaceholder(secret);
  assertCredentialIsVisible(secret);
  output.write(t("auth.login.checking"));
  await (dependencies.validateCredential ?? validateCredential)(provider, secret);
  output.log(t("auth.login.valid"));
  try {
    await (dependencies.setCredential ?? setCredential)(provider, secret);
  } catch (error) {
    throw storageFailure(provider, error);
  }
  output.log(t("auth.login.saved", { provider: label }));
  const envName = getProviderEnvName(provider);
  if (env[envName]) {
    output.log(t("auth.login.envPriority", { envName }));
    output.log(t("auth.login.envAdvice"));
  }
}

export async function logout(
  provider: CredentialProvider,
  dependencies: LogoutDependencies = {},
  t: Translator = DEFAULT_TRANSLATOR,
): Promise<void> {
  const output = dependencies.output ?? console;
  let removed: boolean;
  try {
    removed = await (dependencies.deleteCredential ?? deleteCredential)(provider);
  } catch (error) {
    throw storageFailure(provider, error);
  }
  const { label } = getProviderDefinition(provider);
  output.log(t(removed ? "auth.logout.done" : "auth.logout.nothing", { provider: label }));
}

/**
 * A key that secure storage could not save or remove.
 *
 * A keychain that did not answer in time keeps its own error, which says to
 * unlock it and retry; anything else means the storage cannot be used here.
 */
function storageFailure(provider: CredentialProvider, error: unknown): RequigamiError {
  if (isKeychainTimeout(error)) return error;
  return new RequigamiError("credential.storage_unavailable", EXIT_CODES.INVALID_CONFIGURATION, {
    params: { provider, envName: getProviderEnvName(provider) },
    cause: error,
  });
}

/**
 * Describes where a provider key comes from, honouring the documented
 * precedence: an environment variable always wins over secure storage.
 */
async function describeCredentialSource(
  provider: CredentialProvider,
  envCredential: string | undefined,
  readCredential: (provider: CredentialProvider) => Promise<string | undefined>,
  t: Translator,
): Promise<string> {
  if (envCredential) {
    return isPlaceholderCredential(envCredential)
      ? t("auth.source.invalidEnvironment")
      : t("auth.source.environment");
  }
  if (await readCredential(provider)) return t("auth.source.secureStorage");
  return (await isCredentialStored(provider)) === true
    ? t("auth.source.locked")
    : t("auth.source.notConfigured");
}

interface CredentialStatusDependencies {
  env?: NodeJS.ProcessEnv;
  output?: CredentialOutput;
  readCredential?: (provider: CredentialProvider) => Promise<string | undefined>;
}

export async function credentialStatus(
  dependencies: CredentialStatusDependencies = {},
  t: Translator = DEFAULT_TRANSLATOR,
): Promise<void> {
  const env = dependencies.env ?? process.env;
  const output = dependencies.output ?? console;
  const readCredential = dependencies.readCredential ?? getCredential;
  printScreen(t("auth.status.title"), t("auth.status.subtitle"), output);
  for (const { id: provider } of listCredentialProviders()) {
    const envCredential = env[getProviderEnvName(provider)];
    const source = await describeCredentialSource(provider, envCredential, readCredential, t);
    output.log(`${provider.padEnd(10)} ${source}`);
  }
}

export function assertCredentialIsNotPlaceholder(secret: string): void {
  if (isPlaceholderCredential(secret)) {
    throw new RequigamiError(NOT_A_KEY, EXIT_CODES.INVALID_CONFIGURATION);
  }
}

/**
 * Refuses a key holding a line break or any other invisible character.
 *
 * No real key does, and `security -i` would run what follows a line break as
 * another command. Asked before the provider is: an HTTP client that rejects a
 * header quotes it in its error, key included. A zero-width space, copied with
 * the key from a web page, was reported as a network that does not answer.
 */
function assertCredentialIsVisible(secret: string, envName?: string): void {
  if (/[\p{Cc}\p{Cf}]/u.test(secret)) {
    throw new RequigamiError(NOT_A_KEY, EXIT_CODES.INVALID_CONFIGURATION, {
      params: { reason: "control-character", ...(envName === undefined ? {} : { envName }) },
    });
  }
}

export function assertEnvironmentCredentials(env: NodeJS.ProcessEnv): void {
  for (const { id: provider } of listCredentialProviders()) {
    const envName = getProviderEnvName(provider);
    const secret = env[envName];
    if (secret && isPlaceholderCredential(secret)) {
      throw new RequigamiError(NOT_A_KEY, EXIT_CODES.INVALID_CONFIGURATION, {
        params: { envName },
      });
    }
    // Around the key, such a character is trimmed before the request leaves.
    if (secret) assertCredentialIsVisible(secret.trim(), envName);
  }
}

/** Whether a key is one of the documented examples, such as `your-api-key`. */
export function isPlaceholderCredential(secret: string): boolean {
  return PLACEHOLDER_CREDENTIALS.has(secret.trim().toLowerCase());
}

/**
 * Asks the provider whether it knows the key, with the list of its models.
 *
 * A key restricted to writing may not read that list, and rewrites all the
 * same: the provider that says so knows it.
 */
async function validateCredential(provider: CredentialProvider, secret: string): Promise<void> {
  const envName = getProviderEnvName(provider);
  const adapter = createProvider(provider, { [envName]: secret });
  if (!adapter.listModels) {
    throw new Error(`Le provider ${provider} ne permet pas de vérifier la clé.`);
  }
  const signal = AbortSignal.timeout(REPROMPT_POLICY.runtime.connectionCheckTimeoutMs);
  try {
    await adapter.listModels(signal);
  } catch (error) {
    if (!isKeyRestricted(error)) throw error;
  }
}

/** The name of a key in the macOS keychain. */
function service(provider: CredentialProvider, owner: KeyOwner): string {
  return `${owner}:${provider}`;
}

/** The attributes that find a key through `secret-tool`. */
function attributes(provider: CredentialProvider, owner: KeyOwner): string[] {
  return ["service", owner, "provider", provider];
}

/**
 * Runs a keychain command for `provider`'s key, stopped after its
 * `KEYCHAIN_TIMEOUT_MS`.
 *
 * A stopped command becomes `credential.storage_timeout`: the keychain may
 * well hold the key, behind a prompt nobody answered, so it must not read as
 * "nothing stored". Any other failure is left to the caller.
 *
 * `input`, given on the standard input, holds a key: no error repeats it.
 */
async function runKeychain(
  provider: CredentialProvider,
  tool: KeychainTool,
  args: readonly string[],
  input?: string,
): Promise<string> {
  const timeout = KEYCHAIN_TIMEOUT_MS[tool];
  const running = execFileAsync(tool, args, { timeout });
  if (input !== undefined) {
    // A command that stops before reading it all breaks the pipe. Unheard,
    // that error would stop the whole process; the exit code says what failed.
    running.child.stdin?.on("error", () => undefined);
    running.child.stdin?.end(input);
  }
  try {
    return (await running).stdout;
  } catch (error) {
    const { killed, code, signal } = error as ExecFileException;
    // Node's error quotes what the command printed, which may quote its input.
    const cause =
      input === undefined ? error : new Error(`${tool} failed (${String(code ?? signal)})`);
    // `killed` is set when execFile itself stopped the command, which here
    // only its timeout does.
    if (killed === true) {
      throw new RequigamiError("credential.storage_timeout", EXIT_CODES.INVALID_CONFIGURATION, {
        params: { provider, seconds: timeout / 1000 },
        cause,
      });
    }
    throw cause;
  }
}

/** A value between double quotes, as `security -i` reads it. */
function quoted(value: string): string {
  const escaped = value.replace(/["\\]/g, String.raw`\$&`);
  return `"${escaped}"`;
}

/** A keychain that did not answer in time, as `runKeychain` reports it. */
function isKeychainTimeout(error: unknown): error is RequigamiError {
  return error instanceof RequigamiError && error.errorCode === "credential.storage_timeout";
}

/**
 * Whether a keychain command failed because it has no key for that provider.
 *
 * `secret-tool` says so by its exit code alone, and prints a reason for any
 * other failure.
 */
function isNothingStored(error: unknown): boolean {
  const { code, stderr } = error as ExecFileException;
  return process.platform === "darwin" ? code === SECURITY_NOT_FOUND : code === 1 && !stderr;
}

/** Whether secure storage has a provider's key; `undefined` when it did not say. */
export type StoredKeyCheck = (provider: CredentialProvider) => Promise<boolean | undefined>;

/**
 * Whether secure storage holds a key for `provider`, asked without reading that
 * key: the system then has nothing to unlock, and shows no prompt.
 *
 * `undefined` when the storage did not say, which is no proof of absence.
 */
export async function isCredentialStored(
  provider: CredentialProvider,
): Promise<boolean | undefined> {
  const stored = await isKeyFiled(provider, KEY_OWNER);
  return stored === false ? isKeyFiled(provider, FORMER_KEY_OWNER) : stored;
}

async function isKeyFiled(
  provider: CredentialProvider,
  owner: KeyOwner,
): Promise<boolean | undefined> {
  try {
    if (process.platform === "darwin") {
      await runKeychain(provider, "security", [
        "find-generic-password",
        "-s",
        service(provider, owner),
      ]);
      return true;
    }
    if (process.platform === "linux") {
      const found = await runKeychain(provider, SECRET_TOOL, [
        "search",
        ...attributes(provider, owner),
      ]);
      return found !== "";
    }
  } catch (error) {
    if (isNothingStored(error)) return false;
  }
  return undefined;
}

async function getCredential(provider: CredentialProvider): Promise<string | undefined> {
  for (const owner of [KEY_OWNER, FORMER_KEY_OWNER] as const) {
    try {
      return await readKey(provider, owner);
    } catch (error) {
      // Only an empty place sends to the former one: a keychain that refused
      // would ask the person to unlock it a second time.
      if (isNothingStored(error)) continue;
      // No tool means that nothing is stored. A keychain that did not answer
      // does not, and is reported.
      if (isKeychainTimeout(error)) throw error;
      return undefined;
    }
  }
  return undefined;
}

async function readKey(provider: CredentialProvider, owner: KeyOwner): Promise<string | undefined> {
  if (process.platform === "darwin") {
    const args = ["find-generic-password", "-s", service(provider, owner), "-w"];
    return (await runKeychain(provider, "security", args)).trim();
  }
  if (process.platform === "linux") {
    const args = ["lookup", ...attributes(provider, owner)];
    return (await runKeychain(provider, SECRET_TOOL, args)).trim();
  }
  return undefined;
}

async function setCredential(provider: CredentialProvider, secret: string): Promise<void> {
  if (process.platform === "darwin") {
    // Not in the arguments: any account can read those with `ps` while the
    // command runs. With `-i`, `security` reads its commands on its standard
    // input, one per line.
    const name = service(provider, KEY_OWNER);
    const line = `add-generic-password -U -s ${name} -a ${KEY_OWNER} -w ${quoted(secret)}`;
    if (Buffer.byteLength(line) > SECURITY_LINE_BYTES) {
      throw new Error("key too long for the macOS keychain command");
    }
    await runKeychain(provider, "security", ["-i"], `${line}\n`);
    return;
  }
  if (process.platform === "linux") {
    const args = ["store", "--label=Requigami API key", ...attributes(provider, KEY_OWNER)];
    await runKeychain(provider, SECRET_TOOL, args, secret);
    return;
  }
  throw new Error(
    "Le stockage sécurisé Windows n'est pas encore disponible. Utilise une variable d'environnement.",
  );
}

/** Removes a stored key, and says whether there was one. */
async function deleteCredential(provider: CredentialProvider): Promise<boolean> {
  const removed = await deleteKey(provider, KEY_OWNER);
  return (await deleteKey(provider, FORMER_KEY_OWNER)) || removed;
}

async function deleteKey(provider: CredentialProvider, owner: KeyOwner): Promise<boolean> {
  try {
    if (process.platform === "darwin") {
      await runKeychain(provider, "security", [
        "delete-generic-password",
        "-s",
        service(provider, owner),
      ]);
      return true;
    }
    if (process.platform === "linux") {
      // With nothing to clear, `secret-tool` 0.20 crashes on an error that it
      // expects and does not have.
      if ((await isKeyFiled(provider, owner)) === false) return false;
      await runKeychain(provider, SECRET_TOOL, ["clear", ...attributes(provider, owner)]);
      return true;
    }
  } catch (error) {
    if (isNothingStored(error)) return false;
    throw error;
  }
  throw new Error("Le stockage sécurisé Windows n'est pas encore disponible.");
}

async function readSecret(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
  const original = (rl as unknown as { _writeToOutput: (value: string) => void })._writeToOutput;
  let promptWritten = false;
  (rl as unknown as { _writeToOutput: (value: string) => void })._writeToOutput = (value) => {
    if (!promptWritten && value === question) {
      promptWritten = true;
      process.stdout.write(value);
    }
    // Hide secret input after the prompt.
  };
  const answer = await new Promise<string>((resolve) => {
    rl.question(question, resolve);
    // Without a line break at its end, as `printf` sends it, a key comes as a
    // line the question does not hear. After Ctrl+C there is only the closing.
    rl.once("line", resolve);
    rl.once("close", () => {
      resolve("");
    });
  });
  (rl as unknown as { _writeToOutput: (value: string) => void })._writeToOutput = original;
  rl.close();
  process.stdout.write("\n");
  return answer;
}
