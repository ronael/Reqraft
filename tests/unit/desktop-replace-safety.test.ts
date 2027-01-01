import { describe, expect, it, vi } from "vitest";
import { replaceSelection } from "@/apps/desktop/main/capture.js";
import { CaptureService } from "@/apps/desktop/main/capture-service.js";
import { t } from "@/apps/desktop/main/i18n.js";
import { DisturbedError, NothingTypedError } from "@/apps/desktop/main/native-bridge.js";
import {
  createBridge,
  createDeps,
  FakeClipboard,
  PLAIN_TEXT,
  SourceApp,
} from "./desktop-capture-harness.js";

/**
 * Le résultat ne remplace que ce qui a été capturé, ou rien.
 *
 * La reformulation prend des secondes. Entre-temps, quelqu'un a pu ouvrir une
 * autre conversation, cliquer ailleurs ou garder une touche enfoncée, et ⌘V
 * partait quand même : sur le mauvais texte, ou nulle part, annoncé comme fait.
 */

const ORIGINAL = "texte d'origine";
const RESULT = "résultat";
const THEIRS = "ce que la personne avait copié";

/** Une application où `selected` est choisi au moment de coller. */
function scene(selected: string | null) {
  const clipboard = new FakeClipboard();
  clipboard.writeText(THEIRS);
  const source = new SourceApp(clipboard, selected);
  return { clipboard, source, deps: createDeps(clipboard, source) };
}

describe("la sélection est relue juste avant de coller", () => {
  it.each([
    { now: "un autre message", label: "autre chose est sélectionné" },
    { now: null, label: "plus rien ne l'est" },
  ])("ne colle rien quand $label", async ({ now }) => {
    for (const exposed of [false, true]) {
      const { clipboard, source, deps } = scene(now);
      if (exposed) deps.readSelection = () => Promise.resolve(source.selected);

      await expect(
        replaceSelection(RESULT, "Claude", deps, { text: ORIGINAL, exposed }),
      ).rejects.toThrow(t("main.selectionChanged"));

      expect(source.pasted).toEqual([]);
      expect(clipboard.currentText).toBe(THEIRS);
    }
  });

  it("colle au curseur quand rien n'était sélectionné, jamais sur un texte choisi depuis", async () => {
    const nothing = { text: "", exposed: false };
    const atCursor = scene(null);
    await replaceSelection(RESULT, "Claude", atCursor.deps, nothing);
    expect(atCursor.source.pasted).toEqual([{ over: null, text: RESULT }]);

    const chosen = scene("un passage choisi entre-temps");
    await expect(replaceSelection(RESULT, "Claude", chosen.deps, nothing)).rejects.toThrow(
      t("main.selectionChanged"),
    );
    expect(chosen.source.pasted).toEqual([]);
  });

  it.each([
    { read: "à demain \uFFFC !", label: "un emoji lu comme une image" },
    { read: "à demain  !\n", label: "des espaces en plus" },
    { read: "", label: "une sélection que l'accessibilité ne donne plus" },
  ])("reconnaît la même sélection malgré $label", async ({ read }) => {
    const { source, deps } = scene("à demain !");
    let reads = 0;
    deps.readSelection = () => {
      reads += 1;
      return Promise.resolve(reads === 1 ? read : "");
    };

    await replaceSelection(RESULT, "Safari", deps, { text: "à demain !", exposed: true });

    expect(source.pasted).toHaveLength(1);
  });

  it("sur Windows, ne tape jamais Ctrl+C pour vérifier : il arrête un programme", async () => {
    const silent = scene("autre chose");
    silent.deps.copiesToCheck = false;
    // Rien ne permet de savoir : le collage part, comme avant.
    await replaceSelection(RESULT, "Claude", silent.deps, { text: ORIGINAL, exposed: false });
    expect(silent.source.typed).toEqual(["v"]);

    const exposing = scene("autre chose");
    exposing.deps.copiesToCheck = false;
    exposing.deps.readSelection = () => Promise.resolve(exposing.source.selected);
    await expect(
      replaceSelection(RESULT, "Word", exposing.deps, { text: ORIGINAL, exposed: true }),
    ).rejects.toThrow(t("main.selectionChanged"));
    expect(exposing.source.typed).toEqual([]);
  });
});

describe("un clic ou une touche entre la vérification et ⌘V", () => {
  const captured = { text: ORIGINAL, exposed: false };

  it("vérifie de nouveau, puis colle au bon endroit", async () => {
    const { source, deps } = scene(ORIGINAL);
    const since: (number | undefined)[] = [];
    let disturbed = 1;
    const start = Date.now();
    deps.sendKeystroke = (letter, checkedAt) => {
      since.push(checkedAt);
      if (letter === "v" && disturbed > 0) {
        disturbed -= 1;
        return Promise.reject(new DisturbedError("⌘Tab"));
      }
      return source.type(letter);
    };

    await replaceSelection(RESULT, "Claude", deps, captured);

    expect(source.typed).toEqual(["c", "c", "v"]);
    expect(source.pasted).toEqual([{ over: ORIGINAL, text: RESULT }]);
    // Chaque frappe sait depuis quand l'endroit n'a pas été revu.
    expect(since).toHaveLength(4);
    expect(since.every((at) => at !== undefined && at >= start)).toBe(true);
  });

  it("renonce la troisième fois, et rend le presse-papiers", async () => {
    const { clipboard, source, deps } = scene(ORIGINAL);
    let attempts = 0;
    deps.sendKeystroke = (letter) => {
      if (letter === "c") return source.type(letter);
      attempts += 1;
      return Promise.reject(new DisturbedError("une touche"));
    };

    await expect(replaceSelection(RESULT, "Claude", deps, captured)).rejects.toThrow("une touche");

    expect(attempts).toBe(3);
    expect(clipboard.currentText).toBe(THEIRS);
  });
});

describe("les touches du raccourci encore enfoncées", () => {
  it("ne colle rien, le dit, et laisse le presse-papiers", async () => {
    const { clipboard, source } = scene(ORIGINAL);
    const bridge = createBridge(clipboard, source);
    const service = new CaptureService({ bridge, clipboard });
    await service.trigger();
    bridge.sendKeystroke = () => Promise.reject(new NothingTypedError(t("main.keysHeld")));

    await expect(service.replace(RESULT)).resolves.toEqual({
      applied: false,
      reason: "a key of the shortcut stayed down",
    });
    expect(source.pasted).toEqual([]);
    expect(clipboard.currentText).toBe(THEIRS);
  });
});

/**
 * Claude, Discord et les autres ne disent pas quand elles ont lu le
 * presse-papiers. Rendu après 400 ms, il faisait coller à une application lente
 * ce que la personne avait copié avant.
 */
describe("le presse-papiers prêté à une application qui ne dit rien", () => {
  async function pasted(clipboardLoanMs: number) {
    const { clipboard, source } = scene(ORIGINAL);
    const bridge = createBridge(clipboard, source);
    const service = new CaptureService({ bridge, clipboard, clipboardLoanMs });
    await service.trigger();
    await expect(service.replace(RESULT)).resolves.toEqual({ applied: true });
    return { clipboard, source, service };
  }

  it("garde le résultat après le collage, puis reprend ce que la personne avait copié", async () => {
    const { clipboard } = await pasted(60);

    expect(clipboard.currentText).toBe(RESULT);
    await vi.waitFor(() => {
      expect(clipboard.currentText).toBe(THEIRS);
    });
  });

  it("est rendu avant qu'une capture ne l'emprunte à son tour", async () => {
    const { clipboard, source, service } = await pasted(60_000);
    source.selected = "la suivante";

    await expect(service.trigger()).resolves.toMatchObject({ text: "la suivante" });
    expect(clipboard.currentText).toBe(THEIRS);
  });

  it("est rendu quand Reqraft quitte", async () => {
    const { clipboard, service } = await pasted(60_000);

    await service.giveBackClipboard();

    expect(clipboard.currentText).toBe(THEIRS);
  });

  it("reste à la personne qui a copié entre-temps, même le texte collé", async () => {
    const { clipboard, service } = await pasted(60_000);
    clipboard.seedRichText(RESULT);

    await service.giveBackClipboard();

    expect(clipboard.currentText).toBe(RESULT);
    expect(clipboard.availableFormats()).toEqual([PLAIN_TEXT, "public.html"]);
  });

  it("reste au résultat que l'on vient de copier dans Reqraft", async () => {
    const { clipboard, service } = await pasted(60_000);
    clipboard.writeText(RESULT);
    service.rememberCopy(RESULT);

    await service.giveBackClipboard();

    expect(clipboard.currentText).toBe(RESULT);
  });
});

describe("la capsule affichée avant la lecture", () => {
  it("reçoit la sélection dès qu'elle est lue", async () => {
    const { clipboard, source } = scene(ORIGINAL);
    const service = new CaptureService({ bridge: createBridge(clipboard, source), clipboard });

    const capturing = service.trigger();

    await expect(service.selection()).resolves.toMatchObject({ text: ORIGINAL });
    await capturing;
  });

  it("ne frappe rien avant que l'application ait retrouvé le clavier", async () => {
    const { clipboard, source } = scene(ORIGINAL);
    const service = new CaptureService({ bridge: createBridge(clipboard, source), clipboard });
    await service.trigger();
    source.typed.length = 0;
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });

    const replacing = service.replace(RESULT, released);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(source.typed).toEqual([]);

    release();
    await expect(replacing).resolves.toMatchObject({ applied: true });
  });
});
