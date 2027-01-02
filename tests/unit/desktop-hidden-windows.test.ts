import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The windows hidden with ⌘H, when the capsule opens.
 *
 * Measured on macOS 27 with AppKit itself: as soon as a hidden application
 * shows one window, it shows all of them again, right behind the window in use.
 * The fake below does the same.
 */

const { FakeWindow, fakeApp, mac } = vi.hoisted(() => {
  const state = { hidden: false, focused: null as InstanceType<typeof Fake> | null };
  class Fake {
    /** What `show` and `hide` asked for, whatever ⌘H does to the whole application. */
    ordered = true;
    destroyed = false;
    minimized = false;
    fullScreen = false;

    constructor(readonly name: string) {}

    static getFocusedWindow(): Fake | null {
      return state.focused;
    }
    isDestroyed(): boolean {
      return this.destroyed;
    }
    isMinimized(): boolean {
      return this.minimized;
    }
    isFullScreen(): boolean {
      return this.fullScreen;
    }
    isVisible(): boolean {
      return this.ordered && !state.hidden;
    }
    hide(): void {
      this.ordered = false;
    }
    showInactive(): void {
      this.ordered = true;
      state.hidden = false;
    }
    focus(): void {
      state.focused = this;
    }
  }
  const handlers = new Map<string, () => void>();
  const app = {
    on: (event: string, handler: () => void) => handlers.set(event, handler),
    isHidden: () => state.hidden,
    /** From the Dock, with ⌘Tab, or by a window that opens: Requigami is in front. */
    becomeActive: () => handlers.get("did-become-active")?.(),
  };
  return { FakeWindow: Fake, fakeApp: app, mac: state };
});

vi.mock("electron", () => ({ app: fakeApp, BrowserWindow: FakeWindow }));

const { createHiddenWindows } = await import("@/apps/desktop/main/windows/hidden-windows.js");

type Windows = InstanceType<typeof FakeWindow>[];

function setUp(...open: Windows) {
  const capsule = new FakeWindow("capsule");
  capsule.ordered = false;
  const hidden = createHiddenWindows(() => open as unknown as Electron.BrowserWindow[]);
  return {
    hidden,
    showCapsule: () => {
      hidden.keepAway();
      capsule.showInactive();
    },
    shown: () => open.filter((window) => window.isVisible()).map((window) => window.name),
  };
}

const realPlatform = process.platform;
beforeEach(() => {
  mac.hidden = false;
  mac.focused = null;
  Object.defineProperty(process, "platform", { value: "darwin" });
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: realPlatform });
});

describe("the windows hidden with ⌘H", () => {
  it("stay hidden when the capsule opens, and come back with Requigami", () => {
    const requigami = new FakeWindow("requigami");
    const settings = new FakeWindow("settings");
    const { showCapsule, shown } = setUp(requigami, settings);
    mac.hidden = true;

    showCapsule();
    expect(shown()).toEqual([]);

    fakeApp.becomeActive();
    expect(shown()).toEqual(["requigami", "settings"]);
    expect(mac.focused).toBe(requigami);
  });

  it("come back behind the window that was asked for", () => {
    const requigami = new FakeWindow("requigami");
    const settings = new FakeWindow("settings");
    const { showCapsule, shown } = setUp(requigami, settings);
    mac.hidden = true;
    showCapsule();

    // The icon's menu brings Settings back: they have the keyboard.
    settings.showInactive();
    settings.focus();
    fakeApp.becomeActive();

    expect(shown()).toEqual(["requigami", "settings"]);
    expect(mac.focused).toBe(settings);
  });

  it("are not touched when Requigami is not hidden", () => {
    const { showCapsule, shown } = setUp(new FakeWindow("requigami"));

    showCapsule();

    expect(shown()).toEqual(["requigami"]);
  });

  it("forget the one that closed meanwhile, and leave a minimised one in the Dock", () => {
    const requigami = new FakeWindow("requigami");
    const settings = new FakeWindow("settings");
    settings.minimized = true;
    const hide = vi.spyOn(settings, "hide");
    const { hidden, showCapsule } = setUp(requigami, settings);
    mac.hidden = true;
    showCapsule();
    expect(hide).not.toHaveBeenCalled();

    requigami.destroyed = true;
    const show = vi.spyOn(requigami, "showInactive");
    expect(hidden.bringBack()).toBe(false);
    expect(show).not.toHaveBeenCalled();
  });

  it("come back once, and say whether there was one", () => {
    const { hidden, showCapsule } = setUp(new FakeWindow("requigami"));
    mac.hidden = true;
    showCapsule();

    expect(hidden.bringBack()).toBe(true);
    expect(hidden.bringBack()).toBe(false);
  });
});
