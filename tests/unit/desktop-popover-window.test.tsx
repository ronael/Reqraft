/** @vitest-environment jsdom */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  annonce,
  arriveAuResultat,
  champPrompt,
  champResultat,
  commande,
  EN,
  monterPopover,
  repromptResult,
} from "./desktop-popover-harness.js";

/**
 * Du panneau à la fenêtre Reqraft, côté interface.
 *
 * Le panneau offre « Ouvrir dans une fenêtre » : son texte, son profil, son
 * niveau et son résultat partent dans la fenêtre, qui les reprend en se
 * montant. La fenêtre est le même composant ; ce qui change se vérifie ici,
 * par ce que le pont reçoit et ce que l'on voit. La mise en page — prompt et
 * résultat côte à côte, l'un sous l'autre dans une fenêtre étroite — se
 * regarde dans la vraie fenêtre.
 */

const PROMPT = "fais moi un point demain sur le projet";
const MODEL_TEXT = "Fais un point sur l'avancement du projet demain matin.";
const EDITED_TEXT = "Fais un point sur l'avancement du projet demain à 9 h.";

afterEach(() => {
  cleanup();
});

function boutonFenetre(): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>("button", { name: EN["popover.openWindow"] });
}

describe("« Ouvrir dans une fenêtre », dans le panneau", () => {
  it("emporte le texte, le profil, le niveau et le résultat repris, puis vide le panneau", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);
    await harness.user.clear(champResultat());
    await harness.user.type(champResultat(), EDITED_TEXT);
    // Un clic passe du niveau standard au suivant.
    await harness.user.click(commande("standard"));

    await harness.user.click(boutonFenetre());

    expect(harness.bridge.openAppWindow).toHaveBeenCalledWith({
      input: PROMPT,
      profileId: "auto",
      level: "complete",
      edited: EDITED_TEXT,
    });
    await waitFor(() => {
      expect(champPrompt().value).toBe("");
    });
    expect(screen.queryByLabelText(EN["popover.resultLabel"])).toBeNull();
  });

  it("n'envoie pas de retouche quand le résultat n'a pas été touché", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.click(boutonFenetre());

    expect(harness.bridge.openAppWindow).toHaveBeenCalledWith({
      input: PROMPT,
      profileId: "auto",
      level: "standard",
    });
  });

  it("garde son texte quand la fenêtre, déjà ouverte, garde le sien", async () => {
    const harness = await monterPopover({ openWindow: { moved: false } });
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.click(boutonFenetre());

    await waitFor(() => {
      expect(harness.bridge.openAppWindow).toHaveBeenCalledOnce();
    });
    expect(champPrompt().value).toBe(PROMPT);
    expect(champResultat().value).toBe(MODEL_TEXT);
  });

  it("attend la fin d'une génération : le texte reçu arrive dans le panneau", async () => {
    const harness = await monterPopover();
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(commande(EN["capsule.reformulate"]));
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledOnce();
    });

    expect(boutonFenetre().disabled).toBe(true);

    harness.push.done({ runId: harness.dernierRunId(), result: repromptResult(MODEL_TEXT) });
    await waitFor(() => {
      expect(boutonFenetre().disabled).toBe(false);
    });
  });

  it("dit quand la fenêtre n'a pas pu s'ouvrir, et garde le texte", async () => {
    const harness = await monterPopover();
    harness.bridge.openAppWindow.mockRejectedValueOnce(new Error("Error invoking remote method"));
    await harness.user.type(champPrompt(), PROMPT);

    await harness.user.click(boutonFenetre());

    await waitFor(() => {
      expect(annonce()).not.toBeNull();
    });
    expect(champPrompt().value).toBe(PROMPT);
  });
});

describe("la fenêtre Reqraft", () => {
  it("reprend ce que le panneau lui a confié, et le copie sous le run reçu", async () => {
    const harness = await monterPopover({
      layout: "window",
      pending: {
        input: PROMPT,
        profileId: "auto",
        level: "minimal",
        result: { runId: "run-9", result: repromptResult(MODEL_TEXT), edited: EDITED_TEXT },
      },
    });

    await waitFor(() => {
      expect(champResultat().value).toBe(EDITED_TEXT);
    });
    expect(champPrompt().value).toBe(PROMPT);
    expect(commande("minimal")).toBeDefined();
    expect(harness.bridge.appWindowPending).toHaveBeenCalledOnce();

    await harness.user.click(commande(EN["popover.copy"]));

    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-9", "copy", EDITED_TEXT);
    });
  });

  it("annonce la place du résultat tant qu'il n'existe pas, sans bouton vers elle-même", async () => {
    await monterPopover({ layout: "window" });

    expect(await screen.findByText(EN["popover.resultPlaceholder"])).toBeDefined();
    expect(screen.queryByRole("button", { name: EN["popover.openWindow"] })).toBeNull();
  });

  it("lance comme le panneau, et le texte reçu remplace l'attente", async () => {
    const harness = await monterPopover({ layout: "window" });
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    expect(screen.queryByText(EN["popover.resultPlaceholder"])).toBeNull();
    expect(harness.bridge.startReprompt).toHaveBeenCalledWith({
      input: PROMPT,
      profileId: "auto",
      level: "standard",
    });
  });

  it("porte sa barre de titre sous macOS, et laisse celle du système ailleurs", async () => {
    await monterPopover({ layout: "window" });
    expect(document.querySelector(".settings-titlebar")).not.toBeNull();
    cleanup();

    await monterPopover({ layout: "window", platform: "win32" });
    expect(document.querySelector(".settings-titlebar")).toBeNull();
  });

  it("n'ouvre rien dans le panneau : seule la fenêtre demande sa reprise", async () => {
    const harness = await monterPopover();
    expect(harness.bridge.appWindowPending).not.toHaveBeenCalled();
    expect(screen.queryByText(EN["popover.resultPlaceholder"])).toBeNull();
  });
});
