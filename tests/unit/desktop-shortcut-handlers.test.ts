import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { AgentDrafts } from "@/apps/desktop/main/agent-drafts.js";
import type { ClipboardSnapshot } from "@/apps/desktop/main/capture.js";
import { CaptureService } from "@/apps/desktop/main/capture-service.js";
import { copyWithinOwnWindows } from "@/apps/desktop/main/focus.js";
import { createOuvertureTracker } from "@/apps/desktop/main/ouvertures.js";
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
      if (!visible) return;
      visible = false;
      if (desk.keyboard === name) {
        desk.keyboard = "app";
        events.emit("blur");
      }
      events.emit("hide");
    },
    once: (event: string, listener: () => void) => events.once(event, listener),
    removeListener: (event: string, listener: () => void) => events.removeListener(event, listener),
    listeners: () => events.eventNames().flatMap((name) => events.listeners(name)),
  };
}

function desk(options: {
  selected: string | null;
  copied?: string;
  readingMs?: number;
  /** The application the text came from refuses to come back in front. */
  pasteFails?: boolean;
  /** What is selected once the result is pasted over the selection. */
  selectedNext?: string;
}) {
  const state = { keyboard: "app" as Holder, selected: options.selected };
  let clipboard = options.copied ?? "";
  const capsuleWindow = fakeWindow("capsule", state);
  const panelWindow = fakeWindow("panel", state);

  const captureService = new CaptureService({
    bridge: {
      frontmostApp: () => Promise.resolve("Notes"),
      activateApp: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return options.pasteFails !== true;
      },
      // Accessibility reads the element that has the keyboard.
      readSelection: async () => {
        const { readingMs } = options;
        if (readingMs !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, readingMs));
        }
        return state.keyboard === "app" ? state.selected : null;
      },
      // So does ⌘C, and a window of Reqraft answers it with its last result.
      sendKeystroke: (letter) => {
        if (letter === "v") {
          if (state.keyboard === "app") state.selected = options.selectedNext ?? null;
          return Promise.resolve();
        }
        const copied = state.keyboard === "app" ? state.selected : "dernier résultat de Reqraft";
        clipboard = copied ?? clipboard;
        return Promise.resolve();
      },
      probe: () => Promise.resolve(),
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
    whenGone: (listener: () => void) => {
      capsuleWindow.once("hide", listener);
      return () => capsuleWindow.removeListener("hide", listener);
    },
    notify: () => undefined,
  };
  const tracker = createOuvertureTracker();
  const shortcuts = createShortcutHandlers({
    captureService,
    liveCapsule: () => capsule,
    ouvertures: {
      annonce: (target, opening, onEnd) => {
        openings.push(opening);
        if (opening.mode === "capture") read.push(captureService.consumeStashed());
        tracker.annonce(target, opening, onEnd);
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
  /** ⏎ on the result, as `pasteIntoSource` does it. */
  const accept = async (text: string): Promise<boolean> => {
    capsuleWindow.hide();
    const { applied } = await captureService.replace(text);
    if (!applied) capsuleWindow.show();
    return applied;
  };
  const returnToSource = vi.fn();
  const drafts = new AgentDrafts({
    open: shortcuts.openAgentDraft,
    hide: capsuleWindow.hide,
    returnToSource,
  });
  return {
    state,
    drafts,
    returnToSource,
    captureService,
    capsuleWindow,
    panelWindow,
    shortcuts,
    openings,
    read,
    opened,
    accept,
  };
}

/** Long enough for everything already asked for to have happened. */
function aMoment(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 60));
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

    expect(read).toEqual([{ empty: true, reason: "no selection", sourceApp: "Notes" }]);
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
  // Nothing selected: the capsule of the first one would be hidden for the
  // second to read behind it.
  it.each(["la sélection", null])("opens the empty capsule last (%s)", async (selected) => {
    const { shortcuts, openings, opened } = desk({ selected, readingMs: 20 });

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

    expect(read[1]).toEqual({ empty: true, sourceApp: null });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });
});

describe("a shortcut pressed while a result is being pasted", () => {
  it("leaves on screen the result that could not be pasted", async () => {
    const { shortcuts, capsuleWindow, panelWindow, openings, opened, accept } = desk({
      selected: "la sélection",
      pasteFails: true,
    });
    shortcuts.onCapture();
    await opened(1);

    const applied = accept("le résultat");
    shortcuts.onInput();
    shortcuts.onCapture();
    shortcuts.onPopover();
    await expect(applied).resolves.toBe(false);
    await aMoment();

    // The capsule is back with the result and the reason: nothing takes its place.
    expect(openings).toHaveLength(1);
    expect(panelWindow.isVisible()).toBe(false);
    expect(capsuleWindow.isFocused()).toBe(true);

    // Once it was seen, the same shortcut opens an empty capsule.
    shortcuts.onInput();
    await opened(2);
  });

  it("does not let the empty capsule take the keyboard from the capture asked for after it", async () => {
    const { shortcuts, openings, read, opened, accept } = desk({
      selected: "la sélection",
      selectedNext: "la suivante",
      readingMs: 20,
    });
    shortcuts.onCapture();
    await opened(1);

    const applied = accept("le résultat");
    shortcuts.onInput();
    shortcuts.onCapture();
    await expect(applied).resolves.toBe(true);
    await opened(3);

    expect(read[1]).toEqual({ text: "la suivante", sourceApp: "Notes" });
    expect(openings.map(({ mode }) => mode)).toEqual(["capture", "input", "capture"]);
    expect(openings[2]?.wasOnScreen).toBe(true);
  });
});

describe("a draft handed over by an agent", () => {
  const DRAFT = "le brouillon de l'agent";
  const forever = () => new AbortController().signal;

  it("opens the capsule on it, and hands the accepted text back", async () => {
    const { drafts, read, opened, capsuleWindow, returnToSource } = desk({ selected: null });
    const answer = drafts.review(DRAFT, forever());
    await opened(1);

    expect(read).toEqual([{ text: DRAFT, sourceApp: "Notes", agentDraft: true }]);
    expect(drafts.active).toBe(true);
    drafts.accept("réécrit");

    await expect(answer).resolves.toEqual({ result: "kept", text: "réécrit" });
    expect(drafts.active).toBe(false);
    expect(capsuleWindow.isVisible()).toBe(false);
    expect(returnToSource).toHaveBeenCalledOnce();
    // Nothing left behind on a window that lives as long as the application.
    expect(capsuleWindow.listeners()).toEqual([]);
  });

  it("stays as it was when the capsule closes, without bringing the terminal back", async () => {
    // Closed by a click in another application, that is the one to stay in.
    const { drafts, opened, capsuleWindow, returnToSource } = desk({ selected: null });
    const answer = drafts.review(DRAFT, forever());
    await opened(1);
    capsuleWindow.hide();

    await expect(answer).resolves.toEqual({ result: "cancelled" });
    expect(returnToSource).not.toHaveBeenCalled();
  });

  it.each([
    { shortcut: "the capture", press: "onCapture", opens: "capture" },
    { shortcut: "the direct replacement", press: "onReplace", opens: "capture" },
    { shortcut: "the empty capsule", press: "onInput", opens: "input" },
  ] as const)(
    "gives the capsule up to $shortcut, whose result is not for the agent",
    async ({ press, opens }) => {
      const { drafts, state, shortcuts, openings, opened, capsuleWindow } = desk({
        selected: "la sélection",
      });
      const answer = drafts.review(DRAFT, forever());
      await opened(1);

      // Kept open, the capsule stays on screen while one works elsewhere.
      state.keyboard = "app";
      shortcuts[press]();
      await opened(2);

      await expect(answer).resolves.toEqual({ result: "cancelled" });
      expect(openings[1]?.mode).toBe(opens);
      expect(drafts.active).toBe(false);
      expect(capsuleWindow.isVisible()).toBe(true);
    },
  );

  it("waits for the paste before it, which the agent must not receive", async () => {
    const { drafts, shortcuts, opened, accept, read } = desk({ selected: "la sélection" });
    shortcuts.onCapture();
    await opened(1);

    const pasted = accept("le résultat");
    const answer = drafts.review(DRAFT, forever());
    expect(drafts.active).toBe(false);
    await expect(pasted).resolves.toBe(true);
    await opened(2);

    expect(read[1]).toMatchObject({ text: DRAFT });
    drafts.accept("réécrit");
    await expect(answer).resolves.toEqual({ result: "kept", text: "réécrit" });
  });

  it("is left to the terminal when the capsule still shows a result it could not paste", async () => {
    const { drafts, shortcuts, opened, accept, openings, capsuleWindow } = desk({
      selected: "la sélection",
      pasteFails: true,
    });
    shortcuts.onCapture();
    await opened(1);

    const pasted = accept("le résultat");
    const answer = drafts.review(DRAFT, forever());

    await expect(pasted).resolves.toBe(false);
    await expect(answer).resolves.toEqual({ result: "busy" });
    expect(openings).toHaveLength(1);
    expect(capsuleWindow.isVisible()).toBe(true);
  });

  it("closes with rp edit, and never opens once it has left", async () => {
    const { drafts, opened, openings, capsuleWindow } = desk({ selected: null });
    const running = new AbortController();
    const answer = drafts.review(DRAFT, running.signal);
    await opened(1);
    running.abort();
    await expect(answer).resolves.toEqual({ result: "cancelled" });
    expect(capsuleWindow.isVisible()).toBe(false);

    const gone = new AbortController();
    const late = drafts.review(DRAFT, gone.signal);
    gone.abort();
    await late;
    expect(openings).toHaveLength(1);
  });

  it("is reviewed one at a time: a second agent keeps its own terminal", async () => {
    const { drafts, opened, capsuleWindow } = desk({ selected: null });
    const first = drafts.review(DRAFT, forever());
    await expect(drafts.review("un autre", forever())).resolves.toEqual({ result: "busy" });
    await opened(1);
    capsuleWindow.hide();
    await expect(first).resolves.toEqual({ result: "cancelled" });

    const next = drafts.review("un autre", forever());
    await opened(2);
    capsuleWindow.hide();
    await expect(next).resolves.toEqual({ result: "cancelled" });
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
      sourceApp: "Notes",
    });
  });

  it("is never a result copied by hand", async () => {
    const { captureService } = desk({ selected: null, copied: "un passage du résultat" });
    captureService.rememberCopyByHand("un passage du résultat");

    await expect(captureService.trigger()).resolves.toEqual({
      empty: true,
      reason: "no selection",
      sourceApp: "Notes",
    });
  });

  it("is not mixed up by a capture that copies a result selected in a window", async () => {
    // That copy is the capture's own: the clipboard then gets back the result
    // copied before it, which must still be known as one.
    const { captureService } = desk({ selected: null, copied: "le résultat copié" });
    captureService.rememberCopy("le résultat copié");

    const capture = captureService.trigger();
    captureService.rememberCopyByHand("un passage du résultat affiché");
    await capture;

    await expect(captureService.trigger()).resolves.toEqual({
      empty: true,
      reason: "no selection",
      sourceApp: "Notes",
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
        probe: () => Promise.resolve(),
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
