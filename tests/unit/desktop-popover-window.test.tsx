/** @vitest-environment jsdom */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ProfileCatalogEntry } from "@/apps/desktop/shared/ipc-contract.js";
import {
  annonce,
  arriveAuResultat,
  champPrompt,
  champResultat,
  commande,
  commenceARecevoir,
  EN,
  monterPopover,
  pousserResultat,
  repromptResult,
} from "./desktop-popover-harness.js";

/**
 * Du panneau à la fenêtre Requigami, côté interface.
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
      level: "standard",
    });
  });

  it("garde son texte quand la fenêtre a déjà le sien, et le dit", async () => {
    const harness = await monterPopover({ openWindow: { moved: false } });
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.click(boutonFenetre());

    await waitFor(() => {
      expect(annonce()?.textContent).toBe(EN["popover.windowBusy"]);
    });
    expect(harness.bridge.openAppWindow).toHaveBeenCalledOnce();
    expect(champPrompt().value).toBe(PROMPT);
    expect(champResultat().value).toBe(MODEL_TEXT);
  });

  it("garde ce qu'on y a écrit pendant que la fenêtre se chargeait", async () => {
    const harness = await monterPopover();
    const fenetre: { repondre?: (response: { moved: boolean }) => void } = {};
    harness.bridge.openAppWindow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          fenetre.repondre = resolve;
        }),
    );
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(boutonFenetre());
    await harness.user.type(champPrompt(), " et la suite");

    await act(async () => {
      fenetre.repondre?.({ moved: true });
      await Promise.resolve();
    });

    expect(champPrompt().value).toBe(`${PROMPT} et la suite`);
  });

  it("vide, montre simplement la fenêtre qui a déjà un texte", async () => {
    const harness = await monterPopover({ openWindow: { moved: false } });

    await harness.user.click(boutonFenetre());

    await waitFor(() => {
      expect(harness.bridge.openAppWindow).toHaveBeenCalledTimes(2);
    });
    expect(harness.bridge.openAppWindow).toHaveBeenLastCalledWith();
    expect(annonce()).toBeNull();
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

describe("la fenêtre Requigami", () => {
  it("reprend ce que le panneau lui a confié, et le copie sous le run reçu", async () => {
    const harness = await monterPopover({
      layout: "window",
      pending: {
        input: PROMPT,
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

  const OFFRE = {
    input: PROMPT,
    level: "minimal",
    result: { runId: "run-9", result: repromptResult(MODEL_TEXT), edited: EDITED_TEXT },
  } as const;

  it("vide, prend le texte et le résultat que le panneau lui propose", async () => {
    const harness = await monterPopover({ layout: "window", offer: OFFRE });

    harness.push.offered();

    await waitFor(() => {
      expect(champResultat().value).toBe(EDITED_TEXT);
    });
    expect(harness.bridge.answerAppWindowOffer).toHaveBeenCalledWith(true);
    expect(champPrompt().value).toBe(PROMPT);
    expect(commande("minimal")).toBeDefined();

    await harness.user.click(commande(EN["popover.copy"]));
    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-9", "copy", EDITED_TEXT);
    });
  });

  it("reprend du panneau un texte interrompu, toujours incomplet et copiable", async () => {
    const harness = await monterPopover({
      layout: "window",
      pending: {
        input: PROMPT,
        level: "standard",
        result: { runId: "run-9", partial: "Fais un point sur" },
      },
    });

    await waitFor(() => {
      expect(champResultat().value).toBe("Fais un point sur");
    });
    expect(screen.getByText(EN["capsule.partialResult"])).toBeDefined();

    await harness.user.click(commande(EN["popover.copy"]));
    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-9", "copy", undefined);
    });
  });

  it("refuse quand elle a un texte, et n'y touche pas", async () => {
    const harness = await monterPopover({ layout: "window", offer: OFFRE });
    await harness.user.type(champPrompt(), "mon texte à moi");

    harness.push.offered();

    await waitFor(() => {
      expect(harness.bridge.answerAppWindowOffer).toHaveBeenCalledWith(false);
    });
    expect(champPrompt().value).toBe("mon texte à moi");
  });

  it("refuse tant qu'elle a un résultat ou une génération en cours, même prompt vidé", async () => {
    const harness = await monterPopover({ layout: "window", offer: OFFRE });
    await harness.user.type(champPrompt(), "mon texte à moi");
    await harness.user.click(commande(EN["capsule.reformulate"]));
    await harness.user.clear(champPrompt());

    harness.push.offered();
    await waitFor(() => {
      expect(harness.bridge.answerAppWindowOffer).toHaveBeenLastCalledWith(false);
    });

    await pousserResultat(harness, MODEL_TEXT);
    harness.push.offered();
    await waitFor(() => {
      expect(harness.bridge.answerAppWindowOffer).toHaveBeenCalledTimes(2);
    });
    expect(harness.bridge.answerAppWindowOffer).toHaveBeenLastCalledWith(false);
    expect(champResultat().value).toBe(MODEL_TEXT);

    // Les deux champs vidés, elle est vide, et le dit.
    await harness.user.clear(champResultat());
    harness.push.offered();
    await waitFor(() => {
      expect(champPrompt().value).toBe(PROMPT);
    });
    expect(champResultat().value).toBe(EDITED_TEXT);
  });

  it("refuse aussi quand il ne lui reste qu'un texte interrompu", async () => {
    const harness = await monterPopover({ layout: "window", offer: OFFRE });
    await commenceARecevoir(harness, "mon texte à moi", "Le début de la réponse");
    act(() => {
      harness.push.cancelled(harness.dernierRunId());
    });
    await harness.user.clear(champPrompt());

    harness.push.offered();

    await waitFor(() => {
      expect(harness.bridge.answerAppWindowOffer).toHaveBeenLastCalledWith(false);
    });
    expect(champResultat().value).toBe("Le début de la réponse");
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

describe.each(["panel", "window"] as const)("le profil par défaut, dans %s", (layout) => {
  const PROFILS: ProfileCatalogEntry[] = [
    { id: "auto", name: "Auto", description: "", origin: "auto" },
    { id: "writing", name: "Writing", description: "", origin: "builtin" },
    { id: "support-client", name: "Support client", description: "", origin: "local" },
  ];

  function puce(): HTMLElement {
    return screen.getByTitle(EN["capsule.changeProfile"]);
  }

  /** Le profil que la liste donne pour celui en vigueur. */
  function actif(): string | undefined {
    return document.querySelector('[aria-current="true"] .profile-option-name')?.textContent;
  }

  async function reformuler(harness: Awaited<ReturnType<typeof monterPopover>>): Promise<void> {
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(commande(EN["capsule.reformulate"]));
  }

  it("est nommé, et la demande laisse le processus principal l'appliquer", async () => {
    const harness = await monterPopover({
      layout,
      profiles: PROFILS,
      defaultProfile: "support-client",
    });
    await waitFor(() => {
      expect(puce().textContent).toBe("Support client");
    });

    await harness.user.click(puce());
    expect(actif()).toBe("Support client");
    await harness.user.keyboard("{Escape}");
    await reformuler(harness);

    expect(harness.bridge.startReprompt.mock.calls).toEqual([
      [{ input: PROMPT, level: "standard" }],
    ]);
  });

  it("cède à un profil choisi, « Auto » compris", async () => {
    const harness = await monterPopover({ layout, profiles: PROFILS, defaultProfile: "writing" });
    await harness.user.click(puce());
    await harness.user.click(await screen.findByText("Auto"));

    expect(puce().textContent).toBe("Auto");
    await reformuler(harness);

    expect(harness.bridge.startReprompt).toHaveBeenCalledWith({
      input: PROMPT,
      profileId: "auto",
      level: "standard",
    });
  });

  it("suit celui que l'on choisit dans les réglages", async () => {
    const harness = await monterPopover({ layout, profiles: PROFILS });
    await waitFor(() => {
      expect(puce().textContent).toBe("Auto");
    });

    act(() => {
      harness.push.profiles(PROFILS, "writing");
    });

    expect(puce().textContent).toBe("Writing");
  });
});

describe("« Ouvrir dans une fenêtre » et le profil", () => {
  const PROFILS: ProfileCatalogEntry[] = ["auto", "writing", "email"].map((id) => ({
    id,
    name: id,
    description: "",
    origin: "builtin",
  }));

  it("n'emporte que le profil choisi", async () => {
    const harness = await monterPopover({ profiles: PROFILS, defaultProfile: "writing" });
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(boutonFenetre());
    await waitFor(() => {
      expect(champPrompt().value).toBe("");
    });

    await harness.user.click(screen.getByTitle(EN["capsule.changeProfile"]));
    await harness.user.click(await screen.findByText("email"));
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(boutonFenetre());

    expect(harness.bridge.openAppWindow.mock.calls).toEqual([
      [{ input: PROMPT, level: "standard" }],
      [{ input: PROMPT, profileId: "email", level: "standard" }],
    ]);
  });

  it.each([
    ["celui choisi dans le panneau", { profileId: "email" }, "email"],
    ["sans choix, celui par défaut", {}, "writing"],
  ])("la fenêtre reprend %s", async (_cas, choix, attendu) => {
    await monterPopover({
      layout: "window",
      profiles: PROFILS,
      defaultProfile: "writing",
      pending: { input: PROMPT, level: "standard", ...choix },
    });

    await waitFor(() => {
      expect(champPrompt().value).toBe(PROMPT);
    });
    expect(screen.getByTitle(EN["capsule.changeProfile"]).textContent).toBe(attendu);
  });
});

describe("les profils, changés dans les réglages pendant que la surface est là", () => {
  const PROFILS: ProfileCatalogEntry[] = ["auto", "writing", "email"].map((id) => ({
    id,
    name: id,
    description: "",
    origin: "builtin",
  }));

  it.each(["panel", "window"] as const)(
    "%s : propose un nouveau profil aussitôt",
    async (layout) => {
      const harness = await monterPopover({ layout, profiles: PROFILS });
      act(() => {
        harness.push.profiles([
          ...PROFILS,
          { id: "support", name: "support", description: "", origin: "local" },
        ]);
      });

      await harness.user.click(screen.getByTitle(EN["capsule.changeProfile"]));

      expect(await screen.findByText("support")).toBeDefined();
    },
  );

  it.each(["panel", "window"] as const)(
    "%s : revient au profil par défaut quand le sien a disparu",
    async (layout) => {
      const harness = await monterPopover({
        layout,
        profiles: PROFILS,
        defaultProfile: "writing",
      });
      await harness.user.click(screen.getByTitle(EN["capsule.changeProfile"]));
      await harness.user.click(await screen.findByText("email"));
      expect(screen.getByTitle(EN["capsule.changeProfile"]).textContent).toBe("email");

      act(() => {
        harness.push.profiles(PROFILS.filter(({ id }) => id !== "email"));
      });

      expect(screen.getByTitle(EN["capsule.changeProfile"]).textContent).toBe("writing");
      await harness.user.type(champPrompt(), PROMPT);
      await harness.user.click(commande(EN["capsule.reformulate"]));
      expect(harness.bridge.startReprompt).toHaveBeenCalledWith({
        input: PROMPT,
        level: "standard",
      });
    },
  );
});
