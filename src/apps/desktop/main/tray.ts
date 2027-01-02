import { createTrayImage } from "./tray-image.js";
import { Menu, Tray, app } from "electron";
import { suspendedTrayTooltip, trayTooltip, type TrayState } from "./tray-icon.js";
import { t } from "./i18n.js";
import { createShortcutSuspensionMenuItem } from "./tray-menu.js";

/**
 * Menu-bar presence (DESKTOP.md lot 4): the only persistent element of the
 * product. Three states — repos, busy, error — surfaced through the icon and
 * the tooltip; no notifications, no focus theft.
 *
 * The click toggles the popover; the menu opens the Requigami window and the
 * settings, and quits.
 */
export interface TrayActions {
  onTogglePopover: (anchorBounds: Electron.Rectangle) => void;
  /** The popover's content in an ordinary window: see `windows/app-window.ts`. */
  onOpenAppWindow: () => void;
  onOpenSettings: () => void;
  onShortcutsSuspendedChange: (suspended: boolean) => void;
  /**
   * The capture shortcut, as a label, or null when none is registered. The
   * menu recalls it: the icon is often all someone sees of Requigami, and the
   * shortcut is the only way in to a capture.
   */
  captureShortcutLabel?: () => string | null;
}

/** What the menu offers about a new version. */
export interface TrayUpdateEntry {
  /** Read each time the menu opens, in the language of the moment. */
  label: () => string;
  click: () => void;
}

export interface TrayController {
  setState(state: TrayState): void;
  setUpdateEntry(entry: TrayUpdateEntry): void;
  getState(): TrayState;
  setShortcutsSuspended(suspended: boolean): void;
  areShortcutsSuspended(): boolean;
  /**
   * The icon rectangle, so a keyboard trigger anchors the popover exactly where
   * a click would. Only the click event carries these bounds, and the global
   * shortcut has no event — without this the two ways in would open the same
   * panel in two different places.
   */
  getBounds(): Electron.Rectangle;
  /**
   * Sets the tooltip again, in the current language. The tray exists before
   * the configuration is read, so it starts in the system's language; the
   * menu is built at each click, but the tooltip only when the state changes.
   */
  relabel(): void;
  destroy(): void;
}

export function createTray(actions: TrayActions): TrayController {
  let state: TrayState = "repos";
  let shortcutsSuspended = false;
  let updateEntry: TrayUpdateEntry | null = null;
  const tray = new Tray(createTrayImage(state));

  const captureHint = (): Electron.MenuItemConstructorOptions[] => {
    const shortcut = actions.captureShortcutLabel?.() ?? null;
    return shortcut === null
      ? []
      : [{ label: t("main.trayCaptureHint", { shortcut }), enabled: false }, { type: "separator" }];
  };

  const contextMenu = (): Electron.Menu =>
    Menu.buildFromTemplate([
      ...captureHint(),
      ...(updateEntry === null
        ? []
        : [
            { label: updateEntry.label(), click: updateEntry.click },
            { type: "separator" as const },
          ]),
      { label: t("main.trayOpenWindow"), click: actions.onOpenAppWindow },
      { label: t("main.traySettings"), click: actions.onOpenSettings },
      createShortcutSuspensionMenuItem(shortcutsSuspended, setShortcutsSuspended),
      { type: "separator" },
      {
        label: t("main.trayQuit"),
        click: () => {
          app.quit();
        },
      },
    ]);

  function applyState(next: TrayState): void {
    state = next;
    tray.setImage(createTrayImage(next));
    tray.setToolTip(shortcutsSuspended ? suspendedTrayTooltip() : trayTooltip(next));
  }

  function setShortcutsSuspended(suspended: boolean): void {
    actions.onShortcutsSuspendedChange(suspended);
    shortcutsSuspended = suspended;
    applyState(state);
  }

  applyState(state);
  tray.on("click", (_event, bounds) => {
    actions.onTogglePopover(bounds);
  });
  tray.on("right-click", () => {
    tray.popUpContextMenu(contextMenu());
  });

  return {
    setState: applyState,
    setUpdateEntry: (entry) => {
      updateEntry = entry;
    },
    getState: () => state,
    setShortcutsSuspended,
    areShortcutsSuspended: () => shortcutsSuspended,
    getBounds: () => tray.getBounds(),
    relabel: () => {
      applyState(state);
    },
    destroy: () => {
      tray.destroy();
    },
  };
}
