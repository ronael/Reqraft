import { rm } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import { getUsageDir } from "@/config/paths.js";
import { MODEL_PRICES_UPDATED_AT } from "@/models/pricing.js";
import { listUsageMonths, recordUsage } from "@/usage/log.js";
import type { UsageRecord } from "@/usage/record.js";
import { setup } from "./desktop-ipc-harness.js";

/** The Costs tab, on the side of the main process. */

const DECEMBER: UsageRecord = {
  at: "2026-12-30T18:00:00+01:00",
  origin: "terminal",
  provider: "anthropic",
  model: "claude-haiku-4-5",
  profile: "auto",
  level: "standard",
  outcome: "done",
  durationMs: 1_200,
  costUsd: 0.5,
};

function call(channel: string, payload?: unknown): Promise<unknown> {
  const { ipcMain, sender } = setup({});
  return ipcMain.invoke(channel, payload, sender);
}

afterEach(async () => {
  vi.useRealTimers();
  await rm(getUsageDir(), { recursive: true, force: true });
});

describe("usage:read", () => {
  it("opens on the current month, even with nothing in it yet", async () => {
    vi.useFakeTimers({ now: new Date(2027, 0, 1, 0, 30), toFake: ["Date"] });
    await recordUsage(DECEMBER);

    expect(await call(IPC_CHANNELS.usageRead, {})).toEqual({
      month: "2027-01",
      months: ["2026-12", "2027-01"],
      summary: { total: expect.objectContaining({ requests: 0 }) as unknown, days: [], models: [] },
      pricesUpdatedAt: MODEL_PRICES_UPDATED_AT,
    });
  });

  it("reads the month asked for", async () => {
    await recordUsage(DECEMBER);

    expect(await call(IPC_CHANNELS.usageRead, { month: "2026-12" })).toMatchObject({
      month: "2026-12",
      summary: { total: { requests: 1, costUsd: 0.5 }, days: [{ records: [DECEMBER] }] },
    });
  });

  it.each(["../config", "2026-13", "2026-12.jsonl"])("refuses « %s »", async (month) => {
    await expect(call(IPC_CHANNELS.usageRead, { month })).rejects.toThrow();
  });
});

describe("usage:clear", () => {
  it("erases every month", async () => {
    await recordUsage(DECEMBER);
    await recordUsage({ ...DECEMBER, at: "2026-11-02T08:00:00+01:00" });

    await call(IPC_CHANNELS.usageClear);

    expect(await listUsageMonths()).toEqual([]);
  });
});
