import process from "node:process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { executeReprompt } from "@/application/reprompt.js";
import {
  hydrateCredentials,
  isCredentialStored,
  login,
  logout,
  supportsSecureCredentialStorage,
  type StoredKeyCheck,
} from "@/auth/credentials.js";
import { trackLaunchKeys, withLatestKey, type LaunchKeys } from "@/auth/launch-keys.js";
import {
  configPath,
  loadConfig,
  loadUserConfig,
  saveConfig,
  DEFAULT_CONFIG,
} from "@/config/loader.js";
import {
  createInitConfig,
  evaluateSetupState,
  type CompatibleProviderInput,
} from "@/config/setup.js";
import { getFallbackModelForProvider } from "@/models/presets.js";
import { profileDescription, profileProblemText } from "@/i18n/catalog-labels.js";
import { DESKTOP_MESSAGES } from "@/i18n/desktop/index.js";
import { createTranslator } from "@/i18n/translate.js";
import type { Config } from "@/config/schema.js";
import {
  getProviderDefinition,
  getProviderEnvName,
  isCredentialProvider,
  listProviderDefinitions,
  DEFAULT_PROVIDER_ID,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  type BuiltinProvider,
  type CredentialProvider,
  type InitProvider,
} from "@/providers/catalog.js";
import {
  HIDDEN_VALUE,
  isEndpointId,
  isKeyVariableName,
  keptKeyVariable,
  shownKeyVariable,
} from "@/providers/endpoint-rules.js";
import { createProvider } from "@/providers/registry.js";
import type { ProviderAdapter, ProviderHealth } from "@/core/types.js";
import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import { AUTO_PROFILE_ID } from "@/profiles/profile-ids.js";
import { listProfiles } from "@/profiles/registry.js";
import { getProfileOrigin, loadProfileCatalog } from "@/profiles/catalog.js";
import { CUSTOM_PROFILE_SCHEMA_VERSION, type CustomProfile } from "@/profiles/custom.js";
import {
  PROFILE_FILE_EXTENSION,
  createLocalProfile,
  deleteLocalProfile,
  readLocalProfile,
  updateLocalProfile,
} from "@/profiles/local-store.js";
import { duplicateProfile, exportProfile } from "@/profiles/transfer.js";
import {
  CapsulePaintedRequestSchema,
  CapsuleResizeRequestSchema,
  ConfigWriteRequestSchema,
  CURRENT_WELCOME_TOUR_VERSION,
  CredentialDeleteRequestSchema,
  CredentialSaveRequestSchema,
  EmptyRequestSchema,
  LocaleReadRequestSchema,
  ModelsListRequestSchema,
  OnboardingCompleteRequestSchema,
  OpenPermissionSettingsRequestSchema,
  MODEL_CATALOG_LIMIT,
  ProviderDeleteRequestSchema,
  ProviderSaveRequestSchema,
  ProviderTestRequestSchema,
  ProfileDuplicateRequestSchema,
  ProfileExportRequestSchema,
  ProfileIdRequestSchema,
  ProfileSaveRequestSchema,
  RepromptCancelRequestSchema,
  RepromptStartRequestSchema,
  WindowOpenSettingsRequestSchema,
  type DoctorReport,
  type DesktopUpdateState,
  type ProfileCatalogResponse,
  type ProfileDetail,
  type CapsuleOpenedPayload,
  type ModelCatalogEntry,
  type ModelsListRequest,
  type ModelsListResponse,
  type OnboardingStateResponse,
  type ProviderStatus,
  type ProviderTestOutcome,
  type ProviderTestRequest,
  type ProviderTestResponse,
  type SafeConfig,
  type ShortcutStateInfo,
  type SettingsTabId,
  type SystemPermissionPane,
  type LoginItemState,
} from "@/apps/desktop/shared/ipc-contract.js";
import { RepromptService, type RunEventSender } from "./reprompt-service.js";
import { createSetupMemory, registerFirstRunHandlers, type SetupMemory } from "./ipc-first-run.js";
import { registerAppWindowHandlers, type AppWindowIpcDependencies } from "./ipc-app-window.js";
import { registerResultHandlers } from "./ipc-result.js";
import { registerSettingsDraftHandlers } from "./ipc-settings-drafts.js";
import { listProviderStatuses, modelsForProvider } from "./provider-statuses.js";
import { buildDoctorReport, formatDoctorReport } from "./doctor.js";
import { failuresAsSentences, rendererFailure } from "./ipc-failures.js";
import type { CaptureService } from "./capture-service.js";
import { writeClipboard, type WritableClipboard } from "./clipboard-write.js";
import type { PasteHooks } from "./paste.js";
import { isPermissionMissing, type PermissionsReport } from "./permissions.js";
import { mainLocale, t } from "./i18n.js";
import { configChanges, type ChangeConfig } from "./config-changes.js";
import { applySavedPreferences } from "./saved-preferences.js";
import type { AgentDrafts } from "./agent-drafts.js";
import { registerAgentsHandlers, type DesktopAgents } from "./agents.js";
import { registerUsageHandlers } from "./ipc-usage.js";
import { accountHome } from "@/shell/detector.js";
import { version } from "@/version.js";

/**
 * IPC handlers — registration only (DESKTOP.md §8.1). Channel names and
 * payload schemas are defined once in `desktop/shared/`; this file wires them
 * to the business engine. Every incoming message is validated by its Zod
 * schema before use: the renderer is untrusted.
 *
 * Electron-free on purpose (the real `ipcMain` and `clipboard` are injected
 * by `index.ts`) so the whole contract is unit-testable without a runtime.
 */

export interface IpcEventLike {
  readonly sender: RunEventSender;
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: IpcEventLike, payload: unknown) => unknown): void;
}

/** Les crochets du collage (`hideCapsule`, le bandeau…) : voir `paste.ts`. */
export interface DesktopIpcDependencies extends PasteHooks, AppWindowIpcDependencies {
  ipcMain: IpcMainLike;
  clipboard: WritableClipboard;
  /** The page closes the capsule; to paste, it is `hideCapsule` (`paste.ts`). */
  closeCapsule?: () => Promise<void>;
  service?: RepromptService;
  loadConfig?: () => Promise<Config>;
  /**
   * La configuration utilisateur seule, pour tout ce qui écrit.
   *
   * Retombe sur `loadConfig` quand elle n'est pas fournie : les tests injectent
   * une seule configuration et n'ont pas de projet autour d'eux.
   */
  loadUserConfig?: () => Promise<Config>;
  saveConfig?: (config: Config) => Promise<void>;
  hydrateCredentials?: (env: NodeJS.ProcessEnv) => Promise<void>;
  /** Asks the storage that `hydrateCredentials` reads whether it has a key. */
  isCredentialStored?: StoredKeyCheck;
  env?: NodeJS.ProcessEnv;
  /** In place of `env` in the app, where secure storage has already filled it. */
  launchKeys?: LaunchKeys;
  /** Injectable so Windows capability is covered without running tests on Windows. */
  platform?: NodeJS.Platform;
  /** Desktop-specific secure backend availability (for example Electron DPAPI). */
  secureCredentialStorageAvailable?: boolean;
  /** Lot 2: capture/reinjection orchestrator. Absent in tests → degraded. */
  captureService?: CaptureService;
  /** Lot 2: permissions probe (§5.9). Absent → explicit degraded mode. */
  probePermissions?: () => Promise<PermissionsReport>;
  /** Lot 2: triggers the macOS Accessibility prompt (explicit action only). */
  requestAccessibility?: () => void;
  /**
   * Ouvre le volet système d'une permission nommée.
   *
   * Injecté comme le reste : `shell` appartient au processus principal, et la
   * correspondance permission → URL vit dans `permissions.ts`. Le contrat ne
   * transporte qu'un mot d'une énumération.
   */
  openPermissionSettings?: (pane: SystemPermissionPane) => Promise<void>;
  updateState?: () => DesktopUpdateState;
  checkForUpdates?: () => Promise<DesktopUpdateState>;
  openUpdateDownload?: () => Promise<void>;
  /**
   * Lot 4: opens the settings window (from the popover or the capsule), on
   * the tab a capsule error points to when it names one.
   */
  openSettings?: (tab?: SettingsTabId) => void;
  /** Réglages › Agents IA. */
  agents?: DesktopAgents;
  /** The agent's draft the capsule shows, when it shows one. */
  agentDrafts?: Pick<AgentDrafts, "active" | "accept">;
  /** Opens the welcome tour explicitly from Settings. */
  openWelcomeTour?: () => void;
  /**
   * Opens an address from the provider catalogue in the browser. Only the
   * catalogue's own key pages reach it: the window names a provider, never a
   * URL.
   */
  openKeyPage?: (url: string) => Promise<void>;
  /** Ouvrir Requigami à l'ouverture de session (`login-item.ts`). */
  loginItem?: {
    read(): LoginItemState;
    write(enabled: boolean): LoginItemState;
    openSystemSettings(): Promise<void>;
  };
  /** The free-input capsule, as its global shortcut opens it. */
  openInputCapsule?: () => void;
  /** Pourquoi la capsule est ouverte, pour qu'elle puisse le demander. */
  capsulePending?: () => CapsuleOpenedPayload | null;
  /**
   * Donne à la capsule la hauteur qu'elle demande, si c'est bien elle qui
   * demande.
   *
   * `sender` est passé jusqu'ici parce que le preload est le même pour les
   * quatre surfaces : sans cette vérification, la fenêtre de réglages ou le
   * popover pourraient redimensionner la capsule. Le renderer n'obtient jamais
   * la fenêtre elle-même — il propose un nombre, et le processus principal le
   * borne à la zone de travail.
   */
  resizeCapsule?: (height: number, sender: RunEventSender) => void;
  /** The capsule has drawn this opening: its window can be seen (`windows/veil.ts`). */
  capsulePainted?: (openingId: number, sender: RunEventSender) => void;
  /** Lot 5: structured doctor report (settings Diagnostic tab). */
  runDoctorReport?: () => Promise<DoctorReport>;
  /**
   * Le dossier personnel retiré du rapport copié.
   *
   * Injecté pour la même raison que le reste : un test doit pouvoir décrire
   * une machine dont le home n'est pas celui qui exécute la suite.
   */
  homeDir?: () => string;
  /**
   * Lot 5: registered/rejected global shortcuts (settings Shortcuts tab).
   * Answers once they are registered, which can come after the windows open.
   */
  shortcutState?: () => ShortcutStateInfo | Promise<ShortcutStateInfo>;
  /**
   * Suspend ou reprend les raccourcis globaux, comme la case du menu tray.
   *
   * Le Diagnostic montre la suspension ; sans ce chemin, la seule sortie serait
   * de retrouver cette case dans un menu que l'onglet ne peut pas désigner.
   */
  setShortcutsSuspended?: (suspended: boolean) => void;
  /**
   * Ré-enregistre les raccourcis globaux après un changement de réglage.
   *
   * Injecté : `globalShortcut` appartient au processus principal, et le
   * contrat doit rester testable sans Electron.
   */
  onShortcutsChanged?: (shortcuts: Config["desktopShortcuts"]) => void;
  /**
   * Applique tout de suite le choix de garder les fenêtres ouvertes quand
   * elles perdent le focus : les fenêtres lisent ce réglage à chaque perte de
   * focus, et c'est le processus principal qui le leur tient à jour.
   */
  onKeepOpenOnBlurChanged?: (keepOpen: boolean) => void;
  /** Whether agents hand their drafts to the capsule, from now on. */
  onReviewAgentDraftsChanged?: (inApp: boolean) => void;
  /**
   * Relance l'application quand une préférence ne peut être appliquée
   * proprement qu'au démarrage, comme la langue du menu et des titres.
   */
  relaunchApp?: () => void;
  /**
   * Native save dialog for a profile export. Injected so the contract stays
   * testable without Electron, and returns `undefined` when dismissed.
   */
  showSaveDialog?: (defaultFileName: string) => Promise<string | undefined>;
  /** Writes the exported document. Injected for the same reason. */
  writeExport?: (path: string, contents: string) => Promise<void>;
  /** Overridden by tests so nothing touches the real profiles directory. */
  profilesDir?: string;
  /**
   * Whether the configuration file exists.
   *
   * Its own dependency because it is the one fact `loadConfig` cannot report:
   * every field has a default, so a missing file still parses into a valid
   * object. Injected so tests can describe a blank machine.
   */
  configFileExists?: () => boolean;
  /**
   * Stores a provider credential. Defaults to the shared `auth` service, which
   * validates the key against the provider before writing it to the keychain.
   */
  storeCredential?: (
    provider: CredentialProvider,
    secret: string,
    env: NodeJS.ProcessEnv,
  ) => Promise<void>;
  /**
   * Applies the language chosen in the setup to what is already on screen: the
   * menus and the windows were built at launch, in the system's language.
   */
  onUiLocaleChosen?: (uiLocale: Config["uiLocale"]) => void;
  /** Called once onboarding leaves the installation in a usable state. */
  onOnboardingComplete?: () => void;
  /** Called when a configured installation has finished or skipped its tour. */
  onWelcomeTourComplete?: () => void;
  /** Removes a provider credential. Defaults to the shared `auth` service. */
  removeCredential?: (provider: CredentialProvider) => Promise<void>;
  /**
   * Builds a provider adapter for `providers:test`.
   *
   * Injected for the same reason `doctor.ts` injects it: a check that reached
   * the real registry could only be exercised against real credentials, and
   * the failure paths — an adapter that throws, a health with an unknown code
   * — would never be covered at all.
   */
  createProvider?: (
    id: BuiltinProvider,
    env: NodeJS.ProcessEnv,
    config?: Config,
  ) => ProviderAdapter;
}

const EMPTY_SHORTCUT_STATE: ShortcutStateInfo = {
  registered: [],
  rejected: [],
  conflicts: [],
  suspended: false,
};

export function registerIpcHandlers(injected: DesktopIpcDependencies): void {
  const dependencies: DesktopIpcDependencies = {
    ...injected,
    // Every channel below is registered through this one, so none of them can
    // hand a window a code instead of a sentence: see `failuresAsSentences`.
    ipcMain: failuresAsSentences(injected.ipcMain),
  };
  const launchKeys = dependencies.launchKeys ?? trackLaunchKeys(dependencies.env ?? process.env);
  const { env } = launchKeys;
  const secureCredentialStorage =
    dependencies.secureCredentialStorageAvailable ??
    supportsSecureCredentialStorage(dependencies.platform ?? process.platform);
  const load = dependencies.loadConfig ?? loadConfig;
  const loadUser = dependencies.loadUserConfig ?? dependencies.loadConfig ?? loadUserConfig;
  const change = configChanges({ load: loadUser, save: dependencies.saveConfig ?? saveConfig });
  const hydrate = dependencies.hydrateCredentials ?? hydrateCredentials;
  const isStored = dependencies.isCredentialStored ?? isCredentialStored;
  const service =
    dependencies.service ?? new RepromptService({ executeReprompt, loadConfig: load, env });
  const { ipcMain } = dependencies;
  ipcMain.handle(IPC_CHANNELS.repromptStart, (event, payload) => {
    const request = RepromptStartRequestSchema.parse(payload);
    return service.start(request, event.sender);
  });

  ipcMain.handle(IPC_CHANNELS.repromptCancel, (_event, payload) => {
    const { runId } = RepromptCancelRequestSchema.parse(payload);
    service.cancel(runId);
  });

  ipcMain.handle(IPC_CHANNELS.captureSelection, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    // The global shortcut reads the selection while the capsule is already on
    // screen, without the keyboard. Without it there is nothing to capture:
    // free input.
    return (await dependencies.captureService?.selection()) ?? { empty: true, sourceApp: null };
  });

  registerResultHandlers({ ...dependencies, service });

  ipcMain.handle(IPC_CHANNELS.configRead, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return sanitizeConfigForRenderer(await load());
  });

  ipcMain.handle(IPC_CHANNELS.configWrite, async (_event, payload) => {
    const patch = ConfigWriteRequestSchema.parse(payload);
    // The desktop surface never enables telemetry, whatever the renderer asks.
    const saved = await change((current) => ({ ...current, ...patch, telemetry: false }));
    applySavedPreferences(dependencies, patch, { ...saved, env });
    return sanitizeConfigForRenderer(saved.after);
  });

  const providerStatuses = (): Promise<ProviderStatus[]> =>
    listProviderStatuses({
      launchKeys,
      isStored,
      load,
      secureCredentialStorage,
    });
  ipcMain.handle(IPC_CHANNELS.providersStatus, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return await providerStatuses();
  });

  registerUpdateHandlers(dependencies);

  const configExists = dependencies.configFileExists ?? (() => existsSync(configPath()));
  registerAgentsHandlers(ipcMain, dependencies.agents, { configExists, load: loadUser, change });
  registerUsageHandlers(ipcMain);
  const storeCredential = dependencies.storeCredential ?? defaultStoreCredential;
  const removeCredential = dependencies.removeCredential ?? defaultRemoveCredential;
  const onboardingState = (): Promise<OnboardingStateResponse> =>
    buildOnboardingState(providerStatuses, load, configExists);
  const setup = createSetupMemory({ configExists, change });

  ipcMain.handle(IPC_CHANNELS.onboardingState, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return await onboardingState();
  });

  ipcMain.handle(IPC_CHANNELS.onboardingTourComplete, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    await setup.tourSeen();
    const state = await onboardingState();
    if (!state.required) {
      dependencies.onWelcomeTourComplete?.();
    }
    return state;
  });

  registerCredentialSaveHandler({
    ipcMain,
    launchKeys,
    setup,
    hydrate,
    storeCredential,
    secureCredentialStorage,
    providerStatuses,
  });

  registerProviderManagementHandlers({
    ipcMain,
    launchKeys,
    load,
    change,
    hydrate,
    isStored,
    removeCredential,
    create: dependencies.createProvider ?? createProvider,
    providerStatuses,
  });

  ipcMain.handle(IPC_CHANNELS.onboardingComplete, async (_event, payload) => {
    const request = OnboardingCompleteRequestSchema.parse(payload);
    if (!getProviderDefinition(request.provider).visibleInInit) {
      throw new Error(t("main.errorProviderNotSelectable", { provider: request.provider }));
    }

    const { after: config } = await change((current) => {
      const existing = configExists() ? current : undefined;
      // Built by the shared domain, so the file the desktop writes is the file
      // `rp init` would have written — one configuration, two front ends.
      const chosen = createInitConfig({
        provider: request.provider as InitProvider,
        model: request.model,
        profile: request.profile,
        level: request.level,
        ...(request.uiLocale === undefined ? {} : { uiLocale: request.uiLocale }),
        copyAfterGeneration: existing?.copyAfterGeneration ?? DEFAULT_CONFIG.copyAfterGeneration,
        stream: existing?.stream ?? DEFAULT_CONFIG.stream,
        timeoutMs: existing?.timeoutMs ?? DEFAULT_CONFIG.timeoutMs,
        compatibleProvider: request.compatibleProvider && {
          ...settingsNotShown(current, request.compatibleProvider),
          ...request.compatibleProvider,
        },
        existing,
      });
      return setup.complete(chosen);
    });
    dependencies.onUiLocaleChosen?.(config.uiLocale);

    // Recomputed from what was actually saved: a provider chosen without its
    // key leaves the installation unusable, and the wizard has to keep the
    // user rather than close on a success it did not achieve.
    const state = await onboardingState();
    if (!state.required) {
      dependencies.onOnboardingComplete?.();
    }
    return { config: sanitizeConfigForRenderer(config), state };
  });

  registerDoctorHandlers(dependencies, launchKeys);

  registerDiagnosticActionHandlers(dependencies);

  registerPermissionHandlers(dependencies);

  ipcMain.handle(IPC_CHANNELS.profilesList, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    const messages = createTranslator(mainLocale());
    // The renderer gets identity and wording only — instructions and the
    // detect function stay in the engine. "auto" leads: it is the default.
    return [
      {
        id: AUTO_PROFILE_ID,
        name: t("main.autoProfileName"),
        description: t("main.autoProfileSummary"),
      },
      ...listProfiles().map((profile) => ({
        id: profile.id,
        name: profile.name,
        description: profileDescription(profile.id, profile.description, messages),
      })),
    ];
  });

  registerProfileIpcHandlers(dependencies, load);

  ipcMain.handle(IPC_CHANNELS.localeRead, (_event, payload) => {
    const request = LocaleReadRequestSchema.parse(payload);
    // Par défaut, la langue du processus principal — pas celle du fichier : sans
    // cela, une fenêtre ouverte entre un changement de réglage et la relance
    // parlerait une autre langue que le menu de la barre.
    const locale = request?.locale ?? mainLocale();
    return { locale, messages: DESKTOP_MESSAGES[locale] };
  });

  ipcMain.handle(IPC_CHANNELS.capsulePending, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return dependencies.capsulePending?.() ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.capsuleResize, (event, payload) => {
    const { height } = CapsuleResizeRequestSchema.parse(payload);
    dependencies.resizeCapsule?.(height, event.sender);
  });

  ipcMain.handle(IPC_CHANNELS.capsulePainted, (event, payload) => {
    dependencies.capsulePainted?.(CapsulePaintedRequestSchema.parse(payload).id, event.sender);
  });
  ipcMain.handle(IPC_CHANNELS.capsuleHide, () => dependencies.closeCapsule?.());

  ipcMain.handle(IPC_CHANNELS.windowOpenSettings, (_event, payload) => {
    const request = WindowOpenSettingsRequestSchema.parse(payload);
    dependencies.openSettings?.(request?.tab);
  });

  ipcMain.handle(IPC_CHANNELS.windowOpenWelcomeTour, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    dependencies.openWelcomeTour?.();
  });

  registerFirstRunHandlers(dependencies);
  registerAppWindowHandlers(dependencies);

  registerSettingsDraftHandlers(ipcMain);

  ipcMain.handle(IPC_CHANNELS.shortcutsState, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    // Without a wired source (tests), report the honest empty state.
    return dependencies.shortcutState?.() ?? EMPTY_SHORTCUT_STATE;
  });
}

function registerPermissionHandlers(dependencies: DesktopIpcDependencies): void {
  const { ipcMain } = dependencies;

  ipcMain.handle(IPC_CHANNELS.permissionsState, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    if (!dependencies.probePermissions) {
      // No probe wired (tests): the explicit degraded mode promised by §2.6.
      return {
        accessibility: false,
        canReplace: false,
        permissionMissing: false,
        reason: t("main.permissionsPending"),
      };
    }
    const report = await dependencies.probePermissions();
    return {
      accessibility: report.accessibility,
      canReplace: report.canReplace,
      permissionMissing: isPermissionMissing(report),
      ...(report.gap === "none" ? {} : { reason: report.message }),
    };
  });

  ipcMain.handle(IPC_CHANNELS.permissionsRequest, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    // Only ever on explicit user action, never at startup (§5.9). The system
    // answer arrives asynchronously: re-probe afterwards.
    dependencies.requestAccessibility?.();
    const report = dependencies.probePermissions
      ? await dependencies.probePermissions()
      : { accessibility: false };
    return { accessibility: report.accessibility };
  });
}

/** Actions correctives du Diagnostic, séparées du rapport en lecture seule. */
function registerDiagnosticActionHandlers(dependencies: DesktopIpcDependencies): void {
  const { ipcMain } = dependencies;
  ipcMain.handle(IPC_CHANNELS.systemOpenPermissionSettings, async (_event, payload) => {
    // Une énumération de deux valeurs, jamais une URL : le renderer nomme la
    // permission, le processus principal détient l'adresse du volet.
    const { pane } = OpenPermissionSettingsRequestSchema.parse(payload);
    await dependencies.openPermissionSettings?.(pane);
  });

  ipcMain.handle(IPC_CHANNELS.shortcutsResume, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    dependencies.setShortcutsSuspended?.(false);
    // Relu après coup, jamais supposé : si la reprise n'a pas eu lieu, l'onglet
    // doit continuer à afficher la suspension plutôt qu'un succès inventé.
    return dependencies.shortcutState?.() ?? EMPTY_SHORTCUT_STATE;
  });
}

/**
 * Settings → Profils.
 *
 * Every operation delegates to `src/profiles/`: no validation and no write
 * rule is restated here, and the renderer never sees a path or a file.
 */
function registerProfileIpcHandlers(
  dependencies: DesktopIpcDependencies,
  load: () => Promise<Config>,
): void {
  const { ipcMain } = dependencies;
  const profilesDir = dependencies.profilesDir;

  /** A configuration that cannot be read is for the run to report: the list stays. */
  async function defaultProfile(): Promise<string> {
    try {
      return (await load()).defaultProfile;
    } catch {
      return AUTO_PROFILE_ID;
    }
  }

  async function readCatalog(): Promise<ProfileCatalogResponse> {
    const catalog = await loadProfileCatalog({ profilesDir, projectProfilesDir: null });
    const messages = createTranslator(mainLocale());
    return {
      entries: [
        {
          id: AUTO_PROFILE_ID,
          name: t("main.autoProfileName"),
          description: t("main.autoProfileDescription"),
          origin: "auto" as const,
        },
        ...catalog.builtin.map((profile) => ({
          id: profile.id,
          name: profile.name,
          description: profileDescription(profile.id, profile.description, messages),
          origin: "builtin" as const,
          defaultLevel: profile.defaultLevel,
        })),
        ...catalog.local.map((profile) => ({
          id: profile.id,
          name: profile.name,
          description: profile.description,
          origin: "local" as const,
          defaultLevel: profile.defaultLevel,
        })),
      ],
      problems: catalog.problems.map((problem) => ({
        id: problem.id,
        path: problem.path,
        detail: profileProblemText(problem.reason, messages),
        kind: problem.kind,
      })),
      defaultProfile: await defaultProfile(),
    };
  }

  /** Refuses anything that is not a local profile, with the reason. */
  function assertLocal(id: string): void {
    if (getProfileOrigin(id) === "builtin") {
      throw new Error(t("main.errorProfileBuiltin", { id }));
    }
  }

  ipcMain.handle(IPC_CHANNELS.profilesCatalog, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return readCatalog();
  });

  ipcMain.handle(IPC_CHANNELS.profileRead, async (_event, payload) => {
    const { id } = ProfileIdRequestSchema.parse(payload);
    await loadProfileCatalog({ profilesDir, projectProfilesDir: null });
    assertLocal(id);
    const stored = await readLocalProfile(id, profilesDir);
    // The whole file, this time: an explicit edit is the one case where the
    // instructions have a reason to cross the bridge.
    const detail: ProfileDetail = {
      id: stored.id,
      name: stored.name,
      description: stored.description,
      ...(stored.extends === undefined ? {} : { extends: stored.extends }),
      defaultLevel: stored.defaultLevel,
      instructions: stored.instructions,
    };
    return detail;
  });

  ipcMain.handle(IPC_CHANNELS.profileSave, async (_event, payload) => {
    const request = ProfileSaveRequestSchema.parse(payload);
    await loadProfileCatalog({ profilesDir, projectProfilesDir: null });

    const profile = {
      schemaVersion: CUSTOM_PROFILE_SCHEMA_VERSION,
      ...request.profile,
    } as CustomProfile;

    if (request.mode === "update") {
      assertLocal(profile.id);
      await updateLocalProfile(profile, { profilesDir });
    } else {
      // `createLocalProfile` refuses an id already taken, including against a
      // concurrent creation; the schema refuses a built-in id outright.
      await createLocalProfile(profile, { profilesDir });
    }

    return { catalog: await readCatalog() };
  });

  ipcMain.handle(IPC_CHANNELS.profileDuplicate, async (_event, payload) => {
    const request = ProfileDuplicateRequestSchema.parse(payload);
    await loadProfileCatalog({ profilesDir, projectProfilesDir: null });
    await duplicateProfile(request.sourceId, request.targetId, {
      profilesDir,
      ...(request.name === undefined ? {} : { name: request.name }),
    });
    return { catalog: await readCatalog() };
  });

  ipcMain.handle(IPC_CHANNELS.profileDelete, async (_event, payload) => {
    const { id } = ProfileIdRequestSchema.parse(payload);
    await loadProfileCatalog({ profilesDir, projectProfilesDir: null });
    assertLocal(id);

    // A configuration left pointing at a deleted profile turns every later run
    // into an unknown-profile failure.
    const config = await load();
    if (config.defaultProfile === id) {
      throw new Error(t("main.errorProfileIsDefault", { id }));
    }

    await deleteLocalProfile(id, profilesDir);
    return { catalog: await readCatalog() };
  });

  ipcMain.handle(IPC_CHANNELS.profileExport, async (_event, payload) => {
    const { id } = ProfileExportRequestSchema.parse(payload);
    await loadProfileCatalog({ profilesDir, projectProfilesDir: null });
    const result = await exportProfile(id, { profilesDir });

    const target = await (dependencies.showSaveDialog ?? (() => Promise.resolve(undefined)))(
      `${result.exportedId}${PROFILE_FILE_EXTENSION}`,
    );
    // Dismissed: not an error, and nothing was written.
    if (target === undefined) return {};

    await (dependencies.writeExport ?? defaultWriteExport)(target, result.json);
    return { path: target };
  });
}

/**
 * The `Config` the renderer is allowed to see: custom provider headers are
 * dropped because they may carry an Authorization token. API keys never
 * appear here at all — they live in the environment and the keychain.
 */
export function sanitizeConfigForRenderer(config: Config): SafeConfig {
  const { providers, ...rest } = config;
  if (!providers) {
    return rest;
  }
  const safeProviders = Object.fromEntries(
    Object.entries(providers).map(([id, provider]) => [
      id,
      // Rebuilt field by field: `customHeaders` may carry an Authorization
      // token and never crosses the IPC. Nor does a key that an earlier
      // `rp init` saved in place of the variable's name, or what might be one.
      {
        type: provider.type,
        name: provider.name,
        baseUrl: provider.baseUrl,
        apiKeyEnv: shownKeyVariable(provider.apiKeyEnv),
      },
    ]),
  );
  return { ...rest, providers: safeProviders };
}

interface ProviderHandlerDependencies {
  ipcMain: IpcMainLike;
  launchKeys: LaunchKeys;
  load: () => Promise<Config>;
  change: ChangeConfig;
  hydrate: (env: NodeJS.ProcessEnv) => Promise<void>;
  isStored: StoredKeyCheck;
  removeCredential: (provider: CredentialProvider) => Promise<void>;
  create: NonNullable<DesktopIpcDependencies["createProvider"]>;
  providerStatuses: () => Promise<ProviderStatus[]>;
}

/**
 * Channels the settings use to manage providers after setup.
 *
 * Grouped in their own registration because they form one story — a key, an
 * endpoint, and what happens to the default when the last one is removed —
 * and because `registerIpcHandlers` is long enough already.
 */
function registerProviderManagementHandlers(dependencies: ProviderHandlerDependencies): void {
  const { ipcMain, launchKeys, change, providerStatuses } = dependencies;

  ipcMain.handle(IPC_CHANNELS.providerTest, async (_event, payload) => {
    const request = ProviderTestRequestSchema.parse(payload);
    return await testProvider(request, dependencies);
  });

  // Registered here rather than on its own: it needs exactly the same
  // dependencies, and it builds its adapter through the same resolution as the
  // check above — the tab must never list one provider's models while the
  // check reports on another.
  ipcMain.handle(IPC_CHANNELS.modelsList, async (_event, payload) => {
    const request = ModelsListRequestSchema.parse(payload);
    return await listProviderModels(request, dependencies);
  });

  ipcMain.handle(IPC_CHANNELS.credentialDelete, async (_event, payload) => {
    const { provider } = CredentialDeleteRequestSchema.parse(payload);
    if (!isCredentialProvider(provider)) {
      throw new Error(t("main.errorProviderNoStoredKey", { provider }));
    }
    await dependencies.removeCredential(provider);
    // Before the settings are written: if that fails, the variable is back all
    // the same, and the next start keeps it, finding nothing stored.
    launchKeys.restore(provider);
    await change((config) => {
      const preferred = config.desktopKeychainProviders ?? [];
      if (!preferred.includes(provider)) return config;
      return { ...config, desktopKeychainProviders: preferred.filter((id) => id !== provider) };
    });
    return { providers: await providerStatuses() };
  });

  ipcMain.handle(IPC_CHANNELS.providerSave, async (_event, payload) => {
    const request = ProviderSaveRequestSchema.parse(payload);
    const { after } = await change((config) => {
      const existing = findEndpoint(config, request.id);
      if (existing === undefined && !isEndpointId(request.id)) {
        throw new Error(t("settings.identifierFormat"));
      }
      // The window never had the name behind `***`: it is still the saved one.
      const apiKeyEnv =
        request.apiKeyEnv === HIDDEN_VALUE
          ? keptKeyVariable(existing?.apiKeyEnv)
          : request.apiKeyEnv;
      return {
        ...config,
        providers: {
          ...(config.providers ?? {}),
          [request.id]: {
            type: OPENAI_COMPATIBLE_PROVIDER_ID,
            ...(request.name === undefined ? {} : { name: request.name }),
            baseUrl: request.baseUrl,
            ...(apiKeyEnv === undefined ? {} : { apiKeyEnv }),
            // Carried over rather than taken from the request: headers may hold
            // an Authorization token, so they never cross to the renderer, and a
            // round trip through the settings must not quietly drop them.
            ...(existing?.customHeaders === undefined
              ? {}
              : { customHeaders: existing.customHeaders }),
          },
        },
      };
    });
    return {
      config: sanitizeConfigForRenderer(after),
      providers: await providerStatuses(),
    };
  });

  ipcMain.handle(IPC_CHANNELS.providerDelete, async (_event, payload) => {
    const { id } = ProviderDeleteRequestSchema.parse(payload);
    const { after } = await change((config) => {
      if (!config.providers || findEndpoint(config, id) === undefined) {
        throw new Error(t("main.errorProviderUnknown", { id }));
      }

      const remaining = Object.fromEntries(
        Object.entries(config.providers).filter(([key]) => key !== id),
      );

      // Removing the last endpoint while the configuration still points at the
      // compatible provider would leave nothing to call. The default moves back
      // to a provider that exists, with the model that goes with it.
      const orphaned =
        config.defaultProvider === OPENAI_COMPATIBLE_PROVIDER_ID &&
        Object.keys(remaining).length === 0;

      return {
        ...config,
        ...(orphaned
          ? {
              defaultProvider: DEFAULT_PROVIDER_ID,
              defaultModel: getFallbackModelForProvider(DEFAULT_PROVIDER_ID) ?? config.defaultModel,
            }
          : {}),
        providers: Object.keys(remaining).length > 0 ? remaining : undefined,
      };
    });
    return {
      config: sanitizeConfigForRenderer(after),
      providers: await providerStatuses(),
    };
  });
}

/**
 * What the setup window does not show of an endpoint: one set up again keeps it.
 *
 * On the same server only, reached the same way. A header may carry a token,
 * which must not go to another one, nor over http when it went over https.
 */
function settingsNotShown(
  config: Config,
  { id, baseUrl }: CompatibleProviderInput,
): Omit<CompatibleProviderInput, "id" | "baseUrl"> {
  const saved = findEndpoint(config, id);
  if (!saved || URL.parse(saved.baseUrl)?.origin !== URL.parse(baseUrl)?.origin) return {};
  const { name, apiKeyEnv, customHeaders } = saved;
  return { name, apiKeyEnv: keptKeyVariable(apiKeyEnv), customHeaders };
}

/** The endpoint saved under this identifier, never what every object carries. */
function findEndpoint(
  config: Config,
  id: string,
): NonNullable<Config["providers"]>[string] | undefined {
  return config.providers && Object.hasOwn(config.providers, id) ? config.providers[id] : undefined;
}

type ProviderTestContext = Pick<
  ProviderHandlerDependencies,
  "launchKeys" | "load" | "hydrate" | "isStored" | "create"
>;

/**
 * Les deux canaux du diagnostic, enregistrés ensemble.
 *
 * `doctor:run` affiche le rapport, `doctor:copy` le copie : ils partagent une
 * seule construction, sinon le texte partagé dans une issue finirait par ne
 * plus décrire ce que l'utilisateur a sous les yeux.
 */
function registerDoctorHandlers(
  dependencies: DesktopIpcDependencies,
  launchKeys: LaunchKeys,
): void {
  const { ipcMain, clipboard } = dependencies;

  const doctorReport = async (): Promise<DoctorReport> => {
    if (dependencies.runDoctorReport) {
      return await dependencies.runDoctorReport();
    }
    const permissions = dependencies.probePermissions
      ? await dependencies.probePermissions()
      : undefined;
    const shortcuts = await dependencies.shortcutState?.();
    return await buildDoctorReport({
      launchKeys,
      permissions,
      shortcuts,
      loadConfig: dependencies.loadConfig,
      hydrateCredentials: dependencies.hydrateCredentials,
      isCredentialStored: dependencies.isCredentialStored,
    });
  };

  ipcMain.handle(IPC_CHANNELS.doctorRun, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return await doctorReport();
  });

  ipcMain.handle(IPC_CHANNELS.doctorCopy, async (_event, payload) => {
    // Charge utile strictement vide : le renderer déclenche une copie, il ne
    // choisit jamais son contenu, et aucune chaîne venue de lui n'atteint le
    // presse-papiers par ce chemin.
    EmptyRequestSchema.parse(payload);
    const report = formatDoctorReport(await doctorReport(), {
      version,
      platform: process.platform,
      homeDir: dependencies.homeDir?.() ?? accountHome(),
    });
    if (!(await writeClipboard(clipboard, report))) throw new Error(t("main.clipboardBusy"));
    return { copied: true };
  });
}

/**
 * Checks one provider, the way `doctor.ts` checks all of them.
 *
 * Same three steps — hydrate into a throwaway environment, build the adapter,
 * ask it to validate itself — so the settings and the diagnostic can never
 * disagree about the same provider. What differs is the answer: the diagnostic
 * prints a sentence, and this returns a verdict the renderer translates, so no
 * string written by an adapter or returned by a remote endpoint crosses.
 *
 * The check is local. Every adapter's `validateConfiguration()` reads what is
 * configured and returns; none of them opens a connection. A green result
 * therefore means "this configuration holds together", not "the provider
 * answered" — which is what the wording in the settings says.
 */
async function testProvider(
  request: ProviderTestRequest,
  context: ProviderTestContext,
): Promise<ProviderTestResponse> {
  const resolved = await resolveProviderAdapter(request, context);
  if ("verdict" in resolved) {
    return { id: request.id, ...resolved.verdict };
  }
  return await runValidation(request, resolved.build, context);
}

type RequestedProvider =
  { kind: "builtin"; id: BuiltinProvider } | { kind: "endpoint"; id: string };

/** A conclusion reached without ever building an adapter. */
interface ProviderVerdict {
  outcome: ProviderTestOutcome;
  missing?: string[];
}

/** Either something to build, or a reason there is nothing worth building. */
type ProviderResolution = { build: () => ProviderAdapter } | { verdict: ProviderVerdict };

/**
 * Turns a provider request into the adapter it names.
 *
 * Shared by `providers:test` and `models:list` rather than written twice: both
 * hydrate the credentials into a throwaway environment, both have to narrow a
 * compatible endpoint to the one that was asked for, and both must refuse an
 * endpoint the configuration does not hold. Two copies of that would be two
 * chances for one of them to test — or list — the wrong provider.
 *
 * Structurally typed on `kind`/`id` so each channel keeps its own, narrower
 * request schema: the two accept different sets of built-in identifiers.
 */
async function resolveProviderAdapter(
  request: RequestedProvider,
  context: ProviderTestContext,
): Promise<ProviderResolution> {
  // Hydration copies keychain entries into a throwaway environment, exactly as
  // the statuses do. The values stay on this side of the bridge.
  const hydrated = { ...context.launchKeys.env };
  await context.hydrate(hydrated);
  const config = await context.load();

  if (request.kind === "endpoint") {
    // Refused before anything is built: an endpoint the configuration does not
    // hold is a request the renderer had no way to produce, and answering it
    // with a verdict would dress a contract violation up as a test result.
    const endpoint = findEndpoint(config, request.id);
    if (!endpoint) {
      throw new Error(t("main.errorProviderUnknown", { id: request.id }));
    }
    if (endpoint.apiKeyEnv && !hydrated[endpoint.apiKeyEnv]) {
      const missing = [endpoint.apiKeyEnv].filter(isKeyVariableName);
      return {
        verdict: {
          outcome: "missing_configuration",
          ...(missing.length > 0 ? { missing } : {}),
        },
      };
    }
    // Narrowed to the requested endpoint: the registry builds the compatible
    // provider from the FIRST entry of `providers`, so handing it the whole
    // map would test the same one whichever row was clicked.
    return {
      build: () =>
        context.create(OPENAI_COMPATIBLE_PROVIDER_ID, hydrated, {
          ...config,
          providers: { [request.id]: endpoint },
        }),
    };
  }

  return { build: () => context.create(request.id, hydrated, config) };
}

/** `ProviderHealth` as the closed verdict the contract allows across. */
function verdictOfHealth(health: ProviderHealth): ProviderVerdict {
  if (health.ok) {
    return { outcome: "ok" };
  }
  // Written by the adapter: a name or `baseUrl` may cross, a key or a URL not.
  const missing = (health.missingConfiguration ?? []).filter(isKeyVariableName);
  return {
    outcome: outcomeOfHealthCode(health.code),
    ...(missing.length > 0 ? { missing } : {}),
  };
}

/**
 * What an adapter says of its configuration, key included.
 *
 * A key can be missing because its storage kept it. Naming the variable then
 * sends someone to add a key that is already there.
 */
async function checkConfiguration(
  request: RequestedProvider,
  adapter: ProviderAdapter,
  { isStored }: ProviderTestContext,
): Promise<ProviderVerdict> {
  const verdict = verdictOfHealth(await adapter.validateConfiguration());
  if (verdict.outcome !== "missing_configuration" || request.kind !== "builtin") return verdict;
  const { id } = request;
  const isLocked = isCredentialProvider(id) && (await isStored(id)) === true;
  return isLocked ? { outcome: "key_locked" } : verdict;
}

/** Builds the adapter and turns whatever comes back into a closed verdict. */
async function runValidation(
  request: RequestedProvider,
  build: () => ProviderAdapter,
  context: ProviderTestContext,
): Promise<ProviderTestResponse> {
  const { id } = request;
  try {
    return { id, ...(await checkConfiguration(request, build(), context)) };
  } catch {
    // Swallowed on purpose. A registry error carries a provider id, an adapter
    // error can carry a URL, and a rejected fetch carries the host it tried —
    // none of that belongs in a settings window, and the renderer already has
    // wording for a check that did not conclude.
    return { id, outcome: "error" };
  }
}

/**
 * Names a model identifier may take before it is allowed across the bridge.
 *
 * A catalogue is remote data. Whatever an endpoint returns lands in a `<select>`
 * and, once chosen, in the user's configuration file — so what crosses has to
 * look like an identifier, not like a sentence, a URL or a newline. Anything
 * that does not is dropped rather than repaired: a model whose id we had to fix
 * is a model the provider would not have accepted back.
 */
const MODEL_ID_PATTERN = /^[A-Za-z0-9][\w./:@-]{0,127}$/;

/** Longest display name kept. Past this it is prose, not a name. */
const MODEL_NAME_MAX_LENGTH = 80;

/**
 * A catalogue, reduced to what may be shown.
 *
 * Exported for its own test: every rule here exists because the input is
 * written by a remote endpoint. Ids that do not look like identifiers go, ids
 * repeated go — a provider listing the same model twice would otherwise give
 * React two options with the same key — and the list is capped, with
 * `truncated` saying so instead of the tail disappearing in silence.
 */
export function sanitizeModelCatalog(models: unknown): {
  models: ModelCatalogEntry[];
  truncated: boolean;
} {
  if (!Array.isArray(models)) {
    return { models: [], truncated: false };
  }

  const sanitized: ModelCatalogEntry[] = [];
  const seen = new Set<string>();
  let truncated = false;

  for (const model of models) {
    const candidate = modelCatalogCandidate(model);
    if (candidate !== undefined && !seen.has(candidate.id)) {
      seen.add(candidate.id);
      if (sanitized.length >= MODEL_CATALOG_LIMIT) {
        // Known to exist, deliberately not carried: the answer says the list
        // was cut rather than pretending this was all of it.
        truncated = true;
      } else {
        sanitized.push(candidate);
      }
    }
  }

  return { models: sanitized, truncated };
}

function modelCatalogCandidate(value: unknown): ModelCatalogEntry | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  return MODEL_ID_PATTERN.test(id) ? { id, name: cleanModelName(record.name, id) } : undefined;
}

/** A display name flattened to one line, or the id when nothing is left. */
function cleanModelName(name: unknown, fallback: string): string {
  if (typeof name !== "string") return fallback;
  const flattened = name
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MODEL_NAME_MAX_LENGTH)
    .trim();
  return flattened === "" ? fallback : flattened;
}

/**
 * The models one provider publishes, for the settings Modèles tab.
 *
 * `ProviderAdapter.listModels` is optional: the mock adapter does not expose
 * it, and a custom endpoint that speaks a partial OpenAI dialect may reject
 * `/models`. `unsupported` and `error` are therefore normal fallback states,
 * and the tab keeps its free text field for both.
 *
 * Unlike `providers:test`, this one does reach the network: a catalogue is not
 * something the machine holds. The configuration is checked first, so a
 * provider with no key is told so instead of being called and refused.
 */
async function listProviderModels(
  request: ModelsListRequest,
  context: ProviderTestContext,
): Promise<ModelsListResponse> {
  const empty: Pick<ModelsListResponse, "models" | "truncated"> = {
    models: [],
    truncated: false,
  };

  const list = async (): Promise<ModelsListResponse> => {
    const resolved = await resolveProviderAdapter(request, context);
    if ("verdict" in resolved) {
      return { id: request.id, ...empty, ...resolved.verdict };
    }
    const adapter = resolved.build();
    if (!adapter.listModels) {
      return { id: request.id, outcome: "unsupported", ...empty };
    }
    const verdict = await checkConfiguration(request, adapter, context);
    if (verdict.outcome !== "ok") {
      return { id: request.id, ...empty, ...verdict };
    }
    const catalog = await adapter.listModels(
      AbortSignal.timeout(REPROMPT_POLICY.runtime.connectionCheckTimeoutMs),
    );
    return { id: request.id, outcome: "ok", ...sanitizeModelCatalog(catalog) };
  };

  try {
    // A compatible endpoint may bear a provider's name, and has no stored key.
    const provider = request.kind === "builtin" ? request.id : OPENAI_COMPATIBLE_PROVIDER_ID;
    return await withLatestKey(context.launchKeys, context.hydrate, provider, list);
  } catch {
    // Swallowed for the same reason `runValidation` swallows: an adapter error
    // carries the URL it called, a rejected fetch carries the host, and a
    // timeout carries neither but is still a sentence nobody translated.
    return { id: request.id, outcome: "error", ...empty };
  }
}

/** `ProviderHealth.code` as the contract's closed list of outcomes. */
function outcomeOfHealthCode(code: ProviderHealth["code"]): ProviderTestOutcome {
  switch (code) {
    case "missing_configuration":
      return "missing_configuration";
    case "invalid_configuration":
      return "invalid_configuration";
    case "unreachable":
      return "unreachable";
    default:
      // Not ok, and no reason given: reported as a check that did not
      // conclude rather than silently promoted to one of the known causes.
      return "error";
  }
}

/**
 * Everything the onboarding window needs, in one round trip.
 *
 * Deliberately one call: the wizard needs the providers, their models, whether
 * each already has a credential, and whether it should be showing at all. Split
 * across channels, those answers could disagree with each other between two
 * renders.
 */
export async function buildOnboardingState(
  providerStatuses: () => Promise<ProviderStatus[]>,
  load: () => Promise<Config>,
  configFileExists: () => boolean,
): Promise<OnboardingStateResponse> {
  const statuses = await providerStatuses();
  const statusById = new Map(statuses.map((status) => [status.id, status]));
  const config = await load();

  const providers = listProviderDefinitions()
    .filter((definition) => definition.visibleInInit)
    .map((definition) => {
      const status = statusById.get(definition.id);
      return {
        id: definition.id,
        label: definition.label,
        requiresApiKey: definition.requiresApiKey,
        ...(definition.apiKeyEnvName === undefined ? {} : { envName: definition.apiKeyEnvName }),
        supportsSecureAuth: status?.supportsSecureAuth ?? false,
        credentialConfigured: status?.configured ?? false,
        credentialSource: status?.source ?? ("not_configured" as const),
        models: modelsForProvider(definition.id),
        keyPage: definition.keyPageUrl !== undefined,
      };
    });

  const state = evaluateSetupState({
    configFileExists: configFileExists(),
    provider: config.defaultProvider,
    credentialDetected: statusById.get(config.defaultProvider)?.configured ?? false,
    hasCustomProviderEntry: Object.keys(config.providers ?? {}).length > 0,
  });

  return {
    required: !state.usable,
    welcomeTourRequired: config.desktopWelcomeTourVersion !== CURRENT_WELCOME_TOUR_VERSION,
    ...(state.blocker === undefined ? {} : { blocker: state.blocker }),
    providers,
    suggested: {
      provider: config.defaultProvider,
      model: config.defaultModel,
      profile: config.defaultProfile,
      level: config.defaultLevel,
    },
  };
}

/** Removes a credential through the shared auth service. */
async function defaultRemoveCredential(provider: CredentialProvider): Promise<void> {
  await logout(provider, { output: { log: () => undefined } });
}

/**
 * Stores a credential through the shared auth service.
 *
 * `login` is the CLI's path too; passing the secret as a dependency rather
 * than reading stdin is the only difference. Its output is silenced because
 * there is no terminal here — not because anything is skipped.
 */
async function defaultStoreCredential(
  provider: CredentialProvider,
  secret: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  await login(provider, {
    env,
    readSecret: () => Promise.resolve(secret),
    output: {
      log: () => undefined,
      write: () => undefined,
    },
  });
}

/**
 * Default export writer.
 *
 * A plain file write: the path comes from the native save dialog, so it is the
 * user's own choice rather than anything the renderer could name.
 */
async function defaultWriteExport(path: string, contents: string): Promise<void> {
  await writeFile(path, contents, "utf8");
}

function registerUpdateHandlers(dependencies: DesktopIpcDependencies): void {
  dependencies.ipcMain.handle(IPC_CHANNELS.updatesState, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return dependencies.updateState?.() ?? { status: "idle", currentVersion: version };
  });
  dependencies.ipcMain.handle(IPC_CHANNELS.updatesCheck, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return (await dependencies.checkForUpdates?.()) ?? { status: "idle", currentVersion: version };
  });
  dependencies.ipcMain.handle(IPC_CHANNELS.updatesOpenDownload, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    await dependencies.openUpdateDownload?.();
  });
}

function registerCredentialSaveHandler(options: {
  ipcMain: IpcMainLike;
  launchKeys: LaunchKeys;
  setup: SetupMemory;
  hydrate: (env: NodeJS.ProcessEnv) => Promise<void>;
  storeCredential: NonNullable<DesktopIpcDependencies["storeCredential"]>;
  secureCredentialStorage: boolean;
  providerStatuses: () => Promise<ProviderStatus[]>;
}): void {
  options.ipcMain.handle(IPC_CHANNELS.credentialSave, async (_event, payload) => {
    const request = CredentialSaveRequestSchema.parse(payload);
    if (!isCredentialProvider(request.provider)) {
      throw new Error(t("main.errorProviderNotStorable", { provider: request.provider }));
    }
    if (!options.secureCredentialStorage) {
      throw new Error(
        t("main.errorSecureStorageUnavailable", {
          envName: getProviderEnvName(request.provider),
        }),
      );
    }
    // With no launch variable in use, the key entered here necessarily becomes
    // the Desktop source, in place of an earlier one too. A launch variable
    // keeps its documented priority unless the renderer explicitly asks to
    // replace it.
    const selectStoredCredential =
      request.preferKeychain === true || !options.launchKeys.inUse(request.provider);
    try {
      await options.storeCredential(request.provider, request.secret, options.launchKeys.env);
    } catch (error) {
      // Worded here rather than by `failuresAsSentences`: a refused key names
      // the provider it was entered for, by its label rather than its id.
      throw rendererFailure(error, getProviderDefinition(request.provider).label);
    }
    if (selectStoredCredential) {
      await options.setup.preferStoredKey(request.provider);
      // The main process owns one long-lived environment shared by generation,
      // diagnostics and provider tests. Persisting a key without hydrating that
      // environment makes the save appear successful but unusable until restart
      // (most visible with the Windows DPAPI backend).
      await options.launchKeys.replaceWithStored([request.provider], options.hydrate);
    }
    return { providers: await options.providerStatuses() };
  });
}
