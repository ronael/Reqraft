/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CapsuleOpenedPayload,
  ProfileCatalogEntry,
  RepromptStartResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import {
  arriveAuResultat,
  champPrompt,
  champResultat,
  commande,
  DEFAULT_CAPTURE_TEXT,
  EN,
  monterCapsule,
  pousserResultat,
  repromptResult,
  uiError,
  type CapsuleHarness,
} from "./desktop-capsule-harness.js";

/**
 * One window serves every opening: the empty capsule, to write in, and the one
 * a selection opens. Nothing one of them leaves may show up in the next — not a
 * text, a profile, an announcement, nor the answer of a run started before.
 */

const EMPTY_CAPSULE = { id: 1, mode: "input" } as const;
const TYPED = "un brouillon écrit dans la capsule vide";
const TYPED_RESULT = "Un brouillon rédigé dans la capsule vide.";
const SELECTION_RESULT = "Peux-tu me faire un point demain sur le projet ?";
const NOTHING_SELECTED = { empty: true, sourceApp: "Notes", reason: "no selection" } as const;
const AGENT_DRAFT = "le brouillon de l'agent";

const PROFILES: ProfileCatalogEntry[] = ["auto", "writing", "email"].map((id) => ({
  id,
  name: id,
  description: "",
  origin: "builtin",
}));

/** An answer the test delivers when it chooses to. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function open(harness: CapsuleHarness, opening: CapsuleOpenedPayload): void {
  act(() => {
    harness.push.opened(opening);
  });
}

/** Lets the answers already given by the bridge reach the capsule. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function field(): Promise<HTMLTextAreaElement> {
  return await screen.findByPlaceholderText<HTMLTextAreaElement>(EN["capsule.placeholder"]);
}

async function type(text: string): Promise<void> {
  fireEvent.change(await field(), { target: { value: text } });
}

async function send(): Promise<void> {
  fireEvent.keyDown(await field(), { key: "Enter", metaKey: true });
}

/** The empty capsule, used up to its result, from the keyboard. */
async function rewriteWhatIsTyped(harness: CapsuleHarness): Promise<void> {
  await type(TYPED);
  await send();
  await arriveAuResultat(harness, TYPED_RESULT);
}

async function runCount(harness: CapsuleHarness, count: number): Promise<void> {
  await waitFor(() => {
    expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(count);
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a selection, after the empty capsule", () => {
  it("shows the selection, and nothing of what was typed", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await rewriteWhatIsTyped(harness);

    open(harness, { id: 2, mode: "capture" });

    expect(document.body.textContent).not.toContain(TYPED);
    await runCount(harness, 2);
    expect(harness.bridge.startReprompt.mock.calls[1]?.[0]).toEqual({
      input: DEFAULT_CAPTURE_TEXT,
      level: "standard",
    });
    await pousserResultat(harness, SELECTION_RESULT);
    expect(document.body.textContent).not.toContain(TYPED);
    expect(document.body.textContent).not.toContain(TYPED_RESULT);
  });

  it("ignores the answer of a run started before it, and stops that run", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    const late = deferred<RepromptStartResponse>();
    harness.bridge.startReprompt.mockImplementationOnce(() => late.promise);
    await type(TYPED);
    await send();

    harness.bridge.startReprompt.mockImplementationOnce(() => new Promise(() => undefined));
    open(harness, { id: 2, mode: "capture" });
    await runCount(harness, 2);
    await act(async () => {
      late.resolve({ runId: "earlier-run", requestedProfile: "writing" });
      await late.promise;
    });
    act(() => {
      harness.push.done({ runId: "earlier-run", result: repromptResult(TYPED_RESULT, TYPED) });
    });

    expect(document.body.textContent).not.toContain(TYPED_RESULT);
    expect(harness.bridge.cancelReprompt).toHaveBeenCalledWith("earlier-run");
  });

  it("stops the run it takes the place of", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await type(TYPED);
    await send();
    await settle();

    open(harness, { id: 2, mode: "capture" });

    expect(harness.bridge.cancelReprompt).toHaveBeenCalledWith("run-1");
  });

  it("closes the list of profiles left open", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE, profiles: PROFILES });
    await field();
    fireEvent.click(await screen.findByTitle(EN["capsule.changeProfile"]));
    expect(screen.queryByPlaceholderText(EN["capsule.placeholder"])).toBeNull();

    open(harness, { id: 2, mode: "capture" });

    await pousserResultat(harness, SELECTION_RESULT);
    expect(champResultat().value).toBe(SELECTION_RESULT);
  });

  it("drops the announcement of the previous capsule at once", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await rewriteWhatIsTyped(harness);
    fireEvent.keyDown(document.body, { key: "c", metaKey: true });
    await screen.findByText(EN["capsule.copied"]);

    open(harness, { id: 2, mode: "capture" });

    expect(screen.queryByText(EN["capsule.copied"])).toBeNull();
  });

  it("is not closed by the timer of the previous capsule", async () => {
    // Without a source application, ⏎ copies, says so, then closes a few
    // seconds later: the next selection can be on screen by then.
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await rewriteWhatIsTyped(harness);
    harness.bridge.acceptResult.mockImplementation((_runId, mode) =>
      Promise.resolve({ applied: mode === "copy" }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(commande(EN["capsule.copyAndClose"]));
    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledTimes(1);
    });

    open(harness, { id: 2, mode: "capture" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(harness.closed).not.toHaveBeenCalled();
  });
});

describe("a draft handed over by an agent", () => {
  const origin = () => document.querySelector(".capsule-origin")?.textContent;

  it.each([
    { terminal: "Ghostty", said: `${EN["capsule.agentDraft"]} · Ghostty` },
    { terminal: null, said: EN["capsule.agentDraft"] },
  ])(
    "says what it is, and gives it back with Enter (terminal: $terminal)",
    async ({ terminal, said }) => {
      const harness = monterCapsule({
        capture: { text: AGENT_DRAFT, sourceApp: terminal, agentDraft: true },
      });
      await arriveAuResultat(harness, SELECTION_RESULT);

      expect(harness.bridge.startReprompt.mock.calls[0]?.[0]?.input).toBe(AGENT_DRAFT);
      expect(origin()).toBe(said);
      fireEvent.click(commande(EN["capsule.replace"]));
      await waitFor(() => {
        expect(harness.bridge.acceptResult.mock.calls.map(([, mode]) => mode)).toEqual(["replace"]);
      });
    },
  );

  it("leaves nothing in the next selection", async () => {
    const harness = monterCapsule({
      capture: { text: AGENT_DRAFT, sourceApp: "Ghostty", agentDraft: true },
    });
    await arriveAuResultat(harness, SELECTION_RESULT);
    harness.bridge.captureSelection.mockResolvedValue({
      text: DEFAULT_CAPTURE_TEXT,
      sourceApp: "Notes",
    });

    open(harness, { id: 2, mode: "capture" });

    await waitFor(() => {
      expect(origin()).toBe(EN["capsule.selectionFrom"].replace("{app}", "Notes"));
    });
    expect(document.body.textContent).not.toContain(AGENT_DRAFT);
  });
});

describe("the empty capsule, after a selection", () => {
  it("opens empty, without the text or the origin of the selection", async () => {
    const harness = monterCapsule();
    await arriveAuResultat(harness, SELECTION_RESULT);

    open(harness, { id: 2, mode: "input" });

    expect((await field()).value).toBe("");
    expect(document.querySelector(".capsule-origin")?.textContent).toBe(
      EN["capsule.newReformulation"],
    );
    expect(document.querySelector(".capsule-profile")?.textContent).toBe("");
  });

  it("starts from the usual profile and level", async () => {
    const harness = monterCapsule({ profiles: PROFILES });
    await arriveAuResultat(harness, SELECTION_RESULT);
    fireEvent.click(commande(EN["capsule.correctOnly"]));
    await runCount(harness, 2);

    open(harness, { id: 2, mode: "input" });
    await type(TYPED);
    await send();

    await runCount(harness, 3);
    expect(harness.bridge.startReprompt.mock.calls[2]?.[0]).toEqual({
      input: TYPED,
      level: "standard",
    });
  });

  it("is not closed when the previous run says it stopped", async () => {
    const harness = monterCapsule();
    await runCount(harness, 1);
    await settle();

    open(harness, { id: 2, mode: "input" });
    act(() => {
      harness.push.cancelled("run-1");
    });

    expect(harness.closed).not.toHaveBeenCalled();
  });
});

describe("what someone was writing", () => {
  it("comes back after a selection, with its profile and its level", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE, profiles: PROFILES });
    await type(TYPED);
    fireEvent.click(await screen.findByTitle(EN["capsule.changeProfile"]));
    fireEvent.click(await screen.findByText("email"));
    fireEvent.click(screen.getByTitle(EN["capsule.levelTitle"]));

    open(harness, { id: 2, mode: "capture" });
    await arriveAuResultat(harness, SELECTION_RESULT);
    open(harness, { id: 3, mode: "input" });

    const found = await field();
    expect(found.value).toBe(TYPED);
    expect(found.selectionStart).toBe(TYPED.length);
    await send();
    await runCount(harness, 2);
    expect(harness.bridge.startReprompt.mock.calls[1]?.[0]).toEqual({
      input: TYPED,
      level: "complete",
      profileId: "email",
    });
  });

  it.each([
    [
      "copied with Enter",
      () => {
        fireEvent.click(commande(EN["capsule.copyAndClose"]));
      },
    ],
    [
      "copied with ⌘C",
      () => {
        fireEvent.keyDown(document.body, { key: "c", metaKey: true });
      },
    ],
    [
      "copied by hand",
      () => {
        champResultat().select();
        fireEvent.copy(champResultat());
      },
    ],
  ])("is gone once its rewrite is %s", async (_how, use) => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await rewriteWhatIsTyped(harness);

    use();
    await settle();
    open(harness, { id: 2, mode: "input" });

    expect((await field()).value).toBe("");
  });

  it("stays when its rewrite was closed without being used", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await rewriteWhatIsTyped(harness);
    fireEvent.change(champPrompt(), { target: { value: `${TYPED}, repris` } });

    fireEvent.keyDown(window, { key: "Escape" });
    open(harness, { id: 2, mode: "input" });

    expect((await field()).value).toBe(`${TYPED}, repris`);
  });

  it("stays when the run fails", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await type(TYPED);
    await send();
    await settle();
    act(() => {
      harness.push.error({ runId: "run-1", error: uiError("no network") });
    });

    open(harness, { id: 2, mode: "input" });

    expect((await field()).value).toBe(TYPED);
  });

  it("is not a selection, even one edited before a new run", async () => {
    const harness = monterCapsule();
    await arriveAuResultat(harness, SELECTION_RESULT);
    fireEvent.change(champPrompt(), { target: { value: "la sélection, reprise" } });

    open(harness, { id: 2, mode: "input" });

    expect((await field()).value).toBe("");
  });
});

describe("a shortcut pressed with nothing selected", () => {
  const offering = { ...NOTHING_SELECTED, clipboardText: "copié plus tôt" };

  it("leaves what was being written on screen", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE, capture: offering });
    await type(TYPED);

    open(harness, { id: 2, mode: "capture", wasOnScreen: true });

    await screen.findByText("No selection.");
    expect((await field()).value).toBe(TYPED);
    // A second press finds the same text again.
    open(harness, { id: 3, mode: "capture", wasOnScreen: true });
    await screen.findByText("No selection.");
    expect((await field()).value).toBe(TYPED);
  });

  it("does not bring back the text of a capsule that was closed", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE, capture: NOTHING_SELECTED });
    await type(TYPED);
    fireEvent.keyDown(window, { key: "Escape" });

    open(harness, { id: 2, mode: "capture" });

    await screen.findByText("No selection.");
    expect((await field()).value).toBe("");
  });

  it("does not bring it back over a selection either", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await type(TYPED);
    open(harness, { id: 2, mode: "capture", wasOnScreen: true });
    await arriveAuResultat(harness, SELECTION_RESULT);

    harness.bridge.captureSelection.mockResolvedValue(NOTHING_SELECTED);
    open(harness, { id: 3, mode: "capture", wasOnScreen: true });

    await screen.findByText("No selection.");
    expect((await field()).value).toBe("");
  });

  it("offers the copied text, which is not a draft", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE, capture: offering });
    await type(TYPED);
    fireEvent.keyDown(window, { key: "Escape" });
    open(harness, { id: 2, mode: "capture" });
    await waitFor(async () => {
      expect((await field()).value).toBe("copié plus tôt");
    });
    await send();
    await arriveAuResultat(harness, "Copié plus tôt.");
    fireEvent.click(commande(`${EN["capsule.copy"]}$`));
    await screen.findByText(EN["capsule.copied"]);

    open(harness, { id: 3, mode: "input" });

    expect((await field()).value).toBe(TYPED);
  });
});

describe("the window, before anyone opened it", () => {
  it("draws nothing: a hidden animation ran from launch, and used the processor", async () => {
    monterCapsule({ pending: null });
    await settle();

    expect(document.querySelector(".capsule")?.childElementCount).toBe(0);
  });
});

describe("the window, veiled until the opening is drawn", () => {
  it("says which opening it has drawn, once for each", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE });
    await waitFor(() => {
      expect(harness.bridge.capsulePainted.mock.calls).toEqual([[1]]);
    });

    open(harness, { id: 2, mode: "capture" });

    await waitFor(() => {
      expect(harness.bridge.capsulePainted.mock.calls).toEqual([[1], [2]]);
    });
  });

  it("ignores an opening delivered twice, or late", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE, capture: NOTHING_SELECTED });
    await type(TYPED);
    open(harness, { id: 3, mode: "capture", wasOnScreen: true });
    await screen.findByText("No selection.");

    open(harness, { id: 3, mode: "capture", wasOnScreen: true });
    open(harness, { id: 2, mode: "input" });
    await settle();

    expect(harness.bridge.captureSelection).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("No selection.")).not.toBeNull();
    expect((await field()).value).toBe(TYPED);
  });
});

describe("the profiles, changed in the settings while the capsule is there", () => {
  async function names(): Promise<string[]> {
    fireEvent.click(await screen.findByTitle(EN["capsule.changeProfile"]));
    await screen.findByRole("dialog");
    return [...document.querySelectorAll(".profile-option-name")].map((n) => n.textContent);
  }

  it("offers a new profile without a relaunch", async () => {
    const harness = monterCapsule({ pending: EMPTY_CAPSULE, profiles: PROFILES });
    await type(TYPED);

    act(() => {
      harness.push.profiles([
        ...PROFILES,
        { id: "support", name: "support", description: "", origin: "local" },
      ]);
    });

    expect(await names()).toEqual(["auto", "writing", "email", "support"]);
  });

  it("names the default profile until another one is chosen", async () => {
    const harness = monterCapsule({
      pending: EMPTY_CAPSULE,
      profiles: PROFILES,
      defaultProfile: "writing",
    });
    const chip = await screen.findByTitle(EN["capsule.changeProfile"]);
    expect(chip.textContent).toBe("writing");

    act(() => {
      harness.push.profiles(PROFILES, "email");
    });

    expect(chip.textContent).toBe("email");
    fireEvent.click(chip);
    await screen.findByRole("dialog");
    expect(document.querySelector('[aria-current="true"] .profile-option-name')?.textContent).toBe(
      "email",
    );
  });

  it("goes back to the default profile when the chosen one is gone", async () => {
    const harness = monterCapsule({
      pending: EMPTY_CAPSULE,
      profiles: PROFILES,
      defaultProfile: "writing",
    });
    await type(TYPED);
    fireEvent.click(await screen.findByTitle(EN["capsule.changeProfile"]));
    fireEvent.click(await screen.findByText("email"));

    act(() => {
      harness.push.profiles(PROFILES.filter(({ id }) => id !== "email"));
    });
    expect(screen.getByTitle(EN["capsule.changeProfile"]).textContent).toBe("writing");
    await send();

    await runCount(harness, 1);
    expect(harness.bridge.startReprompt).toHaveBeenCalledWith({ input: TYPED, level: "standard" });
  });
});
