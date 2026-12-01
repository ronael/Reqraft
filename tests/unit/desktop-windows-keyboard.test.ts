import { describe, expect, it } from "vitest";
import {
  ALTGR_LETTERS_SCRIPT,
  NO_ALTGR_LETTERS,
  parseAltGrLetters,
  readAltGrLetters,
} from "@/apps/desktop/main/windows-keyboard.js";

/**
 * La lecture des claviers Windows.
 *
 * Le script lui-même ne tourne que sous Windows ; ici on vérifie ce qui
 * l'entoure : la lecture de sa réponse, sous ses deux formes, et le repli
 * quand il échoue.
 */

describe("parseAltGrLetters", () => {
  it("lit les deux listes", () => {
    const letters = parseAltGrLetters('{"plain":["N","O"],"shift":["N"]}');
    expect([...letters.plain]).toEqual(["N", "O"]);
    expect([...letters.shift]).toEqual(["N"]);
  });

  it("accepte une lettre seule, que Windows PowerShell rend sans tableau", () => {
    expect([...parseAltGrLetters('{"plain":"E","shift":[]}').plain]).toEqual(["E"]);
  });

  it("ignore tout ce qui n'est pas une lettre", () => {
    const letters = parseAltGrLetters('{"plain":["n","5","AB",null,"Q"],"shift":7}');
    expect([...letters.plain]).toEqual(["Q"]);
    expect(letters.shift.size).toBe(0);
  });

  it("ne lit rien dans une réponse vide", () => {
    expect(parseAltGrLetters("null")).toBe(NO_ALTGR_LETTERS);
  });
});

describe("readAltGrLetters", () => {
  it("passe le script et sa limite de temps au runner", async () => {
    const calls: [string, number | undefined][] = [];
    const letters = await readAltGrLetters((script, timeoutMs) => {
      calls.push([script, timeoutMs]);
      return Promise.resolve('{"plain":["O"],"shift":[]}');
    }, 1234);
    expect(calls).toEqual([[ALTGR_LETTERS_SCRIPT, 1234]]);
    expect(letters.plain.has("O")).toBe(true);
  });

  it("laisse les raccourcis par défaut quand PowerShell échoue", async () => {
    const letters = await readAltGrLetters(() => Promise.reject(new Error("blocked")));
    expect(letters).toBe(NO_ALTGR_LETTERS);
  });

  it("laisse aussi les défauts sur une réponse illisible", async () => {
    expect(await readAltGrLetters(() => Promise.resolve("pas du json"))).toBe(NO_ALTGR_LETTERS);
  });
});
