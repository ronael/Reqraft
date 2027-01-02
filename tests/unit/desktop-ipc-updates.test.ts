import { describe, expect, it, vi } from "vitest";
import { registerUpdateHandlers, type DesktopUpdates } from "@/apps/desktop/main/ipc-updates.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { DesktopUpdateState } from "@/apps/desktop/shared/ipc-contract.js";
import { version } from "@/version.js";
import { createFakeSender, FakeIpcMain } from "./desktop-ipc-harness.js";

/** Settings › Updates, from the page to the main process. */

const AVAILABLE: DesktopUpdateState = {
  status: "available",
  currentVersion: "1.0.0",
  latestVersion: "2.0.0",
};

const REQUESTS = [
  { channel: IPC_CHANNELS.updatesState, action: "state", answer: AVAILABLE },
  { channel: IPC_CHANNELS.updatesCheck, action: "check", answer: AVAILABLE },
  { channel: IPC_CHANNELS.updatesOpenDownload, action: "openDownload", answer: undefined },
  { channel: IPC_CHANNELS.updatesInstall, action: "install", answer: undefined },
  { channel: IPC_CHANNELS.updatesCancel, action: "cancel", answer: undefined },
  { channel: IPC_CHANNELS.updatesRestart, action: "restart", answer: undefined },
] as const;

function page(updates?: DesktopUpdates) {
  const ipcMain = new FakeIpcMain();
  registerUpdateHandlers(ipcMain, updates);
  const { sender } = createFakeSender();
  return (channel: string, payload?: unknown): Promise<unknown> =>
    ipcMain.invoke(channel, payload, sender);
}

function actions() {
  return {
    state: vi.fn(() => AVAILABLE),
    check: vi.fn(() => Promise.resolve(AVAILABLE)),
    openDownload: vi.fn(() => Promise.resolve()),
    install: vi.fn(),
    cancel: vi.fn(),
    restart: vi.fn(),
  } satisfies DesktopUpdates;
}

describe("the requests of the Updates page", () => {
  it.each(REQUESTS)("$channel does that, and only that", async ({ channel, action, answer }) => {
    const updates = actions();

    await expect(page(updates)(channel)).resolves.toEqual(answer);

    for (const [name, call] of Object.entries(updates)) {
      expect(call, name).toHaveBeenCalledTimes(name === action ? 1 : 0);
    }
  });

  // A page never says what to install: a version, a file, an address.
  it.each(REQUESTS)("$channel refuses whatever comes with it", async ({ channel }) => {
    const updates = actions();

    await expect(page(updates)(channel, { url: "https://example.com/fake.zip" })).rejects.toThrow();

    for (const call of Object.values(updates)) expect(call).not.toHaveBeenCalled();
  });

  it("answer that nothing was checked, before the updates exist", async () => {
    const ask = page();

    for (const channel of [IPC_CHANNELS.updatesState, IPC_CHANNELS.updatesCheck]) {
      await expect(ask(channel)).resolves.toEqual({
        status: "idle",
        currentVersion: version,
      });
    }
  });
});
