import { isMicrosoftStorePackage, type ProcessLike } from "./microsoft-store.js";

/**
 * Who Requigami is, for Windows.
 *
 * The installer gives its Start menu and desktop shortcuts this id (`appId` in
 * electron-builder.yml). The running application has to claim the same one:
 * otherwise Electron makes one up, Windows takes the window and the shortcut
 * for two applications, and the open-at-login entry is filed under a name the
 * uninstaller does not know (build/installer.nsh).
 */
export const WINDOWS_APP_ID = "com.requigami.desktop";

/**
 * Claims the installer's id. Call it before any window opens.
 *
 * Neither the Store edition, whose package carries its own identity, nor a
 * development run, where Electron's own executable is the one running.
 */
export function identifyWindowsApp(
  app: Pick<Electron.App, "isPackaged" | "setAppUserModelId">,
  proc: ProcessLike = process,
): void {
  if (proc.platform !== "win32" || !app.isPackaged || isMicrosoftStorePackage(proc)) return;
  app.setAppUserModelId(WINDOWS_APP_ID);
}
