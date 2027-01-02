/** @vitest-environment jsdom */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toastDurationMs } from "@/apps/desktop/renderer/shared/Toast.js";
import {
  arriveAuResultat,
  champResultat,
  commande,
  DEFAULT_CAPTURE_TEXT,
  EN,
  monterCapsule,
  uiError,
  type CapsuleHarness,
} from "./desktop-capsule-harness.js";

/**
 * Ce que la capsule laisse faire quand un run ne va pas jusqu'au bout.
 *
 * Trois impasses : une erreur n'offrait que esc, un run interrompu effaçait
 * le texte déjà reçu, et esc dans la liste des profils fermait la capsule
 * entière. Chaque test passe par le pont, comme le produit.
 */

afterEach(cleanup);

const PROFILES = [
  { id: "writing", name: "writing", description: "prose", origin: "builtin" as const },
  { id: "code", name: "code", description: "technique", origin: "builtin" as const },
];

/** Laisse partir la capture, puis fait échouer son run. */
async function echouer(harness: CapsuleHarness, payload: { settingsTab?: "providers" }) {
  await waitFor(() => {
    expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
  });
  await waitFor(() => {
    harness.push.error({
      runId: harness.dernierRunId(),
      error: uiError("The provider refused the key."),
      ...payload,
    });
    expect(screen.getByRole("alert").textContent).toContain("The provider refused the key.");
  });
}

describe("une erreur laisse une issue", () => {
  it("relance la même demande depuis le bouton", async () => {
    const harness = monterCapsule();
    await echouer(harness, {});

    await harness.user.click(commande(EN["capsule.retry"]));

    expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
    expect(harness.bridge.startReprompt).toHaveBeenLastCalledWith({
      input: DEFAULT_CAPTURE_TEXT,
      level: "standard",
    });
  });

  it("relance aussi au clavier", async () => {
    const harness = monterCapsule();
    await echouer(harness, {});

    await harness.user.keyboard("{Meta>}r{/Meta}");

    expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
  });

  it("ouvre les Réglages sur l'onglet que l'erreur nomme, puis se retire", async () => {
    const harness = monterCapsule();
    await echouer(harness, { settingsTab: "providers" });

    await harness.user.click(commande(EN["capsule.openSettings"]));

    expect(harness.bridge.openSettings).toHaveBeenCalledWith("providers");
    await waitFor(() => {
      expect(harness.closed).toHaveBeenCalled();
    });
  });

  it("ouvre les mêmes Réglages avec ⏎, l'action principale", async () => {
    const harness = monterCapsule();
    await echouer(harness, { settingsTab: "providers" });

    await harness.user.keyboard("{Enter}");

    expect(harness.bridge.openSettings).toHaveBeenCalledWith("providers");
  });

  it("ne propose pas de Réglages quand rien ne s'y règle", async () => {
    const harness = monterCapsule();
    await echouer(harness, {});

    expect(screen.queryByRole("button", { name: EN["capsule.openSettings"] })).toBeNull();
  });
});

describe("un run interrompu garde ce qu'il avait reçu", () => {
  it("affiche le texte partiel, le dit, et le laisse copier", async () => {
    const harness = monterCapsule();
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
    // Un fragment s'ajoute au précédent : il ne part qu'une fois, quand la
    // capsule connaît son run (le pied annonce alors la réception).
    expect(await screen.findByText(EN["capsule.receiving"])).toBeDefined();
    harness.push.delta({ runId: harness.dernierRunId(), chunk: "Fais un point demain" });
    expect(await screen.findByText(/Fais un point demain/)).toBeDefined();

    harness.push.cancelled(harness.dernierRunId());

    await waitFor(() => {
      expect(champResultat().value).toBe("Fais un point demain");
    });
    expect(screen.getByText(EN["capsule.partialResult"])).toBeDefined();
    expect(harness.closed).not.toHaveBeenCalled();

    await harness.user.click(commande(EN["capsule.copy"]));
    await waitFor(() => {
      expect(harness.bridge.acceptResult).toHaveBeenCalledWith("run-1", "copy", undefined);
    });
  });

  it("se ferme quand rien n'était encore arrivé", async () => {
    const harness = monterCapsule();
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      harness.push.cancelled(harness.dernierRunId());
      expect(harness.closed).toHaveBeenCalled();
    });
  });
});

describe("une demande que le processus principal refuse", () => {
  const REFUS = new Error("Error invoking remote method: Error: no answer");

  function annonce(): string | null | undefined {
    return document.querySelector(".toast-text")?.textContent;
  }

  it("se dit quand on interrompt : la génération continue", async () => {
    const harness = monterCapsule();
    harness.bridge.cancelReprompt.mockRejectedValue(REFUS);
    expect(await screen.findByText(EN["capsule.receiving"])).toBeDefined();

    await harness.user.click(commande(EN["capsule.interrupt"]));

    await waitFor(() => {
      expect(annonce()).toBe(EN["settings.remedy.actionFailed"]);
    });
  });

  it("se dit quand « Gérer les profils » n'ouvre rien", async () => {
    const harness = monterCapsule({ profiles: PROFILES });
    harness.bridge.openSettings.mockRejectedValue(REFUS);
    await arriveAuResultat(harness, "Fais un point demain sur le projet.");
    await harness.user.click(commande("^writing$"));

    await harness.user.click(await screen.findByText(EN["picker.manage"]));

    await waitFor(() => {
      expect(annonce()).toBe(EN["settings.remedy.actionFailed"]);
    });
  });

  it("reste sans suite quand la capsule est déjà passée à autre chose", async () => {
    // Rien à dire : la génération abandonnée n'a plus d'écran. Une vraie
    // fonction, pas un espion : il rattraperait le refus à la place de la capsule.
    const harness = monterCapsule();
    const arrets: string[] = [];
    window.requigami.cancelReprompt = (runId) => {
      arrets.push(runId);
      return Promise.reject(REFUS);
    };
    expect(await screen.findByText(EN["capsule.receiving"])).toBeDefined();

    harness.push.opened({ id: 2, mode: "input" });

    await waitFor(() => {
      expect(arrets).toEqual(["run-1"]);
    });
    expect(annonce()).toBeUndefined();
  });
});

describe("esc dans la liste des profils", () => {
  it("referme la liste, pas la capsule, et le résultat reste", async () => {
    const harness = monterCapsule({ profiles: PROFILES });
    await arriveAuResultat(harness, "Fais un point demain sur le projet.");

    await harness.user.click(commande("^writing$"));
    expect(await screen.findByRole("dialog", { name: EN["picker.dialogLabel"] })).toBeDefined();

    await harness.user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: EN["picker.dialogLabel"] })).toBeNull();
    });
    expect(harness.closed).not.toHaveBeenCalled();
    expect(champResultat().value).toBe("Fais un point demain sur le projet.");
  });
});

describe("une capsule rouverte n'appartient plus au résultat précédent", () => {
  const FIRST = "Premier résultat.";
  const NEXT_CAPTURE = { id: 2, mode: "capture" } as const;

  it("reste ouverte quand le collage précédent se termine", async () => {
    // La fenêtre est la même d'une ouverture à l'autre : la fin du premier
    // remplacement fermait la capsule suivante, et les touches partaient dans
    // l'application derrière.
    const harness = monterCapsule();
    let finish = (): void => undefined;
    harness.bridge.acceptResult.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ applied: true });
          };
        }),
    );
    await arriveAuResultat(harness, FIRST);
    await harness.user.keyboard("{Enter}");

    harness.push.opened(NEXT_CAPTURE);
    await waitFor(() => {
      expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
    });
    finish();
    await act(async () => {
      await Promise.resolve();
    });

    expect(harness.closed).not.toHaveBeenCalled();
  });

  it("reste ouverte après l'annonce d'une copie faite à la place du collage", async () => {
    const harness = monterCapsule();
    harness.bridge.acceptResult.mockImplementation((_runId, mode) =>
      Promise.resolve(mode === "copy" ? { applied: true } : { applied: false, reason: "why" }),
    );
    await arriveAuResultat(harness, FIRST);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      await harness.user.keyboard("{Enter}");
      const announced = await screen.findByText(/result copied/);

      harness.push.opened(NEXT_CAPTURE);
      await waitFor(() => {
        expect(harness.bridge.startReprompt).toHaveBeenCalledTimes(2);
      });
      act(() => {
        vi.advanceTimersByTime(toastDurationMs(announced.textContent) + 1000);
      });

      expect(harness.closed).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
