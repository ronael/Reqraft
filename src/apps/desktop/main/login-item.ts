import type { LoginItemState } from "@/apps/desktop/shared/ipc-contract.js";

/**
 * Ouvrir Requigami à l'ouverture de session.
 *
 * L'application vit dans la barre de menus ou la zone de notification, et ne
 * sert qu'à travers ses raccourcis : après un redémarrage, tant que personne ne
 * l'a relancée, chaque raccourci tombe dans le vide et l'application paraît
 * cassée.
 *
 * Trois cas :
 * - macOS et l'installateur Windows s'inscrivent eux-mêmes, par l'API
 *   d'Electron. Sur macOS 13 et suivants, l'utilisateur peut devoir
 *   l'approuver dans Réglages système › Général › Ouverture.
 * - L'édition Microsoft Store déclare une tâche de démarrage dans son paquet
 *   (`appx.addAutoLaunchExtension`) : c'est Windows qui la gère, et le paquet
 *   ne peut pas écrire de lui-même dans les entrées de démarrage.
 * - Linux n'a pas d'équivalent dans Electron.
 *
 * Electron-free : l'API est injectée.
 */

/** Ce qu'Electron expose de `app` pour les éléments d'ouverture. */
export interface LoginItemApi {
  getLoginItemSettings(): {
    openAtLogin: boolean;
    status?: string;
    /** Windows : faux quand l'entrée existe mais que Windows ne la lancera pas. */
    executableWillLaunchAtLogin?: boolean;
  };
  setLoginItemSettings(settings: { openAtLogin: boolean }): void;
}

export interface LoginItemEnvironment {
  platform: NodeJS.Platform;
  /** `process.windowsStore` : l'application tourne depuis son paquet MSIX. */
  windowsStore: boolean;
}

/** macOS 13+ : l'élément est inscrit mais attend l'accord de l'utilisateur. */
const REQUIRES_APPROVAL = "requires-approval";

export function readLoginItem(
  api: LoginItemApi,
  environment: LoginItemEnvironment,
): LoginItemState {
  if (environment.platform === "win32" && environment.windowsStore) {
    return { available: true, managedBy: "system" };
  }
  if (environment.platform !== "darwin" && environment.platform !== "win32") {
    return { available: false };
  }
  const settings = api.getLoginItemSettings();
  return {
    available: true,
    managedBy: "app",
    enabled: settings.openAtLogin && !disabledInWindows(settings, environment),
    needsApproval: settings.status === REQUIRES_APPROVAL,
  };
}

/**
 * Désactiver Requigami dans le Gestionnaire des tâches laisse l'entrée de
 * démarrage en place : `openAtLogin` reste vrai, et l'interrupteur annonçait
 * une ouverture qui n'aurait pas lieu. La réactiver ici efface ce refus.
 */
function disabledInWindows(
  settings: ReturnType<LoginItemApi["getLoginItemSettings"]>,
  environment: LoginItemEnvironment,
): boolean {
  return environment.platform === "win32" && settings.executableWillLaunchAtLogin === false;
}

/**
 * Inscrit ou retire l'application, puis relit l'état réel.
 *
 * Relu plutôt que supposé : macOS peut accepter la demande et la laisser en
 * attente d'approbation, et c'est ce que l'interface doit dire.
 */
export function writeLoginItem(
  api: LoginItemApi,
  environment: LoginItemEnvironment,
  enabled: boolean,
): LoginItemState {
  const current = readLoginItem(api, environment);
  if (current.available && current.managedBy === "app") {
    api.setLoginItemSettings({ openAtLogin: enabled });
  }
  return readLoginItem(api, environment);
}

/**
 * Le volet du système où l'utilisateur gère lui-même les ouvertures, ou
 * `null` quand l'application les gère seule. Une adresse fixe par système,
 * jamais une chaîne venue d'une fenêtre.
 */
export function loginItemSystemSettingsUrl(environment: LoginItemEnvironment): string | null {
  if (environment.platform === "win32") return "ms-settings:startupapps";
  if (environment.platform === "darwin") {
    return "x-apple.systempreferences:com.apple.LoginItems-Settings.extension";
  }
  return null;
}
