import { describe, expect, it } from "vitest";
import { t } from "@/apps/desktop/main/i18n.js";
import { NothingTypedError } from "@/apps/desktop/main/native-bridge.js";
import { createWindowsBridge } from "@/apps/desktop/main/windows-bridge.js";
import type { AskWindows, WindowsSource } from "@/apps/desktop/main/windows-helper.js";

const NOTEPAD: WindowsSource = {
  process: 4242,
  name: "notepad",
  window: 657432,
  windowClass: "Notepad",
};

const CTRL_C = { held: 0x11, pressed: 0x43 };
const CTRL_V = { held: 0x11, pressed: 0x56 };
const CTRL_INSERT = { held: 0x11, pressed: 0x2d };
const SHIFT_INSERT = { held: 0x10, pressed: 0x2d };

/** Un bridge sur un assistant qui trouve ces fenêtres devant, l'une après l'autre. */
function bridgeOver(...inFront: (WindowsSource | Error | null)[]) {
  const asked: [command: string, parameters: object][] = [];
  const ask = async (command: string, parameters: object): Promise<unknown> => {
    asked.push([command, parameters]);
    if (command === "selection") return await Promise.resolve("le texte choisi");
    if (command !== "source") return true;
    const source = inFront.shift();
    if (source instanceof Error) throw source;
    return source;
  };
  return { asked, bridge: createWindowsBridge(ask as AskWindows) };
}

describe("Windows desktop bridge", () => {
  it("mémorise la fenêtre exacte de la source et la réactive", async () => {
    const { asked, bridge } = bridgeOver(NOTEPAD);

    await expect(bridge.frontmostApp()).resolves.toBe("notepad");
    await expect(bridge.activateApp("notepad", 750)).resolves.toBe(true);

    expect(asked).toEqual([
      ["source", {}],
      ["activate", { window: 657432, process: 4242, limit: 750 }],
    ]);
  });

  it("ne tente pas d'activer une application que ce bridge n'a pas observée", async () => {
    const { asked, bridge } = bridgeOver();

    await expect(bridge.activateApp("notepad")).resolves.toBe(false);
    expect(asked).toEqual([]);
  });

  it("met à jour la cible si une nouvelle fenêtre du même processus est capturée", async () => {
    const { asked, bridge } = bridgeOver(NOTEPAD, { ...NOTEPAD, process: 99, window: 222 });

    await bridge.frontmostApp();
    await bridge.frontmostApp();
    await bridge.activateApp("notepad");

    expect(asked.at(-1)).toEqual(["activate", { window: 222, process: 99, limit: 1500 }]);
  });

  it("se vérifie avec la question d'une capture, sans changer la fenêtre retenue", async () => {
    // Le Diagnostic annonçait un remplacement possible sans rien demander à
    // l'assistant, même quand il ne démarrait pas.
    const { asked, bridge } = bridgeOver(NOTEPAD, { ...NOTEPAD, window: 222 }, null);
    await bridge.frontmostApp();

    await bridge.probe();
    await bridge.activateApp("notepad");
    await expect(bridge.probe()).rejects.toThrow(t("main.windowsNoActiveWindow"));

    expect(asked[1]).toEqual(["source", {}]);
    expect(asked[2]).toEqual(["activate", { window: 657432, process: 4242, limit: 1500 }]);
  });

  it("lit la sélection, sans attendre longtemps une application qui ne répond pas", async () => {
    const { asked, bridge } = bridgeOver();

    await expect(bridge.readSelection()).resolves.toBe("le texte choisi");
    expect(asked).toEqual([["selection", { limit: 800 }]]);
  });
});

describe("les touches envoyées sous Windows", () => {
  it("copie et colle avec Ctrl+C et Ctrl+V dans une application", async () => {
    const { asked, bridge } = bridgeOver(NOTEPAD);

    await bridge.frontmostApp();
    await bridge.sendKeystroke("c");
    await bridge.sendKeystroke("v");

    expect(asked.slice(1)).toEqual([
      ["press", CTRL_C],
      ["press", CTRL_V],
    ]);
  });

  it.each([
    ["la console classique", "ConsoleWindowClass"],
    ["Windows Terminal", "CASCADIA_HOSTING_WINDOW_CLASS"],
    ["Git Bash", "mintty"],
    ["PuTTY", "PuTTY"],
  ])(
    "n'envoie jamais Ctrl+C dans %s, qui interromprait la commande",
    async (_name, windowClass) => {
      const { asked, bridge } = bridgeOver({ ...NOTEPAD, windowClass });

      await bridge.frontmostApp();
      await bridge.sendKeystroke("c");
      await bridge.sendKeystroke("v");

      expect(asked.slice(1)).toEqual([
        ["press", CTRL_INSERT],
        ["press", SHIFT_INSERT],
      ]);
    },
  );

  it("dit qu'une touche du raccourci est restée enfoncée, au lieu de croire avoir collé", async () => {
    const ask = (command: string): Promise<unknown> =>
      Promise.resolve(command === "source" ? NOTEPAD : false);
    const bridge = createWindowsBridge(ask as AskWindows);

    const failure = await bridge.sendKeystroke("v").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(NothingTypedError);
    expect((failure as Error).message).toBe(t("main.keysHeld"));
  });

  it.each([
    ["que Windows n'a pas donnée", new Error("délai dépassé"), "délai dépassé"],
    ["qui n'existe pas", null, t("main.windowsNoActiveWindow")],
  ])("n'envoie rien vers une fenêtre %s, et dit pourquoi", async (_label, answer, reason) => {
    const { asked, bridge } = bridgeOver(NOTEPAD, answer);

    await bridge.frontmostApp();
    await expect(bridge.frontmostApp()).rejects.toThrow(reason);
    await expect(bridge.readSelection()).rejects.toThrow(reason);
    await expect(bridge.sendKeystroke("c")).rejects.toThrow(reason);

    expect(asked.map(([command]) => command)).toEqual(["source", "source"]);
  });

  it("choisit les touches selon la fenêtre ramenée, pas selon la dernière lue", async () => {
    const terminal = { ...NOTEPAD, name: "WindowsTerminal", windowClass: "ConsoleWindowClass" };
    const { asked, bridge } = bridgeOver(terminal, NOTEPAD);

    await bridge.frontmostApp();
    await bridge.frontmostApp();
    await bridge.activateApp("WindowsTerminal");
    await bridge.sendKeystroke("v");

    expect(asked.at(-1)).toEqual(["press", SHIFT_INSERT]);
  });
});
