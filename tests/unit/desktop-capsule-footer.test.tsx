/** @vitest-environment jsdom */
import { readFile } from "node:fs/promises";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopPlatform } from "@/apps/desktop/shared/ipc-contract.js";
import {
  arriveAuResultat,
  champResultat,
  EN,
  monterCapsule,
  type CapsuleHarness,
} from "./desktop-capsule-harness.js";

/**
 * The commands under the result. Seven of them are wider than the capsule as
 * soon as the labels are in French, the keys are those of Windows or the
 * profile has a long name.
 */

const STYLESHEET = "src/apps/desktop/renderer/shared/desktop.css";

async function rule(selector: string): Promise<string> {
  const css = await readFile(STYLESHEET, "utf8");
  const start = css.indexOf(`\n${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("}", start));
}

const TYPED_RESULT = "Un brouillon rédigé dans la capsule vide.";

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

/** The empty capsule, on the result of what was typed in it. */
async function onTheResultOfATypedText(): Promise<CapsuleHarness> {
  const harness = monterCapsule({ pending: { id: 1, mode: "input" } });
  const field = await screen.findByPlaceholderText(EN["capsule.placeholder"]);
  fireEvent.change(field, { target: { value: "un brouillon" } });
  fireEvent.keyDown(field, { key: "Enter", metaKey: true });
  await waitFor(() => {
    expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
  });
  await arriveAuResultat(harness, TYPED_RESULT);
  await settle();
  return harness;
}

/** The capsule opened on a selection, on the result of what was written because there was none. */
async function onTheResultAfterAnEmptyCapture(
  sourceApp: string | null,
  platform: DesktopPlatform = "darwin",
): Promise<CapsuleHarness> {
  const capture = { empty: true, reason: "no selection", sourceApp } as const;
  const harness = monterCapsule({ capture, platform });
  const field = await screen.findByPlaceholderText(EN["capsule.placeholder"]);
  fireEvent.change(field, { target: { value: "un brouillon" } });
  const modifier = platform === "darwin" ? { metaKey: true } : { ctrlKey: true };
  fireEvent.keyDown(field, { key: "Enter", ...modifier });
  await arriveAuResultat(harness, TYPED_RESULT);
  await settle();
  return harness;
}

/** What the footer says Enter does. */
function enterLabel(): string {
  const key = [...document.querySelectorAll(".capsule-keys .capsule-key")].find(
    (command) => command.querySelector("kbd")?.textContent === "⏎",
  );
  return key?.textContent ?? "";
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("the row of commands", () => {
  it("goes on to a second row: scrolled or cut, “esc” was out of sight", async () => {
    const row = await rule(".capsule-keys");

    expect(row).toContain("flex-wrap: wrap");
    expect(row).not.toMatch(/overflow/);
  });

  it("shortens a long profile name, which the header gives in full", async () => {
    const chip = await rule(".capsule-keys .profile-chip");

    expect(chip).toContain("text-overflow: ellipsis");
    // An ellipsis does nothing on a flex box, which a button is here.
    expect(chip).toContain("display: block");
  });
});

describe("what the footer says of Enter", () => {
  it("replaces a selection whose application is known", async () => {
    await arriveAuResultat(monterCapsule(), TYPED_RESULT);

    expect(enterLabel()).toContain(EN["capsule.replace"]);
  });

  it("copies when the application of the selection is not known", async () => {
    const harness = monterCapsule({ capture: { text: "une sélection", sourceApp: null } });
    await arriveAuResultat(harness, TYPED_RESULT);

    expect(enterLabel()).toContain(EN["capsule.copyAndClose"]);
  });

  // Always on Linux; on macOS, when the system does not say who is in front.
  it.each(["linux", "darwin"] as const)(
    "copies what was written when neither a selection nor an application was found (%s)",
    async (platform) => {
      const harness = await onTheResultAfterAnEmptyCapture(null, platform);
      expect(enterLabel()).toContain(EN["capsule.copyAndClose"]);

      fireEvent.keyDown(document.body, { key: "Enter" });

      await screen.findByText(EN["capsule.copied"]);
      expect(harness.bridge.acceptResult.mock.calls.map(([, mode]) => mode)).toEqual(["copy"]);
    },
  );

  it("pastes what was written into the application that had nothing selected", async () => {
    const harness = await onTheResultAfterAnEmptyCapture("Notes");
    expect(enterLabel()).toContain(EN["capsule.replace"]);

    fireEvent.keyDown(document.body, { key: "Enter" });

    await waitFor(() => {
      expect(harness.bridge.acceptResult.mock.calls.map(([, mode]) => mode)).toEqual(["replace"]);
    });
  });

  it("copies a text typed in the capsule, then closes, without trying to paste", async () => {
    const harness = await onTheResultOfATypedText();
    expect(enterLabel()).toContain(EN["capsule.copyAndClose"]);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.keyDown(document.body, { key: "Enter" });

    await screen.findByText(EN["capsule.copied"]);
    expect(champResultat().value).toBe(TYPED_RESULT);
    expect(harness.bridge.acceptResult.mock.calls.map(([, mode]) => mode)).toEqual(["copy"]);
    expect(harness.closed).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(harness.closed).toHaveBeenCalledTimes(1);
  });

  it("names the copy once: with Enter when it copies, beside it when it replaces", async () => {
    const named = (label: string): number =>
      screen.queryAllByRole("button", { name: label }).length;
    const typed = await onTheResultOfATypedText();
    expect(named(`⌘C ${EN["capsule.copy"]}`)).toBe(0);

    // Hidden, the shortcut still copies, and the capsule stays.
    fireEvent.keyDown(document.body, { key: "c", metaKey: true });
    await screen.findByText(EN["capsule.copied"]);
    expect(typed.bridge.acceptResult.mock.calls.map(([, mode]) => mode)).toEqual(["copy"]);
    cleanup();

    await arriveAuResultat(monterCapsule(), TYPED_RESULT);
    expect(named(`⌘C ${EN["capsule.copy"]}`)).toBe(1);
  });

  it("says that an emptied result has nothing to copy, and asks for nothing", async () => {
    const harness = await onTheResultOfATypedText();
    fireEvent.change(champResultat(), { target: { value: "" } });

    // The command the geometry scenario clicks to bring the announcement up.
    fireEvent.click(screen.getByRole("button", { name: `⏎ ${EN["capsule.copyAndClose"]}` }));

    await screen.findByText(EN["capsule.editEmpty"]);
    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
    expect(champResultat().value).toBe("");
  });

  it("keeps the result on screen when that copy fails", async () => {
    const harness = await onTheResultOfATypedText();
    harness.bridge.acceptResult.mockResolvedValueOnce({ applied: false });

    fireEvent.keyDown(document.body, { key: "Enter" });

    await screen.findByText(EN["clipboard.copyFailed"]);
    expect(enterLabel()).toContain(EN["capsule.copyAndClose"]);
    expect(harness.closed).not.toHaveBeenCalled();
  });
});
