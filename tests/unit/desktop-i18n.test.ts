import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DESKTOP_MESSAGES, formatMessage } from "@/i18n/desktop/index.js";
import { resolveUiLocale } from "@/i18n/locale.js";
import { fr } from "@/i18n/messages/fr.js";

/**
 * Le catalogue de l'interface desktop.
 *
 * Il double celui du CLI parce qu'il traverse l'IPC — des chaînes se
 * sérialisent, des fonctions non. Ce qui doit être vérifié est donc la seule
 * chose que la duplication met en danger : que les deux langues restent
 * alignées.
 */

describe("catalogue desktop", () => {
  it("a exactement les mêmes clés dans les deux langues", () => {
    // Une clé oubliée en français afficherait la clé brute à l'écran, sans que
    // rien n'échoue au build.
    const en = Object.keys(DESKTOP_MESSAGES.en).sort((a, b) => a.localeCompare(b));
    const fr = Object.keys(DESKTOP_MESSAGES.fr).sort((a, b) => a.localeCompare(b));

    expect(fr).toEqual(en);
  });

  it("ne laisse aucune traduction vide", () => {
    for (const [locale, messages] of Object.entries(DESKTOP_MESSAGES)) {
      for (const [key, value] of Object.entries(messages)) {
        expect(value.trim(), `${locale}/${key} est vide`).not.toBe("");
      }
    }
  });

  it("garde les mêmes paramètres d'une langue à l'autre", () => {
    // `{profile}` traduit en `{profil}` ne serait jamais remplacé, et le
    // gabarit s'afficherait tel quel.
    const parametres = (value: string): string[] =>
      [...value.matchAll(/\{(\w+)\}/g)]
        .map((match) => match[1] ?? "")
        .sort((a, b) => a.localeCompare(b));

    for (const key of Object.keys(DESKTOP_MESSAGES.en)) {
      expect(
        parametres(DESKTOP_MESSAGES.fr[key] ?? ""),
        `paramètres divergents pour ${key}`,
      ).toEqual(parametres(DESKTOP_MESSAGES.en[key] ?? ""));
    }
  });
});

/** « vous » et ses verbes ; « chez » et « assez » n'en sont pas. */
const VOUVOIE = /(?<!\p{L})(?:vous|votre|vos|(?!chez|assez)\p{L}+ez)(?!\p{L})/iu;
const TUTOIE = /(?<!\p{L})(?:tu|ton|ta|tes|toi|écris|choisis|saisis)(?!\p{L})/iu;

const PROVIDER = { provider: "OpenAI" };
const VARIABLE = { envName: "OPENAI_API_KEY" };

const RENDERER = "src/apps/desktop/renderer";

/** Les clés de la capsule que les fenêtres emploient aussi. */
function clesEmpruntees(): Set<string> {
  const ailleurs = readdirSync(RENDERER, { recursive: true, encoding: "utf8" }).filter(
    (file) => /\.tsx?$/.test(file) && !file.startsWith(`capsule${path.sep}`),
  );
  return new Set(
    ailleurs.flatMap(
      (file) => readFileSync(path.join(RENDERER, file), "utf8").match(/\bcapsule\.\w+/g) ?? [],
    ),
  );
}

describe("la voix des textes français", () => {
  const textes = Object.entries(DESKTOP_MESSAGES.fr);

  it("ne vouvoie pas dans la capsule, qui tutoie", () => {
    const vouvoient = textes.filter(
      ([key, text]) => key.startsWith("capsule.") && VOUVOIE.test(text),
    );

    expect(vouvoient).toEqual([]);
  });

  // La capsule les montre comme les fenêtres, qui vouvoient.
  it("ne s'adresse à personne dans ce que plusieurs fenêtres montrent", () => {
    const empruntees = clesEmpruntees();
    const partages = textes.filter(
      ([key]) =>
        empruntees.has(key) ||
        /^main\.(?:capture|replace|clipboard|error(?:File|Value)Refused|\w+Action$)/.test(key),
    );

    expect(empruntees.size).toBeGreaterThan(20);
    expect(partages.length).toBeGreaterThan(empruntees.size + 15);
    expect(partages.filter(([, text]) => VOUVOIE.test(text) || TUTOIE.test(text))).toEqual([]);
  });

  // Le terminal, qui tutoie, partage ces erreurs avec les fenêtres.
  it.each([
    ["error.credit.action", fr["error.credit.action"]()],
    ["error.spendLimit.action", fr["error.spendLimit.action"]()],
    ["error.textTooLong.action", fr["error.textTooLong.action"]()],
    ["error.rateLimit.action", fr["error.rateLimit.action"]()],
    ["error.unavailable.action", fr["error.unavailable.action"]()],
    ["error.keyLocked.action", fr["error.keyLocked.action"]()],
    ["error.result.empty", fr["error.result.empty"]()],
    ["error.provider.network", fr["error.provider.network"](PROVIDER)],
    ["error.provider.silent", fr["error.provider.silent"](PROVIDER)],
    ["error.credential.controlCharacter", fr["error.credential.controlCharacter"]()],
    ["error.credential.controlCharacterEnv", fr["error.credential.controlCharacterEnv"](VARIABLE)],
    ["error.credential.placeholderEnv", fr["error.credential.placeholderEnv"](VARIABLE)],
    ["error.credential.storage", fr["error.credential.storage"]({ ...PROVIDER, ...VARIABLE })],
    [
      "error.credential.storageTimeout",
      fr["error.credential.storageTimeout"]({ ...PROVIDER, seconds: 10 }),
    ],
  ])("dit quoi faire sans s'adresser à personne : %s", (_key, text) => {
    const consigne = text.split(/(?<=\.) /).at(-1);

    expect(consigne).toMatch(/^(?:L[ea] )?\p{L}+(?:er|ir|re)(?!\p{L})/u);
    expect(text).not.toMatch(VOUVOIE);
    expect(text).not.toMatch(TUTOIE);
  });
});

describe("formatMessage", () => {
  it("remplace les paramètres nommés", () => {
    expect(formatMessage("selection · {app}", { app: "Mail" })).toBe("selection · Mail");
  });

  it("laisse le gabarit visible quand un paramètre manque", () => {
    // Mieux qu'un trou : on voit ce qui n'a pas été fourni.
    expect(formatMessage("selection · {app}")).toBe("selection · {app}");
  });
});

describe("la langue par défaut", () => {
  it("est l'anglais quand rien n'est demandé", () => {
    // Le desktop suit la règle du CLI : « fr » était codé en dur dans le
    // service de reformulation et s'imposait à tout le monde.
    expect(resolveUiLocale({ systemLocales: [] })).toBe("en");
  });

  it("suit la langue du système", () => {
    expect(resolveUiLocale({ systemLocales: ["fr_FR.UTF-8"] })).toBe("fr");
  });

  it("laisse la configuration l'emporter sur le système", () => {
    expect(resolveUiLocale({ config: "en", systemLocales: ["fr_FR.UTF-8"] })).toBe("en");
  });
});
