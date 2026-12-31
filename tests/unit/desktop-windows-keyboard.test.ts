import { describe, expect, it, vi } from "vitest";
import {
  ALTGR_LETTERS_SCRIPT,
  createPowershellRunner,
  NO_ALTGR_LETTERS,
  parseAltGrLetters,
  readAltGrLetters,
} from "@/apps/desktop/main/windows-keyboard.js";

/**
 * La lecture des claviers Windows : celle de la réponse du script, sous ses
 * deux formes, le repli quand il échoue, et le script lui-même sous Windows.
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

describe("createPowershellRunner", () => {
  type Callback = (error: Error | null, stdout: string, stderr: string) => void;

  function runnerOver(...result: Parameters<Callback>) {
    const exec = vi.fn((_file: string, _args: string[], _options: object, done: Callback) => {
      done(...result);
    });
    return { exec, run: createPowershellRunner(exec as never) };
  }

  it("lance PowerShell caché, sans profil, et relaie sa sortie", async () => {
    const { exec, run } = runnerOver(null, "  résultat  \r\n", "");

    await expect(run("Write-Output 'résultat'", 987)).resolves.toBe("résultat");

    expect(exec).toHaveBeenCalledWith(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-Command", "Write-Output 'résultat'"],
      { timeout: 987, windowsHide: true },
      expect.any(Function),
    );
  });

  it("relaie stderr quand PowerShell échoue", async () => {
    const { run } = runnerOver(new Error("spawn failed"), "", "échec natif\r\n");

    await expect(run("throw 'échec'", 987)).rejects.toThrow("échec natif");
  });
});

describe.runIf(process.platform === "win32")("le script réel", () => {
  it("compile et rend les lettres des claviers de ce poste", async () => {
    const output = await createPowershellRunner()(ALTGR_LETTERS_SCRIPT, 20_000);

    expect(parseAltGrLetters(output)).not.toBe(NO_ALTGR_LETTERS);
  });
});
