import type { SystemPermissionPane } from "@/apps/desktop/shared/ipc-contract.js";
import { t } from "./i18n.js";
import { NothingTypedError, type DesktopNativeBridge } from "./native-bridge.js";
import { permissionOf } from "./native-permission.js";

/**
 * Source-application memory (DESKTOP.md §5.2).
 *
 * The capsule needs the keyboard, so it takes the focus — but ⌘V must land in
 * the application the text came from. The frontmost app is therefore recorded
 * BEFORE the capsule opens, and `result:accept` reinjects into that recorded
 * app, never into whatever is frontmost at accept time.
 *
 * Electron-free: the bridge is injected.
 */
export class FocusTracker {
  private sourceApp: string | null = null;
  /** The permission that kept the source app unknown, when one did. */
  private blockedBy: SystemPermissionPane | null = null;

  /** Records the currently frontmost application. Failure is not fatal. */
  async remember(bridge: DesktopNativeBridge): Promise<string | null> {
    try {
      this.sourceApp = await bridge.frontmostApp();
      this.blockedBy = null;
    } catch (error) {
      // Without Automation there is no way to know the source app: replace
      // degrades to copy, and says which permission would have avoided it. Any
      // other cause only shows here: the capsule says the source is unknown.
      console.error("Requigami: could not read the application in front:", error);
      this.sourceApp = null;
      this.blockedBy = permissionOf(error);
    }
    return this.sourceApp;
  }

  /** The recorded source app, or null when it could not be determined. */
  get current(): string | null {
    return this.sourceApp;
  }

  /** Why the source app is unknown, when a macOS permission is the reason. */
  get blocked(): SystemPermissionPane | null {
    return this.blockedBy;
  }

  clear(): void {
    this.sourceApp = null;
    this.blockedBy = null;
  }
}

/** A window of Requigami that has the keyboard, as the capture and the paste see it. */
export interface OwnWindow {
  readonly webContents: { copy(): void };
  /** The capsule and the panel float above the others: no text ever comes from them. */
  isAlwaysOnTop(): boolean;
}

/**
 * Keeps the keys of a capture and of a paste out of the windows of Requigami.
 *
 * There, ⌘C is also a command: with nothing selected, the panel and the
 * Requigami window copy their last result. A capture that reached them took that
 * result for the selection. The editing command copies what is selected and
 * nothing else. The keyboard is taken back from the panel and the capsule
 * first (`releaseKeyboard`); this covers every other window, and those two if
 * they are slow to let go, or take it again under a click.
 *
 * ⌘V goes into an ordinary window, which the text may have come from. Into the
 * panel, it lost the result, and was announced as done.
 */
export function guardOwnWindows(
  bridge: DesktopNativeBridge,
  focusedWindow: () => OwnWindow | null,
): DesktopNativeBridge {
  return {
    ...bridge,
    async sendKeystroke(letter, since) {
      const own = focusedWindow();
      if (own !== null && letter === "c") {
        own.webContents.copy();
        return;
      }
      if (own?.isAlwaysOnTop() === true) {
        throw new NothingTypedError(t("main.replaceSourceInactive"));
      }
      await bridge.sendKeystroke(letter, since);
    },
  };
}

/** The capsule or the panel: both take the keyboard without coming to the front. */
export interface KeyboardPanel {
  readonly window: {
    isDestroyed(): boolean;
    isVisible(): boolean;
    isFocused(): boolean;
    setFocusable(focusable: boolean): void;
    once(event: "blur", listener: () => void): unknown;
    removeListener(event: "blur", listener: () => void): unknown;
  };
  hide(): void;
}

/**
 * Gives the keyboard back to the application in front, before Requigami reads
 * its selection or types into it.
 *
 * The capsule and the panel take the keyboard without bringing Requigami to the
 * front: the application the user selected text in stays in front, its
 * selection still shown, and macOS still names it as the one in use. Keys go
 * to the window of Requigami meanwhile. A capture read its last result as the
 * selection, and a replacement was typed into it, then announced as done.
 *
 * Hiding the one that has the keyboard is not enough on macOS: the other one,
 * left open, gets it instead of the application. It refuses the keyboard for
 * that time, and stays on screen. Elsewhere, where that was not checked, it is
 * hidden too if it got it.
 */
export async function releaseKeyboard(
  panels: readonly KeyboardPanel[],
  { platform = process.platform, timeoutMs = 300 } = {},
): Promise<void> {
  // Once for each at most: a window that does not let go must not hold the
  // shortcut, and one shown again meanwhile is there to stay.
  const left = new Set(panels);
  while (left.size > 0) {
    const open = panels.filter(({ window }) => !window.isDestroyed());
    const holder = open.find((panel) => left.has(panel) && panel.window.isFocused());
    if (holder === undefined) return;
    left.delete(holder);
    const others = open
      .filter((panel) => panel !== holder && panel.window.isVisible())
      .map(({ window }) => window);
    const refusing = platform === "darwin" ? others : [];
    for (const window of refusing) window.setFocusable(false);
    await letGo(holder, timeoutMs);
    for (const window of refusing) if (!window.isDestroyed()) window.setFocusable(true);
  }
}

/**
 * Puts the capsule away. The keyboard it had goes back to the application in
 * front, and not to the panel left open. `onClosed` follows when it had it.
 *
 * On Windows, bringing the source window back is what gives it the keyboard.
 */
export function createCapsuleHider(
  capsule: () => KeyboardPanel,
  popover: KeyboardPanel,
  onClosed?: () => void,
): () => Promise<void> {
  return async () => {
    const target = capsule();
    const hasKeyboard = !target.window.isDestroyed() && target.window.isFocused();
    if (process.platform === "darwin" && hasKeyboard) {
      await releaseKeyboard([target, popover]);
    } else {
      target.hide();
    }
    if (hasKeyboard) onClosed?.();
  };
}

/** Requigami as macOS sees it. */
export interface OwnApplication {
  readonly name: string;
  /** A click in one of its windows makes it so, the keyboard alone does not. */
  isActive(): boolean;
}

/** `source` is where the text of the capsule came from, when it has one. */
export type FrontReturn = (source?: string | null) => Promise<void>;

/**
 * Gives the front back after a click in the capsule or the panel.
 *
 * On macOS that click makes Requigami the active application, and it stays so
 * once they are hidden: the keys went nowhere until the next click. System
 * Events goes on naming the application that has the menu bar, the one in use.
 * With its settings open, Requigami has the menu bar: `source` is brought back.
 */
export function createFrontReturn(
  bridge: Pick<DesktopNativeBridge, "frontmostApp" | "activateApp">,
  own: OwnApplication,
): FrontReturn {
  return async (source = null) => {
    if (!own.isActive()) return;
    try {
      const front = await bridge.frontmostApp();
      const back = front === own.name ? source : front;
      if (back !== null) await bridge.activateApp(back);
    } catch (error) {
      // Nothing is lost: a click in the application gives it the keyboard.
      console.error("Requigami: could not give the keyboard back:", error);
    }
  };
}

/** Hides a panel, until it has let the keyboard go or `timeoutMs` have passed. */
async function letGo(holder: KeyboardPanel, timeoutMs: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      holder.window.removeListener("blur", finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    holder.window.once("blur", finish);
    holder.hide();
  });
}
