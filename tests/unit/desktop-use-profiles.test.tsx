// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useProfiles } from "@/apps/desktop/renderer/shared/useProfiles.js";
import type {
  ProfileCatalogResponse,
  RequigamiBridge,
} from "@/apps/desktop/shared/ipc-contract.js";
import { comeBack } from "./desktop-settings-harness.js";

/**
 * The list the capsule, the panel and the Requigami window share, when something
 * else than the settings changes it: the command line, or a file edited by hand.
 */

function catalogue(...ids: string[]): ProfileCatalogResponse {
  return {
    entries: ids.map((id) => ({ id, name: id, description: "", origin: "local" as const })),
    problems: [],
    defaultProfile: ids[0] ?? "auto",
  };
}

interface Reading {
  resolve(catalog: ProfileCatalogResponse): void;
  reject(reason: Error): void;
}

/** What is about to answer, then what the surface makes of it. */
function settle(answer: () => void): Promise<void> {
  return act(async () => {
    answer();
    await Promise.resolve();
  });
}

/** The surface, over readings the test answers one by one, in the order it wants. */
function openSurface() {
  const readings: Reading[] = [];
  const listeners: ((catalog: ProfileCatalogResponse) => void)[] = [];
  window.requigami = {
    profileCatalog: () =>
      new Promise((resolve, reject) => {
        readings.push({ resolve, reject });
      }),
    onProfilesChanged: (listener) => {
      listeners.push(listener);
      return () => undefined;
    },
  } satisfies Partial<RequigamiBridge> as unknown as RequigamiBridge;

  const { result, unmount } = renderHook(() => useProfiles());
  return {
    readings,
    unmount,
    ids: () => result.current.entries.map(({ id }) => id),
    defaultProfile: () => result.current.defaultProfile,
    answer: (reading: number, catalog: ProfileCatalogResponse) =>
      settle(() => readings[reading]?.resolve(catalog)),
    refuse: (reading: number) => settle(() => readings[reading]?.reject(new Error("no answer"))),
    announce: (catalog: ProfileCatalogResponse) =>
      settle(() => {
        for (const listener of listeners) listener(catalog);
      }),
  };
}

afterEach(cleanup);

describe("the profiles of a surface, on coming back to it", () => {
  it("are read again: a new one is offered, the new default one applies", async () => {
    const surface = openSurface();
    await surface.answer(0, catalogue("clean"));
    expect(surface.ids()).toEqual(["clean"]);

    await comeBack();
    await waitFor(() => {
      expect(surface.readings).toHaveLength(2);
    });
    await surface.answer(1, catalogue("support", "clean"));

    expect(surface.ids()).toEqual(["support", "clean"]);
    expect(surface.defaultProfile()).toBe("support");
  });

  it("stay as they were when the new reading fails", async () => {
    const surface = openSurface();
    await surface.answer(0, catalogue("clean"));

    await comeBack();
    await surface.refuse(1);

    expect(surface.ids()).toEqual(["clean"]);
  });

  it("never go back to an older answer", async () => {
    const surface = openSurface();
    await comeBack();
    await surface.answer(1, catalogue("support", "clean"));
    await surface.answer(0, catalogue("clean"));
    expect(surface.ids()).toEqual(["support", "clean"]);

    await comeBack();
    await surface.announce(catalogue("email"));
    await surface.answer(2, catalogue("clean"));
    expect(surface.ids()).toEqual(["email"]);
  });

  it("are no longer read once the surface is gone", async () => {
    const surface = openSurface();
    await surface.answer(0, catalogue("clean"));
    surface.unmount();

    await comeBack();

    expect(surface.readings).toHaveLength(1);
  });
});
