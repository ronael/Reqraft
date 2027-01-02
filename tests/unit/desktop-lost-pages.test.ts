import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A window whose page stopped: no memory left, a crash, a process killed.
 *
 * The capsule and the panel wait hidden between two uses. Theirs opened empty,
 * with no way out but to restart Requigami.
 */

const { FakeWindow, fakeApp, created } = vi.hoisted(() => {
  const windows: InstanceType<typeof Fake>[] = [];
  class Fake {
    visible = false;
    destroyed = false;
    crashed = false;
    readonly webContents = {
      isCrashed: () => this.crashed,
      isDevToolsOpened: () => false,
      reload: vi.fn(() => {
        this.crashed = false;
      }),
    };
    readonly on = vi.fn();
    readonly loadURL = vi.fn(() => Promise.resolve());
    readonly setVisibleOnAllWorkspaces = vi.fn();
    readonly setPosition = vi.fn();
    readonly focus = vi.fn();

    constructor() {
      windows.push(this);
    }

    static fromWebContents(contents: unknown): Fake | null {
      return windows.find((window) => window.webContents === contents) ?? null;
    }
    isDestroyed(): boolean {
      return this.destroyed;
    }
    isVisible(): boolean {
      return this.visible;
    }
    isFocused(): boolean {
      return this.visible;
    }
    show(): void {
      this.visible = true;
    }
    /** Electron throws when a destroyed window is asked for anything. */
    hide(): void {
      if (this.destroyed) throw new TypeError("Object has been destroyed");
      this.visible = false;
    }
    destroy(): void {
      this.destroyed = true;
      this.visible = false;
    }
  }
  const handlers = new Map<string, (event: unknown, contents: unknown) => void>();
  const app = {
    on: (event: string, handler: (event: unknown, contents: unknown) => void) =>
      handlers.set(event, handler),
    /** What Electron does once the process of a page is gone. */
    losePage: (window: Fake) => {
      window.crashed = true;
      handlers.get("render-process-gone")?.({}, window.webContents);
    },
  };
  return { FakeWindow: Fake, fakeApp: app, created: windows };
});

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  app: fakeApp,
  screen: {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 852 } }),
  },
}));

const { createCapsuleWindow } = await import("@/apps/desktop/main/windows/capsule.js");
const { createPopoverWindow } = await import("@/apps/desktop/main/windows/popover.js");
const { closeWindowsWithoutPage } = await import("@/apps/desktop/main/windows/lost-pages.js");

const OPTIONS = { preloadPath: "preload.cjs", rendererUrl: "rq://renderer/index.html" };
const ICON = { x: 1300, y: 852, width: 24, height: 48 };

type FakeInstance = InstanceType<typeof FakeWindow>;

function setUp() {
  const capsule = createCapsuleWindow(OPTIONS).window as unknown as FakeInstance;
  const panel = createPopoverWindow(OPTIONS);
  closeWindowsWithoutPage(panel.window);
  return { capsule, panel, panelWindow: panel.window as unknown as FakeInstance };
}

describe("a window whose page stopped", () => {
  beforeEach(() => {
    created.length = 0;
  });

  it("is closed, so that the next shortcut builds another", () => {
    const { capsule, panelWindow } = setUp();
    capsule.show();

    fakeApp.losePage(capsule);

    expect(capsule.destroyed).toBe(true);
    expect(panelWindow.destroyed).toBe(false);
  });

  it("is kept when it is the panel's: Windows quits an application without any window", () => {
    const { capsule, panel, panelWindow } = setUp();
    panel.toggle(ICON);

    fakeApp.losePage(capsule);
    fakeApp.losePage(panelWindow);

    expect(panelWindow).toMatchObject({ destroyed: false, visible: false });
  });

  it("loads the panel's page again as it opens, and only then", () => {
    const { panel, panelWindow } = setUp();
    fakeApp.losePage(panelWindow);
    expect(panelWindow.webContents.reload).not.toHaveBeenCalled();

    panel.toggle(ICON);
    panel.toggle(ICON);
    panel.toggle(ICON);

    expect(panelWindow.webContents.reload).toHaveBeenCalledOnce();
    expect(panelWindow.visible).toBe(true);
  });

  it("is left alone once it is destroyed, as Requigami quits", () => {
    const { panelWindow } = setUp();
    panelWindow.destroy();

    expect(() => {
      fakeApp.losePage(panelWindow);
    }).not.toThrow();
  });
});
