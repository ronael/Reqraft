import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import {
  EmptyRequestSchema,
  SettingsDraftsSchema,
  type SettingsDrafts,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { IpcMainLike } from "./ipc.js";

/**
 * The profile and the provider being written in Settings, for as long as the
 * application runs: closing the window lost them. In memory only, like the text
 * typed in the capsule: what was not saved is written nowhere.
 */
export function registerSettingsDraftHandlers(ipcMain: IpcMainLike): void {
  let drafts: SettingsDrafts = { profile: null, endpoint: null };

  ipcMain.handle(IPC_CHANNELS.settingsDrafts, (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return drafts;
  });

  ipcMain.handle(IPC_CHANNELS.settingsKeepDrafts, (_event, payload) => {
    drafts = SettingsDraftsSchema.parse(payload);
  });
}
