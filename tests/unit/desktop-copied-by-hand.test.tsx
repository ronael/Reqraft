/** @vitest-environment jsdom */
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  arriveAuResultat as capsuleResult,
  champPrompt as capsulePrompt,
  champResultat as capsuleField,
  monterCapsule,
} from "./desktop-capsule-harness.js";
import {
  arriveAuResultat as panelResult,
  champPrompt as panelPrompt,
  champResultat as panelField,
  monterPopover,
} from "./desktop-popover-harness.js";

/**
 * A part of a result, selected and copied like any other text.
 *
 * Only the copy command told the main process that the clipboard now held a
 * result. Copied by hand, that result came back at the next capture without a
 * selection, offered as a text of the person's own.
 */

const PROMPT = "fais moi un point demain sur le projet";
const RESULT = "Fais un point sur l'avancement du projet demain matin.";
const TAKEN = "Fais un point";

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  cleanup();
});

function select(field: HTMLTextAreaElement, length: number): HTMLTextAreaElement {
  field.setSelectionRange(0, length);
  return field;
}

/** The text being received is no field: the page holds its selection. */
function selectArriving(selector: string): Element {
  const arriving = document.querySelector(selector);
  if (arriving === null) throw new Error(`nothing arrives in ${selector}`);
  document.getSelection()?.selectAllChildren(arriving);
  return arriving;
}

describe("a result copied by hand in the capsule", () => {
  it.each(["copy", "cut"] as const)("is known as one after a %s", async (gesture) => {
    const harness = monterCapsule();
    await capsuleResult(harness, RESULT);

    fireEvent[gesture](select(capsuleField(), TAKEN.length));

    expect(harness.bridge.resultCopied.mock.calls).toEqual([[TAKEN]]);
  });

  it("is known as one while it arrives", async () => {
    const harness = monterCapsule();
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      harness.push.delta({ runId: harness.dernierRunId(), chunk: TAKEN });
      expect(document.querySelector(".capsule-stream")).not.toBeNull();
    });

    const arriving = selectArriving(".capsule-stream");
    fireEvent.copy(arriving);

    expect(harness.bridge.resultCopied.mock.calls).toEqual([[arriving.textContent]]);
  });

  it("is not the text it was made from, nor a copy of nothing", async () => {
    const harness = monterCapsule();
    await capsuleResult(harness, RESULT);

    fireEvent.copy(select(capsulePrompt(), 4));
    fireEvent.copy(select(capsuleField(), 0));
    fireEvent.copy(document.body.querySelector("main") ?? document.body);

    expect(harness.bridge.resultCopied).not.toHaveBeenCalled();
  });
});

describe.each(["panel", "window"] as const)("a result copied by hand in the %s", (layout) => {
  it.each(["copy", "cut"] as const)("is known as one after a %s", async (gesture) => {
    const harness = await monterPopover({ layout });
    await panelResult(harness, PROMPT, RESULT);

    fireEvent[gesture](select(panelField(), TAKEN.length));

    expect(harness.bridge.resultCopied.mock.calls).toEqual([[TAKEN]]);
  });

  it("is not the text it was made from", async () => {
    const harness = await monterPopover({ layout });
    await panelResult(harness, PROMPT, RESULT);

    fireEvent.copy(select(panelPrompt(), 4));

    expect(harness.bridge.resultCopied).not.toHaveBeenCalled();
  });
});
