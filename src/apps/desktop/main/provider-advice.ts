import { describeUiError, type ProviderAdvice, type UiError } from "@/shared/errors.js";
import type { Translator } from "@/i18n/translate.js";
import type { SettingsTabId } from "@/apps/desktop/shared/ipc-contract.js";
import { t } from "./i18n.js";

/**
 * Where a window sends someone after a provider refusal.
 *
 * The shared descriptions advise `rp auth login` and `rp doctor`, commands no
 * window runs. The desktop names the Settings tab that does the same:
 * Providers for a key or what an endpoint needs, Settings for the output limit,
 * Models for the rest, since the model is what a person chose in a refused
 * request. The message already names the provider, so the advice does not
 * repeat it.
 */
export const DESKTOP_PROVIDER_ADVICE: ProviderAdvice = {
  keyRejected: () => t("main.keyRejectedAction"),
  endpointKeyRejected: () => t("main.endpointKeyRejectedAction"),
  keyMissing: () => t("main.keyMissingAction"),
  endpointMissing: () => t("main.endpointMissingAction"),
  endpointInvalid: () => t("main.endpointInvalidAction"),
  endpointNotFound: () => t("main.endpointNotFoundAction"),
  modelUnknown: () => t("main.modelUnknownAction"),
  outputLimitRefused: () => t("main.outputLimitRefusedAction"),
  requestRejected: () => t("main.requestRejectedAction"),
  modelNotPulled: (model) => t("main.modelNotPulledAction", { model }),
  localModelSilent: () => t("main.localModelSilentAction"),
};

/** The tab each of these advices names, in the same order. */
const ADVICE_TAB: Readonly<
  Record<Exclude<keyof ProviderAdvice, "configInvalid" | "notInList">, SettingsTabId>
> = {
  keyRejected: "providers",
  endpointKeyRejected: "providers",
  keyMissing: "providers",
  endpointMissing: "providers",
  endpointInvalid: "providers",
  endpointNotFound: "providers",
  modelUnknown: "models",
  outputLimitRefused: "preferences",
  requestRejected: "models",
  modelNotPulled: "models",
  localModelSilent: "preferences",
};

/**
 * A run failure as a window shows it, with the Settings tab that fixes it.
 *
 * The tab follows the advice `describeUiError` actually picked rather than a
 * second reading of the error: two rules would sooner or later disagree, and
 * a button would open Providers under a sentence that names Models. No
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
    keyMissing: (name, envName) => {
      picked.tab = ADVICE_TAB.keyMissing;
      return DESKTOP_PROVIDER_ADVICE.keyMissing(name, envName);
    },
    endpointMissing: () => {
      picked.tab = ADVICE_TAB.endpointMissing;
      return DESKTOP_PROVIDER_ADVICE.endpointMissing();
    },
    endpointInvalid: () => {
      picked.tab = ADVICE_TAB.endpointInvalid;
      return DESKTOP_PROVIDER_ADVICE.endpointInvalid();
    },
    endpointNotFound: () => {
      picked.tab = ADVICE_TAB.endpointNotFound;
      return DESKTOP_PROVIDER_ADVICE.endpointNotFound();
    },
    modelUnknown: (name) => {
      picked.tab = ADVICE_TAB.modelUnknown;
      return DESKTOP_PROVIDER_ADVICE.modelUnknown(name);
    },
    outputLimitRefused: () => {
      picked.tab = ADVICE_TAB.outputLimitRefused;
      return DESKTOP_PROVIDER_ADVICE.outputLimitRefused();
    },
    requestRejected: () => {
      picked.tab = ADVICE_TAB.requestRejected;
      return DESKTOP_PROVIDER_ADVICE.requestRejected();
    },
    modelNotPulled: (model) => {
      picked.tab = ADVICE_TAB.modelNotPulled;
      return DESKTOP_PROVIDER_ADVICE.modelNotPulled(model);
    },
    localModelSilent: () => {
      picked.tab = ADVICE_TAB.localModelSilent;
      return DESKTOP_PROVIDER_ADVICE.localModelSilent();
    },
  };
  const described = describeUiError(error, provider, translator, recording);
  return picked.tab === undefined
    ? { error: described }
    : { error: described, settingsTab: picked.tab };
}
