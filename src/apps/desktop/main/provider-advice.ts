import { describeUiError, type ProviderAdvice, type UiError } from "@/shared/errors.js";
import type { Translator } from "@/i18n/translate.js";
import type { SettingsTabId } from "@/apps/desktop/shared/ipc-contract.js";
import { t } from "./i18n.js";

/**
 * Where a window sends someone after a provider refusal.
 *
 * The shared descriptions advise `rp auth login` and `rp doctor`, commands no
 * window runs. The desktop names the Settings tab that does the same:
 * Providers for a key or an endpoint's key variable, Diagnostic for the model
 * and the configuration. The message already names the provider, so the
 * advice does not repeat it.
 */
export const DESKTOP_PROVIDER_ADVICE: ProviderAdvice = {
  keyRejected: () => t("main.keyRejectedAction"),
  endpointKeyRejected: () => t("main.endpointKeyRejectedAction"),
  keyMissing: () => t("main.keyMissingAction"),
  requestRejected: () => t("main.requestRejectedAction"),
};

/** The tab each of the four advices names, in the same order. */
const ADVICE_TAB: Readonly<Record<keyof ProviderAdvice, SettingsTabId>> = {
  keyRejected: "providers",
  endpointKeyRejected: "providers",
  keyMissing: "providers",
  requestRejected: "diagnostic",
};

/**
 * A run failure as a window shows it, with the Settings tab that fixes it.
 *
 * The tab follows the advice `describeUiError` actually picked rather than a
 * second reading of the error: two rules would sooner or later disagree, and
 * a button would open Providers under a sentence that names Diagnostic. No
 * advice picked — network, credit, timeout — means no tab.
 */
export function describeDesktopRunError(
  error: unknown,
  provider: string,
  translator: Translator,
): { error: UiError; settingsTab?: SettingsTabId } {
  const picked: { tab?: SettingsTabId } = {};
  const recording: ProviderAdvice = {
    keyRejected: (name) => {
      picked.tab = ADVICE_TAB.keyRejected;
      return DESKTOP_PROVIDER_ADVICE.keyRejected(name);
    },
    endpointKeyRejected: () => {
      picked.tab = ADVICE_TAB.endpointKeyRejected;
      return DESKTOP_PROVIDER_ADVICE.endpointKeyRejected();
    },
    keyMissing: (name) => {
      picked.tab = ADVICE_TAB.keyMissing;
      return DESKTOP_PROVIDER_ADVICE.keyMissing(name);
    },
    requestRejected: () => {
      picked.tab = ADVICE_TAB.requestRejected;
      return DESKTOP_PROVIDER_ADVICE.requestRejected();
    },
  };
  const described = describeUiError(error, provider, translator, recording);
  return picked.tab === undefined
    ? { error: described }
    : { error: described, settingsTab: picked.tab };
}
