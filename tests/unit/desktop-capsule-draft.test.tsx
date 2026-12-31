/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type {
  CapsuleOpenedPayload,
  ProfileCatalogEntry,
  RepromptStartRequest,
  ResultAcceptResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import {
  arriveAuResultat,
  champPrompt,
  champResultat,
  EN,
  monterCapsule,
  type CapsuleHarness,
  type CapsuleHarnessOptions,
} from "./desktop-capsule-harness.js";

/**
 * A text typed in the empty capsule comes back, with the profile and the level
 * chosen for it, until its rewrite is pasted or copied. Until then only: losing
 * it earlier throws away what someone wrote.
 */

const TYPED = "un brouillon écrit dans la capsule vide";
const TYPED_RESULT = "Un brouillon rédigé dans la capsule vide.";

const PROFILES: ProfileCatalogEntry[] = ["auto", "writing", "email"].map((id) => ({
  id,
  name: id,
  description: "",
  origin: "builtin",
}));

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

/**
 * Lets the page listen to its keys again. It does so in an effect, a moment
 * after it has drawn the result: a key simulated in between would be lost. Two
 * turns, since one timer can come before that effect on a busy machine.
 */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

async function field(): Promise<HTMLTextAreaElement> {
  return await screen.findByPlaceholderText<HTMLTextAreaElement>(EN["capsule.placeholder"]);
}

async function send(
  harness: CapsuleHarness,
  runs: number,
): Promise<RepromptStartRequest | undefined> {
  fireEvent.keyDown(await field(), { key: "Enter", metaKey: true });
  await waitFor(() => {
    expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(runs);
  });
  return harness.bridge.startReprompt.mock.calls[runs - 1]?.[0];
}

/** The empty capsule, on the result of what was typed in it. */
async function onTheResult(options: CapsuleHarnessOptions = {}): Promise<CapsuleHarness> {
  const harness = monterCapsule({ pending: { id: 1, mode: "input" }, ...options });
  fireEvent.change(await field(), { target: { value: TYPED } });
  await send(harness, 1);
  await arriveAuResultat(harness, TYPED_RESULT);
  await settle();
  return harness;
}

/** esc, then the empty capsule again. */
function reopen(harness: CapsuleHarness): void {
  fireEvent.keyDown(window, { key: "Escape" });
  open(harness, { id: 2, mode: "input" });
}

afterEach(cleanup);

describe("what someone typed, after ⌘C on something else than its rewrite", () => {
  it("stays when nothing was selected: the browser says “copy” all the same", async () => {
    const harness = await onTheResult();
    champResultat().setSelectionRange(3, 3);
    fireEvent.copy(champResultat());

    reopen(harness);

    expect((await field()).value).toBe(TYPED);
  });

  it("stays when a word of its rewrite is cut, to be moved", async () => {
    const harness = await onTheResult();
    champResultat().setSelectionRange(0, 3);
    fireEvent.cut(champResultat());

    reopen(harness);

    expect((await field()).value).toBe(TYPED);
  });

  it("stays when the text copied is the one typed", async () => {
    const harness = await onTheResult();
    champPrompt().setSelectionRange(0, TYPED.length);
    fireEvent.copy(champPrompt());

    reopen(harness);

    expect((await field()).value).toBe(TYPED);
  });

  it("stays when the copy did not go through", async () => {
    const harness = await onTheResult({ accept: { applied: false } });
    // The command, then the browser's own copy, which has nothing to take.
    fireEvent.keyDown(document.body, { key: "c", metaKey: true });
    fireEvent.copy(document.body.querySelector("main") ?? document.body);
    await screen.findByText(EN["clipboard.copyFailed"]);

    reopen(harness);

    expect((await field()).value).toBe(TYPED);
  });

  it("goes once its rewrite is copied, even if the answer comes after the next opening", async () => {
    const harness = await onTheResult();
    const copy = deferred<ResultAcceptResponse>();
    harness.bridge.acceptResult.mockImplementationOnce(() => copy.promise);
    fireEvent.keyDown(document.body, { key: "c", metaKey: true });
    open(harness, { id: 2, mode: "capture" });
    await act(async () => {
      copy.resolve({ applied: true });
      await copy.promise;
    });

    open(harness, { id: 3, mode: "input" });

    expect((await field()).value).toBe("");
  });
});

describe("what someone typed after a selection that was not there", () => {
  it("goes once its rewrite is pasted", async () => {
    // The application in front is known then, so ⏎ pastes into it.
    const harness = monterCapsule({
      capture: { empty: true, sourceApp: "Notes", reason: "no selection" },
    });
    fireEvent.change(await field(), { target: { value: TYPED } });
    await send(harness, 1);
    await arriveAuResultat(harness, TYPED_RESULT);
    await settle();
    fireEvent.keyDown(document.body, { key: "Enter" });
    await waitFor(() => {
      expect(harness.bridge.acceptResult.mock.calls[0]?.[1]).toBe("replace");
    });

    open(harness, { id: 2, mode: "input" });

    expect((await field()).value).toBe("");
  });
});

describe("the profile and the level chosen for what someone typed", () => {
  it("come back with it when they were chosen on its result", async () => {
    const harness = await onTheResult({ profiles: PROFILES });
    fireEvent.click(await screen.findByTitle(EN["capsule.changeProfile"]));
    fireEvent.click(await screen.findByText("email"));
    await arriveAuResultatDuRun(harness, 2);
    await settle();
    fireEvent.keyDown(document.body, { key: "Tab" });
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(3);
    });

    reopen(harness);

    expect(await send(harness, 4)).toEqual({ input: TYPED, level: "complete", profileId: "email" });
  });

  it("do not bring back a text that has served", async () => {
    const harness = await onTheResult();
    champResultat().setSelectionRange(0, TYPED_RESULT.length);
    fireEvent.copy(champResultat());
    fireEvent.keyDown(document.body, { key: "Tab" });
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
    });

    reopen(harness);

    expect((await field()).value).toBe("");
  });

  it("do not outlive a capsule closed without a text", async () => {
    const harness = monterCapsule({ pending: { id: 1, mode: "input" }, profiles: PROFILES });
    await field();
    fireEvent.click(await screen.findByTitle(EN["capsule.changeProfile"]));
    fireEvent.click(await screen.findByText("email"));
    fireEvent.click(screen.getByTitle(EN["capsule.levelTitle"]));

    reopen(harness);
    fireEvent.change(await field(), { target: { value: TYPED } });

    expect(await send(harness, 1)).toEqual({ input: TYPED, level: "standard" });
  });
});

/** Ends the given run, once the capsule knows it. */
async function arriveAuResultatDuRun(harness: CapsuleHarness, runs: number): Promise<void> {
  await waitFor(() => {
    expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(runs);
  });
  await waitFor(() => {
    harness.push.done({
      runId: harness.dernierRunId(),
      result: {
        original: TYPED,
        rewritten: TYPED_RESULT,
        profile: "email",
        level: "standard",
        provider: "mock",
        model: "mock-model",
        changes: [],
        quality: { status: "good", signals: [] },
      },
    });
    expect(champResultat().value).toBe(TYPED_RESULT);
  });
}
