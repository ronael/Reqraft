/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CapsuleOpenedPayload,
  CaptureSelectionResponse,
  RepromptStartResponse,
  ResultAcceptResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import {
  arriveAuResultat,
  champResultat,
  commande,
  EN,
  monterCapsule,
  type CapsuleHarness,
} from "./desktop-capsule-harness.js";

/**
 * One window serves every opening, and closing it does not say which one is
 * meant: an answer that comes late must neither hide the next capsule nor go on
 * in one that was closed.
 */

const RESULT = "Peux-tu me faire un point demain sur le projet ?";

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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a capsule closed while the selection is still being read", () => {
  it("offers its button without “esc”, which goes to the application until then", async () => {
    const harness = monterCapsule({ pending: null });
    const selection = deferred<CaptureSelectionResponse>();
    harness.bridge.captureSelection.mockImplementationOnce(() => selection.promise);
    open(harness, { id: 1, mode: "capture" });
    const hint = (): string | undefined =>
      commande(EN["capsule.close"]).querySelector("kbd")?.textContent;
    expect(hint()).toBeUndefined();

    selection.resolve({ text: "salut on ce voi demin", sourceApp: "Notes" });

    await waitFor(() => {
      expect(hint()).toBe("esc");
    });
  });

  it("starts no rewrite once the text arrives", async () => {
    const harness = monterCapsule({ pending: null });
    const selection = deferred<CaptureSelectionResponse>();
    harness.bridge.captureSelection.mockImplementationOnce(() => selection.promise);
    open(harness, { id: 1, mode: "capture" });

    fireEvent.keyDown(window, { key: "Escape" });
    selection.resolve({ text: "salut on ce voi demin", sourceApp: "Notes" });
    await settle();

    expect(harness.closed).toHaveBeenCalledTimes(1);
    expect(harness.bridge.startReprompt).not.toHaveBeenCalled();
  });
});

describe("a rewrite interrupted at once", () => {
  const interrupt = {
    "the button": () => {
      fireEvent.click(commande(EN["capsule.interrupt"]));
    },
    "⌘.": () => {
      fireEvent.keyDown(window, { key: ".", metaKey: true });
    },
  };

  it.each(["the button", "⌘."] as const)(
    "stops with %s, though the main process has not named it yet",
    async (gesture) => {
      const harness = monterCapsule({ pending: null });
      const start = deferred<RepromptStartResponse>();
      harness.bridge.startReprompt.mockImplementationOnce(() => start.promise);
      open(harness, { id: 1, mode: "capture" });
      await waitFor(() => {
        expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
      });
      await settle();

      interrupt[gesture]();

      // Closed, like any rewrite stopped before its first word.
      expect(harness.closed).toHaveBeenCalledTimes(1);
      start.resolve({ runId: "run-9", requestedProfile: "auto" });
      await settle();
      expect(harness.bridge.cancelReprompt.mock.calls).toEqual([["run-9"]]);
    },
  );

  it("does not start when the selection was still being read", async () => {
    const harness = monterCapsule({ pending: null });
    const selection = deferred<CaptureSelectionResponse>();
    harness.bridge.captureSelection.mockImplementationOnce(() => selection.promise);
    open(harness, { id: 1, mode: "capture" });

    interrupt["⌘."]();
    selection.resolve({ text: "salut on ce voi demin", sourceApp: "Notes" });
    await settle();

    expect(harness.closed).toHaveBeenCalledTimes(1);
    expect(harness.bridge.startReprompt).not.toHaveBeenCalled();
  });

  it("leaves a capsule that has nothing to stop as it is", async () => {
    const harness = monterCapsule({ pending: { id: 1, mode: "input" } });
    const field = await screen.findByPlaceholderText<HTMLTextAreaElement>(
      EN["capsule.placeholder"],
    );
    fireEvent.change(field, { target: { value: "un brouillon" } });

    interrupt["⌘."]();
    await settle();

    expect(harness.closed).not.toHaveBeenCalled();
    expect(field.value).toBe("un brouillon");
  });
});

describe("a capsule opened again before the previous one has finished", () => {
  it("stays open when the settings of the system open late", async () => {
    const harness = monterCapsule({
      capture: { empty: true, sourceApp: null, reason: "denied", permission: "automation" },
    });
    const settings = deferred<undefined>();
    harness.bridge.openPermissionSettings.mockImplementationOnce(() => settings.promise);
    fireEvent.click(
      await screen.findByRole("button", { name: EN["settings.remedy.openSystemSettings"] }),
    );

    open(harness, { id: 2, mode: "input" });
    settings.resolve(undefined);
    await settle();

    expect(harness.closed).not.toHaveBeenCalled();
  });

  it("stays open when Requigami's settings open late", async () => {
    const harness = monterCapsule();
    const settings = deferred<undefined>();
    harness.bridge.openSettings.mockImplementationOnce(() => settings.promise);
    await screen.findByText(EN["capsule.receiving"]);
    act(() => {
      harness.push.error({
        runId: harness.dernierRunId(),
        error: { title: "No key", message: "No key is configured." },
        settingsTab: "providers",
      });
    });
    fireEvent.click(await screen.findByText(EN["capsule.openSettings"]));

    open(harness, { id: 2, mode: "input" });
    settings.resolve(undefined);
    await settle();

    expect(harness.closed).not.toHaveBeenCalled();
  });

  it("stays open when the end of the paste arrives with the opening", async () => {
    const harness = monterCapsule();
    const paste = deferred<ResultAcceptResponse>();
    harness.bridge.acceptResult.mockImplementationOnce(() => paste.promise);
    await arriveAuResultat(harness, RESULT);
    await settle();
    fireEvent.keyDown(document.body, { key: "Enter" });

    // Both messages before the page has drawn anything.
    harness.push.opened({ id: 2, mode: "input" });
    paste.resolve({ applied: true });
    await settle();

    expect(harness.closed).not.toHaveBeenCalled();
  });
});

describe("a replacement refused, whose result was copied instead", () => {
  it("leaves the result on screen until the capsule is hidden", async () => {
    // Emptied under the announcement, the capsule looked as if the text was lost.
    const harness = monterCapsule();
    harness.bridge.acceptResult.mockImplementation((_runId, mode) =>
      Promise.resolve({ applied: mode === "copy", reason: "source app unknown" }),
    );
    let whenHidden: string | null = null;
    harness.closed.mockImplementation(() => {
      whenHidden = champResultat().value;
    });
    await arriveAuResultat(harness, RESULT);
    await settle();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.keyDown(document.body, { key: "Enter" });

    await screen.findByText(/source app unknown/);
    expect(champResultat().value).toBe(RESULT);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(whenHidden).toBe(RESULT);
    expect(harness.closed).toHaveBeenCalledTimes(1);
    // Hidden, the window lets go of it: the next opening must not start on it.
    expect(screen.queryByDisplayValue(RESULT)).toBeNull();
  });
});

describe("a comparison held with a key released in another application", () => {
  it.each([
    { how: "held", key: { key: "Alt" }, stays: false },
    { how: "pinned", key: { key: "d", metaKey: true }, stays: true },
  ])("a $how one: still there afterwards? $stays", async ({ key, stays }) => {
    const harness = monterCapsule();
    await arriveAuResultat(harness, RESULT);
    await settle();
    fireEvent.keyDown(document.body, key);
    await screen.findByText(`+ ${RESULT}`);

    // Alt+Tab, or a launcher opened with ⌥Space: the release never comes here.
    fireEvent.blur(window);
    await settle();

    expect(screen.queryByText(`+ ${RESULT}`) !== null).toBe(stays);
  });
});
