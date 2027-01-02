import { describe, expect, it, vi } from "vitest";
import {
  loginItemSystemSettingsUrl,
  readLoginItem,
  writeLoginItem,
  type LoginItemApi,
} from "@/apps/desktop/main/login-item.js";

/**
 * Ouvrir Requigami à l'ouverture de session.
 *
 * Trois cas, que l'interface montre différemment : l'application s'inscrit
 * elle-même (macOS, installateur Windows), Windows gère la tâche du paquet
 * (Microsoft Store), ou rien n'existe (Linux).
 */

/** Electron's login item API, with the setter spied on. */
function fake(openAtLogin: boolean, status?: string) {
  let current = openAtLogin;
  const setLoginItemSettings = vi.fn((settings: { openAtLogin: boolean }) => {
    current = settings.openAtLogin;
  });
  const electron: LoginItemApi = {
    getLoginItemSettings: () => ({ openAtLogin: current, ...(status ? { status } : {}) }),
    setLoginItemSettings,
  };
  return { electron, setLoginItemSettings };
}

function api(openAtLogin: boolean, status?: string): LoginItemApi {
  return fake(openAtLogin, status).electron;
}

const MAC = { platform: "darwin" as const, windowsStore: false };
const EXE = { platform: "win32" as const, windowsStore: false };
const STORE = { platform: "win32" as const, windowsStore: true };
const LINUX = { platform: "linux" as const, windowsStore: false };

describe("readLoginItem", () => {
  it("lit l'inscription de l'application sur macOS et pour l'installateur Windows", () => {
    expect(readLoginItem(api(true), MAC)).toEqual({
      available: true,
      managedBy: "app",
      enabled: true,
      needsApproval: false,
    });
    expect(readLoginItem(api(false), EXE)).toMatchObject({ managedBy: "app", enabled: false });
  });

  it("dit quand macOS attend l'accord de l'utilisateur", () => {
    expect(readLoginItem(api(true, "requires-approval"), MAC)).toMatchObject({
      needsApproval: true,
    });
  });

  it("dit non quand l'utilisateur a désactivé Requigami dans le Gestionnaire des tâches", () => {
    const disabled: LoginItemApi = {
      getLoginItemSettings: () => ({ openAtLogin: true, executableWillLaunchAtLogin: false }),
      setLoginItemSettings: () => undefined,
    };

    expect(readLoginItem(disabled, EXE)).toMatchObject({ enabled: false });
    // macOS ne remplit pas ce champ : il ne doit rien y décider.
    expect(readLoginItem(disabled, MAC)).toMatchObject({ enabled: true });
  });

  it("laisse l'édition Store à Windows, et n'offre rien sous Linux", () => {
    expect(readLoginItem(api(false), STORE)).toEqual({ available: true, managedBy: "system" });
    expect(readLoginItem(api(false), LINUX)).toEqual({ available: false });
  });
});

describe("writeLoginItem", () => {
  it("inscrit l'application, puis relit l'état réel", () => {
    const { electron, setLoginItemSettings } = fake(false);
    expect(writeLoginItem(electron, MAC, true)).toMatchObject({ enabled: true });
    expect(setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true });
  });

  it("ne touche à rien quand Windows gère la tâche du paquet", () => {
    const { electron, setLoginItemSettings } = fake(false);
    writeLoginItem(electron, STORE, true);
    expect(setLoginItemSettings).not.toHaveBeenCalled();
  });
});

describe("loginItemSystemSettingsUrl", () => {
  it("ouvre le volet du système, jamais une adresse venue d'une fenêtre", () => {
    expect(loginItemSystemSettingsUrl(STORE)).toBe("ms-settings:startupapps");
    expect(loginItemSystemSettingsUrl(MAC)).toBe(
      "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
    );
    expect(loginItemSystemSettingsUrl(LINUX)).toBeNull();
  });
});
