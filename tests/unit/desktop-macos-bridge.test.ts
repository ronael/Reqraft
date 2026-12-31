import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  bringToFrontScript,
  createMacosBridge,
  createOsascriptRunner,
  FRONTMOST_PROCESS_SCRIPT,
  keystrokeScript,
  parseSelection,
  READ_SELECTION_SCRIPT,
  type OsascriptRunner,
} from "@/apps/desktop/main/macos.js";

/** System Events, réduit à ce que le pont lui demande : qui est devant, et passer devant. */
function fakeSystemEvents(processes: readonly { id: number; name: string }[]): {
  run: OsascriptRunner;
  scripts: string[];
  bringToFront: (id: number) => void;
  frontmost: () => number | undefined;
} {
  let front = processes[0]?.id;
  const scripts: string[] = [];
  const run: OsascriptRunner = (script) => {
    scripts.push(script);
    if (script.includes("set frontmost of")) {
      const byId = /unix id is (\d+)\)/.exec(script)?.[1];
      const byName = /process "(.*)" to true$/.exec(script)?.[1];
      const target = processes.find((process) =>
        byId === undefined ? process.name === byName : process.id === Number(byId),
      );
      if (target === undefined) return Promise.reject(new Error("-1719"));
      front = target.id;
      return Promise.resolve("");
    }
    const current = processes.find((process) => process.id === front);
    if (current === undefined) return Promise.reject(new Error("-1719"));
    // `osascript` sépare les éléments d'une liste par une virgule.
    return Promise.resolve(
      script.includes("{unix id, name}") ? `${String(current.id)}, ${current.name}` : current.name,
    );
  };
  return {
    run,
    scripts,
    bringToFront: (id) => {
      front = id;
    },
    frontmost: () => front,
  };
}

describe("pont macOS", () => {
  it("lit la sélection en JavaScript for Automation, par l'API d'accessibilité", async () => {
    const run = vi.fn<OsascriptRunner>(() =>
      Promise.resolve(JSON.stringify({ text: "  ligne 1\nligne 2 " })),
    );
    const bridge = createMacosBridge(run);

    await expect(bridge.readSelection()).resolves.toBe("  ligne 1\nligne 2 ");
    expect(run).toHaveBeenCalledWith(READ_SELECTION_SCRIPT, {
      language: "JavaScript",
      timeoutMs: 1500,
    });
    // Les noms d'attributs passent en NSString : en chaîne JS, l'API les refuse.
    expect(READ_SELECTION_SCRIPT).toContain('$("AXSelectedText")');
    expect(READ_SELECTION_SCRIPT).toContain("AXUIElementSetMessagingTimeout");
  });

  it.each([
    ["l'application n'expose rien", JSON.stringify({ text: null })],
    ["la sortie est illisible", "execution error"],
    ["la sortie n'est pas un objet", "42"],
  ])("rend null quand %s", async (_label, output) => {
    const bridge = createMacosBridge(() => Promise.resolve(output));

    await expect(bridge.readSelection()).resolves.toBeNull();
  });

  it("rend null au lieu de rejeter quand osascript échoue", async () => {
    // Sans Accessibilité, la lecture échoue ; la copie simulée prend le relais
    // et c'est elle qui nomme la permission manquante.
    const bridge = createMacosBridge(() => Promise.reject(new Error("-25211")));

    await expect(bridge.readSelection()).resolves.toBeNull();
  });

  it.each(["c", "v"] as const)(
    "attend le relâchement des touches avant de taper ⌘%s",
    async (letter) => {
      const run = vi.fn<OsascriptRunner>(() => Promise.resolve(""));
      const bridge = createMacosBridge(run);

      await bridge.sendKeystroke(letter);

      expect(run).toHaveBeenCalledWith(keystrokeScript(letter), { language: "JavaScript" });
      const script = keystrokeScript(letter);
      expect(script).toContain("CGEventSourceFlagsState(1) & held");
      // Shift, Control, Option et Commande : les bits 17 à 20.
      expect(script).toContain("0x1e0000");
      expect(script).toContain(`keystroke("${letter}", { using: "command down" })`);
    },
  );

  it("ramène au premier plan le processus lu, pas un homonyme", async () => {
    // Deux apps Electron en développement s'appellent toutes deux « Electron » :
    // par le nom, System Events prend la première, et ⌘V part dans la mauvaise.
    const systemEvents = fakeSystemEvents([
      { id: 41, name: "Electron" },
      { id: 87, name: "Electron" },
      { id: 90, name: "Reqraft" },
    ]);
    const bridge = createMacosBridge(systemEvents.run);
    systemEvents.bringToFront(87);

    await expect(bridge.frontmostApp()).resolves.toBe("Electron");
    systemEvents.bringToFront(90);

    await expect(bridge.activateApp("Electron")).resolves.toBe(true);
    expect(systemEvents.frontmost()).toBe(87);
  });

  it("n'écrit jamais le nom d'une application dans un script", async () => {
    const name = 'Notes", "x" & (do shell script "true") & "';
    const systemEvents = fakeSystemEvents([
      { id: 12, name },
      { id: 90, name: "Reqraft" },
    ]);
    const bridge = createMacosBridge(systemEvents.run);
    systemEvents.bringToFront(12);

    await expect(bridge.frontmostApp()).resolves.toBe(name);
    systemEvents.bringToFront(90);

    await expect(bridge.activateApp(name)).resolves.toBe(true);
    expect(systemEvents.scripts.join("\n")).not.toContain("do shell script");
  });

  it("ne ramène rien au premier plan quand l'application n'a pas été lue", async () => {
    const systemEvents = fakeSystemEvents([{ id: 12, name: "Notes" }]);
    const bridge = createMacosBridge(systemEvents.run);

    await expect(bridge.activateApp("Notes")).resolves.toBe(false);
    expect(systemEvents.scripts).toEqual([]);
  });

  it.each([
    { front: "la source est déjà devant", id: 12, applied: true },
    { front: "une autre application est devant", id: 90, applied: false },
  ])("quand System Events ne la ramène pas et que $front : $applied", async ({ id, applied }) => {
    const systemEvents = fakeSystemEvents([
      { id: 12, name: "Notes" },
      { id: 90, name: "Mail" },
    ]);
    const bridge = createMacosBridge((script) =>
      script.includes("set frontmost of")
        ? Promise.reject(new Error("System Events got an error: Invalid index. (-1719)"))
        : systemEvents.run(script),
    );
    await bridge.frontmostApp();
    systemEvents.bringToFront(id);

    await expect(bridge.activateApp("Notes")).resolves.toBe(applied);
  });

  it("nomme la permission qui empêche de la ramener", async () => {
    const systemEvents = fakeSystemEvents([{ id: 12, name: "Notes" }]);
    const bridge = createMacosBridge((script) =>
      script.includes("set frontmost of")
        ? Promise.reject(new Error("Not authorized to send Apple events. (-1743)"))
        : systemEvents.run(script),
    );
    await bridge.frontmostApp();

    await expect(bridge.activateApp("Notes")).rejects.toThrow("-1743");
  });

  it("passe le langage du script à osascript", async () => {
    const exec = vi.fn(
      (
        _file: string,
        _args: readonly string[],
        _options: object,
        callback: (error: Error | null, stdout: string, stderr: string) => void,
      ) => {
        callback(null, '{"text":"x"}\n', "");
        return undefined;
      },
    );
    const run = createOsascriptRunner(exec as never);

    await expect(run("1", { language: "JavaScript", timeoutMs: 42 })).resolves.toBe('{"text":"x"}');
    await run("return 1");

    expect(exec.mock.calls[0]?.slice(0, 3)).toEqual([
      "osascript",
      ["-l", "JavaScript", "-e", "1"],
      { timeout: 42 },
    ]);
    expect(exec.mock.calls[1]?.slice(0, 3)).toEqual([
      "osascript",
      ["-l", "AppleScript", "-e", "return 1"],
      { timeout: 3000 },
    ]);
  });

  it("parseSelection ne prend qu'une chaîne", () => {
    expect(parseSelection('{"text":""}')).toBe("");
    expect(parseSelection('{"text":12}')).toBeNull();
    expect(parseSelection("null")).toBeNull();
  });
});

describe.runIf(process.platform === "darwin")("scripts macOS réels", () => {
  it.each([
    ["la lecture de la sélection", READ_SELECTION_SCRIPT],
    ["⌘C", keystrokeScript("c")],
    ["⌘V", keystrokeScript("v")],
  ])("le script de %s compile tel qu'il part à osascript", (_label, script) => {
    // Une faute de syntaxe ne se verrait qu'au premier raccourci d'un
    // utilisateur : osacompile la voit avant.
    const folder = mkdtempSync(join(tmpdir(), "reqraft-osa-"));
    try {
      const compile = (): void => {
        execFileSync("/usr/bin/osacompile", [
          "-l",
          "JavaScript",
          "-e",
          script,
          "-o",
          join(folder, "s.scpt"),
        ]);
      };
      expect(compile).not.toThrow();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it.each([
    ["du processus au premier plan", FRONTMOST_PROCESS_SCRIPT],
    ["qui le ramène au premier plan", bringToFrontScript(123)],
  ])("l'AppleScript %s compile", (_label, script) => {
    const folder = mkdtempSync(join(tmpdir(), "reqraft-osa-"));
    try {
      const compile = (): void => {
        execFileSync("/usr/bin/osacompile", ["-e", script, "-o", join(folder, "s.scpt")]);
      };
      expect(compile).not.toThrow();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it.each([
    ["lit l'application de devant", FRONTMOST_PROCESS_SCRIPT, / 1 whose frontmost = true/],
    ["la ramène", bringToFrontScript(123), / 1 whose (?:unix id|«class idux») = 123/],
  ])("l'AppleScript qui %s choisit bien le processus", (_label, script, filter) => {
    // Une phrase peut compiler et vouloir dire autre chose : sans parenthèses,
    // `whose` portait sur les propriétés demandées, et chaque lecture échouait.
    // System Events demande une permission que les tests n'ont pas. Posée à
    // osascript avec son vocabulaire, la question reste sans réponse, et
    // l'erreur cite l'objet cherché.
    const question = script.replace(
      'tell application "System Events" to',
      "tell current application to",
    );
    const { stderr } = spawnSync(
      "/usr/bin/osascript",
      ["-e", `using terms from application "System Events"\n${question}\nend using terms from`],
      { encoding: "utf8" },
    );

    expect(stderr).toMatch(filter);
  });

  it("la lecture rend du JSON même sans permission d'Accessibilité", () => {
    const output = execFileSync("/usr/bin/osascript", [
      "-l",
      "JavaScript",
      "-e",
      READ_SELECTION_SCRIPT,
    ])
      .toString()
      .trim();

    // Sans Accessibilité : null. Avec : la sélection du premier plan, peut-être vide.
    const value: unknown = JSON.parse(output);
    expect(value).toHaveProperty("text");
  });
});
