import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  EXCLUDED_ACCELERATORS,
  PORTABLE_SHORTCUT_CANDIDATES,
  SHORTCUT_CANDIDATES,
  isUsableAccelerator,
  prettyAccelerator,
  registerShortcuts,
  replaceShortcuts,
  setAltGrLetters,
  shortcutCandidates,
  typesWithAltGr,
  type ShortcutRegistrar,
} from "@/apps/desktop/main/shortcuts.js";
import { SHORTCUT_PRESETS } from "@/apps/desktop/shared/ipc-contract.js";

function registrarTaking(...accepted: string[]): {
  register: ShortcutRegistrar;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    register: (accelerator) => {
      calls.push(accelerator);
      return accepted.includes(accelerator);
    },
  };
}

const handlers = {
  onCapture: () => undefined,
  onInput: () => undefined,
  onPopover: () => undefined,
  onReplace: () => undefined,
  onChoose: () => undefined,
};

/**
 * Electron devant un accélérateur qu'il ne sait pas lire : il lève au lieu de
 * répondre false. Toute autre combinaison est acceptée.
 */
function registrarThrowingOn(unreadable: string): {
  register: ShortcutRegistrar;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    register: (accelerator) => {
      calls.push(accelerator);
      if (accelerator === unreadable) {
        throw new TypeError(`conversion failure from ${accelerator}`);
      }
      return true;
    },
  };
}

/** Le journal du processus principal, tu pendant le test et relu après. */
function silencedConsoleError(): MockInstance<typeof console.error> {
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("registerShortcuts (DESKTOP.md §5.5)", () => {
  it("enregistre un raccourci par intention, dans l'ordre des candidats", () => {
    const { register } = registrarTaking(
      "Command+Control+R",
      "Command+Control+N",
      "Command+Control+O",
      "Command+Control+Shift+R",
      "Command+Control+Alt+R",
    );

    const resolution = registerShortcuts(register, handlers, undefined, undefined, "darwin");

    expect(resolution.registered).toEqual([
      { accelerator: "Command+Control+R", label: "⌘⌃R", intent: "capture" },
      { accelerator: "Command+Control+N", label: "⌘⌃N", intent: "input" },
      { accelerator: "Command+Control+O", label: "⌘⌃O", intent: "popover" },
      { accelerator: "Command+Control+Shift+R", label: "⌘⌃⇧R", intent: "replace" },
      { accelerator: "Command+Control+Alt+R", label: "⌘⌃⌥R", intent: "choose" },
    ]);
    expect(resolution.rejected).toEqual([]);
    expect(resolution.conflicts).toEqual([]);
  });

  it("un raccourci pris est visible et le suivant est essayé", () => {
    // Une autre application détient ⌃⌥R et ⌃⇧R : le booléen le dit, et la
    // liste continue plutôt que de laisser l'intention sans raccourci.
    const { register } = registrarTaking(
      "Command+Control+J",
      "Command+Control+K",
      "Command+Control+T",
      "Command+Control+Shift+J",
      "Command+Control+Alt+J",
    );

    const resolution = registerShortcuts(register, handlers, undefined, undefined, "darwin");

    expect(resolution.rejected).toEqual([
      "Command+Control+R",
      "Command+Control+N",
      "Command+Control+O",
      "Command+Control+Shift+R",
      "Command+Control+Alt+R",
    ]);
    expect(resolution.registered.map((entry) => entry.accelerator)).toEqual([
      "Command+Control+J",
      "Command+Control+K",
      "Command+Control+T",
      "Command+Control+Shift+J",
      "Command+Control+Alt+J",
    ]);
  });

  it.each(["win32", "linux"] as const)("enregistre Ctrl+Alt sous %s", (platform) => {
    const { register } = registrarTaking(
      "CommandOrControl+Alt+R",
      "CommandOrControl+Alt+N",
      "CommandOrControl+Alt+O",
      "CommandOrControl+Alt+Shift+R",
      "CommandOrControl+Alt+C",
    );

    const resolution = registerShortcuts(register, handlers, undefined, undefined, platform);

    expect(resolution.registered).toEqual([
      { accelerator: "CommandOrControl+Alt+R", label: "Ctrl+Alt+R", intent: "capture" },
      { accelerator: "CommandOrControl+Alt+N", label: "Ctrl+Alt+N", intent: "input" },
      { accelerator: "CommandOrControl+Alt+O", label: "Ctrl+Alt+O", intent: "popover" },
      {
        accelerator: "CommandOrControl+Alt+Shift+R",
        label: "Ctrl+Alt+Shift+R",
        intent: "replace",
      },
      { accelerator: "CommandOrControl+Alt+C", label: "Ctrl+Alt+C", intent: "choose" },
    ]);
  });

  it("sort de l'appel du système avant de répondre à un raccourci", async () => {
    // Electron y laisse les promesses attendre qu'autre chose le réveille : la
    // capsule arrivait jusqu'à 3,4 s après les touches.
    const pressed = new Map<string, () => void>();
    const onCapture = vi.fn();
    registerShortcuts(
      (accelerator, handler) => {
        pressed.set(accelerator, handler);
        return true;
      },
      { ...handlers, onCapture },
      undefined,
      undefined,
      "darwin",
    );

    pressed.get("Command+Control+R")?.();
    expect(onCapture).not.toHaveBeenCalled();

    await new Promise((resolve) => setImmediate(resolve));
    expect(onCapture).toHaveBeenCalledOnce();
  });

  it("aucun candidat disponible : échec explicite, jamais silencieux", () => {
    const { register } = registrarTaking();

    const resolution = registerShortcuts(register, handlers);

    expect(resolution.registered).toEqual([]);
    expect(resolution.rejected.length).toBeGreaterThan(0);
  });

  it("un choix forcé qui échoue n'est pas contourné en douce", () => {
    const { register, calls } = registrarTaking();

    const resolution = registerShortcuts(register, handlers, "F13");

    expect(calls).toEqual(["F13"]);
    expect(resolution.registered).toEqual([]);
    expect(resolution.rejected).toEqual(["F13"]);
  });

  it("un accélérateur illisible est refusé comme un raccourci pris, sans arrêter le démarrage", () => {
    // `desktopShortcuts` accepte toute chaîne non vide : une édition à la main
    // ou un `rp` plus récent peut y laisser une combinaison qu'Electron ne sait
    // pas lire. Sa levée faisait tomber tout le démarrage.
    const journal = silencedConsoleError();
    const { register, calls } = registrarThrowingOn("Command+Control+Nope");

    const resolution = registerShortcuts(
      register,
      handlers,
      undefined,
      { capture: "Command+Control+Nope" },
      "darwin",
    );

    expect(calls[0]).toBe("Command+Control+Nope");
    expect(resolution.rejected).toEqual(["Command+Control+Nope"]);
    expect(resolution.registered).toEqual([
      { accelerator: "Command+Control+R", label: "⌘⌃R", intent: "capture" },
      { accelerator: "Command+Control+N", label: "⌘⌃N", intent: "input" },
      { accelerator: "Command+Control+O", label: "⌘⌃O", intent: "popover" },
      { accelerator: "Command+Control+Shift+R", label: "⌘⌃⇧R", intent: "replace" },
      { accelerator: "Command+Control+Alt+R", label: "⌘⌃⌥R", intent: "choose" },
    ]);
    expect(journal).toHaveBeenCalledOnce();
  });

  it("⌘Espace et ⌃Espace sont exclus : macOS les avale en mentant sur le booléen", () => {
    const accelerators = SHORTCUT_CANDIDATES.map((candidate) => candidate.accelerator);
    expect(accelerators).not.toContain("Command+Space");
    expect(accelerators).not.toContain("Control+Space");
  });
});

describe("replaceShortcuts", () => {
  it("reprend temporairement avant un ré-enregistrement puis restaure la suspension", () => {
    const events: string[] = [];
    let suspended = true;
    const resolution = replaceShortcuts(
      {
        unregisterAll: () => {
          events.push("unregister");
        },
        isSuspended: () => suspended,
        setSuspended: (next) => {
          suspended = next;
          events.push(next ? "suspend" : "resume");
        },
      },
      (accelerator) => {
        events.push(`register:${accelerator}`);
        return true;
      },
      handlers,
      undefined,
      undefined,
      "darwin",
    );

    expect(events.slice(0, 3)).toEqual(["resume", "unregister", "register:Command+Control+R"]);
    expect(events.at(-1)).toBe("suspend");
    expect(suspended).toBe(true);
    expect(resolution.registered).toHaveLength(5);
  });

  it("un choix illisible venu des réglages retombe sur le repli au lieu de lever", () => {
    silencedConsoleError();
    const { register } = registrarThrowingOn("CommandOrControl+Alt+Nope");
    let suspended = true;

    const resolution = replaceShortcuts(
      {
        unregisterAll: () => undefined,
        isSuspended: () => suspended,
        setSuspended: (next) => {
          suspended = next;
        },
      },
      register,
      handlers,
      undefined,
      { input: "CommandOrControl+Alt+Nope" },
      "win32",
    );

    expect(resolution.rejected).toEqual(["CommandOrControl+Alt+Nope"]);
    expect(resolution.registered.find((entry) => entry.intent === "input")?.accelerator).toBe(
      "CommandOrControl+Alt+N",
    );
    expect(resolution.registered).toHaveLength(5);
    expect(suspended).toBe(true);
  });
});

describe("prettyAccelerator", () => {
  it("produit les symboles macOS", () => {
    expect(prettyAccelerator("Control+Alt+R", "darwin")).toBe("⌃⌥R");
    expect(prettyAccelerator("Command+Shift+Space", "darwin")).toBe("⌘⇧Space");
  });

  it.each(["win32", "linux"] as const)("writes Control and Alt on %s", (platform) => {
    expect(prettyAccelerator("CommandOrControl+Alt+R", platform)).toBe("Ctrl+Alt+R");
  });

  it.each(["win32", "linux"] as const)("uses portable candidates on %s", (platform) => {
    expect(shortcutCandidates(platform)).toBe(PORTABLE_SHORTCUT_CANDIDATES);
    expect(PORTABLE_SHORTCUT_CANDIDATES.map(({ accelerator }) => accelerator)).toContain(
      "CommandOrControl+Alt+R",
    );
  });
});

describe("raccourcis contestés et choix de l'utilisateur", () => {
  it("évite les familles que navigateurs et IDE revendiquent", () => {
    // macOS garde ses raccourcis historiques ; Windows et Linux reçoivent une
    // famille Electron portable.
    const accelerators = SHORTCUT_CANDIDATES.map((candidate) => candidate.accelerator);
    expect(accelerators).not.toContain("Control+Shift+R");
    for (const accelerator of accelerators) {
      expect(accelerator.startsWith("Command+Control+")).toBe(true);
    }
  });

  it("n'utilise pas les lettres que macOS réserve déjà sur ⌘⌃", () => {
    // ⌘⌃F plein écran, ⌘⌃Q verrouillage, ⌘⌃D dictionnaire, ⌘⌃Espace émojis.
    for (const reserved of [
      "Command+Control+F",
      "Command+Control+Q",
      "Command+Control+D",
      "Command+Control+Space",
    ]) {
      expect(EXCLUDED_ACCELERATORS).toContain(reserved);
      expect(isUsableAccelerator(reserved)).toBe(false);
    }
  });

  it("n'offre plus ⌥Espace ni ⌥⇧Espace par défaut", () => {
    // Ils s'enregistrent sans erreur, mais ChatGPT, Alfred et Raycast les
    // revendiquent : la dernière application lancée gagne, et un raccourci qui
    // dépend de l'ordre de démarrage n'est pas un défaut.
    const accelerators = SHORTCUT_CANDIDATES.map((candidate) => candidate.accelerator);
    expect(accelerators).not.toContain("Alt+Space");
    expect(accelerators).not.toContain("Alt+Shift+Space");
  });

  it("garde un défaut par intention", () => {
    const registrar = (): boolean => true;
    const resolution = registerShortcuts(registrar, handlers);
    // Set rather than sorted list: what matters is that all intents are
    // covered, not the order the candidate list happened to produce.
    const intents = new Set(resolution.registered.map((entry) => entry.intent));
    expect(intents).toEqual(new Set(Object.keys(SHORTCUT_PRESETS)));
  });

  it.each(["darwin", "win32", "linux"] as const)(
    "les candidats sont utilisables sous %s",
    (platform) => {
      for (const candidate of shortcutCandidates(platform)) {
        expect(EXCLUDED_ACCELERATORS).not.toContain(candidate.accelerator);
        expect(isUsableAccelerator(candidate.accelerator, platform)).toBe(true);
      }
    },
  );

  it("refuse une combinaison sans modificateur ou exclue", () => {
    // Une touche seule serait avalée partout sur le système.
    expect(isUsableAccelerator("R")).toBe(false);
    expect(isUsableAccelerator("")).toBe(false);
    expect(isUsableAccelerator("Command+Space")).toBe(false);
    expect(isUsableAccelerator("Alt+Space")).toBe(false);
    expect(isUsableAccelerator("Control+Alt+R")).toBe(true);
  });

  it.each(["win32", "linux"] as const)("écarte Command, inopérant sous %s", (platform) => {
    expect(isUsableAccelerator("Command+Control+R", platform)).toBe(false);
    expect(isUsableAccelerator("CommandOrControl+Alt+R", platform)).toBe(true);
  });

  it("essaie d'abord le choix de l'utilisateur", () => {
    const tried: string[] = [];
    const resolution = registerShortcuts(
      (accelerator) => {
        tried.push(accelerator);
        return true;
      },
      handlers,
      undefined,
      { capture: "CommandOrControl+Alt+L", input: "CommandOrControl+Alt+Shift+K" },
    );

    expect(tried[0]).toBe("CommandOrControl+Alt+L");
    expect(resolution.registered.find((e) => e.intent === "capture")?.accelerator).toBe(
      "CommandOrControl+Alt+L",
    );
  });

  it("retombe sur la liste quand le choix de l'utilisateur est pris", () => {
    // Une application installée depuis peut avoir pris la combinaison : le
    // repli vaut mieux qu'un raccourci mort.
    const resolution = registerShortcuts(
      (accelerator) => accelerator !== "CommandOrControl+Alt+L",
      handlers,
      undefined,
      { capture: "CommandOrControl+Alt+L" },
      "darwin",
    );

    expect(resolution.rejected).toContain("CommandOrControl+Alt+L");
    expect(resolution.registered.find((e) => e.intent === "capture")?.accelerator).toBe(
      "Command+Control+R",
    );
  });

  it("ne retente pas un choix préféré identique au premier défaut", () => {
    const tried: string[] = [];
    const resolution = registerShortcuts(
      (accelerator) => {
        tried.push(accelerator);
        return accelerator !== "Command+Control+R";
      },
      handlers,
      undefined,
      { capture: "Command+Control+R" },
      "darwin",
    );

    expect(tried.filter((accelerator) => accelerator === "Command+Control+R")).toHaveLength(1);
    expect(resolution.rejected).toEqual(["Command+Control+R"]);
    expect(resolution.registered.find((entry) => entry.intent === "capture")?.accelerator).toBe(
      "Command+Control+J",
    );
  });

  it("ignore un choix inutilisable au lieu de l'enregistrer", () => {
    const tried: string[] = [];
    registerShortcuts(
      (accelerator) => {
        tried.push(accelerator);
        return true;
      },
      handlers,
      undefined,
      { capture: "Alt+Space" },
    );

    expect(tried).not.toContain("Alt+Space");
  });

  it("les choix proposés dans les réglages sont tous utilisables", () => {
    for (const accelerator of Object.values(SHORTCUT_PRESETS).flat()) {
      expect(isUsableAccelerator(accelerator)).toBe(true);
    }
  });

  it("refuse un doublon interne sans remplacer le premier handler", () => {
    const calls: string[] = [];
    const resolution = registerShortcuts(
      (accelerator) => {
        calls.push(accelerator);
        return true;
      },
      handlers,
      undefined,
      {
        capture: "CommandOrControl+Alt+L",
        input: "CommandOrControl+Alt+L",
        popover: "CommandOrControl+Alt+Q",
      },
      "darwin",
    );

    expect(calls.filter((accelerator) => accelerator === "CommandOrControl+Alt+L")).toHaveLength(1);
    expect(resolution.conflicts).toEqual(["CommandOrControl+Alt+L"]);
    expect(resolution.registered.find((entry) => entry.intent === "capture")?.accelerator).toBe(
      "CommandOrControl+Alt+L",
    );
    expect(resolution.registered.find((entry) => entry.intent === "input")?.accelerator).toBe(
      "Command+Control+N",
    );
  });
});

describe("claviers AltGr sous Windows", () => {
  // Les lettres qu'AltGr tape sur un clavier polonais (programmeurs).
  const POLONAIS = {
    plain: new Set(["A", "C", "E", "L", "N", "O", "S", "X", "Z"]),
    shift: new Set(["A", "C", "E", "L", "N", "O", "S", "X", "Z"]),
  };

  afterEach(() => {
    setAltGrLetters(null);
  });

  it("reconnaît Ctrl+Alt+lettre, la forme qu'AltGr reproduit", () => {
    expect(typesWithAltGr("CommandOrControl+Alt+N", POLONAIS)).toBe(true);
    expect(typesWithAltGr("CommandOrControl+Alt+Shift+O", POLONAIS)).toBe(true);
    expect(typesWithAltGr("CommandOrControl+Alt+R", POLONAIS)).toBe(false);
    expect(typesWithAltGr("CommandOrControl+Shift+N", POLONAIS)).toBe(false);
    expect(typesWithAltGr("Command+Control+N", POLONAIS)).toBe(false);
  });

  it("garde la chaîne d'origine tant que les claviers ne sont pas connus", () => {
    expect(shortcutCandidates("win32")).toBe(PORTABLE_SHORTCUT_CANDIDATES);
  });

  it("écarte ce qu'AltGr tape et passe à la lettre suivante", () => {
    setAltGrLetters(POLONAIS);
    const { register } = registrarTaking(...shortcutCandidates("win32").map((c) => c.accelerator));

    const result = registerShortcuts(register, handlers, undefined, undefined, "win32");

    expect(Object.fromEntries(result.registered.map((r) => [r.intent, r.accelerator]))).toEqual({
      capture: "CommandOrControl+Alt+R",
      input: "CommandOrControl+Alt+K",
      popover: "CommandOrControl+Alt+T",
      replace: "CommandOrControl+Alt+Shift+R",
      choose: "CommandOrControl+Alt+H",
    });
  });

  it("ne touche pas aux claviers sans AltGr", () => {
    setAltGrLetters({ plain: new Set(), shift: new Set() });
    const premiers = shortcutCandidates("win32").slice(0, 5);
    expect(premiers.map((c) => c.accelerator)).toEqual(
      PORTABLE_SHORTCUT_CANDIDATES.slice(0, 5).map((c) => c.accelerator),
    );
  });

  it("finit sur Ctrl+Maj quand AltGr prend toutes les lettres d'une commande", () => {
    setAltGrLetters({ plain: new Set(["N", "K", "M", "P"]), shift: new Set() });
    const saisie = shortcutCandidates("win32")
      .filter((c) => c.intent === "input")
      .map((c) => c.accelerator);
    expect(saisie).toEqual(["CommandOrControl+Shift+N"]);
  });

  it("ne change rien sous macOS ni sous Linux", () => {
    setAltGrLetters(POLONAIS);
    expect(shortcutCandidates("darwin")).toBe(SHORTCUT_CANDIDATES);
    expect(shortcutCandidates("linux")).toBe(PORTABLE_SHORTCUT_CANDIDATES);
  });
});
