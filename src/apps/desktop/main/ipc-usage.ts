import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import {
  EmptyRequestSchema,
  UsageReadRequestSchema,
  type DesktopUsage,
} from "@/apps/desktop/shared/ipc-contract.js";
import { MODEL_PRICES_UPDATED_AT } from "@/models/pricing.js";
import { clearUsage, listUsageMonths, readUsage } from "@/usage/log.js";
import { localTimestamp, monthOf } from "@/usage/record.js";
import { summarizeUsage } from "@/usage/summary.js";
import type { IpcMainLike } from "./ipc.js";

/** Settings › Costs, as IPC handlers. */
export function registerUsageHandlers(ipcMain: IpcMainLike): void {
  ipcMain.handle(IPC_CHANNELS.usageRead, async (_event, payload) => {
    const { month } = UsageReadRequestSchema.parse(payload);
    return await usageOf(month);
  });
  ipcMain.handle(IPC_CHANNELS.usageClear, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    await clearUsage();
  });
}

async function usageOf(asked: string | undefined): Promise<DesktopUsage> {
  const current = monthOf(localTimestamp(new Date()));
  const month = asked ?? current;
  const [kept, records] = await Promise.all([listUsageMonths(), readUsage(month)]);
  return {
    month,
    months: [...new Set([...kept, current, month])].sort((a, b) => a.localeCompare(b)),
    summary: summarizeUsage(records),
    pricesUpdatedAt: MODEL_PRICES_UPDATED_AT,
  };
}
