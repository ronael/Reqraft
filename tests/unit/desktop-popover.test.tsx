/** @vitest-environment jsdom */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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
  type PopoverHarness,
} from "./desktop-popover-harness.js";

/**
 * Le popover, exercé pour de vrai.
 *
 * Il est monté dans un DOM, on tape dans ses deux champs, on appuie sur ses
 * touches, et ce que l'on vérifie est ce que le pont IPC reçoit — donc ce que
 * le processus principal copierait. Rien ici ne relit la source : une ligne
 * présente ne prouve pas un comportement.
 *
 * La géométrie réelle — le pied qui tient dans 320 × 260, le contenu qui
 * défile seul, l'annonce au-dessus du pied — est mesurée dans la vraie fenêtre
 * Electron par le scénario `popover-ui` (`tests/e2e/desktop.test.ts`).
 */

const PROMPT = "fais moi un point demain sur le projet";
const MODEL_TEXT = "Fais un point sur l'avancement du projet demain matin.";
const EDITED_TEXT = "Fais un point sur l'avancement du projet demain à 9 h.";
const EDITED_PROMPT = "fais moi un point vendredi sur le budget";

afterEach(() => {
  cleanup();
});

/** Arrive au résultat, puis remplace le texte du champ par celui donné. */
async function editerLeResultat(harness: PopoverHarness, texte: string): Promise<void> {
  await arriveAuResultat(harness, PROMPT, MODEL_TEXT);
  await harness.user.clear(champResultat());
  await harness.user.type(champResultat(), texte);
  expect(champResultat().value).toBe(texte);
}

/** Rend le focus au document : les commandes du popover en dépendent. */
async function sortirDuChamp(harness: PopoverHarness): Promise<void> {
  await harness.user.keyboard("{Escape}");
  expect(document.activeElement).not.toBe(champResultat());
}

describe("le résultat du popover", () => {
  it("arrive dans un champ modifiable, sans cadre ni halo", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    const champ = champResultat();
    expect(champ.readOnly).toBe(false);
    // La même pièce que la capsule, et la typographie de la surface qui
    // l'accueille : c'est le conteneur qui la porte, pas le champ.
    expect(champ.className).toBe("result-editor-input");
    expect(champ.parentElement?.className).toBe("result-editor popover-result");
  });

  it("copie exactement le texte repris", async () => {
    const harness = await monterPopover();
    await editerLeResultat(harness, EDITED_TEXT);

    await harness.user.click(commande(EN["popover.copy"]));

    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-1", "copy", EDITED_TEXT);
    });
    await waitFor(() => {
      expect(annonce()?.textContent).toBe(EN["popover.copied"]);
    });
  });

  it("ne porte aucun texte quand rien n'a été repris", async () => {
    // `undefined` dit « le texte du modèle » : le processus principal copie
    // alors exactement ce qu'il a produit, sans aller-retour de sérialisation.
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.click(commande(EN["popover.copy"]));

    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-1", "copy", undefined);
    });
  });

  it("refuse de copier un résultat vidé, et le dit", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);
    await harness.user.clear(champResultat());

    await harness.user.click(commande(EN["popover.copy"]));

    await waitFor(() => {
      expect(annonce()?.textContent).toBe(EN["popover.resultEmpty"]);
    });
    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
  });

  it("annonce l'échec de la copie plutôt que de faire comme si", async () => {
    const harness = await monterPopover({ accept: { applied: false } });
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.click(commande(EN["popover.copy"]));

    await waitFor(() => {
      expect(annonce()?.textContent).toBe(EN["clipboard.copyFailed"]);
    });
  });
});

describe("le prompt de départ du popover", () => {
  it("est celui que la relance envoie", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.clear(champPrompt());
    await harness.user.type(champPrompt(), EDITED_PROMPT);
    await harness.user.click(commande(EN["capsule.reformulate"]));

    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenLastCalledWith({
        input: EDITED_PROMPT,
        level: "standard",
      });
    });
  });

  it("refuse de partir vide, et le dit", async () => {
    const harness = await monterPopover();

    await harness.user.click(commande(EN["capsule.reformulate"]));

    await waitFor(() => {
      expect(annonce()?.textContent).toBe(EN["capsule.promptEmpty"]);
    });
    expect(harness.bridge.startReprompt).not.toHaveBeenCalled();
  });
});

describe("les raccourcis du popover", () => {
  it("relance sur ⌘⏎ depuis le champ du résultat, une seule fois", async () => {
    const harness = await monterPopover();
    await editerLeResultat(harness, EDITED_TEXT);

    await harness.user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
    });
    expect(harness.bridge.startReprompt).toHaveBeenLastCalledWith({
      input: PROMPT,
      level: "standard",
    });
    // La frappe n'a pas été rendue au champ : une nouvelle ligne dans le
    // résultat au moment où on le relance serait une correction perdue.
    expect(champPrompt().value).toBe(PROMPT);
  });

  it("relance sur ⌘⏎ depuis le champ du prompt, une seule fois", async () => {
    // Le champ portait ce raccourci en propre ; la fenêtre le porte désormais
    // aussi. Deux écouteurs pour une frappe lanceraient deux générations.
    const harness = await monterPopover();
    await harness.user.type(champPrompt(), PROMPT);

    await harness.user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
  });

  it.each(["win32", "linux"] as const)("relance sur Ctrl+Entrée sous %s", async (platform) => {
    const harness = await monterPopover({ platform });
    await harness.user.type(champPrompt(), PROMPT);
    expect(commande(EN["capsule.reformulate"]).querySelector("kbd")?.textContent).toBe("Ctrl+↵");

    await harness.user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
    expect(commande(EN["capsule.interrupt"]).querySelector("kbd")?.textContent).toBe("Ctrl+.");
  });

  it("laisse ⌘C au champ tant que le curseur y est", async () => {
    // Sinon on ne peut plus copier trois mots d'un résultat : la commande du
    // popover prendrait toute la place, y compris pendant l'écriture.
    const harness = await monterPopover();
    await editerLeResultat(harness, EDITED_TEXT);

    const frappes: KeyboardEvent[] = [];
    window.addEventListener("keydown", (event) => {
      frappes.push(event);
    });
    await harness.user.keyboard("{Meta>}c{/Meta}");

    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
    expect(frappes.at(-1)?.defaultPrevented).toBe(false);
  });

  it("copie sur ⌘C une fois sorti du champ", async () => {
    const harness = await monterPopover();
    await editerLeResultat(harness, EDITED_TEXT);
    await sortirDuChamp(harness);

    await harness.user.keyboard("{Meta>}c{/Meta}");

    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-1", "copy", EDITED_TEXT);
    });
  });

  it("laisse ⌘C à une sélection de texte en cours", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);
    await sortirDuChamp(harness);

    const selection = window.getSelection();
    selection?.selectAllChildren(screen.getByText(EN["popover.lastResult"]));
    expect(selection?.isCollapsed).toBe(false);

    await harness.user.keyboard("{Meta>}c{/Meta}");

    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
  });

  it("ne copie rien tant qu'aucun résultat n'existe", async () => {
    const harness = await monterPopover();

    await harness.user.keyboard("{Meta>}c{/Meta}");

    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
  });

  it("rend la main sur esc sans rien jeter", async () => {
    const harness = await monterPopover();
    await editerLeResultat(harness, EDITED_TEXT);

    await harness.user.keyboard("{Escape}");

    expect(champResultat().value).toBe(EDITED_TEXT);
    expect(document.activeElement).not.toBe(champResultat());
  });
});

describe("la génération suivante", () => {
  it("efface la reprise précédente plutôt que de la copier", async () => {
    const harness = await monterPopover();
    await editerLeResultat(harness, EDITED_TEXT);

    await harness.user.click(commande(EN["capsule.reformulate"]));
    await pousserResultat(harness, "Autre reformulation.");

    expect(champResultat().value).toBe("Autre reformulation.");
    await harness.user.click(commande(EN["popover.copy"]));
    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-2", "copy", undefined);
    });
  });

  it("ne laisse pas le résultat précédent sous un écran d'erreur", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.click(commande(EN["capsule.reformulate"]));
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
    });
    harness.push.error({
      runId: harness.dernierRunId(),
      error: { title: "Error", message: "provider unavailable" },
    });

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "× Errorprovider unavailable",
    );
    expect(screen.queryByLabelText(EN["popover.resultLabel"])).toBeNull();
    expect(screen.queryByRole("button", { name: new RegExp(EN["popover.copy"], "i") })).toBeNull();
    expect(screen.queryByRole("button", { name: EN["capsule.redactAndContinue"] })).toBeNull();
  });

  it("propose de masquer un secret refusé, et renvoie la même demande masquée", async () => {
    const harness = await monterPopover();
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(commande(EN["capsule.reformulate"]));
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      harness.push.error({
        runId: harness.dernierRunId(),
        error: {
          title: EN["main.secretDetectedTitle"],
          message: EN["main.secretDetected"],
          nextAction: EN["main.secretDetectedAction"],
        },
        canRedactSecrets: true,
      });
      expect(screen.getByRole("alert").textContent).toContain(EN["main.secretDetectedAction"]);
    });

    await harness.user.click(commande(EN["capsule.redactAndContinue"]));

    expect(harness.bridge.startReprompt).toHaveBeenLastCalledWith({
      input: PROMPT,
      level: "standard",
      redactSecrets: true,
    });
    await pousserResultat(harness, MODEL_TEXT);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignore un résultat qui appartient à un run abandonné", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    harness.push.done({ runId: "run-oublie", result: repromptResult("texte d'un autre run") });

    expect(champResultat().value).toBe(MODEL_TEXT);
  });
});

/**
 * Interrompre une génération, dans le panneau comme dans la fenêtre.
 *
 * Rien ne le permettait : le bouton restait « reformuler », inerte, et fermer
 * la fenêtre pendant la réponse effaçait le texte déjà reçu, donc déjà payé.
 */
describe.each(["panel", "window"] as const)("une génération interrompue (%s)", (layout) => {
  const RECU = "Fais un point sur l'avancement";

  /** Ce que le processus principal répond à une interruption, ou à une fermeture. */
  function interrompu(harness: PopoverHarness): void {
    act(() => {
      harness.push.cancelled(harness.dernierRunId());
    });
  }

  it("propose « interrompre » à la place de « reformuler », avec la touche de la capsule", async () => {
    const harness = await monterPopover({ layout });
    await commenceARecevoir(harness, PROMPT, RECU);

    const bouton = commande(EN["capsule.interrupt"]);
    expect(bouton.querySelector("kbd")?.textContent).toBe("⌘.");
    expect(screen.queryByRole("button", { name: /reformulate/i })).toBeNull();

    await harness.user.click(bouton);

    expect(harness.bridge.cancelReprompt).toHaveBeenCalledWith("run-1");
  });

  it("garde le texte reçu, le dit incomplet, et le laisse copier", async () => {
    const harness = await monterPopover({ layout });
    await commenceARecevoir(harness, PROMPT, RECU);
    await harness.user.click(commande(EN["capsule.interrupt"]));
    interrompu(harness);

    expect(champResultat().value).toBe(RECU);
    expect(screen.getByText(EN["capsule.partialResult"])).toBeDefined();
    expect(commande(EN["capsule.reformulate"])).toBeDefined();

    await harness.user.click(commande(EN["popover.copy"]));
    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-1", "copy", undefined);
    });

    await harness.user.type(champResultat(), " du projet.");
    await harness.user.click(commande(EN["popover.copy"]));
    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenLastCalledWith(
        "run-1",
        "copy",
        `${RECU} du projet.`,
      );
    });
  });

  it("garde le texte repris depuis le début par le processus principal", async () => {
    const harness = await monterPopover({ layout });
    await commenceARecevoir(harness, PROMPT, "npm test");
    act(() => {
      const runId = harness.dernierRunId();
      harness.push.delta({ runId, chunk: "```\nnpm test\n```\nTrouve", replaces: true });
      harness.push.delta({ runId, chunk: " pourquoi." });
    });
    interrompu(harness);

    expect(champResultat().value).toBe("```\nnpm test\n```\nTrouve pourquoi.");
  });

  it("repart de rien à la génération suivante", async () => {
    const harness = await monterPopover({ layout });
    await commenceARecevoir(harness, PROMPT, RECU);
    interrompu(harness);

    await harness.user.click(commande(EN["capsule.reformulate"]));
    expect(screen.queryByText(EN["capsule.partialResult"])).toBeNull();
    await pousserResultat(harness, MODEL_TEXT);

    expect(champResultat().value).toBe(MODEL_TEXT);
    expect(screen.queryByText(EN["capsule.partialResult"])).toBeNull();
  });

  it("interrompue avant le premier mot, ne laisse que le texte de départ", async () => {
    const harness = await monterPopover({ layout });
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(commande(EN["capsule.reformulate"]));
    await harness.user.click(commande(EN["capsule.interrupt"]));
    interrompu(harness);

    expect(champPrompt().value).toBe(PROMPT);
    expect(commande(EN["capsule.reformulate"])).toBeDefined();
    expect(screen.queryByLabelText(EN["popover.resultLabel"])).toBeNull();
    expect(screen.queryByText(EN["capsule.partialResult"])).toBeNull();
  });

  it("s'arrête même quand le processus principal n'a pas encore dit laquelle", async () => {
    const harness = await monterPopover({ layout });
    const main: { repondre?: () => void } = {};
    harness.bridge.startReprompt.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          main.repondre = () => {
            resolve({ runId: "run-tardif", requestedProfile: "writing" });
          };
        }),
    );
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(commande(EN["capsule.reformulate"]));
    await harness.user.click(commande(EN["capsule.interrupt"]));
    expect(harness.bridge.cancelReprompt).not.toHaveBeenCalled();

    main.repondre?.();

    await waitFor(() => {
      expect(harness.bridge.cancelReprompt).toHaveBeenCalledWith("run-tardif");
    });
  });

  it("n'est pas arrêtée par le second clic d'un double-clic sur « reformuler »", async () => {
    const harness = await monterPopover({ layout });
    await harness.user.type(champPrompt(), PROMPT);

    await harness.user.dblClick(commande(EN["capsule.reformulate"]));

    expect(harness.bridge.startReprompt).toHaveBeenCalledOnce();
    await pousserResultat(harness, MODEL_TEXT);
    expect(harness.bridge.cancelReprompt).not.toHaveBeenCalled();
  });

  it("dit quand l'arrêt n'a pas pu être demandé", async () => {
    const harness = await monterPopover({ layout });
    harness.bridge.cancelReprompt.mockRejectedValueOnce(
      new Error("Error invoking remote method 'reprompt:cancel': Error: no answer"),
    );
    await commenceARecevoir(harness, PROMPT, RECU);

    await harness.user.click(commande(EN["capsule.interrupt"]));

    await waitFor(() => {
      expect(annonce()?.textContent).toBe(EN["settings.remedy.actionFailed"]);
    });
  });
});

describe("des Réglages qui ne s'ouvrent pas", () => {
  it.each([
    { depuis: "le pied", ouvrir: [EN["popover.settings"]] },
    { depuis: "la liste des profils", ouvrir: ["^auto$", EN["picker.manage"]] },
  ])("le disent, depuis $depuis, au lieu d'un bouton sans effet", async ({ ouvrir }) => {
    const harness = await monterPopover({
      profiles: [{ id: "auto", name: "auto", description: "détection", origin: "auto" }],
    });
    harness.bridge.openSettings.mockRejectedValueOnce(
      new Error("Error invoking remote method 'window:open-settings': Error: no answer"),
    );

    for (const libelle of ouvrir) await harness.user.click(commande(libelle));

    await waitFor(() => {
      expect(annonce()?.textContent).toBe(EN["settings.remedy.actionFailed"]);
    });
  });
});

describe("la touche qui interrompt", () => {
  it.each([
    ["darwin", "{Meta>}.{/Meta}"],
    ["win32", "{Control>}.{/Control}"],
    ["linux", "{Control>}.{/Control}"],
  ] as const)(
    "sous %s, depuis le champ comme depuis la liste des profils",
    async (platform, touche) => {
      const harness = await monterPopover({ platform });
      // Sans génération, la touche ne demande rien.
      await harness.user.type(champPrompt(), PROMPT);
      await harness.user.keyboard("{Escape}");
      await harness.user.keyboard(touche);
      expect(harness.bridge.cancelReprompt).not.toHaveBeenCalled();

      await harness.user.click(commande(EN["capsule.reformulate"]));
      await waitFor(() => {
        expect(harness.bridge.startReprompt).toHaveBeenCalledOnce();
      });
      await harness.user.click(champPrompt());
      await harness.user.keyboard(touche);
      await waitFor(() => {
        expect(harness.bridge.cancelReprompt).toHaveBeenCalledTimes(1);
      });
      expect(champPrompt().value).toBe(PROMPT);

      await harness.user.click(screen.getByTitle(EN["capsule.changeProfile"]));
      await harness.user.keyboard(touche);
      await waitFor(() => {
        expect(harness.bridge.cancelReprompt).toHaveBeenCalledTimes(2);
      });
    },
  );
});

describe("le profil et le niveau", () => {
  it("changent la demande suivante sans toucher au résultat affiché", async () => {
    const harness = await monterPopover();
    await editerLeResultat(harness, EDITED_TEXT);

    await harness.user.click(commande("standard"));
    // La reprise survit au changement : relancer est un geste explicite.
    expect(champResultat().value).toBe(EDITED_TEXT);

    await harness.user.click(commande(EN["capsule.reformulate"]));
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenLastCalledWith({
        input: PROMPT,
        level: "complete",
      });
    });
  });

  it("relance avec le profil choisi dans la feuille", async () => {
    const harness = await monterPopover({
      profiles: [
        { id: "auto", name: "auto", description: "", origin: "auto" },
        { id: "clean", name: "clean", description: "", origin: "builtin" },
      ],
    });
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);

    await harness.user.click(commande("auto"));
    await harness.user.click(await screen.findByRole("button", { name: /clean/ }));
    await harness.user.click(commande(EN["capsule.reformulate"]));

    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenLastCalledWith({
        input: PROMPT,
        profileId: "clean",
        level: "standard",
      });
    });
  });
});

describe("la mise en page du popover", () => {
  it("fait défiler le résultat seul et garde copier dans le pied fixe", async () => {
    const harness = await monterPopover();
    const long = Array.from({ length: 30 }, (_, index) => `Line ${String(index + 1)}`).join("\n");
    await arriveAuResultat(harness, PROMPT, long);

    const copy = commande(EN["popover.copy"]);
    expect(copy.closest(".popover-footer")).not.toBeNull();
    expect(copy.closest(".popover-content")).toBeNull();
    expect(champResultat().closest(".popover-content")).not.toBeNull();
    // Le champ du prompt reste hors de la zone qui défile : le layout du lot
    // précédent ne bouge pas.
    expect(champPrompt().closest(".popover-content")).toBeNull();
  });

  it("pose l'annonce hors du contenu et hors du pied", async () => {
    const harness = await monterPopover();
    await arriveAuResultat(harness, PROMPT, MODEL_TEXT);
    await harness.user.clear(champResultat());
    await harness.user.click(commande(EN["popover.copy"]));

    const toast = await screen.findByRole("alert");
    // Recouverte par le pied, une annonce ne sert à rien ; poussée dans le
    // contenu, elle défilerait avec le résultat.
    expect(toast.closest(".popover-content")).toBeNull();
    expect(toast.closest(".popover-footer")).toBeNull();
    expect(toast.closest(".toast-layer")).not.toBeNull();
  });
});

describe("l'erreur du popover", () => {
  it("montre son titre, le message, puis la prochaine action, dans la zone qui défile", async () => {
    const harness = await monterPopover();
    await harness.user.type(champPrompt(), PROMPT);
    await harness.user.click(commande(EN["capsule.reformulate"]));
    const error = {
      title: "API key rejected",
      message: "The openai API key was rejected.",
      nextAction: EN["main.keyRejectedAction"],
    };

    // Retentée comme un résultat : le renderer n'apprend son `runId` qu'à la
    // réponse de `reprompt:start`, et ignore ce qui arrive avant.
    await waitFor(() => {
      harness.push.error({ runId: harness.dernierRunId(), error });
      expect([...screen.getByRole("alert").children].map((line) => line.textContent)).toEqual([
        `× ${error.title}`,
        error.message,
        error.nextAction,
      ]);
    });
    // Sous le message, l'action défile avec le contenu : le pied ne bouge pas.
    expect(screen.getByRole("alert").closest(".popover-content")).not.toBeNull();
  });
});
