import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import process from "node:process";
import { app, BrowserWindow, Notification, shell } from "electron";
import { configPath, loadUserConfig, saveConfig } from "@/config/loader.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { DesktopUpdateState } from "@/apps/desktop/shared/ipc-contract.js";
import { configChanges } from "./config-changes.js";
import { t } from "./i18n.js";
import type { DesktopUpdates } from "./ipc-updates.js";
import type { TrayController, TrayUpdateEntry } from "./tray.js";
import type { DesktopUpdateService } from "./update-service.js";

/**
 * What a new version changes around the application: the menu-bar entry, a
 * notification at start-up, and the page of the Settings that follows it.
 */
export function createDesktopUpdates(options: {
  service: DesktopUpdateService;
  tray: Pick<TrayController, "setUpdateEntry">;
  /** Settings, on the page that installs the new version. */
  openUpdatesPage: () => void;
}): DesktopUpdates & { checkAtStartup(): void } {
  const { service, tray, openUpdatesPage } = options;

  const openDownload = async (): Promise<void> => {
    const url = service.downloadUrl();
    if (url !== null) await shell.openExternal(url);
  };
  /** Where this copy takes a new version from. */
  const openUpdate = (state: DesktopUpdateState): void => {
    if (state.installable === true) openUpdatesPage();
    else void openDownload();
  };

  const trayEntry = (state: DesktopUpdateState): TrayUpdateEntry | null => {
    const version = state.latestVersion ?? "";
    switch (state.status) {
      case "ready":
        return {
          label: () => t("main.trayUpdateRestart", { version }),
          click: () => {
            service.restart();
          },
        };
      case "available":
      case "downloading": {
        const key =
          state.installable === true ? "main.trayUpdateInstall" : "main.trayUpdateAvailable";
        return {
          label: () => t(key, { version }),
          click: () => {
            openUpdate(state);
          },
        };
      }
      default:
        // A later check that fails does not take a known version back.
        return null;
    }
  };

  service.onChange((state) => {
    const entry = trayEntry(state);
    if (entry !== null) tray.setUpdateEntry(entry);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.updatesChanged, state);
    }
  });

  /** Once per version, and never before the setup is over. */
  const announce = async (state: DesktopUpdateState): Promise<void> => {
    const { status, latestVersion } = state;
    if (
      status !== "available" ||
      latestVersion === undefined ||
      !Notification.isSupported() ||
      // The announcement is remembered in the settings file, and that file is what says the
      // setup is done.
      !existsSync(configPath())
    ) {
      return;
    }
    const { desktopNotifiedUpdateVersion } = await loadUserConfig();
    if (desktopNotifiedUpdateVersion === latestVersion) return;
    const notification = new Notification({
      title: t("main.updateTitle"),
      body: t(state.installable === true ? "main.updateInstallBody" : "main.updateBody", {
        version: latestVersion,
      }),
    });
    notification.on("click", () => {
      openUpdate(state);
    });
    notification.show();
    await configChanges({ load: loadUserConfig, save: saveConfig })((current) => ({
      ...current,
      desktopNotifiedUpdateVersion: latestVersion,
    }));
  };

  return {
    state: () => service.state(),
    check: () => service.check(),
    openDownload,
    install: () => void service.install(),
    cancel: () => {
      service.cancel();
    },
    restart: () => {
      service.restart();
    },
    checkAtStartup: () => {
      if (!app.isPackaged && process.env.REQUIGAMI_DESKTOP_UPDATE_CHECK !== "1") return;
      service
        .check()
        .then(announce)
        .catch((error: unknown) => {
          console.error("Requigami: could not announce the available update:", error);
        });
    },
  };
}

/**
 * Tells the version that comes back to open its updates page, and which one it should be.
 *
 * Requigami only shows an icon in the menu bar: after « Restart », nothing would say that the
 * new version is there, nor that macOS left the former one in place. It restarts without
 * arguments, so the word is a file.
 */
export function createReturnNote(file: string): {
  leave: (version: string) => void;
  take: () => string | null;
} {
  return {
    leave: (version) => {
      try {
        writeFileSync(file, version);
      } catch (error) {
        console.error("Requigami: the updates page will not open after the restart:", error);
      }
    },
    take: () => {
      try {
        const version = readFileSync(file, "utf8");
        rmSync(file);
        return version;
      } catch {
        // Nobody restarted it: there is no word to read.
        return null;
      }
    },
  };
}
