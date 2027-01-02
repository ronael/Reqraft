import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentDrafts } from "@/apps/desktop/main/agent-drafts.js";
import type { ClipboardSnapshot } from "@/apps/desktop/main/capture.js";
import { CaptureService } from "@/apps/desktop/main/capture-service.js";
import {
  createCapsuleHider,
  createFrontReturn,
  guardOwnWindows,
} from "@/apps/desktop/main/focus.js";
import { NothingTypedError } from "@/apps/desktop/main/native-bridge.js";
import { createOuvertureTracker } from "@/apps/desktop/main/ouvertures.js";
import { pasteIntoSource } from "@/apps/desktop/main/paste.js";
import {
  createShortcutHandlers,
  type ShortcutCapsule,
} from "@/apps/desktop/main/shortcut-handlers.js";
import type {
  CapsuleOpenedPayload,
  CaptureSelectionResponse,
} from "@/apps/desktop/shared/ipc-contract.js";

/**
 * One shortcut after another, with the real capture and paste, and no window.
 *
 * What a capture reads depends on who has the keyboard. The desk below holds
 * that: an application with a selection, and Requigami's windows, which take the
 * keyboard without passing in front of it.
 */

type Holder = "app" | "capsule" | "panel";

interface Desk {
  keyboard: Holder | "nobody";
  /** A click in a window of Requigami made it the active application of macOS. */
  clicked: boolean;
  selected: string | null;
  readonly windows: { name: Holder; takesKeyboard: () => boolean }[];
}

/**
 * Hidden, the window that has the keyboard leaves it to another one that is
 * still open and accepts it, and only then to the application: this is what
 * macOS does, measured with real windows.
 */
function fakeWindow(name: Holder, desk: Desk) {
  const events = new EventEmitter();
  let visible = false;
  let focusable = true;
  desk.windows.push({ name, takesKeyboard: () => visible && focusable });
  return {
    isDestroyed: () => false,
    isVisible: () => visible,
    isFocused: () => visible && desk.keyboard === name,
    setFocusable: (accepted: boolean) => {
      focusable = accepted;
    },
    showInactive: () => {
      visible = true;
    },
    show: () => {
      visible = true;
      desk.keyboard = name;
    },
    /** With the mouse, unlike `show`: measured on the real application. */
    click: () => {
      desk.keyboard = name;
      desk.clicked = true;
    },
    hide: () => {
      if (!visible) return;
      visible = false;
      if (desk.keyboard === name) {
        const next = desk.windows.find(({ takesKeyboard }) => takesKeyboard())?.name;
        desk.keyboard = next ?? (desk.clicked ? "nobody" : "app");
        // Electron says so a few milliseconds later, never within the call.
        setTimeout(() => events.emit("blur"), 2);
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
  /** macOS does not let Requigami ask which application is in front. */
  sourceUnknown?: boolean;
  /** What is selected once the result is pasted over the selection. */
  selectedNext?: string;
}) {
  const state: Desk = {
    keyboard: "app",
    clicked: false,
    selected: options.selected,
    windows: [],
  };
  /** What each ⌘V put in place of what, in the application. */
  const pasted: { over: string | null; text: string }[] = [];
  let clipboard = options.copied ?? "";
  const capsuleWindow = fakeWindow("capsule", state);
  const panelWindow = fakeWindow("panel", state);

  const front = {
    frontmostApp: () =>
      options.sourceUnknown === true
        ? Promise.reject(new Error("Not authorized to send Apple events. (-1743)"))
        : Promise.resolve("Notes"),
    activateApp: async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (state.clicked) Object.assign(state, { clicked: false, keyboard: "app" });
      return options.pasteFails !== true;
    },
  };
  const own = { name: "Requigami", isActive: () => state.clicked };
  const giveFrontBack = createFrontReturn(front, own);
  const captureService = new CaptureService({
    giveFrontBack,
    bridge: {
      ...front,
      // Accessibility reads the element that has the keyboard.
      readSelection: async () => {
        const { readingMs } = options;
        if (readingMs !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, readingMs));
        }
        return state.keyboard === "app" ? state.selected : null;
      },
      // So does ⌘C, and a window of Requigami answers it with its last result.
      sendKeystroke: (letter) => {
        if (letter === "v") {
          if (state.keyboard === "app") {
            pasted.push({ over: state.selected, text: clipboard });
            state.selected = options.selectedNext ?? null;
          }
          return Promise.resolve();
        }
        const copied = state.keyboard === "app" ? state.selected : "dernier résultat de Requigami";
        clipboard = copied ?? clipboard;
        return Promise.resolve();
      },
      copiesToCheck: true,
      probe: () => Promise.resolve(),
    },
    clipboard: {
      copiedWithoutSelection: () => false,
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
  const capsule: ShortcutCapsule = {
    window: capsuleWindow,
    isFocused: capsuleWindow.isFocused,
    show: (_anchor, _mode, options) => {
      const appear = options?.withoutKeyboard ? capsuleWindow.showInactive : capsuleWindow.show;
      appear();
    },
    focus: () => {
      if (capsuleWindow.isVisible()) capsuleWindow.show();
    },
    hide: capsuleWindow.hide,
    whenGone: (listener: () => void) => {
      capsuleWindow.once("hide", listener);
      return () => capsuleWindow.removeListener("hide", listener);
    },
    notify: () => undefined,
  };
  const popover = { window: panelWindow, hide: panelWindow.hide, toggle: panelWindow.show };
  const hideCapsule = createCapsuleHider(() => capsule, popover);
  const closeCapsule = createCapsuleHider(
    () => capsule,
    popover,
    () => void giveFrontBack(captureService.sourceApp),
  );
  const tracker = createOuvertureTracker();
  const shortcuts = createShortcutHandlers({
    captureService,
    liveCapsule: () => capsule,
    ouvertures: {
      annonce: (target, opening, onEnd) => {
        openings.push(opening);
        // The page asks as it opens, and waits for the capture to end.
        if (opening.mode === "capture") {
          void captureService.selection().then((capture) => read.push(capture));
        }
        tracker.annonce(target, opening, onEnd);
      },
    },
    popover,
    replaceNotice: { dismiss: () => undefined },
    trayBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
    cursor: () => ({ x: 0, y: 0 }),
  });
  /** The last of `count` openings has the keyboard, and what it was opened on. */
  const opened = async (count: number): Promise<void> => {
    await vi.waitFor(() => {
      expect(openings).toHaveLength(count);
      expect(read).toHaveLength(openings.filter(({ mode }) => mode === "capture").length);
      expect(capsuleWindow.isFocused()).toBe(true);
    });
  };
  /** ⏎ on the result. */
  const accept = async (text: string): Promise<boolean> => {
    const hooks = { hideCapsule, showCapsule: capsuleWindow.show };
    return (await pasteIntoSource(hooks, captureService, text)).applied;
  };
  const returnToSource = vi.fn();
  const drafts = new AgentDrafts({
    open: shortcuts.openAgentDraft,
    hide: () => void hideCapsule(),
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
    closeCapsule,
    pasted,
    copied: () => clipboard,
  };
}

/** Long enough for everything already asked for to have happened. */
function aMoment(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 60));
}

describe("the capture shortcut, after a window of Requigami took the keyboard", () => {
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

describe("the capsule of a capture", () => {
  it("is on screen before the selection is read, and leaves the keyboard until then", async () => {
    const { shortcuts, state, capsuleWindow, read, opened } = desk({
      selected: "la sélection",
      readingMs: 200,
    });

    shortcuts.onCapture();
    await vi.waitFor(
      () => {
        expect(capsuleWindow.isVisible()).toBe(true);
      },
      { interval: 5 },
    );
    // Taken now, the keyboard would take the selection with it.
    expect(state.keyboard).toBe("app");
    expect(read).toEqual([]);

    await opened(1);
    expect(read).toEqual([{ text: "la sélection", sourceApp: "Notes" }]);
  });

  it("comes back with its result when something else was selected meanwhile", async () => {
    const { shortcuts, state, capsuleWindow, opened, accept, pasted, copied } = desk({
      selected: "la sélection",
      copied: "copié plus tôt",
    });
    shortcuts.onCapture();
    await opened(1);
    state.selected = "un message d'une autre conversation";

    await expect(accept("le résultat")).resolves.toBe(false);

    expect(pasted).toEqual([]);
    expect(copied()).toBe("copié plus tôt");
    expect(capsuleWindow.isFocused()).toBe(true);
  });
});

/**
 * The panel stays open when one clicks back into the application. It has no
 * keyboard then, and no place in front: nothing said that the one the capsule
 * let go of would reach it.
 */
describe("with the panel left open behind the capsule", () => {
  const { platform } = process;
  beforeEach(() => {
    // Measured there: see `releaseKeyboard` for the other systems.
    Object.defineProperty(process, "platform", { value: "darwin" });
  });
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
  });

  function withPanel(selected: string | null) {
    const open = desk({ selected });
    open.panelWindow.show();
    open.state.keyboard = "app";
    return open;
  }

  it.each([
    { shortcut: "the capture", press: "onCapture" },
    { shortcut: "the direct replacement", press: "onReplace" },
    { shortcut: "the choice of a profile", press: "onChoose" },
  ] as const)("$shortcut pastes into the application, not into it", async ({ press }) => {
    const { shortcuts, state, panelWindow, opened, accept, pasted } = withPanel("la sélection");
    shortcuts[press]();
    await opened(1);

    await expect(accept("le résultat")).resolves.toBe(true);

    expect(pasted).toEqual([{ over: "la sélection", text: "le résultat" }]);
    expect(state.keyboard).toBe("app");
    expect(panelWindow.isVisible()).toBe(true);
  });

  it("a capture asked for from the empty capsule reads the application", async () => {
    const { shortcuts, panelWindow, read, opened } = withPanel("la sélection");
    shortcuts.onInput();
    await opened(1);

    shortcuts.onCapture();
    await opened(2);

    expect(read).toEqual([{ text: "la sélection", sourceApp: "Notes" }]);
    expect(panelWindow.isVisible()).toBe(true);
  });

  it("closing the capsule gives the keyboard back to the application", async () => {
    const { shortcuts, state, panelWindow, opened, closeCapsule } = withPanel("la sélection");
    shortcuts.onCapture();
    await opened(1);

    await closeCapsule();

    expect(state.keyboard).toBe("app");
    expect(panelWindow.isVisible()).toBe(true);
  });

  // A click makes Requigami the active application: hidden, the window it was made
  // in left the keyboard to nobody, and the application waited for another click.
  it.each(["with the panel", "without it"])("closing it after a click too, %s", async (panel) => {
    const { shortcuts, state, capsuleWindow, panelWindow, opened, closeCapsule } =
      withPanel("la sélection");
    if (panel === "without it") panelWindow.hide();
    shortcuts.onCapture();
    await opened(1);
    capsuleWindow.click();

    await closeCapsule();

    await vi.waitFor(() => {
      expect(state.keyboard).toBe("app");
    });
  });

  it("a click in the panel does not keep a capture from reading the application", async () => {
    const { shortcuts, panelWindow, read, opened } = withPanel("la sélection");
    panelWindow.click();

    shortcuts.onCapture();
    await opened(1);

    expect(read).toEqual([{ text: "la sélection", sourceApp: "Notes" }]);
  });

  it("an agent's draft gives it back to the terminal", async () => {
    const { drafts, state, opened } = withPanel(null);
    const answer = drafts.review("le brouillon", new AbortController().signal);
    await opened(1);

    drafts.accept("réécrit");

    await expect(answer).resolves.toEqual({ result: "kept", text: "réécrit" });
    expect(state.keyboard).toBe("app");
  });
});

describe("a shortcut pressed while a capture runs", () => {
  it.each([
    { press: "onCapture", asks: {} },
    { press: "onReplace", asks: { autoApply: true } },
    { press: "onChoose", asks: { asksFirst: true } },
  ] as const)("is the same press twice: one capture ($press)", async ({ press, asks }) => {
    const { shortcuts, openings, read, opened } = desk({ selected: "un texte", readingMs: 20 });

    shortcuts[press]();
    shortcuts[press]();
    await opened(1);
    await aMoment();

    expect(openings).toEqual([{ mode: "capture", ...asks }]);
    expect(read).toHaveLength(1);
  });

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

describe("a result that no application can take", () => {
  it("brings the capsule back to stay, with the reason in it", async () => {
    // Brought back before it had let the keyboard go, it was hidden again: the
    // result and the reason disappeared without a word.
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { shortcuts, state, capsuleWindow, opened, accept, pasted } = desk({
      selected: "la sélection",
      sourceUnknown: true,
    });
    shortcuts.onCapture();
    await opened(1);

    await expect(accept("le résultat")).resolves.toBe(false);
    await aMoment();

    expect(pasted).toEqual([]);
    expect(capsuleWindow.isVisible()).toBe(true);
    expect(state.keyboard).toBe("capsule");
    logged.mockRestore();
  });
});

describe("a click on the menu-bar icon", () => {
  it("opens the panel once the result is pasted, which would have gone into it", async () => {
    const { shortcuts, state, panelWindow, opened, accept, pasted } = desk({
      selected: "la sélection",
    });
    shortcuts.onCapture();
    await opened(1);

    const applied = accept("le résultat");
    shortcuts.onTrayClick({ x: 0, y: 0, width: 0, height: 0 });
    await expect(applied).resolves.toBe(true);

    expect(pasted).toEqual([{ over: "la sélection", text: "le résultat" }]);
    await vi.waitFor(() => {
      expect(panelWindow.isVisible()).toBe(true);
    });
    expect(state.keyboard).toBe("panel");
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
    await vi.waitFor(() => {
      expect(capsuleWindow.listeners()).toEqual([]);
    });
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
    { shortcut: "the choice of a profile", press: "onChoose", opens: "capture" },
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
  it("is what the user copied, never the result Requigami just copied", async () => {
    const mine = desk({ selected: null, copied: "copié ailleurs" });
    mine.captureService.rememberCopy("un résultat de Requigami");
    await expect(mine.captureService.trigger()).resolves.toMatchObject({
      clipboardText: "copié ailleurs",
    });

    const result = "un résultat\nde Requigami";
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

describe("⌘C and ⌘V, with the keyboard in a window of Requigami", () => {
  function guarded() {
    const typed: string[] = [];
    const copy = vi.fn();
    const window = { webContents: { copy }, isAlwaysOnTop: () => false };
    const desk: { focused: typeof window | null } = { focused: window };
    const bridge = guardOwnWindows(
      {
        frontmostApp: () => Promise.resolve("Requigami"),
        activateApp: () => Promise.resolve(true),
        readSelection: () => Promise.resolve(null),
        sendKeystroke: (letter) => {
          typed.push(letter);
          return Promise.resolve();
        },
        copiesToCheck: true,
        probe: () => Promise.resolve(),
      },
      () => desk.focused,
    );
    return { bridge, copy, desk, typed, window };
  }

  it("copies its selection without typing the shortcut, which is also a command there", async () => {
    const { bridge, copy, desk, typed } = guarded();

    await bridge.sendKeystroke("c");
    expect(copy).toHaveBeenCalledOnce();
    expect(typed).toEqual([]);

    desk.focused = null;
    await bridge.sendKeystroke("c");
    expect(copy).toHaveBeenCalledOnce();
    expect(typed).toEqual(["c"]);
  });

  it("pastes into an ordinary window, never into the panel nor the capsule", async () => {
    const { bridge, desk, typed, window } = guarded();

    // Where the text was selected, in the settings for instance.
    await bridge.sendKeystroke("v");
    expect(typed).toEqual(["v"]);

    desk.focused = { ...window, isAlwaysOnTop: () => true };
    await expect(bridge.sendKeystroke("v")).rejects.toBeInstanceOf(NothingTypedError);
    expect(typed).toEqual(["v"]);
  });
});

describe("giving the front back after a click in the capsule or the panel", () => {
  function after({ front = "Notes", clicked = true } = {}) {
    const bridge = {
      frontmostApp: vi.fn(() => Promise.resolve(front)),
      activateApp: vi.fn(() => Promise.resolve(true)),
    };
    const own = { name: "Requigami", isActive: () => clicked };
    return { bridge, giveFrontBack: createFrontReturn(bridge, own) };
  }

  it("brings back the application in use, even if the text came from another one", async () => {
    const { bridge, giveFrontBack } = after({ front: "Mail" });
    await giveFrontBack("Notes");
    expect(bridge.activateApp.mock.calls).toEqual([["Mail"]]);
  });

  it("with the settings open, brings back the one the text came from", async () => {
    const { bridge, giveFrontBack } = after({ front: "Requigami" });
    await giveFrontBack();
    expect(bridge.activateApp).not.toHaveBeenCalled();

    await giveFrontBack("Notes");
    expect(bridge.activateApp.mock.calls).toEqual([["Notes"]]);
  });

  it("asks nothing of the system when nobody clicked", async () => {
    const { bridge, giveFrontBack } = after({ clicked: false });
    await giveFrontBack("Notes");
    expect(bridge.frontmostApp).not.toHaveBeenCalled();
  });

  it("is not stopped by a permission macOS refuses", async () => {
    const { bridge, giveFrontBack } = after();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    bridge.frontmostApp.mockRejectedValue(new Error("Not authorized (-1743)"));
    await expect(giveFrontBack("Notes")).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });
});
