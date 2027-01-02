import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Gauge, Hash, RefreshCw, Sparkles } from "lucide-react";
import {
  MODEL_CATALOG_BUILTIN_IDS,
  REPROMPT_LEVEL_IDS,
  type ModelCatalogBuiltinId,
  type ModelCatalogEntry,
  type ModelsListRequest,
  type ModelsListResponse,
  type ProviderStatus,
  type SafeConfig,
} from "@/apps/desktop/shared/ipc-contract.js";

import { useT, type Translate } from "../shared/i18n.js";
import { Button } from "../shared/Button.js";
import { InlineMessage, type MessageTone } from "../shared/InlineMessage.js";
import { Select } from "../shared/Select.js";
import { ProviderLogo } from "./ProviderLogo.js";

interface ModelsTabProps {
  config: SafeConfig;
  providers: ProviderStatus[];
  onPatchConfig(patch: Parameters<typeof window.requigami.writeConfig>[0]): void;
}

type CatalogState =
  | { status: "loading" }
  | { status: "ready"; response: ModelsListResponse }
  | { status: "unavailable" }
  | { status: "error" };

const CUSTOM_MODEL_OPTION = "__custom__";
const COMPATIBLE_PROVIDER_ID = "openai-compatible";
const CATALOG_BUILTIN_IDS: readonly string[] = MODEL_CATALOG_BUILTIN_IDS;

function isCatalogBuiltinId(id: string): id is ModelCatalogBuiltinId {
  return CATALOG_BUILTIN_IDS.includes(id);
}

/** What a list adds to a model's name: a date (`-20251001`, `-2024-12-17`, `-0125`) or Ollama's tag. */
const MODEL_VERSION = /^(?:-\d[\d-]{3,9}|:latest)$/;

/** Whether a provider's own list has this model, under its name or a version of it. */
function lists(live: readonly ModelCatalogEntry[], modelId: string): boolean {
  return live.some(
    ({ id }) =>
      id === modelId || (id.startsWith(modelId) && MODEL_VERSION.test(id.slice(modelId.length))),
  );
}

/** A provider publishes a model under its name, or under that name and a date. */
function publishes(provider: ProviderStatus, modelId: string): boolean {
  return provider.models.some(({ id }) => modelId === id || modelId.startsWith(`${id}-`));
}

/**
 * The model that goes with a provider just chosen, or null when only the person
 * knows it: the provider lists none, and the current one is another provider's.
 */
export function modelForProvider(
  next: ProviderStatus | undefined,
  currentModel: string,
  providers: readonly ProviderStatus[] = [],
  /** What the current provider answers: the lists built into the app are short. */
  live: readonly ModelCatalogEntry[] = [],
): string | null {
  if (!next || publishes(next, currentModel)) return currentModel;
  const own = next.models.find((model) => model.recommended) ?? next.models[0];
  if (own) return own.id;
  const isAnother =
    // Not read, for want of a key or of a network: nothing says that the model
    // is not the current provider's, and it most likely is.
    live.length === 0 ||
    lists(live, currentModel) ||
    providers.some((provider) => publishes(provider, currentModel));
  return isAnother ? null : currentModel;
}

export function modelCatalogRequest(
  providerId: SafeConfig["defaultProvider"],
  firstEndpointId: string | undefined,
): ModelsListRequest | undefined {
  if (providerId === COMPATIBLE_PROVIDER_ID) {
    return firstEndpointId === undefined ? undefined : { kind: "endpoint", id: firstEndpointId };
  }
  return isCatalogBuiltinId(providerId) ? { kind: "builtin", id: providerId } : undefined;
}

function describeListedModels({ models, truncated }: ModelsListResponse, t: Translate): string {
  if (models.length === 0) return t("settings.modelCatalogEmpty");
  const count = String(models.length);
  if (models.length === 1) return t("settings.modelCatalogReadyOne", { count });
  return truncated
    ? t("settings.modelCatalogReadyTruncated", { count })
    : t("settings.modelCatalogReady", { count });
}

export function describeModelCatalog(state: CatalogState, t: Translate = (key) => key): string {
  if (state.status === "loading") return t("settings.modelCatalogLoading");
  if (state.status === "unavailable") return t("settings.modelCatalogNoEndpoint");
  if (state.status === "error") return t("settings.modelCatalogError");

  const { response } = state;
  if (response.outcome === "ok") return describeListedModels(response, t);
  if (response.outcome === "unsupported") return t("settings.modelCatalogUnsupported");
  if (response.outcome === "key_locked") return t("settings.modelCatalogLocked");
  if (response.outcome === "invalid_configuration") return t("settings.baseUrlScheme");
  if (response.outcome === "missing_configuration") {
    return response.missing && response.missing.length > 0
      ? t("settings.modelCatalogMissing", { list: response.missing.join(", ") })
      : t("settings.modelCatalogMissingUnknown");
  }
  return t("settings.modelCatalogError");
}

export function modelCatalogTone(state: CatalogState): MessageTone {
  if (state.status === "loading") return "pending";
  if (state.status === "error") return "error";
  if (state.status === "unavailable") return "info";

  const { response } = state;
  if (response.outcome === "ok") return response.models.length === 0 ? "warning" : "success";
  if (response.outcome === "unsupported") return "info";
  return "warning";
}

/** The identifier typed by hand, never an empty one: every rewrite would fail. */
function ModelIdRow(
  props: Readonly<{
    modelId: string;
    isNeeded: boolean;
    /** The provider gave its whole list, and the saved model is not in it. */
    isNotListed: boolean;
    onCommit(modelId: string): void;
  }>,
): React.JSX.Element {
  const t = useT();
  const noteId = useId();
  const [isMissing, setIsMissing] = useState(false);
  const isDescribed = isMissing || props.isNotListed;
  return (
    <label className="settings-group-row settings-group-row-entering">
      <span className="settings-row-icon">
        <Hash size={18} strokeWidth={1.7} aria-hidden />
      </span>
      <span className="settings-group-copy">
        <span className="settings-row-title">{t("settings.modelId")}</span>
        <span className="settings-row-detail">
          {t(props.isNeeded ? "settings.modelIdNeeded" : "settings.modelIdDetail")}
        </span>
        {isMissing && (
          <span className="settings-row-error" id={noteId} role="alert">
            {t("onboarding.modelRequired")}
          </span>
        )}
        {!isMissing && props.isNotListed && (
          <span className="settings-row-warning" id={noteId} role="status">
            {t("settings.modelNotListed", { model: props.modelId })}
          </span>
        )}
      </span>
      <span className="settings-row-control">
        <input
          className="settings-input mono"
          key={props.modelId}
          defaultValue={props.modelId}
          aria-invalid={isMissing}
          aria-describedby={isDescribed ? noteId : undefined}
          onChange={() => {
            setIsMissing(false);
          }}
          onBlur={(event) => {
            const typed = event.target.value.trim();
            setIsMissing(typed === "");
            if (typed !== "" && typed !== props.modelId) props.onCommit(typed);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </span>
    </label>
  );
}

export function ModelsTab({
  config,
  providers,
  onPatchConfig,
}: Readonly<ModelsTabProps>): React.JSX.Element {
  const t = useT();
  /**
   * A provider chosen without a model to go with it. Saved as it is, it would
   * refuse every rewrite: it is saved with the model the person gives.
   */
  const [chosenProvider, setChosenProvider] = useState<SafeConfig["defaultProvider"] | null>(null);
  // Saved, it is no longer a choice to come back to when the command line picks
  // another provider.
  useEffect(() => {
    if (chosenProvider === config.defaultProvider) setChosenProvider(null);
  }, [chosenProvider, config.defaultProvider]);
  const needsModel = chosenProvider !== null && chosenProvider !== config.defaultProvider;
  const provider = needsModel ? chosenProvider : config.defaultProvider;
  const modelId = needsModel ? "" : config.defaultModel;
  const firstEndpointId = Object.keys(config.providers ?? {})[0];
  const request = useMemo(
    () => modelCatalogRequest(provider, firstEndpointId),
    [provider, firstEndpointId],
  );
  const [catalog, setCatalog] = useState<CatalogState>({ status: "loading" });
  const [custom, setCustom] = useState(false);
  const requestSequence = useRef(0);

  const loadCatalog = useCallback(() => {
    requestSequence.current += 1;
    const sequence = requestSequence.current;
    if (request === undefined) {
      setCatalog({ status: "unavailable" });
      return;
    }

    setCatalog({ status: "loading" });
    void window.requigami
      .listModels(request)
      .then((response) => {
        if (requestSequence.current === sequence) setCatalog({ status: "ready", response });
      })
      .catch(() => {
        if (requestSequence.current === sequence) setCatalog({ status: "error" });
      });
  }, [request]);

  useEffect(() => {
    setCustom(false);
    loadCatalog();
    return () => {
      requestSequence.current += 1;
    };
  }, [loadCatalog]);

  const liveModels =
    catalog.status === "ready" && catalog.response.outcome === "ok" ? catalog.response.models : [];
  const hasLiveCatalog = liveModels.length > 0;
  const known = liveModels.some((model) => model.id === modelId);
  const typing = custom || !hasLiveCatalog || !known;
  const isWholeCatalog =
    hasLiveCatalog && catalog.status === "ready" && !catalog.response.truncated;
  const loading = catalog.status === "loading";

  const chooseModel = (defaultModel: string): void => {
    onPatchConfig(needsModel ? { defaultProvider: provider, defaultModel } : { defaultModel });
  };

  return (
    <>
      <section className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-subhead">{t("settings.models.routing")}</h3>
        </div>
        <div className="settings-group">
          <div className="settings-group-rows">
            <div className="settings-group-row">
              <ProviderLogo providerId={provider} label={provider} />
              <span className="settings-group-copy">
                <span className="settings-row-title">{t("settings.defaultProvider")}</span>
                <span className="settings-row-detail">{t("settings.defaultProviderDetail")}</span>
              </span>
              <span className="settings-row-control">
                <Select
                  value={provider}
                  ariaLabel={t("settings.defaultProvider")}
                  onChange={(value) => {
                    const defaultProvider = value as SafeConfig["defaultProvider"];
                    setCustom(false);
                    if (defaultProvider === config.defaultProvider) {
                      setChosenProvider(null);
                      return;
                    }
                    const next = providers.find(({ id }) => id === defaultProvider);
                    const defaultModel = modelForProvider(
                      next,
                      config.defaultModel,
                      providers,
                      liveModels,
                    );
                    if (defaultModel === null) {
                      setChosenProvider(defaultProvider);
                      return;
                    }
                    setChosenProvider(null);
                    onPatchConfig({ defaultProvider, defaultModel });
                  }}
                  options={providers.map(({ id, label }) => ({ value: id, label }))}
                />
              </span>
            </div>

            <div className="settings-group-row">
              <span className="settings-row-icon">
                <Sparkles size={18} strokeWidth={1.7} aria-hidden />
              </span>
              <span className="settings-group-copy">
                <span className="settings-row-title">{t("settings.defaultModel")}</span>
                <span className="settings-row-detail">{t("settings.defaultModelDetail")}</span>
              </span>
              <span className="settings-row-control">
                <Select
                  value={typing ? CUSTOM_MODEL_OPTION : modelId}
                  disabled={!hasLiveCatalog}
                  ariaLabel={t("settings.defaultModel")}
                  onChange={(value) => {
                    if (value === CUSTOM_MODEL_OPTION) {
                      setCustom(true);
                      return;
                    }
                    setCustom(false);
                    chooseModel(value);
                  }}
                  options={[
                    ...liveModels.map((model) => ({ value: model.id, label: model.name })),
                    { value: CUSTOM_MODEL_OPTION, label: t("settings.otherModel") },
                  ]}
                />
              </span>
            </div>

            {typing && (
              <ModelIdRow
                key={provider}
                modelId={modelId}
                isNeeded={needsModel}
                isNotListed={isWholeCatalog && modelId !== "" && !lists(liveModels, modelId)}
                onCommit={chooseModel}
              />
            )}
          </div>

          <div className="settings-group-foot settings-group-foot-split">
            <InlineMessage tone={modelCatalogTone(catalog)}>
              {describeModelCatalog(catalog, t)}
            </InlineMessage>
            <div className="settings-actions">
              <Button
                variant="neutral"
                onClick={loadCatalog}
                disabled={loading}
                aria-busy={loading}
                aria-label={t("settings.refreshModels")}
                title={t("settings.refreshModels")}
              >
                <RefreshCw size={13} className={loading ? "spin" : undefined} aria-hidden />
                {t("settings.refresh")}
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-subhead">{t("settings.models.rewriting")}</h3>
        </div>
        <div className="settings-group">
          <div className="settings-group-rows">
            <div className="settings-group-row">
              <span className="settings-row-icon">
                <Gauge size={18} strokeWidth={1.7} aria-hidden />
              </span>
              <span className="settings-group-copy">
                <span className="settings-row-title">{t("settings.defaultLevel")}</span>
                <span className="settings-row-detail">{t("settings.defaultLevelDetail")}</span>
              </span>
              <span className="settings-row-control">
                <Select
                  value={config.defaultLevel}
                  ariaLabel={t("settings.defaultLevel")}
                  onChange={(value) => {
                    onPatchConfig({
                      defaultLevel: value as SafeConfig["defaultLevel"],
                    });
                  }}
                  options={REPROMPT_LEVEL_IDS.map((level) => ({ value: level, label: level }))}
                />
              </span>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
