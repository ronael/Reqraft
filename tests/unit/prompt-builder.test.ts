import { describe, expect, it } from "vitest";
import { buildAutoDetectPrompt, buildPrompt } from "@/core/prompt-builder.js";
import { AUTO_CANDIDATE_PROFILE_IDS } from "@/profiles/profile-ids.js";
import { codeProfile } from "@/profiles/code.js";
import { debugProfile } from "@/profiles/debug.js";
import { expertProfile } from "@/profiles/expert.js";
import { frontendProfile } from "@/profiles/frontend.js";
import { webDesignProfile } from "@/profiles/web-design.js";
import { cleanProfile } from "@/profiles/clean.js";

describe("prompt builder", () => {
  it.each(["minimal", "standard", "complete"] as const)(
    "keeps messages and ambiguous fragments as text at level %s",
    (level) => {
      for (const includeChanges of [false, true]) {
        const requests = [
          buildPrompt({ input: "ema conv :", profile: cleanProfile, level, includeChanges }),
          buildAutoDetectPrompt({ input: "ema conv :", level, includeChanges }),
        ];
        for (const { systemPrompt, userPrompt } of requests) {
          expect(systemPrompt).toContain("Conserve sa nature : demande, message ou fragment");
          expect(systemPrompt).toContain("Un fragment incomplet peut rester inchangé");
          expect(systemPrompt).not.toContain("uniquement le prompt final");
          expect(userPrompt).toContain("Texte à reformuler");
          expect(systemPrompt).toContain("Livre directement le texte reformulé");
          expect(systemPrompt).toContain("sans deviner leur sens");
          expect(userPrompt).toContain("ema conv :");
        }
      }
    },
  );

  it("gives clean its own direct text correction guidance in explicit and automatic mode", () => {
    for (const { systemPrompt } of [
      buildPrompt({
        input: "salut",
        profile: cleanProfile,
        level: "standard",
        includeChanges: false,
      }),
      buildAutoDetectPrompt({ input: "salut", level: "standard", includeChanges: false }),
    ]) {
      expect(systemPrompt).toContain("Profil clean : corrige directement le texte");
    }
  });

  it("tells standard web-design prompts to be actionable, not just corrected", () => {
    const { systemPrompt } = buildPrompt({
      input: "je voudrais que me crée une landing page style apple en respectant les convention",
      profile: webDesignProfile,
      level: "standard",
      includeChanges: false,
    });

    expect(systemPrompt).toContain("ne te limite pas à corriger");
    expect(systemPrompt).toContain("brief actionnable");
    expect(systemPrompt).toContain("Le champ rewritten doit contenir uniquement le texte final");
    expect(systemPrompt).toContain("N'ajoute pas de sections");
    expect(systemPrompt).toContain(
      "Une demande courte doit rester concise, sauf si l’action demandée",
    );
    expect(systemPrompt).toContain("Si l'entrée mentionne des conventions sans précision");
  });

  it("keeps standard prompts compact for low latency", () => {
    const { systemPrompt } = buildPrompt({
      input: "je voudrais que me crée une landing page style apple en respectant les convention",
      profile: webDesignProfile,
      level: "standard",
      includeChanges: false,
    });

    expect(systemPrompt.length).toBeLessThan(1800);
  });

  it("makes complete prompts use structure only when it is useful", () => {
    const { systemPrompt } = buildPrompt({
      input: "fais une landing page style apple",
      profile: webDesignProfile,
      level: "complete",
      includeChanges: false,
    });

    expect(systemPrompt).toContain("uniquement lorsque la demande est complexe");
    expect(systemPrompt).toContain("ne résous pas les informations manquantes");
    expect(systemPrompt).not.toContain("exactement ces sections");
  });

  it("makes the minimal level override the debug profile checklist", () => {
    const { systemPrompt } = buildPrompt({
      input: "fix le bug mobile",
      profile: debugProfile,
      level: "minimal",
      includeChanges: false,
    });

    expect(systemPrompt).toContain("Le niveau minimal est prioritaire sur le profil");
    expect(systemPrompt).toContain("une seule phrase courte");
    expect(systemPrompt).not.toContain("étapes de reproduction");
  });

  it("keeps debug standard prompts proportional to the reported symptom", () => {
    const { systemPrompt } = buildPrompt({
      input: "fix le bug mobile",
      profile: debugProfile,
      level: "standard",
      includeChanges: false,
    });

    expect(systemPrompt).toContain("N'exige pas automatiquement logs, appareils, navigateurs");
    expect(systemPrompt).not.toContain("étapes de reproduction");
  });

  it("does not invent implementation details for an underspecified frontend fix", () => {
    const { systemPrompt } = buildPrompt({
      input: "corrige la page login",
      profile: frontendProfile,
      level: "standard",
      includeChanges: false,
    });

    expect(systemPrompt).toContain("sans symptôme précis");
    expect(systemPrompt).toContain("structure du code, champs ou validations");
  });

  it("keeps output language independent from UI localisation", () => {
    const { userPrompt } = buildPrompt({
      input: "Rewrite this request",
      profile: frontendProfile,
      level: "standard",
      outputLanguage: "fr",
      includeChanges: false,
    });

    expect(userPrompt).toContain("Langue attendue : fr");
    expect(userPrompt).toContain("Rewrite this request");
  });
});

/**
 * What stands between the first fence and the one that closes it, as Markdown
 * reads them: the closing one is alone on its line, and at least as long.
 */
function envelopeIn(userPrompt: string): string {
  const lines = userPrompt.split("\n");
  const opening = lines.findIndex((line) => line.startsWith("```"));
  const marks = lines[opening]?.length ?? 0;
  const closing = lines.findIndex(
    (line, index) => index > opening && /^`+$/.test(line) && line.length >= marks,
  );
  return lines.slice(opening + 1, closing).join("\n");
}

describe("a text that holds blocks of code", () => {
  const CODE = "Corrige ce code :\n```js\nlet a = 1\n```\nEt ajoute un test.";

  it.each([
    { what: "no block", input: "Corrige ce code." },
    { what: "a block", input: CODE },
    { what: "a block in a longer fence", input: CODE.replaceAll("```", "`````") },
    { what: "a fence left open", input: "Corrige :\n```\nlet a = 1" },
  ])("stays whole in its envelope, with $what", ({ input }) => {
    const base = { input, outputLanguage: "fr", includeChanges: false };
    const requests = [
      buildAutoDetectPrompt({ ...base, level: "standard" }),
      buildPrompt({ ...base, profile: codeProfile, level: "standard" }),
      buildPrompt({ ...base, profile: codeProfile, level: "complete" }),
      buildPrompt({ ...base, profile: expertProfile, level: "standard" }),
    ];

    for (const { userPrompt } of requests) {
      expect(envelopeIn(userPrompt)).toBe(input);
    }
  });
});

/**
 * A profile whose purpose is `develop` gets a prompt of its own. What it sends
 * of the profile is checked in `profile-reaches-prompt.test.ts`.
 */
describe("the prompt of a profile that develops an idea", () => {
  const build = (options: Partial<Parameters<typeof buildPrompt>[0]> = {}) =>
    buildPrompt({
      input: "portfolio",
      profile: expertProfile,
      level: "standard",
      includeChanges: false,
      ...options,
    });

  it("asks for a plan before the text, and for no warnings", () => {
    const { systemPrompt, userPrompt } = build();
    const contract = systemPrompt.slice(systemPrompt.indexOf("Réponds au format JSON strict"));

    // The order is what makes the model decide before it writes.
    expect(contract.indexOf("plan (string")).toBeGreaterThan(-1);
    expect(contract.indexOf("plan (string")).toBeLessThan(contract.indexOf("rewritten (string)"));
    expect(contract).not.toContain("warnings");
    expect(contract).not.toContain("changes");
    expect(build({ includeChanges: true }).systemPrompt).toContain("changes (string[]");
    expect(userPrompt).toContain("Idée à développer");
    expect(userPrompt).not.toContain("Texte à reformuler");
  });

  it.each([
    { level: "minimal", size: "120 mots" },
    { level: "standard", size: "220 mots" },
    { level: "complete", size: "420 mots" },
  ] as const)("asks for its own size at level $level", ({ level, size }) => {
    const { systemPrompt } = build({ level });

    for (const candidate of ["120 mots", "220 mots", "420 mots"]) {
      expect(systemPrompt.includes(candidate)).toBe(candidate === size);
    }
  });

  it("follows the language of the idea, and the interface's when its words do not tell", () => {
    expect(build().userPrompt).toContain("Langue attendue : celle de l'idée");
    expect(build({ fallbackLanguage: "français" }).userPrompt).toMatch(
      /Langue attendue : celle de l'idée .*communs à plusieurs langues : français/,
    );
  });

  it("lets a chosen output language win over both", () => {
    const { systemPrompt, userPrompt } = build({
      outputLanguage: "de",
      fallbackLanguage: "français",
    });

    expect(userPrompt).toContain("Langue attendue : de");
    expect(userPrompt).not.toContain("français");
    expect(systemPrompt).not.toContain("dans la langue des mots de l'idée");
  });
});

/**
 * `auto`: no profile is resolved ahead of the call, so the merged prompt lists
 * every candidate profile with a condensed, level-aware guidance line each
 * (never the long `PromptProfile.instructions` block — see the comment on
 * `buildAutoDetectPrompt`) and asks the model to report which one it applied
 * — see core/engine.ts and core/result-parser.ts#resolveDetectedProfileId.
 */
describe("buildAutoDetectPrompt", () => {
  it("lists every candidate profile so the model can pick one", () => {
    const { systemPrompt } = buildAutoDetectPrompt({
      input: "ajoute un bouton dans le dashboard",
      level: "standard",
      includeChanges: true,
    });

    for (const id of AUTO_CANDIDATE_PROFILE_IDS) {
      expect(systemPrompt).toContain(id);
    }
    expect(systemPrompt).toContain("Aucun profil n'a été précisé");
  });

  it.each(["minimal", "standard", "complete"] as const)(
    "never offers expert to the model at level %s",
    (level) => {
      // Developing an idea is the user's choice, not a guess made for them.
      const { systemPrompt } = buildAutoDetectPrompt({
        input: "créer un site de café",
        level,
        includeChanges: true,
      });

      expect(systemPrompt).not.toMatch(/expert/i);
    },
  );

  it("asks for the chosen profile in the JSON contract", () => {
    const { systemPrompt } = buildAutoDetectPrompt({
      input: "ajoute un bouton",
      level: "standard",
      includeChanges: true,
    });

    expect(systemPrompt).toContain("rewritten (string), profile (string), changes (string[])");
  });

  it("collapses every profile's guidance into one shared note at the minimal level", () => {
    const { systemPrompt } = buildAutoDetectPrompt({
      input: "corrige juste ça",
      level: "minimal",
      includeChanges: true,
    });

    expect(systemPrompt).toContain("Le niveau minimal est prioritaire sur le profil retenu");
    // `describeLevel` contributes one occurrence of its own; the point is that
    // this note is not repeated once per candidate profile (it would say
    // "niveau minimal est prioritaire" seven times otherwise).
    expect(systemPrompt.match(/niveau minimal est prioritaire/gi)?.length).toBeLessThan(
      AUTO_CANDIDATE_PROFILE_IDS.length,
    );
  });

  it("carries a per-profile guidance line, not the collapsed note, at standard and complete", () => {
    for (const level of ["standard", "complete"] as const) {
      const { systemPrompt } = buildAutoDetectPrompt({
        input: "ajoute un bouton",
        level,
        includeChanges: true,
      });

      // The frontend guidance line is profile-specific, unlike the minimal
      // level's single shared note — proves per-profile guidance survives at
      // both levels, not just the one already covered above.
      expect(systemPrompt).toContain("Profil frontend :");
      expect(systemPrompt).not.toContain("Le niveau minimal est prioritaire");
    }
  });

  it("carries the complete level's own description, same as the explicit-profile prompt", () => {
    const { systemPrompt } = buildAutoDetectPrompt({
      input: "ajoute un bouton",
      level: "complete",
      includeChanges: true,
    });

    expect(systemPrompt).toContain("Niveau complet");
    expect(systemPrompt).toContain("ne jamais inventer de décision");
  });

  it("keeps the same output-language footer as the explicit-profile prompt", () => {
    const { userPrompt } = buildAutoDetectPrompt({
      input: "Rewrite this request",
      level: "standard",
      outputLanguage: "fr",
      includeChanges: true,
    });

    expect(userPrompt).toContain("Langue attendue : fr");
  });

  // Locks in the compact-prompt decision: sending every profile's full
  // `.instructions` block (paragraphs of bullet lists) instead of the short
  // guidance line would multiply the system prompt's size for auto requests.
  // If this test starts failing because someone wired `.instructions` in,
  // that is the token-cost regression to catch before it ships.
  it("sends the condensed guidance line per profile, not the long instructions block", () => {
    const { systemPrompt } = buildAutoDetectPrompt({
      input: "ajoute un bouton",
      level: "standard",
      includeChanges: true,
    });

    expect(systemPrompt).not.toContain(codeProfile.instructions);
    // A prefix long enough to be distinctive is enough to prove the whole
    // multi-line block was not spliced in.
    expect(systemPrompt).not.toContain(codeProfile.instructions.slice(0, 80));
  });
});
