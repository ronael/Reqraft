import { describe, expect, it } from "vitest";
import { describeDesktopRunError } from "@/apps/desktop/main/provider-advice.js";
import { createTranslator } from "@/i18n/translate.js";
import { ProviderError } from "@/providers/errors.js";

/**
 * L'onglet des Réglages qu'une erreur de run nomme.
 *
 * La capsule en fait un bouton : il doit ouvrir l'onglet que la phrase
 * affichée nomme, jamais un autre. L'onglet est donc tiré du conseil retenu,
 * et ces tests le vérifient cas par cas.
 */

const t = createTranslator("en");

function httpError(status: number): ProviderError {
  return new ProviderError(`Provider error ${String(status)}: redacted`, 4, undefined, {
    httpStatus: status,
    provider: "openai",
  });
}

describe("describeDesktopRunError", () => {
  it.each([401, 403])("envoie une clé refusée (%i) vers Providers", (status) => {
    const { error, settingsTab } = describeDesktopRunError(httpError(status), "openai", t);
    expect(settingsTab).toBe("providers");
    expect(error.nextAction).toContain("Providers");
  });

  it("envoie un refus du modèle ou de la configuration vers Diagnostic", () => {
    const { error, settingsTab } = describeDesktopRunError(httpError(404), "openai", t);
    expect(settingsTab).toBe("diagnostic");
    expect(error.nextAction).toContain("Diagnostic");
  });

  it.each([402, 429, 503])("ne nomme aucun onglet quand rien ne s'y règle (%i)", (status) => {
    expect(describeDesktopRunError(httpError(status), "openai", t).settingsTab).toBeUndefined();
  });

  it("ne nomme aucun onglet pour une erreur réseau", () => {
    const network = new ProviderError("fetch failed", 4, undefined, {
      provider: "openai",
      errorCode: "provider.request_failed",
    });
    expect(describeDesktopRunError(network, "openai", t).settingsTab).toBeUndefined();
  });
});
