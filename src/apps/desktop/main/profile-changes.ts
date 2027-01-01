import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { IpcMainLike } from "./ipc.js";

/** The requests that change the profiles, or the one that applies by default. */
const CATALOG_CHANGES: ReadonlySet<string> = new Set([
  IPC_CHANNELS.profileSave,
  IPC_CHANNELS.profileDuplicate,
  IPC_CHANNELS.profileDelete,
  IPC_CHANNELS.onboardingComplete,
]);

function changesCatalog(channel: string, payload: unknown): boolean {
  if (channel !== IPC_CHANNELS.configWrite) return CATALOG_CHANGES.has(channel);
  // The settings write only what they change.
  return typeof payload === "object" && payload !== null && "defaultProfile" in payload;
}

/** A window, as far as news of the profiles goes. */
interface ProfileSurface {
  isDestroyed(): boolean;
  readonly webContents: { send(channel: string, payload: unknown): void };
}

/**
 * Sends every window the new catalogue once a request has changed it.
 *
 * Only the settings that asked for the change received it. The capsule, the
 * panel and a Requigami window put away are hidden, not gone: they show again the
 * page they had, with the list of the launch. A refused change sends nothing.
 */
export function announceProfileChanges(
  ipcMain: IpcMainLike,
  windows: () => readonly ProfileSurface[],
): IpcMainLike {
  /** The handler every window reads the catalogue with. */
  let readCatalog: Parameters<IpcMainLike["handle"]>[1] | null = null;

  return {
    handle(channel, listener) {
      if (channel === IPC_CHANNELS.profilesCatalog) readCatalog = listener;
      ipcMain.handle(channel, async (event, payload) => {
        const response = await listener(event, payload);
        if (readCatalog === null || !changesCatalog(channel, payload)) return response;

        const catalog = await readCatalog(event, undefined);
        for (const window of windows()) {
          if (!window.isDestroyed()) {
            window.webContents.send(IPC_CHANNELS.profilesChanged, catalog);
          }
        }
        return response;
      });
    },
  };
}
