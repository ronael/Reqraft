import { useCallback, useEffect, useState } from "react";
import { useLocale, useT, useWindowTitle, type Translate } from "../shared/i18n.js";
import { Button } from "../shared/Button.js";
import { Select, type SelectOption } from "../shared/Select.js";
import { CheckCircle2, ExternalLink, KeyRound, Loader2, TriangleAlert } from "lucide-react";
import { groupProfiles } from "../shared/profiles.js";
import { ipcFailureMessage } from "../shared/ipc-failure.js";
import { useNewestValue } from "../shared/useNewestValue.js";
import { useProfiles } from "../shared/useProfiles.js";
import { WindowTitleBar } from "../shared/WindowTitleBar.js";
import { shouldShowWelcomeTour, WelcomeTour } from "./WelcomeTour.js";
import { LocalModelAdviceNote, LocalServerField } from "./LocalServerField.js";
import {
  endpointName,
  localEndpointView,
  modelChoices,
  proposedModel,
  proposeLocalSetup,
  searchAgain,
  serverAt,
  type LocalDetection,
} from "./local-servers.js";
import { OnboardingReady } from "./OnboardingReady.js";
import {
  isEndpointAddress,
  isEndpointId,
  isKeyPageProvider,
  REPROMPT_LEVEL_IDS,
  type CatalogProviderId,
  type OnboardingProviderOption,
  type OnboardingStateResponse,
} from "@/apps/desktop/shared/ipc-contract.js";

/**
 * First launch, for someone who installed the application and nothing else.
 *
 * One scrolling column rather than a stepper: there are four questions, they
 * depend on each other (the models offered follow the provider, the key is
 * only asked for when the provider needs one), and hiding them behind steps
 * would make the dependency invisible while adding navigation to get lost in.
 *
 * The renderer holds no secret beyond the moment it is typed: the field's
 * value goes straight to the main process through `saveCredential`, which
 * answers with statuses only. It is never read back, never written to the
 * configuration, and never part of what this window renders afterwards.
 */

interface OnboardingForm {
  provider: CatalogProviderId;
  model: string;
  profile: string;
  level: (typeof REPROMPT_LEVEL_IDS)[number];
  compatibleId: string;
  compatibleName: string;
  compatibleBaseUrl: string;
}

const COMPATIBLE_PROVIDER_ID = "openai-compatible";
/** Where a compatible endpoint starts: Ollama, the local server most people have. */
const DEFAULT_LOCAL_BASE_URL = "http://localhost:11434/v1";

/** Les niveaux passent par une clé : leur libellé dépend de la langue. */
const LEVEL_KEYS: Record<(typeof REPROMPT_LEVEL_IDS)[number], string> = {
  minimal: "onboarding.levelMinimal",
  standard: "onboarding.levelStandard",
  complete: "onboarding.levelComplete",
};

/**
 * The first thing standing between this form and a working installation.
 *
 * One message rather than a list: the fields are answered top to bottom, so
 * naming the next thing to fix is more useful than naming them all at once.
 */
export function findOnboardingProblem(
  form: OnboardingForm,
  provider: OnboardingProviderOption | undefined,
  t: Translate = (key) => key,
): string | undefined {
  if (!provider) return t("onboarding.pickProvider");

  if (provider.id === COMPATIBLE_PROVIDER_ID) {
    if (!form.compatibleId.trim()) {
      return t("onboarding.idRequired");
    }
    if (!isEndpointId(form.compatibleId.trim())) {
      return t("onboarding.idFormat");
    }
    if (!isEndpointAddress(form.compatibleBaseUrl.trim())) {
      return t("settings.baseUrlScheme");
    }
  }

  if (!form.model.trim()) return t("onboarding.modelRequired");

  if (provider.requiresApiKey && !provider.credentialConfigured) {
    return t("onboarding.keyRequired", { provider: provider.label });
  }

  return undefined;
}

/** How a detected credential is described, so its origin is never a mystery. */
export function describeCredentialSource(
  provider: OnboardingProviderOption,
  t: Translate = (key) => key,
): string {
  // Asked first: a provider that needs no key is not a provider whose key is
  // missing, and saying "no key saved yet" sends someone looking for one that
  // does not exist.
  if (!provider.requiresApiKey && !provider.credentialConfigured) {
    return t("onboarding.keyNotNeededProvider");
  }
  if (provider.requiresApiKey && !provider.credentialConfigured && !provider.supportsSecureAuth) {
    return t("onboarding.secureStorageUnavailable", { envName: provider.envName ?? "" });
  }

  switch (provider.credentialSource) {
    case "environment":
      return t("onboarding.keyFromEnv", { envName: provider.envName ?? "" });
    case "keychain":
      return t("onboarding.keyInKeychain");
    case "memory":
      return t("onboarding.keyInMemory");
    case "config":
      return t("onboarding.providerDeclared");
    case "builtin":
      return t("onboarding.keyNotNeeded");
    default:
      return t("onboarding.noKeyYet");
  }
}

/**
 * Où obtenir une clé, et ce qu'elle coûte.
 *
 * Sans clé, rien ne disait où en obtenir une, ni qu'elle se paie à part d'un
 * abonnement ChatGPT ou Claude : la configuration était une impasse.
 */
function KeyHelp({
  provider,
  onFailed,
}: Readonly<{ provider: OnboardingProviderOption; onFailed: () => void }>): React.JSX.Element {
  const t = useT();
  const id = provider.id;
  return (
    <span className="onboarding-key-help">
      {provider.keyPage === true && isKeyPageProvider(id) && (
        <button
          type="button"
          className="onboarding-link"
          onClick={() => {
            window.reqraft.openProviderKeyPage(id).catch(onFailed);
          }}
        >
          {t("onboarding.getKey", { provider: provider.label })}
          <ExternalLink size={11} aria-hidden />
        </button>
      )}
      <span>{t("onboarding.keyCost")}</span>
    </span>
  );
}

export function OnboardingApp(): React.JSX.Element {
  const t = useT();
  useWindowTitle("main.onboardingTitle");
  const {
    value: state,
    showSaved: showState,
    showRead: showStateRead,
  } = useNewestValue<OnboardingStateResponse | null>(null);
  /** Why the setup state could not be read. Only shown until it is read once. */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  // Read separately from the setup state: the profile catalogue is files on
  // disk, and a broken one must not stop the wizard from opening.
  const { entries: profiles } = useProfiles();
  const [form, setForm] = useState<OnboardingForm | null>(null);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<"credential" | "finish" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Détectée au démarrage, changeable ici : c'est le premier écran, et il doit
  // pouvoir se lire avant de pouvoir être rempli. Le choix part avec le reste
  // de la configuration, pas avant — écrire le fichier maintenant ferait
  // croire au processus principal que l'installation est déjà faite.
  const { locale, previewLocale } = useLocale();
  const [chosenLocale, setChosenLocale] = useState<"en" | "fr" | null>(null);
  const [tourDismissed, setTourDismissed] = useState(false);
  /** La configuration est enregistrée et utilisable : place au mode d'emploi. */
  const [completed, setCompleted] = useState(false);
  // The tour's own failure, kept apart from `error`: the tour is what shows
  // it, and the form must never open on a failure it did not have.
  const [tourError, setTourError] = useState<string | null>(null);
  const forceWelcomeTour = new URLSearchParams(window.location.search).get("tour") === "1";

  useEffect(() => {
    const read = (): void => {
      showStateRead(window.reqraft.onboardingState()).catch((cause: unknown) => {
        setUnreadable(ipcFailureMessage(cause));
      });
    };
    read();
    // The key that was missing may have been saved meanwhile, by `rp auth login`
    // in a terminal. What was chosen and typed here stays.
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("focus", read);
    };
  }, [showStateRead]);

  // The form starts from what the first reading suggests, and then belongs to
  // the person.
  const suggested = state?.suggested;
  useEffect(() => {
    if (suggested === undefined) return;
    setForm(
      (current) =>
        current ?? {
          provider: suggested.provider,
          model: suggested.model,
          profile: suggested.profile,
          level: suggested.level,
          compatibleId: "local",
          compatibleName: "",
          compatibleBaseUrl: DEFAULT_LOCAL_BASE_URL,
        },
    );
  }, [suggested]);

  // Ollama and LM Studio, looked for once the compatible provider is chosen.
  const [detection, setDetection] = useState<LocalDetection>({ status: "idle" });

  const searchLocalServers = useCallback(() => {
    setDetection(searchAgain);
    void (async () => {
      let result: LocalDetection;
      try {
        result = { status: "done", response: await window.reqraft.detectLocalServers() };
      } catch {
        result = { status: "failed" };
      }
      setDetection(result);
      // Applied to the form as it is when the answer lands, not as it was
      // when the search started: someone may have typed in between.
      setForm((current) =>
        current?.provider === COMPATIBLE_PROVIDER_ID
          ? { ...current, ...proposeLocalSetup(current, result, DEFAULT_LOCAL_BASE_URL) }
          : current,
      );
    })();
  }, []);

  const compatibleChosen = form?.provider === COMPATIBLE_PROVIDER_ID;
  useEffect(() => {
    if (compatibleChosen && detection.status === "idle") searchLocalServers();
  }, [compatibleChosen, detection.status, searchLocalServers]);

  if (!state || !form) {
    // The error branch matters as much as the spinner: an indefinite "loading"
    // is the one state that tells the user nothing at all.
    return (
      <main className="onboarding">
        <div className="onboarding-loading">
          {unreadable === null ? (
            <span className="muted">
              <Loader2 size={16} className="pulse" aria-hidden />
              {t("onboarding.loading")}
            </span>
          ) : (
            <div className="settings-warning" role="alert">
              <TriangleAlert size={13} aria-hidden />{" "}
              {t("onboarding.unreadable", { reason: unreadable })}
            </div>
          )}
        </div>
      </main>
    );
  }

  const provider = state.providers.find((candidate) => candidate.id === form.provider);
  const problem = findOnboardingProblem(form, provider, t);
  // One that secure storage no longer has works until the app quits.
  const hasLastingKey =
    provider?.credentialConfigured === true && provider.credentialSource !== "memory";
  const needsKey =
    provider?.requiresApiKey === true && !hasLastingKey && provider.supportsSecureAuth;
  const needsEnvironmentKey =
    provider?.requiresApiKey === true &&
    !provider.credentialConfigured &&
    !provider.supportsSecureAuth;

  if (shouldShowWelcomeTour(state.welcomeTourRequired, tourDismissed, forceWelcomeTour)) {
    return (
      <WelcomeTour
        error={tourError}
        onContinue={() => {
          setTourError(null);
          void window.reqraft
            .completeWelcomeTour()
            .then((next) => {
              showState(next);
              setTourDismissed(true);
            })
            .catch((cause: unknown) => {
              setTourError(t("onboarding.tour.saveFailed", { reason: ipcFailureMessage(cause) }));
            });
        }}
      />
    );
  }

  const update = (patch: Partial<OnboardingForm>): void => {
    setForm({ ...form, ...patch });
    setError(null);
  };

  const onProviderChange = (id: string): void => {
    // Looked up rather than cast: the value comes from the options this same
    // catalogue built, so the option object remains the typed source of truth.
    const next = state.providers.find((candidate) => candidate.id === id);
    if (!next) return;
    // The model must follow the provider: keeping the previous one would send
    // an Anthropic identifier to OpenAI and fail on the first run.
    const recommended = next.models.find((model) => model.recommended) ?? next.models[0];
    const patch = { provider: next.id, model: recommended?.id ?? "" };
    // Back to the compatible provider after a search: what it found still holds.
    update(
      next.id === COMPATIBLE_PROVIDER_ID
        ? {
            ...patch,
            ...proposeLocalSetup({ ...form, ...patch }, detection, DEFAULT_LOCAL_BASE_URL),
          }
        : patch,
    );
    setNotice(null);
  };

  const local = localEndpointView(detection, compatibleChosen ? form.compatibleBaseUrl : undefined);

  const onPickServer = (baseUrl: string): void => {
    update({
      compatibleBaseUrl: baseUrl,
      model: proposedModel(serverAt(detection, baseUrl), local.recommendedModel, form.model),
    });
  };

  const modelOptions = modelChoices(
    provider?.models ?? [],
    local.server,
    local.recommendedModel,
  ).map((model) => ({
    value: model.id,
    label: `${model.name}${model.recommended ? t("common.recommendedSuffix") : ""}`,
  }));
  const savedName = endpointName(local.server, form.compatibleName);

  const profileOptions: SelectOption[] = groupProfiles(profiles).flatMap((group) =>
    group.entries.map((entry) => ({
      value: entry.id,
      label: entry.name,
      group: t(group.labelKey),
    })),
  );

  const onSaveCredential = async (): Promise<void> => {
    if (!provider) return;
    setBusy("credential");
    setError(null);
    setNotice(null);
    try {
      await window.reqraft.saveCredential({ provider: provider.id, secret });
      // Cleared at once: the field has done its job, and a key left in a
      // rendered input is a key on screen. Only this one: another provider may
      // have been chosen meanwhile, and its key pasted.
      setSecret((current) => (current === secret ? "" : current));
      showState(await window.reqraft.onboardingState());
      setNotice(t("onboarding.keySaved", { provider: provider.label }));
    } catch (cause) {
      setError(ipcFailureMessage(cause));
      // The key is saved before the settings: it may be there all the same.
      showStateRead(window.reqraft.onboardingState()).catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };

  const onFinish = async (): Promise<void> => {
    setBusy("finish");
    setError(null);
    try {
      const response = await window.reqraft.completeOnboarding({
        provider: form.provider,
        model: form.model.trim(),
        profile: form.profile,
        level: form.level,
        // Seulement si le choix a été fait ici : sans cela, la langue détectée
        // serait figée dans la configuration et cesserait de suivre le système.
        ...(chosenLocale === null ? {} : { uiLocale: chosenLocale }),
        ...(form.provider === COMPATIBLE_PROVIDER_ID
          ? {
              compatibleProvider: {
                id: form.compatibleId.trim(),
                ...(savedName === undefined ? {} : { name: savedName }),
                baseUrl: form.compatibleBaseUrl.trim(),
              },
            }
          : {}),
      });
      showState(response.state);
      if (response.state.required) {
        // Saved, but still not runnable. The main process keeps the window
        // open in that case, so say what is still missing.
        setError(t("onboarding.savedIncomplete"));
      } else {
        setCompleted(true);
      }
    } catch (cause) {
      setError(ipcFailureMessage(cause));
    } finally {
      setBusy(null);
    }
  };

  const titleBar = (
    <WindowTitleBar>
      <span className="onboarding-badge">{t("onboarding.badge")}</span>
    </WindowTitleBar>
  );

  if (completed) {
    return (
      <main className="onboarding">
        {titleBar}
        <OnboardingReady />
      </main>
    );
  }

  return (
    <main className="onboarding">
      {titleBar}

      <div className="onboarding-body">
        <header className="onboarding-header">
          <h1 className="onboarding-heading">{t("onboarding.title")}</h1>
          <p className="onboarding-lede">{t("onboarding.lede")}</p>
        </header>

        <div className="onboarding-card">
          <div className="onboarding-field">
            <span id="onboarding-language-label" className="onboarding-label">
              <span className="onboarding-label-title">{t("onboarding.language")}</span>
              <span className="onboarding-label-detail">{t("onboarding.languageDetail")}</span>
            </span>
            <Select
              ariaLabelledBy="onboarding-language-label"
              value={locale ?? "en"}
              options={[
                { value: "en", label: t("settings.languageEn") },
                { value: "fr", label: t("settings.languageFr") },
              ]}
              onChange={(value) => {
                const next = value as "en" | "fr";
                setChosenLocale(next);
                previewLocale(next);
              }}
            />
          </div>

          <div className="onboarding-field">
            <span id="onboarding-provider-label" className="onboarding-label">
              <span className="onboarding-label-title">{t("onboarding.provider")}</span>
              <span className="onboarding-label-detail">
                {/* « OpenAI Compatible » ne dit pas qu'il s'agit aussi d'un
                    modèle qui tourne sur cet ordinateur, sans clé. */}
                {t(
                  form.provider === COMPATIBLE_PROVIDER_ID
                    ? "onboarding.compatibleDetail"
                    : "onboarding.providerDetail",
                )}
              </span>
              {provider && (
                <span
                  className={
                    hasLastingKey ? "onboarding-source onboarding-source-ok" : "onboarding-source"
                  }
                >
                  {hasLastingKey && <CheckCircle2 size={12} aria-hidden />}
                  {describeCredentialSource(provider, t)}
                </span>
              )}
            </span>
            <Select
              ariaLabelledBy="onboarding-provider-label"
              value={form.provider}
              options={state.providers.map((candidate) => ({
                value: candidate.id,
                label: candidate.label,
              }))}
              onChange={onProviderChange}
            />
          </div>

          {form.provider === COMPATIBLE_PROVIDER_ID && (
            <>
              <LocalServerField
                detection={detection}
                baseUrl={form.compatibleBaseUrl}
                onPick={onPickServer}
                onSearch={searchLocalServers}
              />
              {/* Right under the server it is about: further down, below the
                  model, it fell under the fold of the 600px window while the
                  footer said all was ready. */}
              {local.note && <LocalModelAdviceNote {...local.note} />}
              {local.server === undefined && (
                <label className="onboarding-field">
                  <span className="onboarding-label">
                    <span className="onboarding-label-title">{t("onboarding.baseUrl")}</span>
                    <span className="onboarding-label-detail">{t("onboarding.baseUrlDetail")}</span>
                  </span>
                  <input
                    className="settings-input mono"
                    value={form.compatibleBaseUrl}
                    placeholder={DEFAULT_LOCAL_BASE_URL}
                    onChange={(event) => {
                      update({ compatibleBaseUrl: event.target.value });
                    }}
                  />
                </label>
              )}
              <label className="onboarding-field">
                <span className="onboarding-label">
                  <span className="onboarding-label-title">{t("onboarding.internalId")}</span>
                  <span className="onboarding-label-detail">
                    {t("onboarding.internalIdDetail")}
                  </span>
                </span>
                <input
                  className="settings-input mono"
                  value={form.compatibleId}
                  onChange={(event) => {
                    update({ compatibleId: event.target.value });
                  }}
                />
              </label>
            </>
          )}

          {needsKey && (
            <label className="onboarding-field onboarding-field-stacked">
              <span className="onboarding-label">
                <span className="onboarding-label-title">
                  {t("onboarding.apiKey", { provider: provider.label })}
                </span>
                <span className="onboarding-label-detail">{t("onboarding.apiKeyDetail")}</span>
              </span>
              <span className="onboarding-key-control">
                <input
                  className="settings-input mono"
                  type="password"
                  value={secret}
                  placeholder={t("settings.pasteKey")}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setSecret(event.target.value);
                  }}
                />
                <Button
                  variant="neutral"
                  disabled={secret.trim() === "" || busy !== null}
                  onClick={() => {
                    void onSaveCredential();
                  }}
                >
                  {busy === "credential" ? (
                    <Loader2 size={13} className="pulse" aria-hidden />
                  ) : (
                    <KeyRound size={13} aria-hidden />
                  )}
                  {t("onboarding.verifyAndSave")}
                </Button>
              </span>
              <KeyHelp
                provider={provider}
                onFailed={() => {
                  setError(t("settings.remedy.actionFailed"));
                }}
              />
            </label>
          )}

          {needsEnvironmentKey && (
            <div className="settings-warning settings-soft-warning" role="status">
              <TriangleAlert size={13} aria-hidden />{" "}
              {t("onboarding.secureStorageUnavailable", {
                envName: provider.envName ?? "",
              })}
            </div>
          )}

          <div className="onboarding-field">
            <span id="onboarding-model-label" className="onboarding-label">
              <span className="onboarding-label-title">{t("onboarding.model")}</span>
              <span className="onboarding-label-detail">{t("onboarding.modelDetail")}</span>
            </span>
            {modelOptions.length > 0 ? (
              <Select
                ariaLabelledBy="onboarding-model-label"
                value={form.model}
                options={[
                  ...modelOptions,
                  ...(modelOptions.every((choice) => choice.value !== form.model)
                    ? [{ value: form.model, label: form.model }]
                    : []),
                ]}
                onChange={(value) => {
                  update({ model: value });
                }}
              />
            ) : (
              <input
                className="settings-input mono"
                // Named by the same label as the menu it stands in for: a
                // placeholder is an example, not a name.
                aria-labelledby="onboarding-model-label"
                value={form.model}
                placeholder={t("onboarding.modelPlaceholder")}
                onChange={(event) => {
                  update({ model: event.target.value });
                }}
              />
            )}
          </div>

          {profiles.length > 0 && (
            <div className="onboarding-field">
              <span id="onboarding-profile-label" className="onboarding-label">
                <span className="onboarding-label-title">{t("onboarding.defaultProfile")}</span>
                <span className="onboarding-label-detail">
                  {t("onboarding.defaultProfileDetail")}
                </span>
              </span>
              <Select
                ariaLabelledBy="onboarding-profile-label"
                value={form.profile}
                options={profileOptions}
                onChange={(value) => {
                  update({ profile: value });
                }}
              />
            </div>
          )}

          <div className="onboarding-field">
            <span id="onboarding-level-label" className="onboarding-label">
              <span className="onboarding-label-title">{t("onboarding.level")}</span>
              <span className="onboarding-label-detail">{t("onboarding.levelDetail")}</span>
            </span>
            <Select
              ariaLabelledBy="onboarding-level-label"
              value={form.level}
              options={REPROMPT_LEVEL_IDS.map((level) => ({
                value: level,
                label: t(LEVEL_KEYS[level]),
              }))}
              onChange={(value) => {
                update({ level: value as OnboardingForm["level"] });
              }}
            />
          </div>
        </div>

        {notice !== null && (
          <p className="onboarding-banner onboarding-banner-ok" role="status">
            <CheckCircle2 size={13} aria-hidden />
            {notice}
          </p>
        )}

        {error !== null && (
          <div className="onboarding-banner onboarding-banner-warn" role="alert">
            <TriangleAlert size={13} aria-hidden /> {error}
          </div>
        )}
      </div>

      {/*
        Pinned, not scrolled with the form: at 600px tall the last field sits
        below the fold, and an action you have to scroll to find is an action
        people do not find. The blocking reason sits beside it rather than at
        the bottom of the page, so the button and the reason it is disabled
        are read together.
      */}
      <footer className="onboarding-footer">
        <div className="onboarding-footer-inner">
          <span className="onboarding-hint">{problem ?? t("onboarding.ready")}</span>
          <Button
            disabled={problem !== undefined || busy !== null}
            onClick={() => {
              void onFinish();
            }}
          >
            {busy === "finish" && <Loader2 size={13} className="pulse" aria-hidden />}
            {t("onboarding.finish")}
          </Button>
        </div>
      </footer>
    </main>
  );
}
