import { BrandMark } from "../shared/BrandMark.js";
import {
  type ComponentType,
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  CircleArrowUp,
  Cpu,
  Fingerprint,
  Globe2,
  KeyRound,
  Plus,
  ReceiptText,
  SlidersHorizontal,
  SquareTerminal,
  Stethoscope,
  Type,
  UserRound,
  Waypoints,
} from "lucide-react";
import {
  HIDDEN_VALUE,
  isEndpointAddress,
  isEndpointId,
  isKeyVariableName,
  SETTINGS_TAB_IDS,
  type SettingsTabId,
  type DesktopUpdateState,
  type DoctorReport,
  type EndpointDraft,
  type PermissionsState,
  type ProviderStatus,
  type ProviderTestRequest,
  type ProviderTestResponse,
  type SafeConfig,
  type ShortcutIntent,
  type ShortcutStateInfo,
} from "@/apps/desktop/shared/ipc-contract.js";

import { AgentsTab } from "./AgentsTab.js";
import { CostsTab } from "./CostsTab.js";
import { DiagnosticTab } from "./DiagnosticTab.js";
import { ModelsTab } from "./ModelsTab.js";
import { ProfilesTab } from "./ProfilesTab.js";
import {
  BuiltinProviderRow,
  CANCEL_KEY,
  DefaultProviderBadge,
  ProviderTestButton,
  ProviderTestResult,
  builtinTestRequest,
  findDefaultProviderRow,
} from "./ProviderRow.js";
import { useT, useWindowTitle, type Translate } from "../shared/i18n.js";
import { Button } from "../shared/Button.js";
import { InlineMessage } from "../shared/InlineMessage.js";
import { ipcFailureMessage } from "../shared/ipc-failure.js";
import { ProviderLogo } from "./ProviderLogo.js";
import { PreferencesTab } from "./PreferencesTab.js";
import { UpdatesTab } from "./UpdatesTab.js";
import { useDrafts } from "./useDrafts.js";
import { WindowTitleBar } from "../shared/WindowTitleBar.js";
import { useNewestValue } from "../shared/useNewestValue.js";
import { version } from "@/version.js";

// La liste vit dans le contrat : la capsule ouvre les Réglages sur l'un d'eux.
const TABS = SETTINGS_TAB_IDS;
type Tab = SettingsTabId;
const SETTINGS_NAV_ITEM_HEIGHT = 36;
const SETTINGS_NAV_GAP = 2;

export function settingsNavIndicatorOffset(tab: Tab): number {
  return TABS.indexOf(tab) * (SETTINGS_NAV_ITEM_HEIGHT + SETTINGS_NAV_GAP);
}

export function initialSettingsTab(search: string = window.location.search): Tab {
  const requested = new URLSearchParams(search).get("tab");
  return TABS.includes(requested as Tab) ? (requested as Tab) : "profiles";
}

export function settingsTabClass(base: string, entering: boolean): string {
  return entering ? `${base} settings-tab-entering` : base;
}

const TAB_META: Record<
  Tab,
  {
    icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
    titleKey: string;
    detailKey: string;
  }
> = {
  profiles: {
    icon: UserRound,
    titleKey: "settings.nav.profiles",
    detailKey: "settings.profiles.detail",
  },
  providers: {
    icon: Waypoints,
    titleKey: "settings.nav.providers",
    detailKey: "settings.providers.detail",
  },
  models: {
    icon: Cpu,
    titleKey: "settings.nav.models",
    detailKey: "settings.models.detail",
  },
  costs: {
    icon: ReceiptText,
    titleKey: "settings.nav.costs",
    detailKey: "settings.costs.detail",
  },
  agents: {
    icon: SquareTerminal,
    titleKey: "settings.nav.agents",
    detailKey: "settings.agents.detail",
  },
  preferences: {
    icon: SlidersHorizontal,
    titleKey: "settings.nav.preferences",
    detailKey: "settings.preferences.detail",
  },
  updates: {
    icon: CircleArrowUp,
    titleKey: "settings.nav.updates",
    detailKey: "settings.updates.detail",
  },
  diagnostic: {
    icon: Stethoscope,
    titleKey: "settings.nav.diagnostic",
    detailKey: "settings.diagnostic.detail",
  },
};

/**
 * Settings surface (DESKTOP.md lot 5): five horizontal tabs, no sidebar.
 * Parity with `rp config`, `rp doctor`, `rp auth status` — everything goes
 * through the IPC contract; no API key is ever displayed, only
 * configured/absent states (§2.2).
 */
export function SettingsApp(): React.JSX.Element {
  const t = useT();
  useWindowTitle("main.settingsTitle");
  const [tab, setTab] = useState<Tab>(() => initialSettingsTab());
  const [tabSwitched, setTabSwitched] = useState(false);
  const {
    value: config,
    showSaved: showConfig,
    showRead: showConfigRead,
  } = useNewestValue<SafeConfig | null>(null);
  // La lecture peut échouer : un fichier de configuration modifié à la main qui
  // ne se lit plus. Sans cet état, les onglets qui en dépendent restaient vides,
  // la barre d'état annonçait une lecture sans fin, et le rejet n'était
  // rattrapé nulle part.
  const [configError, setConfigError] = useState<string | null>(null);
  const {
    value: knownProviders,
    showSaved: showProviders,
    showRead: showProvidersRead,
  } = useNewestValue<ProviderStatus[] | null>(null);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const { value: shortcuts, showRead: showShortcutsRead } =
    useNewestValue<ShortcutStateInfo | null>(null);
  const { value: permissions, showRead: showPermissionsRead } =
    useNewestValue<PermissionsState | null>(null);
  const [permissionsFailed, setPermissionsFailed] = useState(false);
  const { value: doctor, showRead: showReport } = useNewestValue<DoctorReport | null>(null);
  const [doctorRunning, setDoctorRunning] = useState(false);
  // Le diagnostic lui-même peut échouer : `doctor:run` traverse la
  // configuration, le trousseau et chaque adaptateur. Sans cet état, un rejet
  // laissait l'onglet sur « Lancez le diagnostic » pour toujours, et la
  // promesse rejetée n'était rattrapée nulle part.
  const [doctorFailed, setDoctorFailed] = useState(false);
  const {
    value: updates,
    showSaved: showUpdates,
    showRead: showUpdatesRead,
  } = useNewestValue<DesktopUpdateState | null>(null);
  // What was asked for and did not happen, until something else is asked for: a
  // choice that nothing had saved looked saved. Here and not in the tabs: a tab
  // goes away when another one opens, and the refusal of a key takes the time of
  // a request to come back.
  const [failure, setFailure] = useState<string | null>(null);
  const drafts = useDrafts();

  const openTab = useCallback(
    (next: Tab) => {
      if (next === tab) return;
      setTab(next);
      setTabSwitched(true);
    },
    [tab],
  );

  const readConfig = useCallback(() => {
    showConfigRead(window.requigami.readConfig()).catch((cause: unknown) => {
      setConfigError(ipcFailureMessage(cause));
    });
  }, [showConfigRead]);

  const readProviders = useCallback(() => {
    showProvidersRead(window.requigami.providersStatus()).catch((cause: unknown) => {
      setProvidersError(ipcFailureMessage(cause));
    });
  }, [showProvidersRead]);

  const readShortcuts = useCallback(() => {
    // Nothing is lost without an answer: the last one stays, and coming back to
    // the window asks again.
    showShortcutsRead(window.requigami.shortcutsState()).catch(() => undefined);
  }, [showShortcutsRead]);

  const readPermissions = useCallback(async () => {
    try {
      await showPermissionsRead(window.requigami.permissionsState());
      setPermissionsFailed(false);
    } catch {
      setPermissionsFailed(true);
    }
  }, [showPermissionsRead]);

  useEffect(() => {
    // What changes outside the application: a shortcut, a permission granted in
    // the system's settings, a setting written by `rp config set`, a key that
    // `rp auth` saved or removed. Read again on coming back, the only moment
    // when the answer exists; without one, the last answer stays.
    const readFromOutside = (): void => {
      readConfig();
      readProviders();
      readShortcuts();
      void readPermissions();
    };
    readFromOutside();
    window.addEventListener("focus", readFromOutside);
    return () => {
      window.removeEventListener("focus", readFromOutside);
    };
  }, [readConfig, readPermissions, readProviders, readShortcuts]);

  // A check or a download goes on without this window, and may have started before it.
  useEffect(() => {
    const unsubscribe = window.requigami.onUpdatesChanged(showUpdates);
    // Without an answer, the tab says that nothing was checked, and offers to do it.
    showUpdatesRead(window.requigami.updatesState()).catch(() => undefined);
    return unsubscribe;
  }, [showUpdates, showUpdatesRead]);

  useEffect(() => window.requigami.onSettingsTabAsked(openTab), [openTab]);

  // A field saves itself when it is left, and closing the window does not leave
  // it: the value being typed was lost.
  useEffect(() => {
    const leaveField = (): void => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    };
    window.addEventListener("beforeunload", leaveField);
    return () => {
      window.removeEventListener("beforeunload", leaveField);
    };
  }, []);

  const runDoctor = useCallback(() => {
    setDoctorRunning(true);
    setDoctorFailed(false);
    void showReport(window.requigami.runDoctor())
      .catch(() => {
        // Le rapport précédent reste affiché s'il y en avait un : il décrit
        // encore la dernière mesure réussie, et l'effacer remplacerait une
        // information datée par rien du tout. Le message d'état dit, lui, que
        // cette exécution-ci n'a pas abouti.
        setDoctorFailed(true);
      })
      .finally(() => {
        setDoctorRunning(false);
      });
  }, [showReport]);

  /**
   * Le diagnostic est rejoué à chaque entrée dans l'onglet, pas une seule fois
   * par fenêtre.
   *
   * Depuis qu'un échec renvoie vers Réglages ou Providers pour être corrigé, le
   * trajet normal est : constater, réparer ailleurs, revenir. Un rapport figé
   * au premier affichage montrerait encore le défaut qu'on vient de réparer, ce
   * qui se lit comme une réparation sans effet. La mesure est locale — fichier
   * de configuration, trousseau, `validateConfiguration()` de chaque
   * adaptateur — et n'ouvre aucune connexion.
   */
  useEffect(() => {
    if (tab !== "diagnostic") return;
    runDoctor();
  }, [runDoctor, tab]);

  const patchConfig = useCallback(
    (patch: Parameters<typeof window.requigami.writeConfig>[0]) => {
      setFailure(null);
      window.requigami
        .writeConfig(patch)
        .then((nextConfig) => {
          showConfig(nextConfig);
          if (patch.desktopShortcuts !== undefined) readShortcuts();
        })
        .catch((cause: unknown) => {
          setFailure(t("settings.notSaved", { reason: ipcFailureMessage(cause) }));
        });
    },
    [readShortcuts, showConfig, t],
  );

  /** Says that an action failed: the button seemed to do nothing. */
  const attempt = useCallback(
    (action: Promise<unknown>) => {
      setFailure(null);
      action.catch(() => {
        setFailure(t("settings.remedy.actionFailed"));
      });
    },
    [t],
  );

  const checkForUpdates = (): void => {
    attempt(window.requigami.checkForUpdates());
  };

  // The raw accelerator, not the main process's label: the row compares it to
  // the configured choice, and comparing two strings produced by two different
  // formatters is a false mismatch waiting to happen. Null until the main
  // process has registered them: nothing is refused yet.
  const activeShortcut = (intent: ShortcutIntent): string | null =>
    shortcuts === null
      ? null
      : (shortcuts.registered.find((entry) => entry.intent === intent)?.accelerator ?? "");
  const rejectedShortcuts = shortcuts?.rejected ?? [];
  const conflictingShortcuts = shortcuts?.conflicts ?? [];
  const hasNoShortcut = shortcuts !== null && shortcuts.registered.length === 0;
  const providers = knownProviders ?? [];
  const configuredProviderCount = providers.filter((provider) => provider.configured).length;
  const activeTab = TAB_META[tab];
  // Once read, the settings stay on screen: a file that stops being readable
  // refuses the next change, which says so.
  const unreadable = config === null ? configError : null;
  // Until they are read, the empty list of providers has to be explained.
  const topMessage = failure ?? (knownProviders === null ? providersError : null);

  function permissionDetail(): string {
    if (permissionsFailed) return t("settings.permissionsUnreadable");
    if (permissions?.reason !== undefined) {
      const refused = permissions.permissionMissing && !permissions.accessibility;
      return refused
        ? `${permissions.reason} ${t("settings.accessibilityAlreadyTicked")}`
        : permissions.reason;
    }
    if (permissions?.canReplace === true) {
      // « Accessibilité et Automatisation » sont des mots de macOS : ailleurs,
      // rien n'a été accordé, la capture marche simplement.
      return t(
        window.requigami.platform === "darwin"
          ? "settings.permissionsGranted"
          : "settings.captureAvailable",
      );
    }
    return t("settings.permissionsNeeded");
  }

  function configStatus(): string {
    if (config !== null) {
      return `${config.defaultProvider} · ${config.defaultModel}`;
    }
    return t(configError === null ? "settings.loadingConfig" : "settings.configUnreadableStatus");
  }

  return (
    <main className="settings">
      <WindowTitleBar>
        <span className="settings-ready">{t("settings.ready")}</span>
      </WindowTitleBar>

      <div className="settings-shell">
        <aside className="settings-sidebar">
          <div className="settings-brand">
            <div className="settings-brand-heading">
              <BrandMark />
              <span className="settings-brand-name">requigami</span>
              <span className="settings-brand-version">{version}</span>
            </div>
            <p>{t("settings.tagline")}</p>
          </div>

          <nav className="settings-nav" aria-label={t("settings.title")}>
            <span
              className="settings-nav-indicator"
              aria-hidden
              style={{
                transform: `translate3d(0, ${String(settingsNavIndicatorOffset(tab))}px, 0)`,
              }}
            />
            {TABS.map((label) => (
              <SettingsNavItem
                key={label}
                active={label === tab}
                meta={TAB_META[label]}
                onClick={() => {
                  openTab(label);
                  if (label === "updates" && (updates === null || updates.status === "idle")) {
                    checkForUpdates();
                  }
                }}
              />
            ))}
          </nav>

          <ContextPanel config={config} configuredProviderCount={configuredProviderCount} />
        </aside>

        <section className="settings-content">
          <header className="settings-screen-header">
            <div key={tab} className={settingsTabClass("settings-screen-heading", tabSwitched)}>
              <h1>{t(activeTab.titleKey)}</h1>
              <p>{t(activeTab.detailKey)}</p>
            </div>
          </header>

          {/* Out of the part that scrolls: the setting refused may be at the very
              bottom, and the sentence is read without leaving it. */}
          {topMessage !== null && unreadable === null && (
            <InlineMessage tone="error" role="alert" className="settings-failure">
              {topMessage}
            </InlineMessage>
          )}

          <div key={tab} className={settingsTabClass("settings-panel", tabSwitched)}>
            {unreadable !== null && (
              <InlineMessage tone="error" role="alert" className="settings-config-notice">
                {t("settings.configUnreadable", { reason: unreadable })}
              </InlineMessage>
            )}

            {tab === "preferences" && config !== null && (
              <PreferencesTab
                captureShortcut={activeShortcut("capture")}
                inputShortcut={activeShortcut("input")}
                popoverShortcut={activeShortcut("popover")}
                replaceShortcut={activeShortcut("replace")}
                chooseShortcut={activeShortcut("choose")}
                rejectedShortcuts={rejectedShortcuts}
                conflictingShortcuts={conflictingShortcuts}
                shortcutsSuspended={shortcuts?.suspended ?? false}
                hasNoShortcut={hasNoShortcut}
                permissionDetail={permissionDetail()}
                canReplace={permissionsFailed ? false : (permissions?.canReplace ?? null)}
                permissionMissing={
                  // Only macOS has something to allow, and to ask again for.
                  permissionsFailed
                    ? window.requigami.platform === "darwin"
                    : (permissions?.permissionMissing ?? false)
                }
                onAskPermissions={() => {
                  attempt(window.requigami.requestPermissions().then(readPermissions));
                }}
                chosen={config.desktopShortcuts ?? {}}
                onChoose={(intent, accelerator) => {
                  patchConfig({
                    desktopShortcuts: {
                      ...(config.desktopShortcuts ?? {}),
                      [intent]: accelerator === "" ? undefined : accelerator,
                    },
                  });
                }}
                onResetShortcuts={() => {
                  patchConfig({ desktopShortcuts: {} });
                }}
                onRetestShortcuts={() => {
                  patchConfig({ desktopShortcuts: config.desktopShortcuts ?? {} });
                }}
                uiLocale={config.uiLocale}
                onChooseLanguage={(preference) => {
                  patchConfig({ uiLocale: preference });
                }}
                onOpenWelcomeTour={() => {
                  attempt(window.requigami.openWelcomeTour());
                }}
                keepOpenOnBlur={config.desktopKeepOpenOnBlur ?? true}
                timeoutMs={config.timeoutMs}
                maxOutputTokens={config.maxOutputTokens}
                fidelityMode={config.fidelityMode}
                outputLanguage={config.outputLanguage}
                onPatchConfig={patchConfig}
              />
            )}

            {tab === "providers" && config !== null && (
              <ProvidersTab
                providers={providers}
                config={config}
                onChanged={(response) => {
                  showConfig(response.config);
                  showProviders(response.providers);
                }}
                onProvidersChanged={showProviders}
                onInterrupted={readProviders}
                onFailure={setFailure}
                draft={drafts.endpoint}
                onDraftChange={drafts.setEndpoint}
              />
            )}

            {tab === "models" && config !== null && (
              <ModelsTab config={config} providers={providers} onPatchConfig={patchConfig} />
            )}

            {tab === "costs" && config !== null && (
              <CostsTab
                providers={providers}
                isKept={config.usageLog}
                onKeepChange={(usageLog) => {
                  patchConfig({ usageLog });
                }}
                onFailure={setFailure}
              />
            )}

            {tab === "profiles" && config !== null && (
              <ProfilesTab
                config={config}
                draft={drafts.profile}
                onDraftChange={drafts.setProfile}
                onFailure={setFailure}
                onSelectDefault={(id) => {
                  patchConfig({ defaultProfile: id });
                }}
              />
            )}

            {tab === "agents" && config !== null && (
              <AgentsTab
                reviewInApp={config.desktopReviewAgentDrafts ?? true}
                onReviewInAppChange={(desktopReviewAgentDrafts) => {
                  patchConfig({ desktopReviewAgentDrafts });
                }}
              />
            )}

            {tab === "diagnostic" && (
              <DiagnosticTab
                doctor={doctor}
                running={doctorRunning}
                failed={doctorFailed}
                onRunDoctor={runDoctor}
                onOpenTab={openTab}
                onFailure={setFailure}
              />
            )}

            {tab === "updates" && (
              <UpdatesTab
                state={updates}
                onCheck={checkForUpdates}
                onOpenDownload={() => {
                  attempt(window.requigami.openUpdateDownload());
                }}
                onInstall={() => {
                  attempt(window.requigami.installUpdate());
                }}
                onCancel={() => {
                  attempt(window.requigami.cancelUpdate());
                }}
                onRestart={() => {
                  attempt(window.requigami.restartToUpdate());
                }}
              />
            )}
          </div>
        </section>
      </div>

      <footer className="settings-statusbar">
        <span>{configStatus()}</span>
        <span>{t("settings.footer")}</span>
      </footer>
    </main>
  );
}

interface SettingsNavItemProps {
  active: boolean;
  meta: (typeof TAB_META)[Tab];
  onClick(): void;
}

function SettingsNavItem({
  active,
  meta,
  onClick,
}: Readonly<SettingsNavItemProps>): React.JSX.Element {
  const t = useT();
  const Icon = meta.icon;
  return (
    <button
      type="button"
      className={active ? "settings-nav-item settings-nav-item-active" : "settings-nav-item"}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      <Icon size={15} aria-hidden />
      {/* Le libellé traduit, pas la clé d'onglet : `label` est un identifiant
          interne, et l'afficher laissait « Modèles » dans une fenêtre anglaise. */}
      <span>{t(meta.titleKey)}</span>
    </button>
  );
}

interface ContextPanelProps {
  config: SafeConfig | null;
  configuredProviderCount: number;
}

function ContextPanel({
  config,
  configuredProviderCount,
}: Readonly<ContextPanelProps>): React.JSX.Element {
  const t = useT();
  return (
    <>
      <div className="settings-context">
        <div className="settings-context-title">{t("settings.context")}</div>
        <dl>
          <ContextRow
            label={t("settings.context.provider")}
            value={config?.defaultProvider ?? "—"}
          />
          <ContextRow
            label={t("settings.context.model")}
            value={config?.defaultModel ?? "—"}
            mono
          />
          <ContextRow label={t("settings.context.profile")} value={config?.defaultProfile ?? "—"} />
          <ContextRow label={t("settings.context.level")} value={config?.defaultLevel ?? "—"} />
        </dl>
      </div>
      <div className="settings-sidebar-note">
        {t(
          configuredProviderCount > 1
            ? "settings.providersConfiguredPlural"
            : "settings.providersConfigured",
          { count: String(configuredProviderCount) },
        )}
      </div>
    </>
  );
}

interface ContextRowProps {
  label: string;
  value: string;
  mono?: boolean;
}

function ContextRow({ label, value, mono = false }: Readonly<ContextRowProps>): React.JSX.Element {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={mono ? "mono" : undefined}>{value}</dd>
    </div>
  );
}

interface ProvidersTabProps {
  providers: ProviderStatus[];
  config: SafeConfig;
  onChanged(response: { config: SafeConfig; providers: ProviderStatus[] }): void;
  onProvidersChanged(providers: ProviderStatus[]): void;
  /** A change failed, perhaps half-way: the providers have to be read again. */
  onInterrupted(): void;
  /** What went wrong, said by the window; `null` once something else is asked. */
  onFailure(message: string | null): void;
  /** Held by the window: this tab goes away as soon as another one opens. */
  draft: EndpointDraft | null;
  onDraftChange: Dispatch<SetStateAction<EndpointDraft | null>>;
}

/** What stands between this endpoint form and a working provider. */
export function findEndpointProblem(
  form: EndpointDraft,
  takenIds: readonly string[],
  t: Translate = (key) => key,
): string | undefined {
  // A saved one keeps its identifier, and its field is locked.
  if (form.mode === "create") {
    const id = form.id.trim();
    if (!id) return t("settings.identifierMissing");
    if (!isEndpointId(id)) return t("settings.identifierFormat");
    if (takenIds.includes(id)) return t("settings.identifierTaken");
  }
  if (!isEndpointAddress(form.baseUrl.trim())) return t("settings.baseUrlScheme");
  const keyVariable = form.apiKeyEnv.trim();
  // A saved name that is not shown stays as long as its field is left alone.
  const untouched = form.mode === "update" && keyVariable === HIDDEN_VALUE;
  if (keyVariable && !untouched && !isKeyVariableName(keyVariable)) {
    return t("settings.keyVariableFormat");
  }
  return undefined;
}

function ProvidersTab(props: Readonly<ProvidersTabProps>): React.JSX.Element {
  const t = useT();
  const [editing, setEditing] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  // Removing a key destroys it: the keychain has no undo, and an API key
  // cannot be read back from the provider once created. Both destructive
  // actions here ask first.
  const [confirming, setConfirming] = useState<string | null>(null);
  const { draft: form, onDraftChange: setForm, onFailure } = props;
  const [busy, setBusy] = useState(false);
  // One check at a time, and only ever the one that was asked for. Two running
  // together would race their results onto the same rows, and a second click on
  // a row already running would test the same thing twice for one answer.
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ProviderTestResponse>>({});

  const endpoints = Object.entries(props.config.providers ?? {});
  const keyProviders = props.providers.filter((provider) => provider.requiresApiKey);
  // One row at most: the tab says which provider is used, it does not choose it.
  const defaultRow = findDefaultProviderRow(
    props.config.defaultProvider,
    endpoints.map(([id]) => id),
  );

  function run(action: () => Promise<void>): void {
    setBusy(true);
    onFailure(null);
    // Anything that changes a key or an endpoint invalidates every verdict on
    // screen: a result kept next to the row it no longer describes is worse
    // than no result at all.
    setResults({});
    void action()
      .catch((cause: unknown) => {
        onFailure(ipcFailureMessage(cause));
        props.onInterrupted();
      })
      .finally(() => {
        setBusy(false);
      });
  }

  const saveKey = (provider: ProviderStatus): void => {
    run(async () => {
      const response = await window.requigami.saveCredential({
        provider: provider.id,
        secret,
        preferKeychain: provider.source === "environment",
      });
      // Cleared at once: a key left in a rendered field is a key on screen. Only
      // this one: another may have been pasted on another row meanwhile.
      setSecret((current) => (current === secret ? "" : current));
      setEditing((current) => (current === provider.id ? null : current));
      props.onProvidersChanged(response.providers);
    });
  };

  const removeKey = (provider: ProviderStatus): void => {
    run(async () => {
      const response = await window.requigami.deleteCredential({ provider: provider.id });
      props.onProvidersChanged(response.providers);
    });
  };

  const saveEndpoint = (): void => {
    if (!form) return;
    run(async () => {
      props.onChanged(
        await window.requigami.saveProvider({
          id: form.id.trim(),
          ...(form.name.trim() ? { name: form.name.trim() } : {}),
          baseUrl: form.baseUrl.trim(),
          ...(form.apiKeyEnv.trim() ? { apiKeyEnv: form.apiKeyEnv.trim() } : {}),
        }),
      );
      // Only what was saved is cleared: another provider may be open by now.
      setForm((current) => (current === form ? null : current));
    });
  };

  const runTest = (key: string, request: ProviderTestRequest): void => {
    if (testing !== null) return;
    setTesting(key);
    onFailure(null);
    void window.requigami
      .testProvider(request)
      .then((result) => {
        setResults((current) => ({ ...current, [key]: result }));
      })
      .catch((cause: unknown) => {
        onFailure(ipcFailureMessage(cause));
      })
      .finally(() => {
        setTesting(null);
      });
  };

  const builtinTest = (provider: ProviderStatus): (() => void) | undefined => {
    const request = builtinTestRequest(provider);
    if (!request) return undefined;
    return () => {
      runTest(`builtin:${request.id}`, request);
    };
  };

  const problem = form
    ? findEndpointProblem(
        form,
        endpoints.map(([id]) => id),
        t,
      )
    : undefined;

  return (
    <>
      <section className="provider-section">
        <div className="provider-section-head">
          <h3 className="settings-subhead">{t("settings.builtinProviders")}</h3>
        </div>
        <div className="provider-list">
          {keyProviders.map((provider) => (
            <BuiltinProviderRow
              key={provider.id}
              provider={provider}
              isDefault={defaultRow?.kind === "builtin" && defaultRow.id === provider.id}
              editing={editing === provider.id}
              confirming={confirming === provider.id}
              secret={secret}
              busy={busy}
              testing={testing === `builtin:${provider.id}`}
              testsBlocked={testing !== null}
              result={results[`builtin:${provider.id}`]}
              onTest={builtinTest(provider)}
              onSecretChange={setSecret}
              onStartEdit={() => {
                onFailure(null);
                setSecret("");
                setConfirming(null);
                setEditing(provider.id);
              }}
              onCancel={() => {
                onFailure(null);
                setSecret("");
                setEditing(null);
              }}
              onSave={() => {
                saveKey(provider);
              }}
              onStartRemove={() => {
                setConfirming(provider.id);
              }}
              onCancelRemove={() => {
                setConfirming(null);
              }}
              onRemove={() => {
                setConfirming(null);
                removeKey(provider);
              }}
            />
          ))}
        </div>
      </section>

      <section className="provider-section">
        <div className="provider-section-head">
          <h3 className="settings-subhead">{t("settings.compatibleProviders")}</h3>
          {!form && (
            <Button
              onClick={() => {
                onFailure(null);
                setForm({
                  mode: "create",
                  id: "local",
                  name: "",
                  baseUrl: "http://localhost:11434/v1",
                  apiKeyEnv: "",
                });
              }}
            >
              <Plus size={13} aria-hidden /> {t("settings.addProvider")}
            </Button>
          )}
        </div>
        {(endpoints.length > 0 || !form) && (
          <div className="provider-list">
            {endpoints.length === 0 && (
              <p className="provider-empty">{t("settings.noCustomProvider")}</p>
            )}
            {endpoints.map(([id, endpoint]) => {
              const testKey = `endpoint:${id}`;
              const testResult = results[testKey];
              const label = endpoint.name ?? id;
              return (
                <div key={id} className="provider-row">
                  <ProviderLogo providerId="endpoint" label={label} />
                  <span className="provider-copy">
                    <span className="settings-row-title provider-name">
                      <span className="provider-name-text">{label}</span>
                      {defaultRow?.kind === "endpoint" && defaultRow.id === id && (
                        <DefaultProviderBadge kind="endpoint" />
                      )}
                    </span>
                    <span className="settings-row-detail mono">{endpoint.baseUrl}</span>
                    <span className="settings-row-detail">
                      {endpoint.apiKeyEnv === undefined
                        ? t("settings.endpointNoKey")
                        : t("settings.keyFromEnv", { envName: endpoint.apiKeyEnv })}
                    </span>
                    {testResult !== undefined && testing !== testKey && (
                      <ProviderTestResult result={testResult} />
                    )}
                    {confirming === `endpoint:${id}` && (
                      <span className="settings-row-detail provider-confirm">
                        {t("settings.confirmRemoveEndpoint", { id })}
                      </span>
                    )}
                  </span>
                  <span className="provider-key-control">
                    {confirming !== `endpoint:${id}` && (
                      <ProviderTestButton
                        running={testing === testKey}
                        blocked={testing !== null || busy}
                        onTest={() => {
                          runTest(testKey, { kind: "endpoint", id });
                        }}
                      />
                    )}
                    <Button
                      variant="neutral"
                      onClick={() => {
                        onFailure(null);
                        setForm({
                          mode: "update",
                          id,
                          name: endpoint.name ?? "",
                          baseUrl: endpoint.baseUrl,
                          apiKeyEnv: endpoint.apiKeyEnv ?? "",
                        });
                      }}
                    >
                      {t("settings.edit")}
                    </Button>
                    {confirming === `endpoint:${id}` ? (
                      <>
                        <button
                          type="button"
                          className="chip chip-danger"
                          disabled={busy}
                          onClick={() => {
                            setConfirming(null);
                            run(async () => {
                              props.onChanged(await window.requigami.deleteProvider(id));
                            });
                          }}
                        >
                          {t("settings.confirm")}
                        </button>
                        <button
                          type="button"
                          className="chip"
                          onClick={() => {
                            setConfirming(null);
                          }}
                        >
                          {t(CANCEL_KEY)}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="chip"
                        disabled={busy}
                        onClick={() => {
                          setConfirming(`endpoint:${id}`);
                        }}
                      >
                        {t("settings.delete")}
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {form && (
          <EndpointForm
            form={form}
            problem={problem}
            busy={busy}
            onChange={setForm}
            onCancel={() => {
              setForm(null);
              onFailure(null);
            }}
            onSave={saveEndpoint}
          />
        )}
      </section>

      <p className="settings-note muted">{t("settings.providerTestNote")}</p>

      <p className="settings-warning settings-soft-warning">{t("settings.keysNote")}</p>
    </>
  );
}

interface EndpointFormProps {
  form: EndpointDraft;
  problem: string | undefined;
  busy: boolean;
  onChange(next: EndpointDraft): void;
  onCancel(): void;
  onSave(): void;
}

function EndpointForm(props: Readonly<EndpointFormProps>): React.JSX.Element {
  const t = useT();
  const { form } = props;
  const field = (
    title: string,
    detail: string,
    value: string,
    key: "id" | "name" | "baseUrl" | "apiKeyEnv",
    Icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>,
    mono = true,
    disabled = false,
  ): React.JSX.Element => (
    <label className="settings-group-row">
      <span className="settings-row-icon">
        <Icon size={16} aria-hidden />
      </span>
      <span className="settings-group-copy">
        <span className="settings-row-title">{title}</span>
        <span className="settings-row-detail">{detail}</span>
      </span>
      <span className="settings-row-control">
        <input
          className={mono ? "settings-input mono" : "settings-input"}
          value={value}
          disabled={disabled || props.busy}
          onChange={(event) => {
            props.onChange({ ...form, [key]: event.target.value, typed: true });
          }}
        />
      </span>
    </label>
  );

  return (
    <div className="settings-group provider-form">
      {field(
        t("settings.identifier"),
        t("settings.endpointIdDetail"),
        form.id,
        "id",
        Fingerprint,
        true,
        form.mode === "update",
      )}
      {field(
        t("settings.endpointNameLabel"),
        t("settings.endpointNameDetail"),
        form.name,
        "name",
        Type,
        false,
        false,
      )}
      {field(
        t("settings.endpointBaseUrlLabel"),
        t("settings.endpointBaseUrlDetail"),
        form.baseUrl,
        "baseUrl",
        Globe2,
        true,
        false,
      )}
      {field(
        t("settings.endpointKeyEnvLabel"),
        t("settings.endpointKeyEnvDetail"),
        form.apiKeyEnv,
        "apiKeyEnv",
        KeyRound,
        true,
        false,
      )}
      <div className="settings-group-foot settings-group-foot-split provider-form-foot">
        {props.problem !== undefined ? (
          <InlineMessage tone="warning" role="alert">
            {props.problem}
          </InlineMessage>
        ) : (
          <span className="settings-note muted">
            {t(
              form.mode === "update" ? "settings.providerFormEdit" : "settings.providerFormCreate",
            )}
          </span>
        )}
        <div className="settings-actions provider-form-actions">
          <Button variant="neutral" disabled={props.busy} onClick={props.onCancel}>
            {t(CANCEL_KEY)}
          </Button>
          <Button disabled={props.problem !== undefined || props.busy} onClick={props.onSave}>
            {t("settings.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}
