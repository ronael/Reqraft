import {
  bootstrapConfiguration,
  type BootstrapDependencies,
  type BootstrapResult,
} from "@/application/bootstrap.js";
import {
  executeReprompt,
  type ExecuteRepromptInput,
  type ExecuteRepromptResult,
} from "@/application/reprompt.js";
import { readClipboard, writeClipboard } from "@/apps/cli/clipboard/clipboard.js";
import { hydrateCredentials } from "@/auth/credentials.js";
import { trackLaunchKeys, withLatestKey } from "@/auth/launch-keys.js";
import type { Translator } from "@/i18n/translate.js";
import { describeUiError, type UiError } from "@/shared/errors.js";
import { createProfileServices, type ProfileServices } from "./profile-services.js";

/**
 * The minimal set of side-effecting operations the TUI needs. Everything that
 * touches a network or the system clipboard goes through here so tests can
 * inject fakes — no real provider, no real clipboard.
 */
export interface TuiServices {
  bootstrap(env: NodeJS.ProcessEnv): Promise<BootstrapResult>;
  /** Profile reads and writes, all delegating to the shared core. */
  profiles: ProfileServices;
  execute(input: ExecuteRepromptInput): Promise<ExecuteRepromptResult>;
  readClipboard(): Promise<string>;
  writeClipboard(text: string): Promise<void>;
  describeError(error: unknown, provider: string, t: Translator): UiError;
}

interface RequestDependencies extends Pick<BootstrapDependencies, "hydrateCredentials"> {
  execute: TuiServices["execute"];
}

/**
 * The services of the running interface.
 *
 * Created before `bootstrap` adds the stored keys to `env`: only those may be
 * replaced by the one `rp auth login` saved since, never a variable.
 */
export function createTuiServices(
  env: NodeJS.ProcessEnv,
  { hydrateCredentials: hydrate, execute }: RequestDependencies = {
    hydrateCredentials,
    execute: executeReprompt,
  },
): TuiServices {
  const launchKeys = trackLaunchKeys(env);
  return {
    bootstrap: bootstrapConfiguration,
    profiles: createProfileServices(),
    execute: (input) => withLatestKey(launchKeys, hydrate, input.providerId, () => execute(input)),
    readClipboard,
    writeClipboard,
    describeError: describeUiError,
  };
}
