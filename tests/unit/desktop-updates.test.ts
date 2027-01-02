import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrayUpdateEntry } from "@/apps/desktop/main/tray.js";
import {
  DesktopUpdateService,
  type UpdateInstaller,
  type UpdateOutcome,
} from "@/apps/desktop/main/update-service.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import { DEFAULT_CONFIG, loadUserConfig, saveConfig } from "@/config/loader.js";

/** What a new version changes around the application: its icon, its windows, a notification. */

const { fakeApp, windows, notifications, openExternal } = vi.hoisted(() => ({
  fakeApp: { isPackaged: true },
  windows: [] as {
    isDestroyed: () => boolean;
    webContents: { send: (...args: unknown[]) => void };
  }[],
  notifications: [] as { title: string; body: string; click: () => void }[],
  openExternal: vi.fn(() => Promise.resolve()),
}));

vi.mock("electron", () => ({
  app: fakeApp,
  BrowserWindow: { getAllWindows: () => windows },
  Notification: class {
    static isSupported(): boolean {
      return true;
    }
    private clicked: () => void = () => undefined;
    constructor(private readonly options: { title: string; body: string }) {}
    on(_event: string, listener: () => void): void {
      this.clicked = listener;
    }
    show(): void {
      notifications.push({
        ...this.options,
        click: () => {
          this.clicked();
        },
      });
    }
  },
  shell: { openExternal },
}));

const { createDesktopUpdates, createReturnNote } = await import("@/apps/desktop/main/updates.js");

const RELEASE_PAGE = "https://github.com/ronael/Requigami/releases/tag/v2.0.0";

/** The application at 1.0.0, when 2.0.0 is out. */
function setup({ selfInstalling = true, released = "2.0.0" } = {}) {
  let end!: (outcome: UpdateOutcome) => void;
  const installer = {
    offered: () => Promise.resolve(released),
    install: () =>
      new Promise((resolve) => {
        end = resolve;
      }),
    cancel: vi.fn(),
    restart: vi.fn(),
  } satisfies UpdateInstaller;
  const fetcher = vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ tag_name: `v${released}` }),
    }),
  );
  const service = new DesktopUpdateService(
    "1.0.0",
    fetcher,
    "github",
    selfInstalling ? installer : null,
  );
  let entry: TrayUpdateEntry | null = null;
  const openUpdatesPage = vi.fn();
  const updates = createDesktopUpdates({
    service,
    tray: {
      setUpdateEntry: (next) => {
        entry = next;
      },
    },
    openUpdatesPage,
  });
  return {
    updates,
    fetcher,
    installer,
    openUpdatesPage,
    menu: () => entry?.label() ?? null,
    clickMenu: () => entry?.click(),
    finish: async (outcome: UpdateOutcome) => {
      end(outcome);
      await vi.waitFor(() => {
        expect(updates.state().status).not.toBe("downloading");
      });
    },
  };
}

beforeEach(() => {
  fakeApp.isPackaged = true;
  windows.length = 0;
  notifications.length = 0;
  openExternal.mockClear();
});

describe("the entry of the menu-bar icon", () => {
  it("opens the release's page in a copy that cannot install it", async () => {
    const { updates, menu, clickMenu, openUpdatesPage } = setup({ selfInstalling: false });
    await updates.check();

    expect(menu()).toBe("Download Requigami 2.0.0");
    clickMenu();

    expect(openExternal.mock.calls).toEqual([[RELEASE_PAGE]]);
    expect(openUpdatesPage).not.toHaveBeenCalled();
  });

  it("leads to the page that installs it, then restarts", async () => {
    const { updates, menu, clickMenu, openUpdatesPage, installer, finish } = setup();
    await updates.check();

    expect(menu()).toBe("Update to 2.0.0…");
    clickMenu();
    expect(openUpdatesPage).toHaveBeenCalledOnce();
    expect(openExternal).not.toHaveBeenCalled();

    updates.install();
    await finish({ status: "ready", version: "2.0.0" });
    expect(menu()).toBe("Restart Requigami to install 2.0.0");
    clickMenu();
    expect(installer.restart).toHaveBeenCalledOnce();
  });

  it("goes back to the release's page once macOS refused the file", async () => {
    const { updates, menu, clickMenu, finish } = setup();
    await updates.check();
    updates.install();
    await finish({ status: "refused" });

    expect(menu()).toBe("Download Requigami 2.0.0");
    clickMenu();
    expect(openExternal.mock.calls).toEqual([[RELEASE_PAGE]]);
  });

  it("keeps a known version when a later check fails, and says nothing without one", async () => {
    const { updates, menu, fetcher } = setup();
    fetcher.mockRejectedValueOnce(new Error("offline"));
    await updates.check();
    expect(menu()).toBeNull();

    await updates.check();
    fetcher.mockRejectedValueOnce(new Error("offline"));
    await updates.check();

    expect(updates.state().status).toBe("error");
    expect(menu()).toBe("Update to 2.0.0…");
  });
});

it("tells every open window each step", async () => {
  const send = vi.fn();
  const gone = vi.fn();
  windows.push(
    { isDestroyed: () => false, webContents: { send } },
    { isDestroyed: () => true, webContents: { send: gone } },
  );
  const { updates } = setup();

  await updates.check();

  expect(send.mock.calls).toEqual([
    [IPC_CHANNELS.updatesChanged, expect.objectContaining({ status: "checking" })],
    [IPC_CHANNELS.updatesChanged, expect.objectContaining({ status: "available" })],
  ]);
  expect(gone).not.toHaveBeenCalled();
});

describe("the notification at start-up", () => {
  /** Both wait for the check, then for the settings file. */
  const announced = (count: number): Promise<void> =>
    vi.waitFor(async () => {
      expect(notifications).toHaveLength(count);
      expect((await loadUserConfig()).desktopNotifiedUpdateVersion).toBe("2.0.0");
    });

  it("waits for the setup to be over", async () => {
    const { updates, fetcher } = setup();

    updates.checkAtStartup();
    await vi.waitFor(() => {
      expect(updates.state().status).toBe("available");
    });
    await new Promise((done) => setTimeout(done, 20));

    expect(fetcher).toHaveBeenCalledOnce();
    expect(notifications).toEqual([]);
  });

  it("comes once per version, and leads where the version installs", async () => {
    await saveConfig(DEFAULT_CONFIG);
    const first = setup();
    first.updates.checkAtStartup();
    await announced(1);

    expect(notifications[0]?.body).toBe("Install version 2.0.0 from Settings.");
    notifications[0]?.click();
    expect(first.openUpdatesPage).toHaveBeenCalledOnce();

    const second = setup();
    second.updates.checkAtStartup();
    await vi.waitFor(() => {
      expect(second.updates.state().status).toBe("available");
    });
    await new Promise((done) => setTimeout(done, 20));
    expect(notifications).toHaveLength(1);
  });

  it("leads to the release's page in the other copies", async () => {
    await saveConfig(DEFAULT_CONFIG);
    const { updates } = setup({ selfInstalling: false });

    updates.checkAtStartup();
    await announced(1);

    expect(notifications[0]?.body).toBe("Version 2.0.0 is ready to download.");
    notifications[0]?.click();
    expect(openExternal.mock.calls).toEqual([[RELEASE_PAGE]]);
  });

  it("asks nothing when the application runs from its sources", () => {
    fakeApp.isPackaged = false;
    const { updates, fetcher } = setup();

    updates.checkAtStartup();

    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("the word left for the version that comes back", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(path.join(tmpdir(), "requigami-return-"));
  });
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("is read once", () => {
    const note = createReturnNote(path.join(folder, "updated"));
    expect(note.take()).toBeNull();

    note.leave("2.0.0");

    expect(note.take()).toBe("2.0.0");
    expect(note.take()).toBeNull();
    expect(existsSync(path.join(folder, "updated"))).toBe(false);
  });

  it("never holds the restart back", () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const note = createReturnNote(path.join(folder, "gone", "updated"));

    expect(() => {
      note.leave("2.0.0");
    }).not.toThrow();
    expect(report).toHaveBeenCalledOnce();
  });
});
