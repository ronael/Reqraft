import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The windows that hide instead of closing, when the application leaves.
 *
 * Before it installs a new version, macOS closes them all, and the application
 * only hears that it quits once they are gone: one that hid kept the former
 * version running, its restart asked for and never done.
 */

const { FakeWindow, created, appHandlers } = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  const windows: InstanceType<typeof Fake>[] = [];
  class Fake extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), {
      id: 1,
      send: vi.fn(),
      isDevToolsOpened: () => false,
    });
    readonly loadURL = vi.fn(() => Promise.resolve());
    readonly setVisibleOnAllWorkspaces = vi.fn();
    readonly setOpacity = vi.fn();
    readonly setBounds = vi.fn();
    readonly hide = vi.fn();

    constructor() {
      super();
      windows.push(this);
    }

    isDestroyed(): boolean {
      return false;
    }
    isVisible(): boolean {
      return true;
    }
    isFocused(): boolean {
      return false;
    }
    isFullScreen(): boolean {
      return false;
    }
    getNormalBounds(): Electron.Rectangle {
      return { x: 0, y: 0, width: 800, height: 600 };
    }

    /** What the red button, ⌘W and macOS all do. */
    closes(): boolean {
      const event = { preventDefault: vi.fn() };
      this.emit("close", event);
      return event.preventDefault.mock.calls.length === 0;
    }
  }
  return { FakeWindow: Fake, created: windows, appHandlers: new EventEmitter() };
});

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  app: {
    on: appHandlers.on.bind(appHandlers),
    getName: () => "Requigami",
    focus: vi.fn(),
    dock: { show: vi.fn(() => Promise.resolve()), hide: vi.fn(), isVisible: () => false },
  },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
  },
}));

/** Each test gets its own application: leaving is for good. */
async function openHidingWindows() {
  vi.resetModules();
  created.length = 0;
  const [{ createCapsuleWindow }, { createPopoverWindow }, { createAppWindowController }, leaving] =
    await Promise.all([
      import("@/apps/desktop/main/windows/capsule.js"),
      import("@/apps/desktop/main/windows/popover.js"),
      import("@/apps/desktop/main/windows/app-window.js"),
      import("@/apps/desktop/main/windows/leaving.js"),
    ]);
  const page = { preloadPath: "", rendererUrl: "" };
  createCapsuleWindow(page);
  createPopoverWindow(page);
  createAppWindowController({
    ...page,
    sizeFile: "/nowhere/app-window.json",
    otherWindows: () => [],
    handOverRun: () => null,
    onPutAway: vi.fn(),
    onClosed: vi.fn(),
  }).open();
  expect(created).toHaveLength(3);
  return { windows: [...created], closeWindowsForGood: leaving.closeWindowsForGood };
}

beforeEach(() => {
  appHandlers.removeAllListeners();
});

describe("the windows that hide when they are closed", () => {
  it("close for good when the application quits", async () => {
    const { windows } = await openHidingWindows();
    expect(windows.map((window) => window.closes())).toEqual([false, false, false]);

    appHandlers.emit("before-quit");

    expect(windows.map((window) => window.closes())).toEqual([true, true, true]);
  });

  it("close for good when a new version takes its place, before it quits", async () => {
    const { windows, closeWindowsForGood } = await openHidingWindows();

    closeWindowsForGood();

    expect(windows.map((window) => window.closes())).toEqual([true, true, true]);
  });
});
