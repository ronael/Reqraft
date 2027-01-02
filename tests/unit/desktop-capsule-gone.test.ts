import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOuvertureTracker } from "@/apps/desktop/main/ouvertures.js";

/**
 * When the capsule no longer shows what it was opened for.
 *
 * An agent waits for that end to take its draft back. On macOS, Electron's
 * "hide" means "no longer seen": it comes when the screen turns off over an
 * open capsule, and when ⌘H hides Requigami, which comes back with its capsule.
 * It never comes for a capsule macOS was not showing.
 */

const { MacWindow, created } = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  const windows: InstanceType<typeof Fake>[] = [];
  class Fake extends EventEmitter {
    visible = false;
    readonly webContents = { isDevToolsOpened: () => false, send: vi.fn() };
    readonly loadURL = vi.fn(() => Promise.resolve());
    readonly setVisibleOnAllWorkspaces = vi.fn();
    readonly setBounds = vi.fn();
    readonly setOpacity = vi.fn();
    readonly focus = vi.fn();

    constructor() {
      super();
      windows.push(this);
    }

    isDestroyed(): boolean {
      return false;
    }
    isVisible(): boolean {
      return this.visible;
    }
    show(): void {
      this.visible = true;
    }
    showInactive(): void {
      this.visible = true;
    }
    /** Says nothing: macOS does, later, and only of a window it was showing. */
    hide(): void {
      this.visible = false;
    }
  }
  return { MacWindow: Fake, created: windows };
});

vi.mock("electron", () => ({
  BrowserWindow: MacWindow,
  app: { on: vi.fn() },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
  },
}));

const { createCapsuleWindow } = await import("@/apps/desktop/main/windows/capsule.js");

/** The capsule, open on an agent's draft. */
function openOnDraft() {
  const capsule = createCapsuleWindow({ preloadPath: "", rendererUrl: "" });
  const window = created.at(-1);
  if (window === undefined) throw new Error("no window created");
  const tracker = createOuvertureTracker();
  const open = (): ReturnType<typeof vi.fn> => {
    const onEnd = vi.fn();
    capsule.show({ kind: "centered" }, "capture");
    tracker.annonce(capsule, { mode: "capture" }, onEnd);
    return onEnd;
  };
  return { capsule, window, open, onEnd: open() };
}

type Opened = ReturnType<typeof openOnDraft>;

describe("the end of what the capsule shows", () => {
  beforeEach(() => {
    created.length = 0;
  });

  it("does not come when the screen turns off over it, but when it closes", () => {
    const { capsule, window, onEnd } = openOnDraft();

    window.emit("hide");
    expect(onEnd).not.toHaveBeenCalled();
    capsule.hide();

    expect(onEnd).toHaveBeenCalledOnce();
  });

  it.each([
    {
      how: "by its page",
      close: ({ capsule }: Opened) => {
        capsule.hide();
      },
    },
    { how: "by a click elsewhere", close: ({ window }: Opened) => window.emit("blur") },
    {
      how: "by the system",
      close: ({ window }: Opened) => window.emit("close", { preventDefault: vi.fn() }),
    },
  ])("comes when it is closed $how before macOS showed it", ({ close }) => {
    const opened = openOnDraft();

    close(opened);

    expect(opened.onEnd).toHaveBeenCalledOnce();
  });

  it("does not come when Requigami is hidden, whose capsule comes back with the draft", () => {
    const { capsule, window, onEnd } = openOnDraft();

    window.visible = false;
    window.emit("hide");
    window.visible = true;
    expect(onEnd).not.toHaveBeenCalled();
    capsule.hide();

    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("comes when the window is destroyed, as when its page stops", () => {
    const { window, onEnd } = openOnDraft();

    window.emit("closed");

    expect(onEnd).toHaveBeenCalledOnce();
  });

  it("is not mixed up with the end before it, which macOS says late", () => {
    const { capsule, window, open, onEnd } = openOnDraft();
    capsule.hide();
    const next = open();

    window.emit("hide");

    expect(onEnd).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
  });
});

/**
 * The selection belongs to the application that has the keyboard: taken before
 * it is read, nothing is left to read.
 */
describe("the keyboard, once the capsule is on screen", () => {
  const { platform } = process;
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
  });

  function shownWithoutKeyboard(system: NodeJS.Platform) {
    Object.defineProperty(process, "platform", { value: system });
    const capsule = createCapsuleWindow({ preloadPath: "", rendererUrl: "" });
    const window = created.at(-1);
    if (window === undefined) throw new Error("no window created");
    capsule.show({ kind: "centered" }, "capture", { withoutKeyboard: true });
    return { capsule, window };
  }

  it.each(["darwin", "win32"] as const)("is taken on demand on %s", (system) => {
    const { capsule, window } = shownWithoutKeyboard(system);
    expect(window.visible).toBe(true);
    expect(window.focus).not.toHaveBeenCalled();

    capsule.focus();

    expect(window.focus).toHaveBeenCalledOnce();
  });

  it("is taken at once on Linux, where a shown window may be the only one to get it", () => {
    const { window } = shownWithoutKeyboard("linux");

    expect(window.focus).toHaveBeenCalledOnce();
  });

  it("is not taken by a capsule closed in the meantime", () => {
    const { capsule, window } = shownWithoutKeyboard("darwin");
    capsule.hide();

    capsule.focus();

    expect(window.focus).not.toHaveBeenCalled();
  });

  it("is given back by whoever closes the window, when it is asked to", () => {
    const onClose = vi.fn();
    createCapsuleWindow({ preloadPath: "", rendererUrl: "", onClose });

    created.at(-1)?.emit("close", { preventDefault: vi.fn() });

    expect(onClose).toHaveBeenCalledOnce();
  });
});
