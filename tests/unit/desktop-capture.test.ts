import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  CAPTURE_SENTINEL_FOR_TESTS,
  captureSelection,
  replaceSelection,
  type CaptureDependencies,
} from "@/apps/desktop/main/capture.js";
import { CaptureService } from "@/apps/desktop/main/capture-service.js";
import { releaseKeyboard } from "@/apps/desktop/main/focus.js";
import { t } from "@/apps/desktop/main/i18n.js";
import {
  createUnsupportedBridge,
  type DesktopNativeBridge,
} from "@/apps/desktop/main/native-bridge.js";
import {
  createBridge,
  createDeps,
  FakeClipboard,
  PLAIN_TEXT,
  SourceApp,
} from "./desktop-capture-harness.js";

const SENTINEL = CAPTURE_SENTINEL_FOR_TESTS;
/** Ce que la capture avait lu, par une copie. */
const CAPTURED = { text: "texte d'origine", exposed: null };
/** Une capsule ouverte sans sélection : le résultat va au curseur. */
const NOTHING = { text: "", exposed: null };

describe("captureSelection (DESKTOP.md §5.1)", () => {
  it("capture la sélection et restaure le presse-papiers", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("contenu original");
    const deps = createDeps(clipboard);
    // The target app answers ⌘C while the sentinel is in place.
    deps.sendKeystroke = (letter) => {
      deps.sentKeystrokes.push(letter);
      clipboard.appCopy("texte sélectionné");
      return Promise.resolve();
    };

    const outcome = await captureSelection(deps);

    expect(outcome).toEqual({ text: "texte sélectionné" });
    expect(deps.sentKeystrokes).toEqual(["c"]);
    expect(clipboard.currentText).toBe("contenu original");
  });

  it("distingue « aucune sélection » grâce à la sentinelle, et propose le texte copié", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("contenu original");
    const deps = createDeps(clipboard);

    const outcome = await captureSelection(deps);

    expect(outcome).toEqual({
      empty: true,
      reason: "no selection",
      clipboardText: "contenu original",
    });
    expect(clipboard.currentText).toBe("contenu original");
  });

  it("ne prend pas pour une sélection la ligne que VS Code copie quand rien n'est choisi", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("contenu original");
    clipboard.copiedWholeLine = true;
    const deps = createDeps(clipboard, new SourceApp(clipboard, "  const ligne = entière;\n"));

    await expect(captureSelection(deps)).resolves.toEqual({
      empty: true,
      reason: "no selection",
      clipboardText: "contenu original",
    });
    expect(clipboard.currentText).toBe("contenu original");
  });

  it("ne propose rien quand le presse-papiers n'a pas de texte", async () => {
    const clipboard = new FakeClipboard();
    const deps = createDeps(clipboard);

    const outcome = await captureSelection(deps);

    expect(outcome).toEqual({ empty: true, reason: "no selection" });
  });

  it("refuse un presse-papiers non textuel sans y toucher", async () => {
    const clipboard = new FakeClipboard();
    clipboard.seedImage();
    const deps = createDeps(clipboard);

    const outcome = await captureSelection(deps);

    expect(outcome).toEqual({ empty: true, reason: "clipboard is not text" });
    expect(deps.sentKeystrokes).toEqual([]);
    expect(clipboard.writes).toEqual([]);
    expect(clipboard.availableFormats()).toEqual(["public.png"]);
  });

  it("rend un presse-papiers riche avec tous ses formats, pas en texte brut", async () => {
    // Seul le texte était sauvegardé : chaque copie de secours transformait un
    // texte mis en forme, copié depuis Word ou une page web, en texte brut.
    const clipboard = new FakeClipboard();
    clipboard.seedRichText("titre en gras");
    const deps = createDeps(clipboard);
    deps.sendKeystroke = () => {
      clipboard.appCopy("sélection");
      return Promise.resolve();
    };

    await captureSelection(deps);

    expect(clipboard.currentText).toBe("titre en gras");
    expect(clipboard.availableFormats()).toEqual([PLAIN_TEXT, "public.html"]);
  });

  it("restaure le presse-papiers même quand la frappe échoue", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("contenu original");
    const deps = createDeps(clipboard);
    deps.sendKeystroke = () => Promise.reject(new Error("osascript KO"));

    // Ne rejette plus : une capture impossible se rend comme une capture vide,
    // sinon le raccourci global n'ouvrait rien du tout. La raison est portée
    // par le résultat plutôt que par une exception.
    const outcome = await captureSelection(deps);
    expect(outcome).toMatchObject({ empty: true, clipboardText: "contenu original" });
    expect("reason" in outcome ? outcome.reason : "").toContain("osascript KO");
    expect(clipboard.currentText).toBe("contenu original");
  });

  it("la sentinelle est encadrée de NUL pour ne jamais entrer en collision", () => {
    expect(SENTINEL).toBe("\u0000requigami-desktop-sentinel\u0000");
  });
});

describe("lecture directe de la sélection, la copie en secours", () => {
  it("lit la sélection par l'accessibilité sans toucher au presse-papiers", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("contenu original");
    clipboard.writes.length = 0;
    const deps = createDeps(clipboard);
    deps.readSelection = () => Promise.resolve("  texte lu tel quel\n");

    const outcome = await captureSelection(deps);

    // Les espaces et le retour final font partie de la sélection : le
    // remplacement doit les rendre, donc la capture ne les retire pas.
    const text = "  texte lu tel quel\n";
    expect(outcome).toEqual({ text, exposed: text });
    expect(deps.sentKeystrokes).toEqual([]);
    expect(clipboard.writes).toEqual([]);
  });

  it.each([
    ["\\r\\n", "un\r\ndeux\r\n"],
    ["\\r seul", "un\rdeux\r"],
  ])("rend avec \\n une sélection Windows lue avec %s", async (_label, selection) => {
    const deps = createDeps(new FakeClipboard());
    deps.readSelection = () => Promise.resolve(selection);

    await expect(captureSelection(deps)).resolves.toMatchObject({ text: "un\ndeux\n" });
  });

  it.each([
    ["ne répond pas", () => Promise.resolve(null)],
    ["répond vide", () => Promise.resolve("")],
    ["répond des blancs", () => Promise.resolve(" \n ")],
    ["rend un emoji comme une image", () => Promise.resolve("à demain \uFFFC !")],
    ["échoue", () => Promise.reject(new Error("AX indisponible"))],
  ] as const)("copie quand l'accessibilité %s", async (_label, readSelection) => {
    // Certaines applications annoncent une sélection vide alors que du texte
    // est sélectionné : seule la copie tranche.
    const clipboard = new FakeClipboard();
    const deps = createDeps(clipboard);
    deps.readSelection = readSelection;
    deps.sendKeystroke = (letter) => {
      deps.sentKeystrokes.push(letter);
      clipboard.appCopy("sélection copiée");
      return Promise.resolve();
    };

    const outcome = await captureSelection(deps);

    expect(outcome).toMatchObject({ text: "sélection copiée" });
    expect(deps.sentKeystrokes).toEqual(["c"]);
  });

  it.each([
    [
      "une image occupe le presse-papiers",
      (clipboard: FakeClipboard): void => {
        clipboard.seedImage();
      },
    ],
    ["l'application ne répond pas à la copie", () => undefined],
  ])("garde le texte autour d'une image quand %s", async (_label, prepare) => {
    // Sans la copie, le texte lu reste la bonne sélection : la refuser ouvrait
    // une capsule vide, avec l'ancien presse-papiers dans le champ.
    const clipboard = new FakeClipboard();
    prepare(clipboard);
    const deps = createDeps(clipboard);
    deps.readSelection = () => Promise.resolve("à demain \uFFFC!");

    await expect(captureSelection(deps)).resolves.toMatchObject({ text: "à demain !" });
  });

  it("ne rend pas une image seule comme du texte", async () => {
    const deps = createDeps(new FakeClipboard());
    deps.readSelection = () => Promise.resolve("\uFFFC");

    await expect(captureSelection(deps)).resolves.toEqual({ empty: true, reason: "no selection" });
  });
});

describe("un presse-papiers qu'un autre programme tient", () => {
  /** L'application source répond à ⌘C par sa sélection. */
  function copies(deps: ReturnType<typeof createDeps>, clipboard: FakeClipboard): void {
    deps.sendKeystroke = (letter) => {
      deps.sentKeystrokes.push(letter);
      clipboard.appCopy("sélection");
      return Promise.resolve();
    };
  }

  it("réessaie, et ne prend pas l'ancien contenu pour la sélection", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("copié ce matin");
    const deps = createDeps(clipboard);
    copies(deps, clipboard);
    clipboard.heldFor = 2;

    await expect(captureSelection(deps)).resolves.toEqual({ text: "sélection" });
    expect(clipboard.currentText).toBe("copié ce matin");
  });

  it("renonce sans frapper quand il n'est jamais rendu", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("copié ce matin");
    const deps = createDeps(clipboard);
    copies(deps, clipboard);
    clipboard.heldFor = Infinity;

    await expect(captureSelection(deps)).resolves.toEqual({
      empty: true,
      reason: "another program is using the clipboard",
      clipboardText: "copié ce matin",
    });
    expect(deps.sentKeystrokes).toEqual([]);
  });

  it("rend le contenu d'origine dès qu'il le peut", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("copié ce matin");
    const deps = createDeps(clipboard);
    deps.sendKeystroke = () => {
      clipboard.appCopy("sélection");
      clipboard.heldFor = 2;
      return Promise.resolve();
    };

    await captureSelection(deps);

    expect(clipboard.currentText).toBe("copié ce matin");
  });

  it.each(["copié ce matin", ""])(
    "capture sur Windows, où la sentinelle se relit vide (avant : « %s »)",
    async (before) => {
      const clipboard = new FakeClipboard();
      if (before !== "") clipboard.writeText(before);
      clipboard.stopsAtNul = true;
      const deps = createDeps(clipboard);
      copies(deps, clipboard);

      await expect(captureSelection(deps)).resolves.toEqual({ text: "sélection" });
      expect(clipboard.currentText).toBe(before);
    },
  );

  it("ne colle jamais l'ancien contenu à la place du résultat", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("copié ce matin");
    const source = new SourceApp(clipboard, CAPTURED.text);
    const deps = createDeps(clipboard, source);
    const refused = async (): Promise<void> => {
      await expect(replaceSelection("résultat", "Word", deps, CAPTURED)).rejects.toThrow(
        "another program is using the clipboard",
      );
    };
    clipboard.heldFor = Infinity;
    await refused();

    // Pris seulement après la vérification, au moment d'y écrire le résultat.
    clipboard.heldFor = 0;
    const write = clipboard.writeText.bind(clipboard);
    clipboard.writeText = (text) => {
      if (text !== "résultat") write(text);
    };
    await refused();

    expect(source.pasted).toEqual([]);
  });
});

describe("replaceSelection (DESKTOP.md §5.2)", () => {
  it("réactive, confirme, relit la sélection, colle dessus, puis restaure", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("presse-papiers utilisateur");
    const source = new SourceApp(clipboard, CAPTURED.text);
    const deps = createDeps(clipboard, source);
    deps.activateApp = (name) => {
      source.typed.push(name);
      return Promise.resolve(true);
    };

    const outcome = await replaceSelection("résultat reformulé", "TextEdit", deps, CAPTURED);

    expect(outcome).toEqual({ applied: true });
    expect(source.typed).toEqual(["TextEdit", "c", "v"]);
    expect(source.pasted).toEqual([{ over: CAPTURED.text, text: "résultat reformulé" }]);
    expect(clipboard.currentText).toBe("presse-papiers utilisateur");
  });

  it("rend le presse-papiers même après un résultat écrit avec \\r\\n", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("presse-papiers utilisateur");

    await replaceSelection("un\r\ndeux", "TextEdit", createDeps(clipboard), NOTHING);

    expect(clipboard.writes.at(-1)).toBe("un\ndeux");
    expect(clipboard.currentText).toBe("presse-papiers utilisateur");
  });

  it("rend aussi les formats riches après le collage", async () => {
    const clipboard = new FakeClipboard();
    clipboard.seedRichText("texte mis en forme");
    const deps = createDeps(clipboard);

    await replaceSelection("résultat", "TextEdit", deps, NOTHING);

    expect(clipboard.currentText).toBe("texte mis en forme");
    expect(clipboard.availableFormats()).toEqual([PLAIN_TEXT, "public.html"]);
  });

  it("laisse la fenêtre devenir active avant de frapper", async () => {
    // `activateApp` confirme que le processus est au premier plan, pas que sa
    // fenêtre accepte les frappes. ⌘V envoyé dans la foulée atterrissait dans
    // la fenêtre précédente — la capsule — et la sélection restait intacte,
    // pendant que le remplacement se déclarait réussi.
    const clipboard = new FakeClipboard();
    clipboard.writeText("presse-papiers utilisateur");
    const deps = createDeps(clipboard);
    const order: string[] = [];
    deps.activateApp = () => {
      order.push("activate");
      return Promise.resolve(true);
    };
    deps.wait = (ms) => {
      order.push(`wait:${String(ms)}`);
      return Promise.resolve();
    };
    deps.sendKeystroke = () => {
      order.push("keystroke");
      return Promise.resolve();
    };
    deps.activateSettleMs = 7;

    await replaceSelection("résultat", "TextEdit", deps, NOTHING);

    expect(order.slice(0, 3)).toEqual(["activate", "wait:7", "keystroke"]);
  });

  it("ne reprend pas un presse-papiers que l'utilisateur a changé entre-temps", async () => {
    // Le presse-papiers est rendu après le collage. Si quelqu'un a copié autre
    // chose pendant ce battement, le lui écraser lui prend son contenu.
    const clipboard = new FakeClipboard();
    clipboard.writeText("presse-papiers utilisateur");
    const deps = createDeps(clipboard);
    deps.sendKeystroke = (letter) => {
      if (letter === "v") clipboard.writeText("copié pendant le collage");
      return Promise.resolve();
    };

    const outcome = await replaceSelection("résultat", "TextEdit", deps, NOTHING);

    expect(outcome).toEqual({ applied: true });
    expect(clipboard.currentText).toBe("copié pendant le collage");
  });

  it("ne colle jamais sans confirmation du basculement", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("presse-papiers utilisateur");
    const deps = createDeps(clipboard);
    deps.activateApp = () => Promise.resolve(false);

    await expect(replaceSelection("résultat", "AppInjouable", deps, CAPTURED)).rejects.toThrow(
      "source app did not come back to the front",
    );
    expect(deps.sentKeystrokes).toEqual([]);
    // C'est la capsule qui copie le résultat, quand elle revient avec la raison.
    expect(clipboard.currentText).toBe("presse-papiers utilisateur");
  });

  describe("quand l'application laisse lire la sélection après le collage", () => {
    async function replaceReading(
      reads: (string | null)[],
      { captured = "texte d'origine", result = "résultat", lent = vi.fn() } = {},
    ): Promise<{ outcome: unknown; reads: number; clipboard: string }> {
      const clipboard = new FakeClipboard();
      clipboard.writeText("presse-papiers utilisateur");
      const deps = createDeps(clipboard);
      let done = 0;
      deps.readSelection = () => {
        // Une fois avant de coller, et c'est encore la même.
        if (deps.sentKeystrokes.length === 0) return Promise.resolve(captured);
        expect(deps.sentKeystrokes).toEqual(["v"]);
        done += 1;
        return Promise.resolve(reads[done - 1] ?? null);
      };
      deps.later = lent;
      const selection = { text: captured, exposed: captured };
      const outcome = await replaceSelection(result, "Safari", deps, selection);
      return { outcome, reads: done, clipboard: clipboard.currentText };
    }

    it("dit que rien n'a changé dans un texte qu'on ne peut pas modifier", async () => {
      // Une page web, un PDF ou un message reçu ignorent ⌘V sans le dire : le
      // résultat était perdu et le remplacement annoncé comme fait.
      const { outcome, clipboard } = await replaceReading(["texte d'origine", "texte d'origine"]);

      expect(outcome).toEqual({ applied: false, reason: "this text cannot be edited" });
      expect(clipboard).toBe("presse-papiers utilisateur");
    });

    it("laisse le temps d'insérer un long texte avant de conclure", async () => {
      const { outcome, reads } = await replaceReading(["texte d'origine", ""]);

      expect(outcome).toEqual({ applied: true, confirmed: true });
      expect(reads).toBe(2);
    });

    it.each([
      ["le curseur suit le texte collé", ""],
      ["autre chose est sélectionné", "résultat"],
    ])("confirme quand %s", async (_label, read) => {
      const { outcome, reads, clipboard } = await replaceReading([read]);

      expect(outcome).toEqual({ applied: true, confirmed: true });
      expect(reads).toBe(1);
      expect(clipboard).toBe("presse-papiers utilisateur");
    });

    it.each([
      { when: "à la première question", reads: [null] },
      { when: "à la seconde", reads: ["texte d'origine", null] },
    ])("ne confirme rien quand l'application ne répond pas $when", async ({ reads }) => {
      // Occupée, elle n'a pas encore collé : annoncé comme fait, le
      // remplacement lui reprenait le résultat avant qu'elle ne le lise.
      const lent = vi.fn();

      const { outcome, clipboard } = await replaceReading(reads, { lent });

      expect(outcome).toEqual({ applied: true });
      expect(lent).toHaveBeenCalledOnce();
      expect(clipboard).toBe("résultat");
    });

    it("confirme sans relire un résultat identique au texte d'origine", async () => {
      const { outcome, reads } = await replaceReading(["pareil"], {
        captured: "pareil",
        result: "pareil",
      });

      expect(outcome).toEqual({ applied: true });
      expect(reads).toBe(0);
    });
  });
});

describe("CaptureService", () => {
  it("trigger mémorise l'app source AVANT la capture, puis conserve le résultat", async () => {
    const clipboard = new FakeClipboard();
    const service = new CaptureService({ bridge: createBridge(clipboard), clipboard });

    const stashed = await service.trigger();

    expect(stashed).toEqual({ text: "sélection", sourceApp: "TextEdit" });
    await expect(service.selection()).resolves.toEqual({
      text: "sélection",
      sourceApp: "TextEdit",
    });
    expect(service.sourceApp).toBe("TextEdit");
  });

  it("passe par la lecture directe du pont natif avant toute copie", async () => {
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    const keystrokes: string[] = [];
    bridge.readSelection = () => Promise.resolve("lu par l'accessibilité");
    bridge.sendKeystroke = (letter) => {
      keystrokes.push(letter);
      return Promise.resolve();
    };
    const service = new CaptureService({ bridge, clipboard });

    await expect(service.trigger()).resolves.toEqual({
      text: "lu par l'accessibilité",
      sourceApp: "TextEdit",
    });
    expect(keystrokes).toEqual([]);
  });

  it("garde le texte capturé quand l'app source n'a pas pu être identifiée", async () => {
    // Le texte était jeté sans un mot : la capsule s'ouvrait vide alors que la
    // sélection avait bien été lue.
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    const failure = new Error("délai dépassé");
    bridge.frontmostApp = () => Promise.reject(failure);
    const service = new CaptureService({ bridge, clipboard });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(service.trigger()).resolves.toEqual({ text: "sélection", sourceApp: null });
    // « application source inconnue » ne dit pas pourquoi : le journal, si.
    expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
    logged.mockRestore();
  });

  it("garde le texte copié à proposer quand rien n'est sélectionné", async () => {
    const clipboard = new FakeClipboard();
    clipboard.writeText("texte copié plus tôt");
    const bridge = createBridge(clipboard);
    bridge.sendKeystroke = () => Promise.resolve();
    const service = new CaptureService({ bridge, clipboard });

    // L'application aussi : ce que l'on écrira pourra y être collé.
    await expect(service.trigger()).resolves.toEqual({
      empty: true,
      reason: "no selection",
      clipboardText: "texte copié plus tôt",
      sourceApp: "TextEdit",
    });
  });

  it("sans trigger, annonce une capsule en saisie libre", async () => {
    const service = new CaptureService({
      bridge: createBridge(new FakeClipboard()),
      clipboard: new FakeClipboard(),
    });

    await expect(service.selection()).resolves.toEqual({ empty: true, sourceApp: null });
  });

  it("replace refuse quand l'app source est inconnue", async () => {
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    bridge.frontmostApp = () => Promise.reject(new Error("automation refusée"));
    const service = new CaptureService({ bridge, clipboard });

    const outcome = await service.replace("résultat");

    expect(outcome).toEqual({ applied: false, reason: "source app unknown" });
  });

  it("replace réinjecte dans l'app mémorisée, pas dans l'app au premier plan", async () => {
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    const activated: string[] = [];
    bridge.activateApp = (name) => {
      activated.push(name);
      return Promise.resolve(true);
    };
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();

    const outcome = await service.replace("résultat");

    expect(outcome.applied).toBe(true);
    expect(activated).toEqual(["TextEdit"]);
  });

  it("un remplacement qui échoue rend la main au lieu de rejeter", async () => {
    // Une application quittée entre-temps, une permission retirée : le rejet
    // laissait la capsule cachée, avec le résultat et le message dedans.
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();
    bridge.activateApp = () => Promise.reject(new Error("TextEdit n'existe plus"));

    const outcome = await service.replace("résultat");

    expect(outcome).toEqual({
      applied: false,
      reason: "replacement failed: TextEdit n'existe plus",
    });
  });

  it("un remplacement refusé par macOS nomme le réglage à ouvrir", async () => {
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();
    bridge.sendKeystroke = () =>
      Promise.reject(new Error("osascript is not allowed to send keystrokes. (1002)"));

    const outcome = await service.replace("résultat");

    expect(outcome.applied).toBe(false);
    expect(outcome.reason).toContain("Accessibility");
    // Nommée aussi en clair, pour que la capsule ouvre le bon volet.
    expect(outcome.permission).toBe("accessibility");
  });

  it("une application source inconnue faute d'Automatisation le dit au remplacement", async () => {
    // Sans Automatisation, `frontmostApp` échoue dès la capture : la source
    // reste inconnue, et le remplacement s'arrêtait sur « source inconnue »
    // sans jamais nommer la vraie cause.
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    bridge.frontmostApp = () => Promise.reject(new Error("execution error: ... (-1743)"));
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();

    const outcome = await service.replace("résultat");

    expect(outcome).toMatchObject({ applied: false, permission: "automation" });
  });

  it("une erreur qui n'est pas une permission n'en invente pas une", async () => {
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();
    bridge.sendKeystroke = () => Promise.reject(new Error("timeout"));

    const outcome = await service.replace("résultat");

    expect(outcome.applied).toBe(false);
    expect(outcome.permission).toBeUndefined();
  });
});

describe("CaptureService : une capture et un collage ne se mêlent pas", () => {
  it("deux appuis rapprochés ne lancent qu'une capture", async () => {
    // Deux captures simultanées sauvegardaient et restauraient le presse-papiers
    // l'une par-dessus l'autre : il pouvait finir par contenir la sentinelle.
    const clipboard = new FakeClipboard();
    clipboard.writeText("contenu utilisateur");
    const bridge = createBridge(clipboard);
    let copies = 0;
    bridge.sendKeystroke = (letter) => {
      if (letter === "c") {
        copies += 1;
        clipboard.appCopy("sélection");
      }
      return Promise.resolve();
    };
    const service = new CaptureService({ bridge, clipboard });

    const [first, second] = await Promise.all([service.trigger(), service.trigger()]);

    expect(copies).toBe(1);
    expect(first).toEqual({ text: "sélection", sourceApp: "TextEdit" });
    // Rien à ouvrir pour le second : deux capsules lançaient deux
    // reformulations, payées toutes les deux.
    expect(second).toBeNull();
    expect(clipboard.currentText).toBe("contenu utilisateur");

    await service.trigger();
    expect(copies).toBe(2);
  });

  /** Un collage que le test termine lui-même. */
  function heldPaste(bridge: DesktopNativeBridge, keystrokes: string[]): { finish(): void } {
    const paste = { finish: (): void => undefined };
    const send = bridge.sendKeystroke;
    bridge.sendKeystroke = async (letter) => {
      keystrokes.push(letter);
      if (letter === "v") {
        await new Promise<void>((resolve) => {
          paste.finish = resolve;
        });
      }
      await send(letter);
    };
    return paste;
  }

  it("attend la fin d'un collage avant de capturer", async () => {
    // Les deux empruntent le presse-papiers : mêlés, ils le rendaient dans le
    // désordre, et la sentinelle pouvait être collée sur la sélection.
    const clipboard = new FakeClipboard();
    clipboard.writeText("contenu utilisateur");
    const bridge = createBridge(clipboard);
    const keystrokes: string[] = [];
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();
    const paste = heldPaste(bridge, keystrokes);

    const replacing = service.replace("résultat");
    await vi.waitFor(() => {
      expect(keystrokes).toEqual(["c", "v"]);
    });
    const capturing = service.trigger();
    const settled = service.settled().then(() => keystrokes.push("settled"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(keystrokes).toEqual(["c", "v"]);

    paste.finish();
    await expect(replacing).resolves.toEqual({ applied: true });
    await expect(capturing).resolves.toEqual({ text: "sélection", sourceApp: "TextEdit" });
    await settled;
    expect(keystrokes.filter((key) => key !== "settled")).toEqual(["c", "v", "c"]);
    expect(clipboard.currentText).toBe("contenu utilisateur");
  });

  it("laisse à l'écran la capsule qu'un collage manqué ramène", async () => {
    // Elle porte le message et le résultat : la capture demandée entre-temps
    // les aurait remplacés.
    const clipboard = new FakeClipboard();
    const bridge = createBridge(clipboard);
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();
    bridge.activateApp = () => Promise.resolve(false);

    const replacing = service.replace("résultat");
    const capturing = service.trigger();

    await expect(replacing).resolves.toMatchObject({ applied: false });
    await expect(capturing).resolves.toBeNull();
    await expect(service.trigger()).resolves.toMatchObject({ text: "sélection" });
  });

  it("vérifie le remplacement avec la sélection capturée, sauf dans un terminal", async () => {
    // Un terminal ajoute le texte collé à l'invite et garde sa sélection.
    for (const [app, applied] of [
      ["Safari", false],
      ["Terminal", true],
      ["WindowsTerminal", true],
    ] as const) {
      const clipboard = new FakeClipboard();
      const bridge = createBridge(clipboard);
      bridge.frontmostApp = () => Promise.resolve(app);
      bridge.readSelection = () => Promise.resolve("toujours sélectionné");
      const service = new CaptureService({ bridge, clipboard });
      await service.trigger();

      expect(await service.replace("résultat"), app).toMatchObject({ applied });
    }
  });
});

describe("permission manquante : dégradation, jamais de rejet nu", () => {
  const PERMISSION_ERROR = new Error(
    "36:68: execution error: Erreur dans System Events : osascript n’est pas autorisé à envoyer de saisies. (1002)",
  );

  function refusing(clipboard: FakeClipboard, error = PERMISSION_ERROR): CaptureDependencies {
    return { ...createDeps(clipboard), sendKeystroke: () => Promise.reject(error) };
  }

  it("rend une capture vide au lieu de rejeter", async () => {
    // Sans ce catch, le raccourci global ne faisait rien : la promesse
    // remontait non gérée et la capsule ne s'ouvrait jamais.
    const clipboard = new FakeClipboard();
    clipboard.appCopy("contenu utilisateur");

    const outcome = await captureSelection(refusing(clipboard));

    expect(outcome).toMatchObject({ empty: true });
  });

  it("nomme l'action à faire, pas le programme qui a échoué", async () => {
    const clipboard = new FakeClipboard();
    clipboard.appCopy("contenu utilisateur");

    const outcome = await captureSelection(refusing(clipboard));

    const reason = "reason" in outcome ? outcome.reason : "";
    // « osascript » ne veut rien dire pour quelqu'un qui n'a jamais lancé ce
    // programme ; ce qu'il faut, c'est le chemin dans les réglages.
    expect(reason).toContain("Accessibility");
    expect(reason).not.toContain("osascript");
  });

  it("propose le texte copié même quand la permission manque", async () => {
    // C'est le cas où le secours sert le plus : l'utilisateur copie à la main,
    // la capsule reprend ce texte.
    const clipboard = new FakeClipboard();
    clipboard.appCopy("contenu utilisateur");

    const outcome = await captureSelection(refusing(clipboard));

    expect(outcome).toMatchObject({ clipboardText: "contenu utilisateur" });
  });

  it("rend le presse-papiers intact même quand la capture échoue", async () => {
    const clipboard = new FakeClipboard();
    clipboard.appCopy("contenu utilisateur");

    await captureSelection(refusing(clipboard));

    expect(clipboard.readText()).toBe("contenu utilisateur");
  });

  it("rapporte une panne quelconque sans la masquer", async () => {
    const clipboard = new FakeClipboard();

    const outcome = await captureSelection(refusing(clipboard, new Error("panne inattendue")));

    const reason = "reason" in outcome ? outcome.reason : "";
    expect(reason).toContain("panne inattendue");
  });
});

describe("la raison d'un échec remonte jusqu'à la capsule", () => {
  it("nomme l'Automatisation refusée, distincte de l'Accessibilité", async () => {
    // -1743 est « Not authorized to send Apple events to System Events ». Ce
    // sont deux réglages système différents, dans deux panneaux différents :
    // envoyer quelqu'un dans le mauvais ne mène nulle part.
    const deps = createDeps(new FakeClipboard());
    deps.sendKeystroke = () => Promise.reject(new Error("execution error: ... (-1743)"));

    const outcome = await captureSelection(deps);

    const reason = "reason" in outcome ? outcome.reason : "";
    expect(reason).toContain("Automation");
    expect(reason).not.toContain("Accessibility");
    expect("permission" in outcome ? outcome.permission : undefined).toBe("automation");
  });

  it("dit que Linux n'est pas pris en charge, sans parler d'un programme de macOS", async () => {
    // La capsule affichait « spawn osascript ENOENT » à chaque raccourci.
    const clipboard = new FakeClipboard();
    clipboard.appCopy("texte copié à la main");
    const service = new CaptureService({ bridge: createUnsupportedBridge(), clipboard });

    await expect(service.trigger()).resolves.toMatchObject({
      empty: true,
      reason: expect.stringContaining(t("main.captureUnsupported")) as string,
      clipboardText: "texte copié à la main",
      // Rien où coller : la capsule propose de copier, pas de remplacer.
      sourceApp: null,
    });
  });

  it("le service garde la raison au lieu de la jeter", async () => {
    // Elle était perdue ici : `{ empty: true }` était reconstruit sans elle, et
    // la capsule s'ouvrait en saisie libre sans rien pouvoir expliquer.
    const service = new CaptureService({
      bridge: {
        frontmostApp: () => Promise.resolve("Safari"),
        activateApp: () => Promise.resolve(true),
        readSelection: () => Promise.resolve(null),
        sendKeystroke: () => Promise.reject(new Error("execution error: ... (-1743)")),
        copiesToCheck: true,
        probe: () => Promise.resolve(),
      },
      clipboard: new FakeClipboard(),
    });

    await expect(service.trigger()).resolves.toMatchObject({
      empty: true,
      reason: expect.stringContaining("Automation") as string,
      permission: "automation",
    });
  });
});

describe("Requigami rend le clavier à l'application", () => {
  /**
   * La capsule et le panneau, sur un écran où une seule fenêtre a le clavier.
   * Cachée, celle qui l'avait le laisse à l'autre si elle est restée ouverte et
   * qu'elle l'accepte : c'est ce que macOS fait, mesuré avec de vraies fenêtres.
   */
  function screen({ open, blurs = true }: { open: readonly string[]; blurs?: boolean }) {
    const desk = { keyboard: open.at(-1) ?? "app" };
    const panels = ["capsule", "panel"].map((name) => {
      const events = new EventEmitter();
      const state = { visible: open.includes(name), focusable: true };
      const hide = vi.fn(() => {
        state.visible = false;
        if (desk.keyboard !== name || !blurs) return;
        const heir = panels.find((other) => other.state.visible && other.state.focusable);
        desk.keyboard = heir?.name ?? "app";
        // Electron le dit quelques millisecondes après, jamais dans l'appel.
        setTimeout(() => events.emit("blur"), 2);
      });
      const window = {
        isDestroyed: () => false,
        isVisible: () => state.visible,
        isFocused: () => desk.keyboard === name,
        setFocusable: (focusable: boolean) => {
          state.focusable = focusable;
        },
        once: (event: "blur", listener: () => void) => events.once(event, listener),
        removeListener: (event: "blur", listener: () => void) =>
          events.removeListener(event, listener),
      };
      return { name, state, window, hide, events };
    });
    return { desk, panels };
  }

  function shown(panels: ReturnType<typeof screen>["panels"]): string[] {
    return panels.filter(({ state }) => state.visible).map(({ name }) => name);
  }

  it("cache la fenêtre qui tient le clavier, et attend qu'elle l'ait rendu", async () => {
    const { desk, panels } = screen({ open: ["panel"] });

    await releaseKeyboard(panels);

    expect(desk.keyboard).toBe("app");
    expect(shown(panels)).toEqual([]);
    expect(panels.map(({ events }) => events.listenerCount("blur"))).toEqual([0, 0]);
  });

  it("laisse ouvert un panneau qui n'a pas le clavier", async () => {
    const { desk, panels } = screen({ open: ["panel"] });
    desk.keyboard = "app";

    await releaseKeyboard(panels);

    expect(shown(panels)).toEqual(["panel"]);
  });

  it("sur macOS, l'autre fenêtre restée ouverte ne le prend pas au passage", async () => {
    // Le panneau resté ouvert recevait le clavier de la capsule : ⌘V partait
    // dans Requigami, et le remplacement était annoncé comme fait.
    const { desk, panels } = screen({ open: ["panel", "capsule"] });

    await releaseKeyboard(panels, { platform: "darwin" });

    expect(desk.keyboard).toBe("app");
    expect(shown(panels)).toEqual(["panel"]);
    // Et il accepte de nouveau le clavier : on peut encore y écrire.
    expect(panels.every(({ state }) => state.focusable)).toBe(true);
  });

  it("ailleurs, où refuser le clavier n'a pas été vérifié, cache aussi celle qui l'a reçu", async () => {
    const { desk, panels } = screen({ open: ["panel", "capsule"] });

    await releaseKeyboard(panels, { platform: "win32" });

    expect(desk.keyboard).toBe("app");
    expect(shown(panels)).toEqual([]);
  });

  it("ne cache pas de nouveau une fenêtre rouverte pendant ce temps", async () => {
    const { desk, panels } = screen({ open: ["capsule"] });

    const releasing = releaseKeyboard(panels);
    // La capsule revient avec la raison d'un échec : elle disparaissait avec.
    const [capsule] = panels;
    if (capsule !== undefined) capsule.state.visible = true;
    desk.keyboard = "capsule";
    await releasing;

    expect(shown(panels)).toEqual(["capsule"]);
  });

  it("n'attend pas au-delà de la limite une fenêtre qui ne dit rien", async () => {
    const { panels } = screen({ open: ["panel"], blurs: false });

    await releaseKeyboard(panels, { timeoutMs: 5 });

    expect(panels.map(({ events }) => events.listenerCount("blur"))).toEqual([0, 0]);
  });
});
