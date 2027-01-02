import { execFileSync, spawnSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bringToFrontScript,
  createMacosBridge,
  createOsascriptRunner,
  FRONTMOST_PROCESS_SCRIPT,
  keystrokeScript,
  MacosNoAnswerError,
  parseSelection,
  READ_SELECTION_SCRIPT,
  type OsascriptRunner,
} from "@/apps/desktop/main/macos.js";
import { t } from "@/apps/desktop/main/i18n.js";
import { DisturbedError, NothingTypedError } from "@/apps/desktop/main/native-bridge.js";
import { permissionOf } from "@/apps/desktop/main/native-permission.js";
import { isTerminal } from "@/apps/desktop/main/terminals.js";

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

/** En millisecondes. */
interface Keyboard {
  /** Combien de temps les touches du raccourci restent enfoncées. */
  heldFor?: number;
  /** L'âge du dernier clic ou de la dernière touche. */
  actedAgo?: number;
  /** Ce que c'était, du nom que lui donne CoreGraphics. */
  event?: number;
  /** L'âge de la vérification de la sélection. */
  checkedAgo?: number;
}

/** Le vrai script de la frappe, devant un clavier imité. */
function playKeystroke(
  letter: "c" | "v",
  { heldFor = 0, actedAgo = Infinity, event = 12, checkedAgo }: Keyboard = {},
): { typed: unknown[]; answer: string; waited: number } {
  const typed: unknown[] = [];
  const start = 1_798_800_000_000;
  let now = start;
  const since = checkedAgo === undefined ? undefined : start - checkedAgo;
  const script = `${keystrokeScript(letter, since)}\nrun();`;
  // eslint-disable-next-line sonarjs/code-eval -- le script de l'app, sans rien de la machine
  const answer: unknown = runInNewContext(script, {
    ObjC: { import: vi.fn() },
    $: {
      // Shift, Control, Option et Commande : les bits 17 à 20.
      CGEventSourceFlagsState: vi.fn(() => (now - start < heldFor ? 0x140000 : 0x100)),
      CGEventSourceSecondsSinceLastEventType: vi.fn((_source: number, asked: number) =>
        asked === event ? (now - start + actedAgo) / 1000 : Infinity,
      ),
    },
    Date: { now: () => now },
    delay: (seconds: number) => {
      now += seconds * 1000;
    },
    Application: vi.fn((name: string) => ({
      keystroke: (...keys: unknown[]) => typed.push([name, ...keys]),
    })),
  });
  return { typed, answer: typeof answer === "string" ? answer : "", waited: now - start };
}

/** Le vrai script de la lecture, devant une application qui répond par ces codes d'erreur. */
function playSelection({ focused = 0, selected = 0, text = "" }): string | null {
  const copyAttribute = vi.fn((_element: unknown, name: string, into: unknown[]) => {
    const [error, value] = name === "AXSelectedText" ? [selected, text] : [focused, "le champ"];
    if (error === 0) into[0] = value;
    return error;
  });
  // eslint-disable-next-line sonarjs/code-eval -- le script de l'app, sans rien de la machine
  const answer: unknown = runInNewContext(`${READ_SELECTION_SCRIPT}\nrun();`, {
    ObjC: { import: vi.fn(), castRefToObject: (value: unknown) => ({ js: value }) },
    // Appelée comme dans le script, elle rend une case vide, où la réponse s'écrit.
    Ref: Array,
    $: Object.assign((name: string) => name, {
      AXUIElementCreateSystemWide: vi.fn(),
      AXUIElementSetMessagingTimeout: vi.fn(),
      AXUIElementCopyAttributeValue: copyAttribute,
    }),
  });
  return parseSelection(typeof answer === "string" ? answer : "");
}

describe("pont macOS", () => {
  it.each([
    { answers: { text: "  deux mots " }, read: "  deux mots ", label: "la sélection" },
    { answers: { selected: -25_212 }, read: "", label: "rien n'est sélectionné" },
    { answers: { selected: -25_205 }, read: null, label: "l'application n'expose rien" },
    { answers: { selected: -25_204 }, read: null, label: "elle est occupée" },
    { answers: { focused: -25_204 }, read: null, label: "elle l'est dès la première question" },
    { answers: { focused: -25_212 }, read: null, label: "aucun champ n'a le clavier" },
  ])("distingue ce que l'accessibilité répond : $label", ({ answers, read }) => {
    // Sans réponse, rien ne dit que le texte collé a remplacé la sélection.
    expect(playSelection(answers)).toBe(read);
  });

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
      await createMacosBridge(run).sendKeystroke(letter);
      // Arrêté pendant l'attente, le script aurait pu frapper sans qu'on le sache.
      expect(run).toHaveBeenCalledWith(keystrokeScript(letter), {
        language: "JavaScript",
        timeoutMs: 5000,
      });

      const { typed, waited } = playKeystroke(letter, { heldFor: 1100 });

      expect(waited).toBeGreaterThanOrEqual(1100);
      expect(typed).toEqual([["System Events", letter, { using: "command down" }]]);
    },
  );

  it("ne tape rien quand elles restent enfoncées, et le dit", async () => {
    // ⌘V partait au bout de 600 ms avec Contrôle enfoncé : ⌘⌃V, que
    // l'application ignore, et le remplacement était annoncé comme fait.
    const { typed, answer, waited } = playKeystroke("v", { heldFor: 60_000 });
    expect(typed).toEqual([]);
    expect(waited).toBeLessThan(2100);

    const bridge = createMacosBridge(() => Promise.resolve(answer));
    const failure = await bridge.sendKeystroke("v").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NothingTypedError);
    expect(failure).not.toBeInstanceOf(DisturbedError);
    expect((failure as Error).message).toBe(t("main.keysHeld"));
  });

  it.each([
    { event: 1, what: "un clic" },
    { event: 3, what: "un clic droit" },
    { event: 10, what: "une touche" },
    // ⌘Tab change d'application quand on relâche Commande.
    { event: 12, what: "⌘ relâchée" },
  ])("ne tape rien après $what depuis la vérification", async ({ event }) => {
    const before = { event, checkedAgo: 200, actedAgo: 300 };
    expect(playKeystroke("v", before).typed).toHaveLength(1);

    const { typed, answer } = playKeystroke("v", { event, checkedAgo: 200, actedAgo: 50 });
    expect(typed).toEqual([]);

    const bridge = createMacosBridge(() => Promise.resolve(answer));
    await expect(bridge.sendKeystroke("v", 1)).rejects.toBeInstanceOf(DisturbedError);
  });

  it("ramène au premier plan le processus lu, pas un homonyme", async () => {
    // Deux apps Electron en développement s'appellent toutes deux « Electron » :
    // par le nom, System Events prend la première, et ⌘V part dans la mauvaise.
    const systemEvents = fakeSystemEvents([
      { id: 41, name: "Electron" },
      { id: 87, name: "Electron" },
      { id: 90, name: "Requigami" },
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
      { id: 90, name: "Requigami" },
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

  it("ramène l'application même quand System Events la dit encore devant", async () => {
    // Un clic dans la capsule passe Requigami devant sans lui donner la barre des
    // menus : System Events nomme toujours la source, qui n'a plus le clavier.
    const systemEvents = fakeSystemEvents([{ id: 12, name: "Notes" }]);
    const bridge = createMacosBridge(systemEvents.run);
    await bridge.frontmostApp();

    await expect(bridge.activateApp("Notes")).resolves.toBe(true);

    expect(systemEvents.scripts).toContain(bringToFrontScript(12));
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
    const systemEvents = fakeSystemEvents([
      { id: 12, name: "Notes" },
      { id: 90, name: "Mail" },
    ]);
    const bridge = createMacosBridge((script) =>
      script.includes("set frontmost of")
        ? Promise.reject(new Error("Not authorized to send Apple events. (-1743)"))
        : systemEvents.run(script),
    );
    await bridge.frontmostApp();
    systemEvents.bringToFront(90);

    await expect(bridge.activateApp("Notes")).rejects.toThrow("-1743");
  });

  it("nomme Warp, dont le programme s'appelle « stable »", async () => {
    // Le bandeau disait « Collé dans stable ».
    const bridge = createMacosBridge(fakeSystemEvents([{ id: 31, name: "stable" }]).run);

    const app = await bridge.frontmostApp();

    expect(app).toBe("Warp");
    expect(isTerminal(app)).toBe(true);
    await expect(bridge.activateApp(app)).resolves.toBe(true);
  });

  it("se vérifie avec la question d'une capture, sans toucher à l'application retenue", async () => {
    // Le Diagnostic posait une autre question : elle réussissait quand la
    // lecture de chaque capture échouait, et il annonçait un remplacement
    // possible.
    const systemEvents = fakeSystemEvents([
      { id: 12, name: "Electron" },
      { id: 87, name: "Electron" },
    ]);
    const bridge = createMacosBridge(systemEvents.run);
    await bridge.frontmostApp();
    systemEvents.bringToFront(87);

    await bridge.probe();

    expect(systemEvents.scripts).toEqual([FRONTMOST_PROCESS_SCRIPT, FRONTMOST_PROCESS_SCRIPT]);
    await bridge.activateApp("Electron");
    expect(systemEvents.frontmost()).toBe(12);
  });

  it("échoue à la vérification comme une capture échouerait", async () => {
    const failure = new Error("System Events got an error: Can’t get unix id. (-1728)");
    const bridge = createMacosBridge(() => Promise.reject(failure));

    await expect(bridge.probe()).rejects.toBe(failure);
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
  // Le vrai osascript, que `tests/setup.ts` cache : rien ici n'agit sur une application.
  beforeEach(() => {
    vi.stubEnv("PATH", "/usr/bin");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["la lecture de la sélection", READ_SELECTION_SCRIPT],
    ["⌘C", keystrokeScript("c")],
    ["⌘V", keystrokeScript("v", 1_798_800_000_000)],
  ])("le script de %s compile tel qu'il part à osascript", (_label, script) => {
    // Une faute de syntaxe ne se verrait qu'au premier raccourci d'un
    // utilisateur : osacompile la voit avant.
    const folder = mkdtempSync(join(tmpdir(), "requigami-osa-"));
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

  it("CoreGraphics répond à la frappe sans aucune permission", () => {
    // Le vrai script, sauf sa dernière ligne : la frappe demande l'Accessibilité.
    const script = keystrokeScript("v", Date.now()).replace(
      /Application\("System Events"\).*/,
      'return "typed";',
    );

    const answer = execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script]);

    // Quelqu'un peut se servir du Mac pendant les essais.
    expect(["typed", "held", "disturbed"]).toContain(answer.toString().trim());
  });

  it.each([
    ["du processus au premier plan", FRONTMOST_PROCESS_SCRIPT],
    ["qui le ramène au premier plan", bringToFrontScript(123)],
  ])("l'AppleScript %s compile", (_label, script) => {
    const folder = mkdtempSync(join(tmpdir(), "requigami-osa-"));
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

  // Le code qui finit le message d'osascript est tout ce qui dit quelle
  // permission manque : les mots, eux, sont dans la langue du système.
  it.each([
    { language: "AppleScript", script: 'error "Refusé." number -1743', expected: "automation" },
    { language: "AppleScript", script: 'error "Refusé." number 1002', expected: "accessibility" },
    { language: "AppleScript", script: 'error "Refusé." number -25211', expected: "accessibility" },
    { language: "AppleScript", script: 'error "unix id = 11002" number -1728', expected: null },
    {
      language: "JavaScript",
      script: 'throw Object.assign(new Error("Refusé."), { errorNumber: -1743 });',
      expected: "automation",
    },
  ] as const)("$language, $script : $expected", async ({ language, script, expected }) => {
    const failure = await createOsascriptRunner()(script, { language }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(Error);
    expect(permissionOf(failure)).toBe(expected);
  });

  it.each(["AppleScript", "JavaScript"] as const)(
    "ne garde du message que ce qui dit la cause, en %s",
    async (language) => {
      const script =
        language === "AppleScript"
          ? 'error "Application introuvable." number -1728'
          : 'throw Object.assign(new Error("Application introuvable."), { errorNumber: -1728 });';

      await expect(createOsascriptRunner()(script, { language })).rejects.toThrow(
        /^Application introuvable\. \(-1728\)$/,
      );
    },
  );

  it("dit que macOS n'a pas répondu, au lieu de citer le script arrêté", async () => {
    // Le premier raccourci d'une installation tombe ici : macOS demande
    // l'Automatisation, et la question attend la réponse de la personne.
    const failure = await createOsascriptRunner()("delay 30", { timeoutMs: 200 }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(MacosNoAnswerError);
    expect((failure as Error).message).toBe(t("main.macosNoAnswer"));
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
