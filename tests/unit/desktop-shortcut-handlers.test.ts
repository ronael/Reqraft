import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ClipboardSnapshot } from "@/apps/desktop/main/capture.js";
import { CaptureService } from "@/apps/desktop/main/capture-service.js";
import { copyWithinOwnWindows } from "@/apps/desktop/main/focus.js";
import { createShortcutHandlers } from "@/apps/desktop/main/shortcut-handlers.js";
import type {
  CapsuleOpenedPayload,
  CaptureSelectionResponse,
} from "@/apps/desktop/shared/ipc-contract.js";

/**
 * One shortcut after another, with the real capture and no window.
 *
 * What a capture reads depends on who has the keyboard. The desk below holds
 * that: an application with a selection, and Reqraft's windows, which take the
 * keyboard without passing in front of it.
 */

type Holder = "app" | "capsule" | "panel";

function fakeWindow(name: Holder, desk: { keyboard: Holder }) {
  const events = new EventEmitter();
  let visible = false;
  return {
    isDestroyed: () => false,
    isVisible: () => visible,
    isFocused: () => visible && desk.keyboard === name,
    show: () => {
      visible = true;
      desk.keyboard = name;
    },
    hide: () => {
      const hadKeyboard = visible && desk.keyboard === name;
      visible = false;
      if (!hadKeyboard) return;
      desk.keyboard = "app";
      events.emit("blur");
    },
    once: (event: "blur", listener: () => void) => events.once(event, listener),
    removeListener: (event: "blur", listener: () => void) => events.removeListener(event, listener),
  };
}

function desk(options: { selected: string | null; copied?: string; readingMs?: number }) {
  const state = { keyboard: "app" as Holder, selected: options.selected };
  let clipboard = options.copied ?? "";
  const capsuleWindow = fakeWindow("capsule", state);
  const panelWindow = fakeWindow("panel", state);

  const captureService = new CaptureService({
    bridge: {
      frontmostApp: () => Promise.resolve("Notes"),
      activateApp: () => Promise.resolve(true),
      // Accessibility reads the element that has the keyboard.
      readSelection: async () => {
        const { readingMs } = options;
        if (readingMs !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, readingMs));
        }
        return state.keyboard === "app" ? state.selected : null;
      },
      // So does ⌘C, and a window of Reqraft answers it with its last result.
      sendKeystroke: () => {
        const copied = state.keyboard === "app" ? state.selected : "dernier résultat de Reqraft";
        clipboard = copied ?? clipboard;
        return Promise.resolve();
      },
      hasAutomation: () => Promise.resolve(true),
    },
    clipboard: {
      readText: () => clipboard,
      writeText: (text) => {
        clipboard = text;
      },
      availableFormats: () => [],
      snapshot: (): ClipboardSnapshot => {
        const text = clipboard;
        return {
          text,
          restore: () => {
            clipboard = text;
          },
        };
      },
    },
  });

  const openings: Omit<CapsuleOpenedPayload, "id">[] = [];
  /** What the capsule reads each time it opens on a capture. */
  const read: CaptureSelectionResponse[] = [];
  const capsule = {
    window: capsuleWindow,
    isFocused: capsuleWindow.isFocused,
    show: capsuleWindow.show,
    notify: () => undefined,
  };
  const shortcuts = createShortcutHandlers({
    captureService,
    liveCapsule: () => capsule,
    ouvertures: {
      annonce: (_target, opening) => {
        openings.push(opening);
        if (opening.mode === "capture") read.push(captureService.consumeStashed());
      },
    },
    popover: { window: panelWindow, toggle: panelWindow.show },
    replaceNotice: { dismiss: () => undefined },
    trayBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    cursor: () => ({ x: 0, y: 0 }),
  });
  const opened = async (count: number): Promise<void> => {
    await vi.waitFor(() => {
      expect(openings).toHaveLength(count);
    });
  };
  return { state, captureService, capsuleWindow, panelWindow, shortcuts, openings, read, opened };
}

describe("the capture shortcut, after a window of Reqraft took the keyboard", () => {
  it("reads the selection behind the empty capsule", async () => {
    const { shortcuts, openings, read, opened } = desk({ selected: "la sélection" });
    shortcuts.onInput();
    await opened(1);

    shortcuts.onCapture();
    await opened(2);

    expect(read).toEqual([{ text: "la sélection", sourceApp: "Notes" }]);
    expect(openings).toEqual([{ mode: "input" }, { mode: "capture", wasOnScreen: true }]);
  });

  it("reads the selection behind the panel", async () => {
    const { shortcuts, panelWindow, read, opened } = desk({ selected: "la sélection" });
    panelWindow.show();

    shortcuts.onCapture();
    await opened(1);

    expect(read).toEqual([{ text: "la sélection", sourceApp: "Notes" }]);
  });

  it("does not take the last result of a window for a selection", async () => {
    const { shortcuts, openings, read, opened } = desk({ selected: null });
    shortcuts.onInput();
    await opened(1);

    shortcuts.onReplace();
    await opened(2);

    expect(read).toEqual([{ empty: true, reason: "no selection" }]);
    expect(openings[1]).toEqual({ mode: "capture", autoApply: true, wasOnScreen: true });
  });

  it("is ignored by a capsule that already works on the selection", async () => {
    const { shortcuts, capsuleWindow, openings, opened } = desk({ selected: "la sélection" });
    shortcuts.onCapture();
    await opened(1);

    shortcuts.onCapture();
    shortcuts.onReplace();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(openings).toHaveLength(1);
    expect(capsuleWindow.isVisible()).toBe(true);
  });

  it("does not count as open a capsule that was closed", async () => {
    const { shortcuts, capsuleWindow, openings, opened } = desk({ selected: "la sélection" });
    shortcuts.onInput();
    await opened(1);
    capsuleWindow.hide();

    shortcuts.onCapture();
    await opened(2);

    expect(openings[1]).toEqual({ mode: "capture" });
  });
});

describe("a shortcut pressed while a capture runs", () => {
  it("opens the empty capsule last, once the capture is over", async () => {
    const { shortcuts, openings, opened } = desk({ selected: "la sélection", readingMs: 20 });

    shortcuts.onCapture();
    // Ignored, and the empty capsule still waits for the first one.
    shortcuts.onCapture();
    shortcuts.onInput();
    await opened(2);

    expect(openings.map(({ mode }) => mode)).toEqual(["capture", "input"]);
  });

  it("does not show the previous selection when a capture breaks", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { shortcuts, captureService, capsuleWindow, read, opened } = desk({
      selected: "la sélection d'avant",
    });
    shortcuts.onCapture();
    await opened(1);
    capsuleWindow.hide();

    vi.spyOn(captureService, "trigger").mockRejectedValue(new Error("bridge gone"));
    shortcuts.onCapture();
    await opened(2);

    expect(read[1]).toEqual({ empty: true });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });
});

describe("the copied text offered when nothing is selected", () => {
  it("is what the user copied, never the result Reqraft just copied", async () => {
    const mine = desk({ selected: null, copied: "copié ailleurs" });
    mine.captureService.rememberCopy("un résultat de Reqraft");
    await expect(mine.captureService.trigger()).resolves.toMatchObject({
      clipboardText: "copié ailleurs",
    });

    const result = "un résultat\nde Reqraft";
    const own = desk({ selected: null, copied: result });
    own.captureService.rememberCopy(result.replaceAll("\n", "\r\n"));
    await expect(own.captureService.trigger()).resolves.toEqual({
      empty: true,
      reason: "no selection",
    });
  });
});

describe("⌘C in a window of Reqraft", () => {
  it("copies its selection without typing the shortcut, which is also a command there", async () => {
    const typed: string[] = [];
    const copy = vi.fn();
    let focused: { webContents: { copy(): void } } | null = { webContents: { copy } };
    const bridge = copyWithinOwnWindows(
      {
        frontmostApp: () => Promise.resolve("Reqraft"),
        activateApp: () => Promise.resolve(true),
        readSelection: () => Promise.resolve(null),
        sendKeystroke: (letter) => {
          typed.push(letter);
          return Promise.resolve();
        },
        hasAutomation: () => Promise.resolve(true),
      },
      () => focused,
    );

    await bridge.sendKeystroke("c");
    expect(copy).toHaveBeenCalledOnce();
    expect(typed).toEqual([]);

    await bridge.sendKeystroke("v");
    focused = null;
    await bridge.sendKeystroke("c");
    expect(copy).toHaveBeenCalledOnce();
    expect(typed).toEqual(["v", "c"]);
  });
});
