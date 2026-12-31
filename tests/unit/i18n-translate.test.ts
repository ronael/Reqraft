import { describe, expect, it } from "vitest";
import { createTranslator } from "@/i18n/translate.js";
import { formatErrorLine } from "@/shared/errors.js";

describe("typed translation catalogues", () => {
  it("translates parameterless and parameterized messages", () => {
    const en = createTranslator("en");
    const fr = createTranslator("fr");

    expect(en("common.error")).toBe("Error");
    expect(fr("common.error")).toBe("Erreur");
    expect(en("quality.unsupportedAdditions", { additions: "FAQ, pricing" })).toContain(
      "FAQ, pricing",
    );
    expect(fr("quality.unsupportedAdditions", { additions: "FAQ, tarifs" })).toContain(
      "FAQ, tarifs",
    );
  });

  // French puts a space before the colon, English does not.
  it("writes the colon after a label as each language does", () => {
    expect(formatErrorLine("no key.", createTranslator("en"))).toBe("Error: no key.");
    expect(formatErrorLine("pas de clé.", createTranslator("fr"))).toBe("Erreur : pas de clé.");
  });
});
