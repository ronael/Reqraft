import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import { EmptyRequestSchema, type DesktopUpdateState } from "@/apps/desktop/shared/ipc-contract.js";
import { version } from "@/version.js";
import type { IpcMainLike } from "./ipc.js";

/** What Settings › Updates can ask for. No request carries anything: see `ipc-channels.ts`. */
export interface DesktopUpdates {
  state(): DesktopUpdateState;
  check(): Promise<DesktopUpdateState>;
  openDownload(): Promise<void>;
  install(): void;
  cancel(): void;
  restart(): void;
}

export function registerUpdateHandlers(ipcMain: IpcMainLike, updates?: DesktopUpdates): void {
  const unchecked: DesktopUpdateState = { status: "idle", currentVersion: version };
  const answers = {
    [IPC_CHANNELS.updatesState]: () => updates?.state() ?? unchecked,
    [IPC_CHANNELS.updatesCheck]: async () => (await updates?.check()) ?? unchecked,
    [IPC_CHANNELS.updatesOpenDownload]: () => updates?.openDownload(),
    [IPC_CHANNELS.updatesInstall]: () => updates?.install(),
    [IPC_CHANNELS.updatesCancel]: () => updates?.cancel(),
    [IPC_CHANNELS.updatesRestart]: () => updates?.restart(),
  };
  for (const [channel, answer] of Object.entries(answers)) {
    ipcMain.handle(channel, (_event, payload) => {
      EmptyRequestSchema.parse(payload);
      return answer();
    });
  }
}
