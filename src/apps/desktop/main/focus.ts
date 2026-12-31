import type { SystemPermissionPane } from "@/apps/desktop/shared/ipc-contract.js";
import type { DesktopNativeBridge } from "./native-bridge.js";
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
      console.error("Reqraft: could not read the application in front:", error);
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

/** What a capture needs of a window that may hold the keyboard. */
export interface KeyboardHolder {
  isDestroyed(): boolean;
  isFocused(): boolean;
  hide(): void;
  once(event: "blur", listener: () => void): unknown;
  removeListener(event: "blur", listener: () => void): unknown;
}

/**
 * Gives the keyboard back to the application in front before a capture reads it.
 *
 * The panel takes the keyboard without bringing Reqraft to the front: the
 * application the user selected text in stays in front, its selection still
 * shown. A capture started then reached the panel instead. Its copy shortcut
 * made the panel copy its last result, and the capsule rewrote that result as
 * the selection of the application in front. Hiding the panel first gives the
 * keyboard back; the wait ends when it has let go, or after `timeoutMs`.
 */
export async function releaseKeyboard(holder: KeyboardHolder, timeoutMs = 300): Promise<void> {
  if (holder.isDestroyed() || !holder.isFocused()) return;
  await new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      holder.removeListener("blur", finish);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    holder.once("blur", finish);
    holder.hide();
  });
}
