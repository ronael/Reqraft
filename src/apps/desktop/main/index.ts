import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import {
  app,
  BrowserWindow,
  clipboard,
  crashReporter,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  Notification,
  safeStorage,
  screen,
  shell,
  systemPreferences,
} from "electron";
import { executeReprompt } from "@/application/reprompt.js";
import {
  configPath,
  loadConfig as loadLayeredConfig,
  loadUserConfig,
  saveConfig,
} from "@/config/loader.js";
import { ConfigSchema, type Config } from "@/config/schema.js";

/**
 * La configuration vue par le desktop : celle de la personne, sans couche
 * projet.
 *
 * Une application lancée depuis le Dock hérite du `cwd` de macOS ; laisser un
 * `.reqraft` qui s'y trouve décider de ses réglages serait un effet de bord que
 * personne n'a demandé. Le contexte projet appartient au CLI et à la TUI, qui
 * eux sont lancés depuis un dossier choisi.
 */
const loadConfig = (): ReturnType<typeof loadLayeredConfig> => loadLayeredConfig(null);
import { login } from "@/auth/credentials.js";
import type { CaptureClipboard } from "./capture.js";
import { createCaptureClipboard } from "./capture-clipboard.js";
import { CaptureService } from "./capture-service.js";
import { releaseKeyboard } from "./focus.js";
import { applyCrashReportPolicy } from "./crash-report.js";
import { loadProfileCatalog } from "@/profiles/catalog.js";
import { buildOnboardingState, registerIpcHandlers, type DesktopIpcDependencies } from "./ipc.js";
import { createMacosBridge, createOsascriptRunner } from "./macos.js";
import type { DesktopNativeBridge } from "./native-bridge.js";
import { createWindowsBridge } from "./windows-bridge.js";
import { startWindowsHelper } from "./windows-helper.js";
import { loginItemSystemSettingsUrl, readLoginItem, writeLoginItem } from "./login-item.js";
import { createPowershellRunner, readAltGrLetters } from "./windows-keyboard.js";
import { installDesktopMenu } from "./menu.js";
import {
  createSystemPermissionsProbe,
  openPermissionSettings,
  type PermissionsProbe,
  probePermissions,
  requestAccessibility,
} from "./permissions.js";
import { RepromptService, type RunEventSender } from "./reprompt-service.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  CapsuleOpenedPayload,
  SystemPermissionPane,
} from "@/apps/desktop/shared/ipc-contract.js";
import {
  registerRendererProtocol,
  registerSchemePrivileges,
  rqRendererUrl,
  type RendererSurface,
} from "./protocol.js";
import {
  replaceShortcuts,
  type PreferredShortcuts,
  setAltGrLetters,
  type ShortcutHandlers,
  type ShortcutResolution,
} from "./shortcuts.js";
import { createOnboardingWindow } from "./windows/onboarding.js";
import { createTray, type TrayController } from "./tray.js";
import { DesktopUpdateService } from "./update-service.js";
import { isMicrosoftStorePackage } from "./microsoft-store.js";
import { identifyWindowsApp } from "./windows-app-id.js";
import {
  createDesktopCredentialEnvironment,
  hydrateDesktopCredentials,
} from "./credential-environment.js";
import {
  createWindowsCredentialStore,
  type WindowsCredentialStore,
} from "./windows-credential-store.js";
import { version } from "@/version.js";
import type { TrayState } from "./tray-icon.js";
import { CAPSULE_WIDTH, createCapsuleWindow, type CapsuleWindow } from "./windows/capsule.js";
import { createPopoverWindow, type PopoverWindow } from "./windows/popover.js";
import { createReplaceNoticeWindow } from "./windows/replace-notice.js";
import { ReplaceNotice } from "./replace-notice.js";
import { createAppWindowController, type AppWindowController } from "./windows/app-window.js";
import { appWindowIpc } from "./ipc-app-window.js";
import { createSettingsOpener } from "./windows/settings.js";
import { revealExistingWindow } from "./windows/reveal.js";
import { createStartupGate, type StartupGate } from "./startup-gate.js";
import {
  invalidConfigChoice,
  invalidConfigDialog,
  isInvalidConfigError,
  setInvalidConfigAside,
  startupFailureBox,
} from "./startup-failures.js";
import { resolveMainLocale, setMainLocale, t } from "./i18n.js";
import {
  DESKTOP_E2E_PROBE,
  DESKTOP_E2E_HOLD,
  DESKTOP_E2E_REJECT_SHORTCUTS,
  DESKTOP_E2E_SCENARIO,
  runE2eScenario,
  type E2eScenarioTargets,
} from "./e2e-probe.js";
import type {
  DesktopE2eReadyPayload,
  E2eScenarioReport,
} from "@/apps/desktop/shared/e2e-report.js";

const OPEN_SETTINGS_ARG_PREFIX = "--reqraft-open-settings=";
const SETTINGS_TAB_AFTER_RELAUNCH = "preferences";
const DESKTOP_PRODUCT_NAME = "Reqraft";

/**
 * Desktop bootstrap. Order matters:
 * 1. the crash reporter stays off, before anything can start it (§5.7) ;
 * 2. a second instance quits instead of fighting for the global shortcut
 *    (§5.8) ;
 * 3. the app runs accessory-style, without a Dock icon on macOS ;
 * 4. a second launch is answered, and the menu-bar icon shown, before
 *    anything reads the configuration or the keychain — either can fail, or
 *    wait on a prompt, and a failure ends in a dialog, never in a process
 *    left running with nothing on screen.
 */
app.setName(DESKTOP_PRODUCT_NAME);
identifyWindowsApp(app);
applyCrashReportPolicy(crashReporter);

// Scheme privileges are startup-only: they must be declared before the app
// is ready, so they live at module top level next to the crash policy.
registerSchemePrivileges();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  bootstrap();
}

/**
 * Ce qui a déclenché la capsule, gardé et non seulement poussé.
 *
 * `webContents.send` se perd si le renderer n'écoute pas encore — une fenêtre
 * recréée charge son code au moment même où l'événement part. La capsule
 * restait alors sur son état de départ, sablier compris, sans jamais savoir
 * pourquoi elle s'était ouverte. Elle peut donc aussi le demander, et
 * l'identifiant croissant garantit qu'une double livraison ne relance rien.
 */
function createOuvertureTracker(): {
  annonce: (
    target: { notify: (channel: string, payload: unknown) => void },
    mode: "capture" | "input",
    autoApply?: boolean,
  ) => void;
  pending: () => CapsuleOpenedPayload | null;
} {
  let pending: CapsuleOpenedPayload | null = null;
  let compte = 0;
  return {
    annonce(target, mode, autoApply = false) {
      compte += 1;
      pending = autoApply ? { id: compte, mode, autoApply } : { id: compte, mode };
      target.notify(IPC_CHANNELS.capsuleOpened, pending);
    },
    pending: () => pending,
  };
}

/**
 * The language, before anything is displayed.
 *
 * The tray, the window titles and the permission messages are written in the
 * main process. They start in the system's language — a dialog shown before
 * the configuration is read, or because it cannot be read, must speak it —
 * and follow the configured one once it is known. A language that cannot be
 * resolved leaves English in place rather than stopping the start-up.
 */
function applyLocale(configuredLocale: string | undefined): void {
  try {
    setMainLocale(resolveMainLocale(configuredLocale));
  } catch (error) {
    console.error("Reqraft: could not resolve the interface language:", error);
  }
}

/**
 * Whether the capsule and the popover stay open when they lose the focus.
 *
 * Taken from the start-up configuration, then kept current by the settings:
 * the windows read it again at every focus loss, so a change applies without
 * a relaunch. Absent from the file means yes.
 */
function createKeepOpenPreference(config: Config): {
  read: () => boolean;
  set: (keepOpen: boolean) => void;
} {
  let keepOpen = config.desktopKeepOpenOnBlur ?? true;
  return {
    read: () => keepOpen,
    set: (next) => {
      keepOpen = next;
    },
  };
}

/**
 * The scenario targets that only depend on the two durable windows.
 *
 * `currentCapsule` reads the window as it is, without recreating it: a
 * visibility check must not open a fresh capsule as a side effect.
 */
function windowScenarioTargets(windows: {
  currentCapsule: () => CapsuleWindow;
  liveCapsule: () => CapsuleWindow;
  popover: PopoverWindow;
}): Pick<
  E2eScenarioTargets,
  "capsuleVisible" | "capsuleWindow" | "loseFocus" | "popoverVisible" | "popoverWindow"
> {
  const visible = (window: Electron.BrowserWindow): boolean =>
    !window.isDestroyed() && window.isVisible();
  return {
    capsuleVisible: () => visible(windows.currentCapsule().window),
    popoverVisible: () => visible(windows.popover.window),
    popoverWindow: () => windows.popover.window,
    capsuleWindow: () => windows.liveCapsule().window,
    loseFocus: (surface) => {
      (surface === "capsule" ? windows.liveCapsule().window : windows.popover.window).emit("blur");
    },
  };
}

/**
 * Le bandeau du remplacement, pour son scénario.
 *
 * La place est celle d'une capsule plausible, ouverte sous le curseur au tiers
 * haut de l'écran principal : le scénario n'ouvre pas de capsule, il n'a donc
 * pas de vraie place à lire.
 */
function replaceNoticeScenarioTargets(
  notice: ReturnType<typeof createReplaceNotice>,
): E2eScenarioTargets["replaceNotice"] {
  return {
    controller: notice.controller,
    window: notice.window,
    placement: () => {
      const { workArea } = screen.getPrimaryDisplay();
      return {
        bounds: {
          x: Math.round(workArea.x + (workArea.width - CAPSULE_WIDTH) / 2),
          y: Math.round(workArea.y + workArea.height / 3),
          width: CAPSULE_WIDTH,
          height: 300,
        },
        side: "below",
        workArea,
      };
    },
    anyWindowFocused: () => BrowserWindow.getFocusedWindow() !== null,
  };
}

/** The Reqraft window, as the e2e scenarios reach it. */
function appWindowScenarioTargets(
  appWindow: AppWindowController,
): Pick<E2eScenarioTargets, "openAppWindow" | "appWindow" | "dockVisible"> {
  return {
    openAppWindow: () => {
      appWindow.open();
    },
    appWindow: () => appWindow.current(),
    dockVisible: () => (process.platform === "darwin" ? (app.dock?.isVisible() ?? null) : null),
  };
}

/** The scenario targets that depend on no window. */
const systemScenarioTargets = {
  menuAccelerators: applicationMenuAccelerators,
  windowsCredentials: { file: windowsCredentialFile, open: openWindowsCredentialStore },
} satisfies Partial<E2eScenarioTargets>;

/**
 * Local profiles are files: the catalogue has to be read before anything can
 * resolve one. Without this the desktop saw the built-in profiles alone, and a
 * local profile chosen as the default failed the run with `profile.unknown`.
 * Failures are reported, never thrown — a broken file must not stop the
 * application from starting.
 */
async function preloadProfileCatalog(): Promise<void> {
  // Sans couche projet : le `cwd` d'une application lancée depuis le Dock est
  // celui d'où macOS l'a lancée, et laisser un `.reqraft` qui s'y trouve
  // décider des profils serait un effet de bord que personne n'a demandé.
  const catalog = await loadProfileCatalog({ projectProfilesDir: null });
  for (const problem of catalog.problems) {
    console.error(`Reqraft: local profile ignored (${problem.path}): ${problem.detail}`);
  }
}

/** L'icône de la barre suit le cycle de vie d'un run (lot 4). */
function trayStateFor(event: "start" | "done" | "error" | "cancelled"): TrayState {
  if (event === "start") return "busy";
  return event === "error" ? "error" : "repos";
}

/**
 * Relance unique, après avoir laissé l'IPC répondre au renderer.
 *
 * `app.relaunch()` ne quitte pas tout seul, et plusieurs appels planifient
 * plusieurs instances. Le délai court permet au `config:write` qui l'a causée
 * de terminer sa réponse avant la fermeture.
 */
function createRelauncher(argv: readonly string[] = process.argv): () => void {
  let scheduled = false;
  return () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      const args = [
        ...argv.slice(1).filter((arg) => !arg.startsWith(OPEN_SETTINGS_ARG_PREFIX)),
        `${OPEN_SETTINGS_ARG_PREFIX}${SETTINGS_TAB_AFTER_RELAUNCH}`,
      ];
      app.relaunch({ args });
      app.quit();
    }, 120);
  };
}

function requestedSettingsTab(argv: readonly string[] = process.argv): string | undefined {
  const match = argv.find((arg) => arg.startsWith(OPEN_SETTINGS_ARG_PREFIX));
  return match?.slice(OPEN_SETTINGS_ARG_PREFIX.length);
}

async function reportDesktopE2eReadiness(options: {
  capsule: Electron.BrowserWindow;
  popover: Electron.BrowserWindow;
  settings: Electron.BrowserWindow | null;
  onboarding: Electron.BrowserWindow | null;
  shortcuts: ShortcutResolution;
  permissionsProbe: PermissionsProbe;
  scenarioTargets: E2eScenarioTargets;
}): Promise<void> {
  // Le scénario d'abord : il ouvre des fenêtres et lance des runs, donc
  // l'inventaire doit être pris après lui, pas avant.
  const scenarioName = process.env[DESKTOP_E2E_SCENARIO];
  const scenario: E2eScenarioReport | undefined =
    scenarioName === undefined
      ? undefined
      : await runE2eScenario(scenarioName, options.scenarioTargets);

  const windows = [
    { surface: "capsule", window: options.capsule },
    { surface: "popover", window: options.popover },
    { surface: "settings", window: options.settings },
    { surface: "onboarding", window: options.onboarding },
  ]
    .filter(
      (entry): entry is { surface: string; window: Electron.BrowserWindow } =>
        entry.window !== null,
    )
    .map((entry) => ({
      surface: entry.surface,
      destroyed: entry.window.isDestroyed(),
      visible: entry.window.isVisible(),
    }));

  const permissions = await probePermissions(options.permissionsProbe);
  // Annoté plutôt que déduit : la ligne écrite ici est relue telle quelle par
  // `tests/e2e/desktop.test.ts`, et le type partagé est ce qui empêche les
  // deux bouts du format de diverger sans que rien ne le dise.
  const payload: DesktopE2eReadyPayload = {
    ready: true,
    platform: process.platform,
    appName: app.getName(),
    version: app.getVersion(),
    windowCount: windows.length,
    windows,
    shortcuts: options.shortcuts,
    permissions,
    ...(scenario === undefined ? {} : { scenario }),
  };
  // Quitter une fois la ligne partie : sous Windows, un tube s'écrit de façon
  // asynchrone, et un long relevé pouvait être coupé par la sortie.
  await new Promise<void>((resolve) => {
    process.stdout.write(`REQRAFT_DESKTOP_E2E_READY ${JSON.stringify(payload)}\n`, () => {
      resolve();
    });
  });
  if (process.env[DESKTOP_E2E_HOLD] !== "1") {
    app.quit();
  }
}

function createShortcutRegistrar(): (accelerator: string, handler: () => void) => boolean {
  if (process.env[DESKTOP_E2E_REJECT_SHORTCUTS] === "1") {
    return () => false;
  }
  return (accelerator, handler) => globalShortcut.register(accelerator, handler);
}

const electronShortcutRegistry = {
  unregisterAll(): void {
    globalShortcut.unregisterAll();
  },
  isSuspended(): boolean {
    return globalShortcut.isSuspended();
  },
  setSuspended(suspended: boolean): void {
    globalShortcut.setSuspended(suspended);
  },
};

function replaceConfiguredShortcuts(
  register: ReturnType<typeof createShortcutRegistrar>,
  handlers: ShortcutHandlers,
  preferred: PreferredShortcuts | undefined,
): ShortcutResolution {
  return replaceShortcuts(
    electronShortcutRegistry,
    register,
    handlers,
    process.env.REQRAFT_SHORTCUT,
    preferred,
  );
}

/**
 * Les claviers d'abord : un Ctrl+Alt+lettre qu'AltGr tape ici avalerait ce
 * caractère dans toutes les applications (voir `windows-keyboard.ts`). À lire
 * avant le premier enregistrement des raccourcis.
 */
async function learnAltGrLetters(): Promise<void> {
  if (process.platform !== "win32") return;
  setAltGrLetters(await readAltGrLetters(createPowershellRunner()));
}

function shortcutState(resolution: ShortcutResolution, tray: TrayController) {
  return { ...resolution, suspended: tray.areShortcutsSuspended() };
}

function e2eSuspensionTargets(
  tray: TrayController,
): Pick<E2eScenarioTargets, "setShortcutsSuspended" | "shortcutsSuspended"> {
  return {
    setShortcutsSuspended: (suspended) => {
      tray.setShortcutsSuspended(suspended);
    },
    shortcutsSuspended: () => tray.areShortcutsSuspended(),
  };
}

function createDesktopUpdateController(tray: TrayController): {
  service: DesktopUpdateService;
  check: () => ReturnType<DesktopUpdateService["check"]>;
  openDownload: () => Promise<void>;
  checkAtStartup: () => void;
} {
  const service = new DesktopUpdateService(
    version,
    undefined,
    isMicrosoftStorePackage() ? "microsoft-store" : "github",
  );
  const openDownload = async (): Promise<void> => {
    const url = service.downloadUrl();
    if (url !== null) await shell.openExternal(url);
  };
  const check = async () => {
    const state = await service.check();
    if (state.status === "available" && state.latestVersion !== undefined) {
      tray.setAvailableUpdate(state.latestVersion, () => {
        void openDownload();
      });
    }
    return state;
  };
  const checkAtStartup = (): void => {
    if (!app.isPackaged && process.env.REQRAFT_DESKTOP_UPDATE_CHECK !== "1") return;
    void check()
      .then(async (state) => {
        if (
          state.status !== "available" ||
          state.latestVersion === undefined ||
          !Notification.isSupported()
        ) {
          return;
        }
        const current = await loadUserConfig();
        if (current.desktopNotifiedUpdateVersion === state.latestVersion) return;
        const notification = new Notification({
          title: t("main.updateTitle"),
          body: t("main.updateBody", { version: state.latestVersion }),
        });
        notification.on("click", () => {
          void openDownload();
        });
        notification.show();
        await saveConfig(
          ConfigSchema.parse({
            ...current,
            desktopNotifiedUpdateVersion: state.latestVersion,
          }),
        );
      })
      .catch((error: unknown) => {
        console.error("Reqraft: could not announce the available update:", error);
      });
  };
  return { service, check, openDownload, checkAtStartup };
}

/**
 * Les accélérateurs que le menu applicatif détient vraiment.
 *
 * `⌘R` est le cas qui compte : un menu par défaut y met « Recharger », et un
 * accélérateur de menu est traité par le système AVANT le renderer — aucun
 * `preventDefault` de la capsule ne peut l'arrêter. Le remplacement du texte
 * en cours d'édition disparaîtrait avec le rechargement, sans un mot.
 */
function applicationMenuAccelerators(): string[] {
  const collect = (items: readonly Electron.MenuItem[]): string[] =>
    items.flatMap((item) => {
      // Les types annoncent `Menu | undefined` ; à l'exécution une entrée sans
      // sous-menu porte `null`. Lire l'un sans l'autre a déjà planté la sonde.
      const submenu = item.submenu as Electron.Menu | null | undefined;
      const name = item.role ?? item.label;
      return [
        // `accelerator` vaut `null`, pas `undefined`, quand l'entrée n'en a pas.
        ...(item.accelerator === null ? [] : [`${name}:${item.accelerator}`]),
        ...(submenu === null || submenu === undefined ? [] : collect(submenu.items)),
      ];
    });
  const menu = Menu.getApplicationMenu();
  return menu === null ? [] : collect(menu.items);
}

/**
 * Seule la capsule redimensionne la capsule.
 *
 * Le preload est le même pour les quatre surfaces : sans cette comparaison, la
 * fenêtre de réglages ou le popover pourraient redimensionner la capsule depuis
 * leur propre renderer. Le renderer n'obtient jamais la fenêtre — il propose un
 * nombre, que `CapsuleWindow.resize` borne à la zone de travail.
 */
function createCapsuleResizer(
  capsule: () => CapsuleWindow,
): (height: number, sender: RunEventSender) => void {
  return (height, sender) => {
    const target = capsule();
    if (target.window.isDestroyed() || sender !== target.window.webContents) return;
    target.resize(height);
  };
}

/** Où exporter un profil. Le renderer ne nomme jamais un chemin : l'OS le fait. */
async function chooseExportPath(defaultFileName: string): Promise<string | undefined> {
  const result = await dialog.showSaveDialog({
    defaultPath: defaultFileName,
    filters: [{ name: t("main.profileFileType"), extensions: ["json"] }],
  });
  return result.canceled ? undefined : result.filePath;
}

/** Le menu applicatif réel, posé avant toute fenêtre. Voir `menu.ts`. */
function installApplicationMenu(): void {
  installDesktopMenu(
    {
      buildFromTemplate: (template) =>
        Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]),
      setApplicationMenu: (menu) => {
        Menu.setApplicationMenu(menu as Electron.Menu | null);
      },
    },
    { devTools: !app.isPackaged, platform: process.platform },
  );
}

function reportRejectedShortcuts(resolution: ShortcutResolution): void {
  if (resolution.registered.length > 0) return;
  console.error(
    `Reqraft: no global shortcut available (rejected: ${resolution.rejected.join(", ")})`,
  );
}

/** What the menu-bar icon and a second launch reach, once start-up has built it. */
interface DesktopSurfaces {
  readonly popover: PopoverWindow;
  readonly openAppWindow: () => void;
  readonly openSettings: () => void;
  /** The capture shortcut actually registered, as its menu label, or null. */
  readonly captureShortcutLabel: () => string | null;
  /** The answer to a second launch: see `windows/reveal.ts`. */
  readonly revealForSecondLaunch: () => void;
}

/**
 * The menu-bar icon, created before the windows it opens.
 *
 * Until they exist, a click has nothing to toggle and Settings… waits for
 * them; the menu, with Quit, works from the start.
 */
function createMainTray(startup: StartupGate<DesktopSurfaces>): TrayController {
  return createTray({
    onTogglePopover: (bounds) => {
      startup.current()?.popover.toggle(bounds);
    },
    onOpenAppWindow: () => {
      startup.whenReady((surfaces) => {
        surfaces.openAppWindow();
      });
    },
    onOpenSettings: () => {
      startup.whenReady((surfaces) => {
        surfaces.openSettings();
      });
    },
    onShortcutsSuspendedChange: (suspended) => {
      globalShortcut.setSuspended(suspended);
    },
    captureShortcutLabel: () => startup.current()?.captureShortcutLabel() ?? null,
  });
}

/** The capture shortcut actually registered, as the tray menu recalls it. */
function captureShortcutLabel(resolution: ShortcutResolution): string | null {
  return resolution.registered.find((shortcut) => shortcut.intent === "capture")?.label ?? null;
}

/**
 * Ouvrir Reqraft à l'ouverture de session, sur ce système et dans cette
 * édition : voir `login-item.ts`.
 */
function createLoginItemController(): NonNullable<DesktopIpcDependencies["loginItem"]> {
  const environment = { platform: process.platform, windowsStore: isMicrosoftStorePackage() };
  return {
    read: () => readLoginItem(app, environment),
    write: (enabled) => writeLoginItem(app, environment, enabled),
    openSystemSettings: async () => {
      const url = loginItemSystemSettingsUrl(environment);
      if (url !== null) await shell.openExternal(url);
    },
  };
}

interface DesktopCredentialRuntime {
  readonly hydrate: (env: NodeJS.ProcessEnv) => Promise<void>;
  readonly secureStorageAvailable: boolean;
  readonly ipcDependencies: Pick<DesktopIpcDependencies, "storeCredential" | "removeCredential">;
}

async function initializeDesktopCredentials(config: Config): Promise<{
  runtime: DesktopCredentialRuntime;
  env: NodeJS.ProcessEnv;
}> {
  const runtime = createDesktopCredentialRuntime();
  const env = await createDesktopCredentialEnvironment(process.env, config, runtime.hydrate);
  return { runtime, env };
}

function createWindowEnvironment(): {
  windowDefaults: { preloadPath: string };
  withSurface: (
    surface?: RendererSurface,
    params?: Readonly<Record<string, string>>,
  ) => string | undefined;
} {
  const mainDir = path.dirname(fileURLToPath(import.meta.url));
  registerRendererProtocol(path.join(mainDir, "../renderer"));
  const devServerUrl = process.env.REQRAFT_DESKTOP_DEV_SERVER;
  return {
    windowDefaults: { preloadPath: path.join(mainDir, "../preload/index.cjs") },
    withSurface: (surface, params) => devServerSurfaceUrl(devServerUrl, surface, params),
  };
}

type WithSurface = ReturnType<typeof createWindowEnvironment>["withSurface"];

/**
 * The Reqraft window, wired to the runs and to the panel.
 *
 * Opening it puts the panel away: the panel floats above every window, and
 * would cover the one just asked for. Its size is kept beside the
 * application's own files, not in the settings file the CLI shares.
 */
function createDesktopAppWindow(
  windowDefaults: { preloadPath: string },
  withSurface: WithSurface,
  repromptService: RepromptService,
  popover: PopoverWindow,
): AppWindowController {
  return createAppWindowController({
    ...windowDefaults,
    rendererUrl: rqRendererUrl("window"),
    devServerUrl: withSurface("window"),
    sizeFile: path.join(app.getPath("userData"), "app-window.json"),
    beforeOpen: () => {
      popover.hide();
    },
    handOverRun: (from, to) => repromptService.handOver(from, to),
    onClosed: (contents) => {
      repromptService.release(contents);
    },
  });
}

function windowsCredentialFile(): string {
  return path.join(app.getPath("userData"), "credentials.v1.json");
}

function openWindowsCredentialStore(): WindowsCredentialStore {
  return createWindowsCredentialStore({ filePath: windowsCredentialFile(), safeStorage });
}

/** Selects the desktop credential backend without leaking platform branches into IPC. */
function createDesktopCredentialRuntime(): DesktopCredentialRuntime {
  const usesWindowsStore = process.platform === "win32";
  if (!usesWindowsStore) {
    return {
      hydrate: hydrateDesktopCredentials,
      secureStorageAvailable: process.platform === "darwin" || process.platform === "linux",
      ipcDependencies: {},
    };
  }

  const windowsStore = openWindowsCredentialStore();
  const hydrate = async (env: NodeJS.ProcessEnv): Promise<void> => {
    await hydrateDesktopCredentials(env);
    await windowsStore.hydrate(env);
  };

  return {
    hydrate,
    secureStorageAvailable: windowsStore.available,
    ipcDependencies: {
      storeCredential: async (provider, secret, env) => {
        await login(provider, {
          env,
          readSecret: () => Promise.resolve(secret),
          setCredential: async (id, value) => {
            await windowsStore.set(id, value);
          },
          output: { log: () => undefined, write: () => undefined },
        });
      },
      removeCredential: async (provider) => {
        await windowsStore.delete(provider);
      },
    },
  };
}

function devServerSurfaceUrl(
  devServerUrl: string | undefined,
  surface?: RendererSurface,
  params: Readonly<Record<string, string>> = {},
): string | undefined {
  if (devServerUrl === undefined) {
    return undefined;
  }
  const search = new URLSearchParams(params);
  if (surface !== undefined) {
    search.set("surface", surface);
  }
  const query = search.toString();
  return query === "" ? devServerUrl : `${devServerUrl}?${query}`;
}

async function openStartupWindow(options: {
  env: NodeJS.ProcessEnv;
  hydrateCredentials: (env: NodeJS.ProcessEnv) => Promise<void>;
  secureCredentialStorageAvailable: boolean;
  openOnboarding: () => void;
  openSettings: (tab?: string) => void;
}): Promise<void> {
  const onboarding = await buildOnboardingState(
    options.env,
    options.hydrateCredentials,
    loadConfig,
    () => existsSync(configPath()),
    options.secureCredentialStorageAvailable,
  );
  if (onboarding.required || onboarding.welcomeTourRequired) {
    options.openOnboarding();
    return;
  }
  const tab = requestedSettingsTab();
  if (tab !== undefined) {
    options.openSettings(tab);
  }
}

/** Le bandeau du remplacement, et sa fenêtre créée dès le démarrage. */
function createReplaceNotice(
  windowDefaults: { preloadPath: string },
  withSurface: (surface?: RendererSurface) => string | undefined,
): { controller: ReplaceNotice; window: () => Electron.BrowserWindow } {
  const surface = createReplaceNoticeWindow({
    ...windowDefaults,
    rendererUrl: rqRendererUrl("replace-notice"),
    devServerUrl: withSurface("replace-notice"),
  });
  return { controller: new ReplaceNotice(surface), window: surface.window };
}

/**
 * Ce que le collage d'un remplacement demande aux fenêtres.
 *
 * Rendre le focus clavier en cachant la capsule, la ramener si le remplacement
 * n'a pas eu lieu — c'est elle qui porte le message —, et poser le bandeau à
 * sa place entre-temps. La place et le nom de la source sont lus avant le
 * collage : c'est ce que la capsule montrait quand on a validé.
 */
function createPasteHooks(
  capsule: () => CapsuleWindow,
  captureService: CaptureService,
  notice: ReplaceNotice,
): Pick<DesktopIpcDependencies, "hideCapsule" | "showCapsule" | "replaceNotice"> {
  return {
    hideCapsule: () => {
      capsule().hide();
    },
    showCapsule: () => {
      capsule().reveal();
    },
    replaceNotice: {
      pending: () => {
        notice.pending(capsule().placement(), captureService.sourceApp);
      },
      done: () => {
        notice.done();
      },
      dismiss: () => {
        notice.dismiss();
      },
    },
  };
}

/**
 * Ce que font les raccourcis globaux.
 *
 * Extraits du démarrage parce qu'ils servent trois fois : à l'enregistrement
 * initial, à chaque ré-enregistrement quand un réglage change une combinaison,
 * et aux scénarios de test bout en bout — qui doivent emprunter exactement le
 * même chemin que le clavier, sinon ils ne prouvent rien.
 */
function createShortcutHandlers(deps: {
  captureService: CaptureService;
  liveCapsule: () => CapsuleWindow;
  ouvertures: ReturnType<typeof createOuvertureTracker>;
  popover: PopoverWindow;
  /** Une capsule qui s'ouvre chasse le bandeau du remplacement précédent. */
  replaceNotice: Pick<ReplaceNotice, "dismiss">;
  trayBounds: () => Electron.Rectangle;
}): ShortcutHandlers {
  // Record the source app and capture BEFORE the capsule takes the focus
  // (§5.2), then show anchored at the cursor (§3) and tell the renderer to
  // start a fresh session — the window persists between triggers, it is
  // hidden, never destroyed. The direct-replace shortcut takes the same path:
  // only the end of the session differs, and the renderer owns that decision.
  const captureThenOpen = (autoApply: boolean): void => {
    if (deps.liveCapsule().isFocused()) {
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    // The capsule opens whatever the capture did. `trigger()` already
    // degrades a failed capture to an empty one, and this catch is the belt
    // to that braces: a rejection here would leave the user pressing a
    // shortcut that does nothing but print to a console they never see.
    const show = (): void => {
      // `liveCapsule()` comme la branche saisie : la capture aussi doit
      // survivre à une fenêtre détruite, et c'est le chemin le plus utilisé.
      const target = deps.liveCapsule();
      deps.replaceNotice.dismiss();
      target.show({ kind: "cursor", point: cursor }, "capture");
      deps.ouvertures.annonce(target, "capture", autoApply);
    };
    // Le panneau peut tenir le clavier sans passer devant l'application où
    // est la sélection : la capture le lui reprend d'abord, sinon c'est lui
    // qu'elle lirait (voir `releaseKeyboard`).
    void releaseKeyboard(deps.popover.window)
      .then(async () => await deps.captureService.trigger())
      .then(show)
      .catch((error: unknown) => {
        console.error("Reqraft: capture failed:", error);
        show();
      });
  };
  return {
    onCapture: () => {
      captureThenOpen(false);
    },
    onReplace: () => {
      captureThenOpen(true);
    },
    onInput: () => {
      deps.captureService.clear();
      const target = deps.liveCapsule();
      deps.replaceNotice.dismiss();
      target.show({ kind: "centered" }, "input");
      deps.ouvertures.annonce(target, "input");
    },
    // La vraie fenêtre popover, la même que celle du clic sur l'icône : deux
    // chemins vers deux fenêtres se seraient répondu en double, et le panneau
    // n'a qu'un état visible à tenir. Bascule et non ouverture, pour que le
    // même raccourci referme ce qu'il vient d'ouvrir.
    onPopover: () => {
      deps.popover.toggle(deps.trayBounds());
    },
  };
}

/** Garde la correspondance volet → URL et `shell` dans le processus principal. */
async function openSystemPermissionSettings(pane: SystemPermissionPane): Promise<void> {
  await openPermissionSettings(pane, process.platform, async (url) => {
    await shell.openExternal(url);
  });
}

function requestSystemAccessibility(): void {
  requestAccessibility(systemPreferences);
}

function createCaptureBridge(platform: NodeJS.Platform): DesktopNativeBridge {
  if (platform === "win32") return createWindowsBridge(startWindowsHelper());
  return createMacosBridge(createOsascriptRunner());
}

/**
 * Selection capture and the permissions probe, on the same native bridge.
 *
 * The clipboard is shared with the windows, which copy through it too: both
 * must write the line breaks the system's applications expect.
 */
function createCaptureRuntime(): {
  captureService: CaptureService;
  systemClipboard: CaptureClipboard;
  permissionsProbe: ReturnType<typeof createSystemPermissionsProbe>;
} {
  const bridge = createCaptureBridge(process.platform);
  const systemClipboard = createCaptureClipboard(clipboard);
  return {
    captureService: new CaptureService({ bridge, clipboard: systemClipboard }),
    systemClipboard,
    permissionsProbe: createSystemPermissionsProbe(
      systemPreferences,
      bridge,
      process.env,
      process.platform,
    ),
  };
}

function requireSettingsWindow(window: Electron.BrowserWindow | null): Electron.BrowserWindow {
  if (window === null) throw new Error("settings window is not open");
  return window;
}

function hideDockOnMacos(): void {
  if (process.platform === "darwin") app.dock?.hide();
}

/**
 * Makes Reqraft the active application before a start-up dialog.
 *
 * It has no Dock icon, and it may have been started at login without becoming
 * the active application: on macOS its dialog could open behind the window in
 * use, and wait there unseen.
 */
function activateForStartupDialog(): void {
  if (process.platform === "darwin") app.focus({ steal: true });
}

/**
 * The configuration, read once for the whole start-up.
 *
 * A file the schema refuses — a value written by a newer `rp`, a hand edit —
 * used to stop the start-up before the menu-bar icon or the second-launch
 * answer existed. The person now decides: set the file aside and start over
 * as a fresh install, whose onboarding then opens, see the file, or quit.
 * Null means quit.
 */
async function readStartupConfig(): Promise<Config | null> {
  try {
    return await loadConfig();
  } catch (error) {
    if (!isInvalidConfigError(error)) throw error;
    const file = typeof error.params?.path === "string" ? error.params.path : configPath();
    activateForStartupDialog();
    const { response } = await dialog.showMessageBox({
      ...invalidConfigDialog(file, t),
      title: DESKTOP_PRODUCT_NAME,
    });
    const choice = invalidConfigChoice(response);
    if (choice === "show-file") shell.showItemInFolder(file);
    if (choice !== "start-over") return null;
    const backup = await setInvalidConfigAside(file);
    console.error(`Reqraft: the unreadable settings file was set aside as ${backup}`);
    return await loadConfig();
  }
}

/**
 * Any other start-up failure: one sentence, then a clean quit.
 *
 * Staying alive with nothing on screen is the outcome that must never happen:
 * the process would keep the single-instance lock, and every relaunch would
 * quit in silence.
 */
function quitAfterStartupFailure(error: unknown): void {
  console.error("Reqraft: start-up failed:", error);
  activateForStartupDialog();
  const { title, content } = startupFailureBox(error, t);
  dialog.showErrorBox(title, content);
  app.quit();
}

function bootstrap(): void {
  hideDockOnMacos();

  // The answer to a second launch exists from the very start: an application
  // with no Dock icon gives no other sign that it is running, so a no-op reads
  // as a failed start. Until the windows exist, the request is kept for them.
  const startup = createStartupGate<DesktopSurfaces>();
  app.on("second-instance", () => {
    startup.whenReady((surfaces) => {
      surfaces.revealForSecondLaunch();
    });
  });

  void app
    .whenReady()
    .then(async () => {
      try {
        await startDesktop(startup);
      } catch (error) {
        quitAfterStartupFailure(error);
      }
    })
    .catch((error: unknown) => {
      // Even the failure dialog failed: leave anyway rather than linger unseen.
      console.error("Reqraft: could not report the start-up failure:", error);
      app.exit(1);
    });

  app.on("window-all-closed", () => {
    // An accessory app on macOS stays alive without windows.
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}

async function startDesktop(startup: StartupGate<DesktopSurfaces>): Promise<void> {
  // Avant toute fenêtre : le menu par défaut d'Electron détient ⌘R, et un
  // accélérateur de menu passe avant le renderer.
  installApplicationMenu();
  // The system's language, until the configuration says otherwise.
  applyLocale(undefined);

  // The menu-bar icon before anything that can fail or wait: it is the only
  // sign that Reqraft runs, and its menu can quit it.
  const tray = createMainTray(startup);
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    tray.destroy();
  });

  const config = await readStartupConfig();
  if (config === null) {
    app.quit();
    return;
  }
  applyLocale(config.uiLocale);
  tray.relabel();
  await preloadProfileCatalog();

  const { runtime: credentialRuntime, env: desktopEnv } =
    await initializeDesktopCredentials(config);

  const relaunchApp = createRelauncher();
  const { captureService, systemClipboard, permissionsProbe } = createCaptureRuntime();

  const { withSurface, windowDefaults } = createWindowEnvironment();
  const keepOpen = createKeepOpenPreference(config);

  const capsuleOptions = {
    ...windowDefaults,
    rendererUrl: rqRendererUrl(),
    devServerUrl: withSurface(),
    keepOpenOnBlur: keepOpen.read,
  };
  let capsule = createCapsuleWindow(capsuleOptions);

  /*
   * Recrée la capsule si elle a été détruite.
   *
   * Elle est censée se cacher et non mourir, mais le garde-fou repose sur un
   * verrou `quitting` à sens unique : une fois `before-quit` déclenché, il ne
   * redescend jamais — et sur macOS l'application survit sans fenêtre. À
   * partir de là chaque fermeture détruisait la fenêtre pour de bon, et tous
   * les déclenchements suivants levaient « Object has been destroyed ».
   *
   * Plutôt que de parier sur le verrou, on répare : un raccourci doit ouvrir
   * une capsule, pas échouer en silence.
   */
  const liveCapsule = (): typeof capsule => {
    if (capsule.window.isDestroyed()) {
      capsule = createCapsuleWindow(capsuleOptions);
    }
    return capsule;
  };
  const popover = createPopoverWindow({
    ...windowDefaults,
    rendererUrl: rqRendererUrl("popover"),
    devServerUrl: withSurface("popover"),
    keepOpenOnBlur: keepOpen.read,
  });
  const replaceNotice = createReplaceNotice(windowDefaults, withSurface);

  // Filled by the registration below; read through IPC by the settings
  // Shortcuts tab (§5.5: a taken shortcut is visible, never silent).
  let shortcutResolution: ShortcutResolution = { registered: [], rejected: [], conflicts: [] };
  const registerGlobalShortcut = createShortcutRegistrar();

  const settings = createSettingsOpener(windowDefaults.preloadPath, (params) => ({
    rendererUrl: rqRendererUrl("settings", params),
    devServerUrl: withSurface("settings", params),
  }));
  const openSettings = settings.open;

  // Onboarding window: also carries the once-per-installation welcome tour.
  let onboardingWindow: Electron.BrowserWindow | null = null;
  const openOnboarding = (forceTour = false): void => {
    const params = forceTour ? { tour: "1" } : undefined;
    if (onboardingWindow === null || onboardingWindow.isDestroyed()) {
      onboardingWindow = createOnboardingWindow({
        ...windowDefaults,
        rendererUrl: rqRendererUrl("onboarding", params),
        devServerUrl: withSurface("onboarding", params),
      });
      onboardingWindow.on("closed", () => {
        onboardingWindow = null;
      });
    } else {
      onboardingWindow.show();
      onboardingWindow.focus();
    }
  };

  const updates = createDesktopUpdateController(tray);

  const ouvertures = createOuvertureTracker();

  const shortcutHandlers = createShortcutHandlers({
    captureService,
    liveCapsule,
    ouvertures,
    popover,
    replaceNotice: replaceNotice.controller,
    trayBounds: () => tray.getBounds(),
  });

  const repromptService = new RepromptService({
    // A run hydrates the keys again, the desktop's way: a keychain that does
    // not answer leaves that provider not configured instead of failing a run
    // that may not even use it.
    executeReprompt: (input) =>
      executeReprompt(input, { hydrateCredentials: hydrateDesktopCredentials }),
    loadConfig,
    env: desktopEnv,
    onRunEvent: (event) => {
      tray.setState(trayStateFor(event));
    },
  });

  const appWindow = createDesktopAppWindow(windowDefaults, withSurface, repromptService, popover);

  registerIpcHandlers({
    ipcMain,
    clipboard: systemClipboard,
    env: desktopEnv,
    platform: process.platform,
    secureCredentialStorageAvailable: credentialRuntime.secureStorageAvailable,
    hydrateCredentials: credentialRuntime.hydrate,
    ...credentialRuntime.ipcDependencies,
    loadConfig,
    loadUserConfig,
    saveConfig,
    captureService,
    service: repromptService,
    updateState: () => updates.service.state(),
    checkForUpdates: updates.check,
    openUpdateDownload: updates.openDownload,
    probePermissions: async () => await probePermissions(permissionsProbe),
    requestAccessibility: requestSystemAccessibility,
    openPermissionSettings: openSystemPermissionSettings,
    openSettings,
    openWelcomeTour: () => {
      openOnboarding(true);
    },
    ...appWindowIpc(appWindow),
    openKeyPage: (url) => shell.openExternal(url),
    loginItem: createLoginItemController(),
    openInputCapsule: shortcutHandlers.onInput,
    capsulePending: () => ouvertures.pending(),
    resizeCapsule: createCapsuleResizer(() => capsule),
    ...createPasteHooks(() => capsule, captureService, replaceNotice.controller),
    // Applique immédiatement un raccourci changé dans les réglages, au lieu
    // d'attendre le prochain lancement.
    onShortcutsChanged: (shortcuts) => {
      shortcutResolution = replaceConfiguredShortcuts(
        registerGlobalShortcut,
        shortcutHandlers,
        shortcuts,
      );
    },
    onKeepOpenOnBlurChanged: keepOpen.set,
    relaunchApp,
    onWelcomeTourComplete: () => {
      onboardingWindow?.close();
    },
    shortcutState: () => shortcutState(shortcutResolution, tray),
    setShortcutsSuspended: (suspended) => {
      tray.setShortcutsSuspended(suspended);
    },
    showSaveDialog: chooseExportPath,
  });

  // The windows and their channels exist: what the menu-bar icon or a second
  // launch asked for in the meantime is served now.
  startup.open({
    popover,
    openAppWindow: () => {
      appWindow.open();
    },
    openSettings: () => {
      openSettings();
    },
    captureShortcutLabel: () => captureShortcutLabel(shortcutResolution),
    revealForSecondLaunch: () => {
      // La fenêtre Reqraft d'abord : ouverte, c'est là qu'on travaille.
      revealExistingWindow(
        [appWindow.current(), settings.current(), popover.window, capsule.window],
        openSettings,
      );
    },
  });

  try {
    await openStartupWindow({
      env: desktopEnv,
      hydrateCredentials: credentialRuntime.hydrate,
      secureCredentialStorageAvailable: credentialRuntime.secureStorageAvailable,
      openOnboarding,
      openSettings,
    });
  } catch (error) {
    console.error("Reqraft: could not determine the setup state:", error);
  }

  await learnAltGrLetters();

  // Initial registration, through the same chain as a change in the settings,
  // so the displayed runtime state stays aligned with what the OS actually
  // accepted. The replacement also resumes the registry for the time it
  // registers: the menu-bar icon exists from the start, so its menu may have
  // suspended the shortcuts already, and Electron refuses a registration then.
  shortcutResolution = replaceConfiguredShortcuts(
    registerGlobalShortcut,
    shortcutHandlers,
    config.desktopShortcuts,
  );

  updates.checkAtStartup();

  reportRejectedShortcuts(shortcutResolution);

  if (process.env[DESKTOP_E2E_PROBE] === "1") {
    await reportDesktopE2eReadiness({
      capsule: capsule.window,
      popover: popover.window,
      settings: settings.current(),
      onboarding: onboardingWindow,
      shortcuts: shortcutResolution,
      permissionsProbe,
      scenarioTargets: {
        repromptService,
        shortcutHandlers,
        ...windowScenarioTargets({ currentCapsule: () => capsule, liveCapsule, popover }),
        ...appWindowScenarioTargets(appWindow),
        capsulePending: () => ouvertures.pending(),
        settingsWindow: () => requireSettingsWindow(settings.current()),
        openSettings,
        ...systemScenarioTargets,
        ...e2eSuspensionTargets(tray),
        replaceNotice: replaceNoticeScenarioTargets(replaceNotice),
      },
    });
  }
}
