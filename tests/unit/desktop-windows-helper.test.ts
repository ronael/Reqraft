import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { t } from "@/apps/desktop/main/i18n.js";
import {
  startPowershell,
  startWindowsHelper,
  type AskWindows,
} from "@/apps/desktop/main/windows-helper.js";

const NOTEPAD = { process: 4242, name: "notepad", window: 657432, windowClass: "Notepad" };

/** Un PowerShell sans Windows : ce qu'il reçoit, et de quoi lui faire répondre. */
class FakePowershell extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly kill = vi.fn(() => true);

  says(answer: object | string): void {
    this.stdout.write(`${typeof answer === "string" ? answer : JSON.stringify(answer)}\n`);
  }

  isReady(): void {
    this.says({ id: 0 });
  }

  /** Les questions arrivées depuis le dernier appel. */
  async received(): Promise<unknown[]> {
    await settled();
    const text = (this.stdin.read() as Buffer | null)?.toString("utf8") ?? "";
    return text
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as unknown);
  }
}

/** Laisse passer les flux et les promesses en cours, sans horloge. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await new Promise(setImmediate);
}

function startFakeHelper(): { ask: AskWindows; started: FakePowershell[] } {
  const started: FakePowershell[] = [];
  const ask = startWindowsHelper(() => {
    const powershell = new FakePowershell();
    started.push(powershell);
    return powershell as never;
  });
  return { ask, started };
}

describe("l'assistant Windows", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("démarre tout de suite, et rend à chaque question sa réponse", async () => {
    const { ask, started } = startFakeHelper();
    const [powershell] = started as [FakePowershell];
    const source = ask("source", {});
    const selection = ask("selection", { limit: 800 });
    expect(await powershell.received()).toEqual([]);

    powershell.isReady();
    expect(await powershell.received()).toEqual([
      { id: 1, command: "source" },
      { id: 2, command: "selection", limit: 800 },
    ]);
    // Une ligne de PowerShell lui-même, puis les réponses dans le désordre.
    powershell.says("AVERTISSEMENT : rien de grave");
    powershell.says({ id: 2, result: "Été — « citation »\n" });
    powershell.says({ id: 1, result: NOTEPAD });

    await expect(source).resolves.toEqual(NOTEPAD);
    await expect(selection).resolves.toBe("Été — « citation »\n");
    expect(started).toHaveLength(1);
  });

  it("relaie un refus de Windows, et garde le même PowerShell", async () => {
    const { ask, started } = startFakeHelper();
    const [powershell] = started as [FakePowershell];
    powershell.isReady();
    const refused = ask("press", { held: 0x11, pressed: 0x43, window: 1 });
    await powershell.received();
    powershell.says({ id: 1, error: "Accès refusé" });

    await expect(refused).rejects.toThrow("Accès refusé");
    void ask("source", {}).catch(() => undefined);
    expect(await powershell.received()).toEqual([{ id: 2, command: "source" }]);
    expect(started).toHaveLength(1);
  });

  it("en démarre un autre quand le premier ne répond plus", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { ask, started } = startFakeHelper();
    started[0]?.isReady();
    const stuck = ask("activate", { window: 1, process: 2, limit: 1500 });
    const outcome = expect(stuck).rejects.toThrow(t("main.windowsNoAnswer"));
    await settled();

    // Sa propre limite d'abord, puis une marge.
    vi.advanceTimersByTime(6499);
    await settled();
    expect(started[0]?.kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await outcome;
    expect(started[0]?.kill).toHaveBeenCalledOnce();

    const next = ask("source", {});
    expect(started).toHaveLength(2);
    // La fin du premier ne doit rien changer au second.
    started[0]?.emit("close");
    started[1]?.isReady();
    expect(await started[1]?.received()).toEqual([{ id: 1, command: "source" }]);
    started[1]?.says({ id: 1, result: NOTEPAD });
    await expect(next).resolves.toEqual(NOTEPAD);
    expect(started).toHaveLength(2);
  });

  it("donne l'explication de PowerShell quand il s'arrête, et réessaie à la question suivante", async () => {
    const { ask, started } = startFakeHelper();
    const asked = ask("source", {});
    started[0]?.stderr.write("Add-Type : bloqué par votre organisation\r\n");
    await settled();
    started[0]?.emit("close");

    await expect(asked).rejects.toThrow(/^Add-Type : bloqué par votre organisation$/);
    void ask("source", {}).catch(() => undefined);
    expect(started).toHaveLength(2);
  });

  it("ne fait pas tomber l'application quand PowerShell ne peut pas démarrer", async () => {
    const start = vi.fn((): never => {
      throw new Error("spawn UNKNOWN");
    });
    const ask = startWindowsHelper(start);

    await expect(ask("source", {})).rejects.toThrow("spawn UNKNOWN");
    expect(start).toHaveBeenCalledTimes(2);
  });
});

/**
 * Une erreur de C# ou de PowerShell ne se verrait qu'au premier raccourci d'un
 * utilisateur. Rien ici n'envoie de touche : `pnpm test` tourne aussi sur un
 * ordinateur dont quelqu'un se sert.
 */
describe.runIf(process.platform === "win32")("l'assistant Windows réel", () => {
  let powershell: ReturnType<typeof startPowershell>;
  let ask: AskWindows;

  beforeAll(() => {
    ask = startWindowsHelper(() => {
      powershell = startPowershell();
      return powershell;
    });
  });

  it("compile et rend la fenêtre de devant", async () => {
    const source = await ask("source", {});

    // Un poste de CI n'a pas toujours de fenêtre devant.
    if (source === null) return;
    expect(source.name).not.toBe("");
    expect(source.windowClass).not.toBe("");
    expect(source.process).toBeGreaterThan(0);
    expect(source.window).not.toBe(0);
  });

  it("répond non pour une fenêtre et un processus absents", async () => {
    const absent = { window: 1, process: 999_999, limit: 200 };

    await expect(ask("activate", absent)).resolves.toBe(false);
  });

  it("n'envoie aucune touche quand une autre fenêtre est devant", async () => {
    const elsewhere = { held: 0x10, pressed: 0x10, window: 1 };

    await expect(ask("press", elsewhere)).resolves.toBe("elsewhere");
  });

  // Ailleurs, ce serait lire le texte de quelqu'un.
  it.runIf(process.env.CI === "true")("répond aussi quand aucun texte n'est lisible", async () => {
    const selection = await ask("selection", { limit: 800 });

    expect(selection === null || typeof selection === "string").toBe(true);
  });

  it("part quand Requigami n'est plus là pour lui parler", async () => {
    const left = once(powershell, "exit");
    powershell.stdin.end();

    await expect(left).resolves.toEqual([0, null]);
  });
});
