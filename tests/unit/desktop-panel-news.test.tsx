/** @vitest-environment jsdom */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  arriveAuResultat,
  commande,
  EN,
  monterPopover,
  type PopoverHarnessOptions,
} from "./desktop-popover-harness.js";

/**
 * Ce qui est nouveau, dit une fois dans le panneau.
 *
 * Le panneau vit aussi longtemps que l'application, caché entre deux
 * ouvertures : il est monté avant la configuration et la découverte, qui
 * changent ce qu'il a à annoncer.
 */

const NEWS = EN["popover.agentsNew"];
const shown = (): HTMLElement | null => screen.queryByText(NEWS);

async function open(options: PopoverHarnessOptions = { news: ["agents"] }) {
  return monterPopover(options);
}

/** Le panneau se rouvre : sa fenêtre reprend le focus. */
async function reopen(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise((done) => setTimeout(done, 0));
  });
}

afterEach(() => {
  cleanup();
});

describe("une nouveauté, dans le panneau", () => {
  it("se remet à plus tard, et ne revient pas", async () => {
    const { bridge, user } = await open();
    await screen.findByText(NEWS);

    await user.click(commande(EN["popover.agentsLater"]));

    expect(shown()).toBeNull();
    expect(bridge.dismissAnnouncement).toHaveBeenCalledWith("agents");
    expect(bridge.openSettings).not.toHaveBeenCalled();
  });

  it("mène à l'onglet des agents", async () => {
    const { bridge, user } = await open();
    await screen.findByText(NEWS);

    await user.click(commande(EN["popover.agentsSetup"]));

    expect(bridge.openSettings).toHaveBeenCalledWith("agents");
    expect(bridge.dismissAnnouncement).toHaveBeenCalledWith("agents");
    expect(shown()).toBeNull();
  });

  it("laisse sa place à un résultat, et la reprend ensuite", async () => {
    const harness = await open();
    await screen.findByText(NEWS);

    await arriveAuResultat(harness, "un brouillon", "Un brouillon, repris.");

    expect(shown()).toBeNull();
    expect(harness.bridge.dismissAnnouncement).not.toHaveBeenCalled();
  });

  it("se relit à chaque ouverture : la configuration et la découverte passent entre-temps", async () => {
    const { bridge } = await open({ news: [] });
    await waitFor(() => {
      expect(bridge.announcements).toHaveBeenCalled();
    });
    expect(shown()).toBeNull();

    bridge.announcements.mockResolvedValue(["agents"]);
    await reopen();
    expect(await screen.findByText(NEWS)).toBeDefined();

    bridge.announcements.mockResolvedValue([]);
    await reopen();
    await waitFor(() => {
      expect(shown()).toBeNull();
    });
  });

  it("ne se dit pas dans la fenêtre, où la place du résultat a déjà ses mots", async () => {
    const { bridge } = await open({ news: ["agents"], layout: "window" });
    expect(screen.getByText(EN["popover.resultPlaceholder"])).toBeDefined();
    await reopen();
    expect(shown()).toBeNull();
    expect(bridge.announcements).not.toHaveBeenCalled();
  });
});
