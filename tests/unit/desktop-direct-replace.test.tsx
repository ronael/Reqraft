/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  autoApplyDecision,
  isUserIntervention,
} from "@/apps/desktop/renderer/capsule/auto-apply.js";
import {
  arriveAuResultat,
  champResultat,
  EN,
  monterCapsule,
  repromptResult,
  uiError,
} from "./desktop-capsule-harness.js";

/**
 * Le raccourci de remplacement direct.
 *
 * Exercé dans la vraie capsule : ce qui compte est ce que le pont IPC reçoit,
 * c'est-à-dire ce que le processus principal collerait dans l'application
 * source — sans que personne n'ait appuyé sur ⏎.
 */

const MODEL_TEXT = "Fais un point sur l'avancement du projet demain matin.";
const DIRECT_REPLACE = { id: 1, mode: "capture", autoApply: true } as const;

afterEach(() => {
  cleanup();
});

describe("la capsule ouverte par le remplacement direct", () => {
  it("remplace dès que le résultat est prêt, sans ⏎", async () => {
    const harness = monterCapsule({ pending: DIRECT_REPLACE });

    await arriveAuResultat(harness, MODEL_TEXT);

    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith(
        harness.dernierRunId(),
        "replace",
        undefined,
      );
    });
  });

  it("ne remplace pas un résultat à relire, et dit pourquoi", async () => {
    const harness = monterCapsule({ pending: DIRECT_REPLACE });
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
    const result = repromptResult(MODEL_TEXT);
    result.quality = {
      status: "review",
      signals: [
        {
          code: "missing_technical_terms",
          severity: "warning",
          params: { terms: ["parseResult"] },
        },
      ],
    };

    await waitFor(() => {
      harness.push.done({ runId: harness.dernierRunId(), result });
      expect(champResultat().value).toBe(MODEL_TEXT);
    });

    expect(await screen.findByText(EN["capsule.autoApplyReview"])).toBeDefined();
    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
  });

  it("une frappe pendant la génération rend la décision à ⏎", async () => {
    const harness = monterCapsule({ pending: DIRECT_REPLACE });
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });

    fireEvent.keyDown(window, { key: "x" });
    await arriveAuResultat(harness, MODEL_TEXT);

    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
  });

  it("ne colle pas là où l'on a cliqué entre-temps, et le dit", async () => {
    // Un clic dans le document déplace le curseur : le résultat arrivait dans
    // un autre paragraphe, ou dans l'application passée devant.
    const harness = monterCapsule({ pending: DIRECT_REPLACE });
    // Les libellés arrivent par le pont, après la capture de la première ouverture.
    await screen.findByText(EN["capsule.selectionFrom"].replace("{app}", "Notes"));

    fireEvent.blur(window);
    expect(await screen.findByText(EN["capsule.autoApplyLeft"])).toBeDefined();
    await arriveAuResultat(harness, MODEL_TEXT);

    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
  });

  it("n'annonce aucun remplacement manqué quand rien n'était sélectionné", async () => {
    // « ⏎ remplace la sélection actuelle » s'affichait devant un champ vide.
    const harness = monterCapsule({
      pending: DIRECT_REPLACE,
      capture: { empty: true, sourceApp: "Notes", reason: "no selection" },
    });
    await screen.findByPlaceholderText(EN["capsule.placeholder"]);

    fireEvent.blur(window);
    await screen.findByPlaceholderText(EN["capsule.placeholder"]);

    expect(screen.queryByText(EN["capsule.autoApplyLeft"])).toBeNull();
    expect(harness.bridge.startReprompt).not.toHaveBeenCalled();
  });

  it("n'annonce rien non plus après un échec du fournisseur", async () => {
    const harness = monterCapsule({ pending: DIRECT_REPLACE });
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      harness.push.error({ runId: harness.dernierRunId(), error: uiError("Le service a refusé.") });
      expect(screen.getByText("Le service a refusé.")).toBeDefined();
    });

    fireEvent.blur(window);
    await screen.findByText("Le service a refusé.");

    expect(screen.queryByText(EN["capsule.autoApplyLeft"])).toBeNull();
  });

  it("une capsule ordinaire qui perd le clavier n'annonce rien", async () => {
    const harness = monterCapsule();
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });

    fireEvent.blur(window);
    await arriveAuResultat(harness, MODEL_TEXT);

    expect(screen.queryByText(EN["capsule.autoApplyLeft"])).toBeNull();
  });

  it("une capsule ordinaire attend toujours ⏎", async () => {
    const harness = monterCapsule();

    await arriveAuResultat(harness, MODEL_TEXT);

    expect(harness.bridge.acceptResult).not.toHaveBeenCalled();
  });
});

describe("la règle de décision", () => {
  const good = repromptResult(MODEL_TEXT);

  it("n'applique qu'un résultat complet, jugé bon, dans une session armée", () => {
    expect(autoApplyDecision({ armed: true, result: good })).toBe("apply");
    expect(autoApplyDecision({ armed: true, result: null })).toBe("wait");
    expect(autoApplyDecision({ armed: false, result: good })).toBe("wait");
  });

  it.each(["review", "risky"] as const)("laisse un résultat %s à relire", (status) => {
    const result = { ...good, quality: { status, signals: [] } };
    expect(autoApplyDecision({ armed: true, result })).toBe("review");
  });

  it("ignore les touches du raccourci encore enfoncées", () => {
    expect(isUserIntervention({ key: "R", repeat: true })).toBe(false);
    for (const key of ["Meta", "Control", "Shift", "Alt"]) {
      expect(isUserIntervention({ key, repeat: false })).toBe(false);
    }
  });

  it("prend toute autre frappe pour une reprise en main", () => {
    for (const key of ["Tab", "Escape", "Enter", "x"]) {
      expect(isUserIntervention({ key, repeat: false })).toBe(true);
    }
  });
});
