/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ProfileSheet,
  type ProfileSheetProps,
} from "@/apps/desktop/renderer/shared/ProfilePicker.js";
import type { ProfileCatalogEntry } from "@/apps/desktop/shared/ipc-contract.js";

/**
 * The profile list at the keyboard: the panel, the Requigami window and the
 * capsule all show this one. Outside the search field, a key belongs to the
 * element that holds the focus.
 */

const PROFILES: ProfileCatalogEntry[] = ["auto", "clean", "writing", "email"].map((id) => ({
  id,
  name: id,
  description: "",
  origin: id === "auto" ? "auto" : "builtin",
}));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

/** jsdom has no layout: what counts is which rows are asked to come into view. */
function watchScrolling() {
  const scrollIntoView = vi.fn();
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
  return scrollIntoView;
}

function open(props: Partial<ProfileSheetProps> = {}) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const onManage = vi.fn();
  render(
    <ProfileSheet
      entries={PROFILES}
      selectedId="auto"
      onSelect={onSelect}
      onClose={onClose}
      onManage={onManage}
      {...props}
    />,
  );
  return { user: userEvent.setup(), onSelect, onClose, onManage };
}

function option(name: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(name) });
}

function highlighted(): string | undefined {
  return document.querySelector(".profile-option-highlighted .profile-option-name")?.textContent;
}

describe("the profile list at the keyboard", () => {
  it("chooses the highlighted profile with Enter in the search field", async () => {
    const { user, onSelect } = open();
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onSelect.mock.calls).toEqual([["writing"]]);
  });

  it("opens the settings with Enter on the command that manages the profiles", async () => {
    const { user, onSelect, onManage } = open();
    screen.getByRole("button", { name: /picker\.manage/ }).focus();
    await user.keyboard("{Enter}");
    expect(onManage).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("goes back with Enter on the command that goes back", async () => {
    const { user, onSelect, onClose } = open();
    screen.getByRole("button", { name: "picker.backToInput" }).focus();
    await user.keyboard("{Enter}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("chooses the profile reached with Tab, and highlights that one", async () => {
    const { user, onSelect } = open();
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(option("clean"));
    expect(highlighted()).toBe("clean");
    await user.keyboard("{Enter}");
    expect(onSelect.mock.calls).toEqual([["clean"]]);
  });

  it("keeps the highlighted profile in view while the arrows walk the list", async () => {
    const scrollIntoView = watchScrolling();
    const { user } = open();
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(option("email"));
  });

  it("does not move the list when it opens, nor under the mouse", async () => {
    // The capsule is still growing when its list opens: bringing the first row
    // into view there hid the title above it.
    const scrollIntoView = watchScrolling();
    const { user } = open();
    await user.hover(option("email"));
    expect(highlighted()).toBe("email");
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each(["{Escape}", "{ArrowDown}", "{Enter}"])(
    "keeps %s from the window behind it",
    async (key) => {
      // A browser runs React's update between two listeners of the same key press.
      // The window, by then without its list, took esc for its own: the capsule
      // closed, its result with it.
      const behind = vi.fn();
      window.addEventListener("keydown", behind);
      const { user } = open();

      await user.keyboard(key);

      window.removeEventListener("keydown", behind);
      expect(behind).not.toHaveBeenCalled();
    },
  );

  it("starts on the profile in use when it asks for one, and shows it", async () => {
    const scrollIntoView = watchScrolling();
    const { user, onSelect } = open({ isQuestion: true, selectedId: "email" });

    expect(highlighted()).toBe("email");
    expect(scrollIntoView.mock.contexts).toEqual([option("email")]);
    expect(screen.queryByRole("button", { name: "picker.backToInput" })).toBeNull();

    await user.keyboard("{ArrowUp}{Enter}");
    expect(onSelect.mock.calls).toEqual([["writing"]]);
  });

  it("starts on the first profile found by a search", async () => {
    const { user, onSelect } = open({ isQuestion: true, selectedId: "email" });
    await user.keyboard("{ArrowUp}a");
    expect(highlighted()).toBe("auto");
    await user.keyboard("{Enter}");
    expect(onSelect.mock.calls).toEqual([["auto"]]);
  });

  it("goes on from the profile reached with Tab when an arrow is pressed", async () => {
    const { user, onSelect } = open();
    await user.tab();
    await user.tab();
    await user.keyboard("{ArrowDown}");
    expect(highlighted()).toBe("writing");
    await user.keyboard("{Enter}");
    expect(onSelect.mock.calls).toEqual([["writing"]]);
  });
});
