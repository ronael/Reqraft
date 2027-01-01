import { describe, expect, it } from "vitest";
import { describeDesktopRunError } from "@/apps/desktop/main/provider-advice.js";
import { RequigamiError } from "@/core/errors.js";
import { DESKTOP_MESSAGES } from "@/i18n/desktop/index.js";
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
  it("envoie une clé refusée vers Providers", () => {
    const { error, settingsTab } = describeDesktopRunError(httpError(401), "openai", t);
    expect(settingsTab).toBe("providers");
    expect(error.nextAction).toContain("Providers");
  });

  it.each(["openai", "openai-compatible"])(
    "envoie ce qui manque à %s vers Providers",
    (provider) => {
      const missing = new RequigamiError("provider.missing_configuration", 3, {
        params: { provider, missing: "" },
      });
      const { error, settingsTab } = describeDesktopRunError(missing, provider, t);
      expect(settingsTab).toBe("providers");
      expect(error.nextAction).toContain("Providers");
    },
  );

  it("envoie une adresse invalide vers Providers", () => {
    const invalid = new RequigamiError("provider.endpoint_invalid", 3, {
      params: { provider: "openai-compatible" },
    });
    const { error, settingsTab } = describeDesktopRunError(invalid, "openai-compatible", t);
    expect(settingsTab).toBe("providers");
    expect(error.nextAction).toContain("Providers");
  });

  it("envoie un modèle introuvable, ou une demande refusée, vers Modèles", () => {
    const unknown = new ProviderError("redacted", 4, undefined, {
      httpStatus: 404,
      provider: "openai",
      errorCode: "provider.model_unknown",
      model: "gpt",
    });
    for (const refused of [unknown, httpError(400)]) {
      const { error, settingsTab } = describeDesktopRunError(refused, "openai", t);
      expect(settingsTab).toBe("models");
      expect(error.nextAction).toContain("Models");
    }
  });

  it("envoie une adresse introuvable vers Providers", () => {
    const wrongAddress = new ProviderError("redacted", 4, undefined, {
      httpStatus: 404,
      provider: "Ollama",
      errorCode: "provider.endpoint_not_found",
    });
    const { error, settingsTab } = describeDesktopRunError(wrongAddress, "openai-compatible", t);
    expect(settingsTab).toBe("providers");
    expect(error.nextAction).toContain("Providers");
  });

  it("envoie une limite de sortie refusée vers l'onglet qui la règle", () => {
    const refused = new ProviderError("redacted", 4, undefined, {
      httpStatus: 400,
      provider: "openai",
      errorCode: "provider.output_limit_refused",
    });
    const { error, settingsTab } = describeDesktopRunError(refused, "openai", t);
    expect(settingsTab).toBe("preferences");
    expect(error.nextAction).toContain("Settings\u00a0›\u00a0Settings");
    expect(error.nextAction).toContain(DESKTOP_MESSAGES.en["settings.maxOutputTokens"]);
  });

  it.each([402, 403, 429, 503])("ne nomme aucun onglet quand rien ne s'y règle (%i)", (status) => {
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
