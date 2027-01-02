/** @vitest-environment jsdom */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ProfileCatalogEntry } from "@/apps/desktop/shared/ipc-contract.js";
import {
  commande,
  DEFAULT_CAPTURE_TEXT,
  EN,
  monterCapsule,
  pousserResultat,
  type CapsuleHarness,
  type CapsuleHarnessOptions,
} from "./desktop-capsule-harness.js";

/**
 * The shortcut that asks for the profile and the level, then sends the
 * selection. Until the answer, nothing leaves the machine; given up, nothing
 * happened.
 */

const ASKS_FIRST = { id: 1, mode: "capture", asksFirst: true } as const;
const PROFILES: ProfileCatalogEntry[] = ["auto", "clean", "writing", "email"].map((id) => ({
  id,
  name: id,
  description: "",
  origin: id === "auto" ? "auto" : "builtin",
}));

afterEach(cleanup);

/** The capsule, on its question. */
async function asked(options: CapsuleHarnessOptions = {}): Promise<CapsuleHarness> {
  const harness = monterCapsule({
    pending: ASKS_FIRST,
    profiles: PROFILES,
    defaultProfile: "writing",
    ...options,
  });
  await screen.findByRole("dialog", { name: EN["picker.dialogLabel"] });
  await waitFor(() => {
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
  });
  return harness;
}

function highlighted(): string | undefined {
  return document.querySelector(".profile-option-highlighted .profile-option-name")?.textContent;
}

function chosenLevel(): string | null {
  return screen.getByRole("button", { pressed: true }).textContent;
}

describe("the profile and the level, asked for before the run", () => {
  it("sends nothing until Enter, then the selection with the defaults", async () => {
    const { bridge, user } = await asked();
    expect(highlighted()).toBe("writing");
    expect(chosenLevel()).toBe("standard");
    expect(bridge.startReprompt).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");

    expect(bridge.startReprompt.mock.calls).toEqual([
      [{ input: DEFAULT_CAPTURE_TEXT, level: "standard", profileId: "writing" }],
    ]);
  });

  it("sends what the arrows and Tab chose, and goes on as any other capture", async () => {
    const harness = await asked();
    await harness.user.keyboard("{Tab}{ArrowDown}");
    expect(highlighted()).toBe("email");
    expect(chosenLevel()).toBe("complete");
    await harness.user.keyboard("{Shift>}{Tab}{Tab}{/Shift}{Enter}");

    expect(harness.bridge.startReprompt.mock.calls).toEqual([
      [{ input: DEFAULT_CAPTURE_TEXT, level: "minimal", profileId: "email" }],
    ]);
    await pousserResultat(harness, "Le résultat.");
    await harness.user.keyboard("{Enter}");
    expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-1", "replace", undefined);
  });

  it("keeps the keys in the list when a level is clicked", async () => {
    const { bridge, user } = await asked();
    await user.click(commande("minimal"));
    expect(bridge.startReprompt).not.toHaveBeenCalled();

    await user.keyboard("email{Enter}");

    expect(bridge.startReprompt.mock.calls).toEqual([
      [{ input: DEFAULT_CAPTURE_TEXT, level: "minimal", profileId: "email" }],
    ]);
  });

  it.each([
    { how: "a click on a profile", start: () => screen.getByText("clean"), profileId: "clean" },
    {
      how: "the command of the footer",
      start: () => commande(EN["capsule.reformulate"]),
      profileId: "writing",
    },
  ])("starts with $how", async ({ start, profileId }) => {
    const { bridge, user } = await asked();

    await user.click(start());

    expect(bridge.startReprompt.mock.calls).toEqual([
      [{ input: DEFAULT_CAPTURE_TEXT, level: "standard", profileId }],
    ]);
  });

  it("starts with the default profile when the list could not be read", async () => {
    const { bridge, user } = await asked({ profiles: [] });

    await user.keyboard("{Enter}");

    expect(bridge.startReprompt.mock.calls).toEqual([
      [{ input: DEFAULT_CAPTURE_TEXT, level: "standard", profileId: "writing" }],
    ]);
  });

  it.each([
    { how: "esc", key: "{Escape}" },
    { how: "⌘.", key: "{Meta>}.{/Meta}" },
  ])("closes with $how, without a run nor a paste", async ({ key }) => {
    const { bridge, closed, user } = await asked();
    await user.keyboard(`{Tab}{ArrowDown}${key}`);

    expect(closed).toHaveBeenCalledOnce();
    expect(bridge.startReprompt).not.toHaveBeenCalled();
    expect(bridge.acceptResult).not.toHaveBeenCalled();
  });

  it("is not remembered by the next capture", async () => {
    const harness = await asked();
    await harness.user.keyboard("{Tab}{ArrowDown}{Enter}");
    act(() => {
      harness.push.opened({ id: 2, mode: "capture" });
    });

    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
    });
    expect(harness.bridge.startReprompt.mock.calls[1]).toEqual([
      { input: DEFAULT_CAPTURE_TEXT, level: "standard" },
    ]);
  });

  it("asks nothing when nothing is selected: the capsule opens to write in", async () => {
    monterCapsule({
      pending: ASKS_FIRST,
      profiles: PROFILES,
      capture: { empty: true, sourceApp: "Notes", reason: "no selection" },
    });

    await screen.findByPlaceholderText(EN["capsule.placeholder"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
