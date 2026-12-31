import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVeil, VEIL_LIMIT_MS } from "@/apps/desktop/main/windows/veil.js";

/**
 * A window hidden and shown again first appears with its last image. The
 * capsule serves every opening: that image is the text of the previous one.
 */

/** What the capsule's window is asked to do, in order. */
const { asked, FakeWindow } = vi.hoisted(() => {
  const asked: string[] = [];
  const ask = (what: string) => (): void => {
    asked.push(what);
  };
  class FakeWindow {
    readonly webContents = { isDevToolsOpened: () => false };
    on = (): this => this;
    loadURL = (): Promise<void> => Promise.resolve();
    setVisibleOnAllWorkspaces = (): void => undefined;
    setBounds = (): void => undefined;
    isDestroyed = (): boolean => false;
    show = ask("show");
    focus = ask("focus");
    setOpacity = (opacity: number): void => {
      ask(`opacity ${String(opacity)}`)();
    };
  }
  return { asked, FakeWindow };
});

vi.mock("electron", () => {
  const workArea = { x: 0, y: 0, width: 1440, height: 900 };
  return {
    BrowserWindow: FakeWindow,
    app: { on: vi.fn() },
    screen: {
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayNearestPoint: () => ({ workArea }),
    },
  };
});

const { createCapsuleWindow } = await import("@/apps/desktop/main/windows/capsule.js");

beforeEach(() => {
  vi.useFakeTimers();
  asked.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the veil", () => {
  function veiled() {
    const opacities: number[] = [];
    let destroyed = false;
    const veil = createVeil({
      isDestroyed: () => destroyed,
      setOpacity: (opacity) => opacities.push(opacity),
    });
    return {
      veil,
      opacities,
      destroy: () => {
        destroyed = true;
      },
    };
  }

  it("lifts once the page has drawn the opening, and only then", () => {
    const { veil, opacities } = veiled();

    veil.lower();
    expect(opacities).toEqual([0]);
    veil.lift();
    vi.advanceTimersByTime(VEIL_LIMIT_MS);
    veil.lift();

    expect(opacities).toEqual([0, 1]);
  });

  it("lifts by itself when the page does not answer, counting from the last opening", () => {
    const { veil, opacities } = veiled();

    veil.lower();
    vi.advanceTimersByTime(VEIL_LIMIT_MS - 1);
    veil.lower();
    vi.advanceTimersByTime(VEIL_LIMIT_MS - 1);
    expect(opacities).toEqual([0, 0]);
    vi.advanceTimersByTime(1);

    expect(opacities).toEqual([0, 0, 1]);
  });

  it("leaves a window that is gone alone", () => {
    const { veil, opacities, destroy } = veiled();
    veil.lower();
    destroy();

    vi.advanceTimersByTime(VEIL_LIMIT_MS);

    expect(opacities).toEqual([0]);
  });
});

describe("the capsule's window", () => {
  function shownOn(platform: NodeJS.Platform) {
    vi.stubGlobal("process", { ...process, platform });
    const capsule = createCapsuleWindow({ preloadPath: "", rendererUrl: "" });
    capsule.show({ kind: "centered" }, "input");
    return capsule;
  }

  it("is shown veiled on macOS, with the keyboard, until its page is drawn", () => {
    const capsule = shownOn("darwin");
    expect(asked).toEqual(["opacity 0", "show", "focus"]);

    capsule.unveil();

    expect(asked.at(-1)).toBe("opacity 1");
  });

  it("is never made see-through elsewhere, nor when it comes back as it was", () => {
    shownOn("win32").unveil();
    expect(asked).toEqual(["show", "focus"]);

    vi.stubGlobal("process", { ...process, platform: "darwin" });
    createCapsuleWindow({ preloadPath: "", rendererUrl: "" }).reveal();
    expect(asked).toEqual(["show", "focus", "show", "focus"]);
  });
});
