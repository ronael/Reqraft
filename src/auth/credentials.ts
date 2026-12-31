import process from "node:process";
import readline from "node:readline";
import { execFile, spawn, type ExecFileException } from "node:child_process";
import { promisify } from "node:util";
import { createProvider } from "@/providers/registry.js";
import { printScreen } from "@/shared/terminal/text.js";
import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import {
  type CredentialProvider,
  getProviderEnvName,
  listCredentialProviders,
} from "@/providers/catalog.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { ReqraftError } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const execFileAsync = promisify(execFile);
const DEFAULT_TRANSLATOR = createTranslator("fr");

/** Linux Secret Service CLI, and the attribute pair identifying a Reqraft key. */
const SECRET_TOOL = "secret-tool";
const SECRET_TOOL_KEYS = ["service", "reqraft", "provider"] as const;

/**
 * How long a macOS `security` command may run before Reqraft stops it.
 *
 * A locked keychain answers with its unlock prompt and waits on it for as long
 * as nobody answers: the CLI hung, and the desktop never finished starting.
 */
const KEYCHAIN_TIMEOUT_MS = 10_000;

/**
 * The longest line `security -i` reads, in bytes. It would store the beginning
 * of a longer key, then run the rest of it as another command.
 */
const SECURITY_LINE_BYTES = 4_095;

/** Refuses a value that cannot be a key; the error's params say why. */
const NOT_A_KEY = "credential.placeholder";

const PLACEHOLDER_CREDENTIALS = new Set([
  "ta-cle",
  "ta-clé",
  "votre-cle",
  "votre-clé",
  "your-api-key",
  "api-key",
]);

/** Whether Reqraft has a native secure credential backend on this platform. */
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
   * desktop's, reads that provider as having no stored key and goes on with
   * the others: a window that shows the provider as not configured beats a
   * start-up that never finishes.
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
  deleteCredential?: (provider: CredentialProvider) => Promise<void>;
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
  printScreen(t("auth.login.title", { provider }), t("auth.login.subtitle"), output);
  output.log(t("auth.login.configNote"));
  const answer = await (dependencies.readSecret ?? readSecret)(
    t("auth.login.prompt", { provider }),
  );
  // A pasted key often comes with a space or a line break around it.
  const secret = answer.trim();
  if (!secret) throw new Error(t("auth.login.missing"));
  assertCredentialIsNotPlaceholder(secret);
  assertCredentialHasNoControlCharacter(secret);
  output.write(t("auth.login.checking"));
  await (dependencies.validateCredential ?? validateCredential)(provider, secret);
  output.log(t("auth.login.valid"));
  try {
    await (dependencies.setCredential ?? setCredential)(provider, secret);
  } catch (error) {
    throw storageFailure(provider, error);
  }
  output.log(t("auth.login.saved", { provider }));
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
  try {
    await (dependencies.deleteCredential ?? deleteCredential)(provider);
  } catch (error) {
    throw storageFailure(provider, error);
  }
  output.log(t("auth.logout.done", { provider }));
}

/**
 * A key that secure storage could not save or remove.
 *
 * A keychain that did not answer in time keeps its own error, which says to
 * unlock it and retry; anything else means the storage cannot be used here.
 */
function storageFailure(provider: CredentialProvider, error: unknown): ReqraftError {
  if (isKeychainTimeout(error)) return error;
  return new ReqraftError("credential.storage_unavailable", EXIT_CODES.INVALID_CONFIGURATION, {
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
  readCredential: (provider: CredentialProvider) => Promise<string | undefined> = getCredential,
  t: Translator = DEFAULT_TRANSLATOR,
): Promise<string> {
  if (envCredential) {
    return isPlaceholderCredential(envCredential)
      ? t("auth.source.invalidEnvironment")
      : t("auth.source.environment");
  }
  return (await readCredential(provider))
    ? t("auth.source.secureStorage")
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
    throw new ReqraftError(NOT_A_KEY, EXIT_CODES.INVALID_CONFIGURATION);
  }
}

/**
 * Refuses a key holding a line break or any other control character.
 *
 * No real key does, and `security -i` would run what follows a line break as
 * another command. Asked before the provider is: an HTTP client that rejects a
 * header quotes it in its error, key included.
 */
function assertCredentialHasNoControlCharacter(secret: string): void {
  if (/\p{Cc}/u.test(secret)) {
    throw new ReqraftError(NOT_A_KEY, EXIT_CODES.INVALID_CONFIGURATION, {
      params: { reason: "control-character" },
    });
  }
}

export function assertEnvironmentCredentials(env: NodeJS.ProcessEnv): void {
  for (const { id: provider } of listCredentialProviders()) {
    const envName = getProviderEnvName(provider);
    const secret = env[envName];
    if (secret && isPlaceholderCredential(secret)) {
      throw new ReqraftError(NOT_A_KEY, EXIT_CODES.INVALID_CONFIGURATION, {
        params: { envName },
      });
    }
  }
}

/** Whether a key is one of the documented examples, such as `your-api-key`. */
export function isPlaceholderCredential(secret: string): boolean {
  return PLACEHOLDER_CREDENTIALS.has(secret.trim().toLowerCase());
}

async function validateCredential(provider: CredentialProvider, secret: string): Promise<void> {
  const envName = getProviderEnvName(provider);
  const adapter = createProvider(provider, { [envName]: secret });
  if (!adapter.listModels) {
    throw new Error(`Le provider ${provider} ne permet pas de vérifier la clé.`);
  }
  await adapter.listModels(AbortSignal.timeout(REPROMPT_POLICY.runtime.connectionCheckTimeoutMs));
}

function service(provider: CredentialProvider): string {
  return `reqraft:${provider}`;
}

/**
 * Runs `security` for `provider`'s key, stopped after `KEYCHAIN_TIMEOUT_MS`.
 *
 * A stopped command becomes `credential.storage_timeout`: the keychain may
 * well hold the key, behind a prompt nobody answered, so it must not read as
 * "nothing stored". Any other failure is left to the caller.
 *
 * `input`, given on the standard input, holds a key: no error repeats it.
 */
async function runSecurity(
  provider: CredentialProvider,
  args: readonly string[],
  input?: string,
): Promise<string> {
  const running = execFileAsync("security", args, { timeout: KEYCHAIN_TIMEOUT_MS });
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
      input === undefined ? error : new Error(`security failed (${String(code ?? signal)})`);
    // `killed` is set when execFile itself stopped the command, which here
    // only its timeout does.
    if (killed === true) {
      throw new ReqraftError("credential.storage_timeout", EXIT_CODES.INVALID_CONFIGURATION, {
        params: { provider, seconds: KEYCHAIN_TIMEOUT_MS / 1000 },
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

/** A keychain that did not answer in time, as `runSecurity` reports it. */
function isKeychainTimeout(error: unknown): error is ReqraftError {
  return error instanceof ReqraftError && error.errorCode === "credential.storage_timeout";
}

async function getCredential(provider: CredentialProvider): Promise<string | undefined> {
  try {
    if (process.platform === "darwin")
      return (
        await runSecurity(provider, ["find-generic-password", "-s", service(provider), "-w"])
      ).trim();
    if (process.platform === "linux")
      return (
        await execFileAsync(SECRET_TOOL, ["lookup", ...SECRET_TOOL_KEYS, provider])
      ).stdout.trim();
  } catch (error) {
    // No entry and no tool both mean that nothing is stored. A keychain that
    // did not answer does not, and is reported.
    if (isKeychainTimeout(error)) throw error;
    return undefined;
  }
  return undefined;
}

async function setCredential(provider: CredentialProvider, secret: string): Promise<void> {
  if (process.platform === "darwin") {
    // Not in the arguments: any account can read those with `ps` while the
    // command runs. With `-i`, `security` reads its commands on its standard
    // input, one per line.
    const line = `add-generic-password -U -s ${service(provider)} -a reqraft -w ${quoted(secret)}`;
    if (Buffer.byteLength(line) > SECURITY_LINE_BYTES) {
      throw new Error("key too long for the macOS keychain command");
    }
    await runSecurity(provider, ["-i"], `${line}\n`);
    return;
  }
  if (process.platform === "linux") {
    await storeLinuxCredential(provider, secret);
    return;
  }
  throw new Error(
    "Le stockage sécurisé Windows n'est pas encore disponible. Utilise une variable d'environnement.",
  );
}

async function storeLinuxCredential(provider: CredentialProvider, secret: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    // sonarjs/no-os-command-from-path is disabled here on purpose.
    // `secret-tool` is the Secret Service CLI and has no stable absolute path:
    // it lives outside /usr/bin on Nix, Homebrew and several distributions, so
    // pinning one would break legitimate installs. It also buys no security
    // boundary — `rp` is itself resolved from the same PATH, so an attacker who
    // controls it has already won before this line runs. The command name is a
    // fixed literal; no part of it comes from user input.
    // eslint-disable-next-line sonarjs/no-os-command-from-path
    const child = spawn(SECRET_TOOL, [
      "store",
      "--label=Reqraft API key",
      ...SECRET_TOOL_KEYS,
      provider,
    ]);
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error("secret-tool n'a pas pu enregistrer la clé."));
    });
    child.stdin.end(secret);
  });
}

async function deleteCredential(provider: CredentialProvider): Promise<void> {
  if (process.platform === "darwin") {
    await runSecurity(provider, ["delete-generic-password", "-s", service(provider)]);
    return;
  }
  if (process.platform === "linux") {
    await execFileAsync(SECRET_TOOL, ["clear", ...SECRET_TOOL_KEYS, provider]);
    return;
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
  });
  (rl as unknown as { _writeToOutput: (value: string) => void })._writeToOutput = original;
  rl.close();
  process.stdout.write("\n");
  return answer;
}
