import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CAPSULE_INPUT_HEIGHT,
  CAPSULE_HEIGHT_STEP,
  CAPSULE_MAX_HEIGHT,
  CAPSULE_MIN_HEIGHT,
  CAPSULE_RESERVED_HEIGHT,
  CAPSULE_WIDTH,
} from "@/apps/desktop/shared/capsule-geometry.js";
import type {
  AppWindowUiReport,
  CapsuleUiReport,
  DesktopE2eReadyPayload,
  PopoverUiReport,
} from "@/apps/desktop/shared/e2e-report.js";
import { setAltGrLetters, shortcutCandidates } from "@/apps/desktop/main/shortcuts.js";
import { createPowershellRunner, readAltGrLetters } from "@/apps/desktop/main/windows-keyboard.js";
import {
  createIsolatedHome,
  DESKTOP_MAIN_ENTRY,
  MOCK_CONFIG,
  removeIsolatedHomes,
  spawnDesktop,
  terminate,
  waitForExit,
  waitForReadiness,
  writeConfig,
} from "./desktop-launcher.js";

const isCodexSeatbelt = process.env.CODEX_SANDBOX === "seatbelt";
const hasLinuxDisplay =
  process.env.DISPLAY !== undefined || process.env.WAYLAND_DISPLAY !== undefined;
const forceElectron = process.env.REQUIGAMI_DESKTOP_E2E_FORCE === "1";
function canRunElectronSuite(): boolean {
  if (!forceElectron && process.env.npm_lifecycle_event !== "test:desktop:e2e") return false;
  if (isCodexSeatbelt && !forceElectron) return false;
  if (process.platform === "linux" && !hasLinuxDisplay) return false;
  return true;
}
const canRunElectron = canRunElectronSuite();
const describeElectron = canRunElectron ? describe : describe.skip;
const ELECTRON_TEST_TIMEOUT_MS = 45_000;

/** Un fournisseur sans clé : la génération échoue, et le Diagnostic le signale. */
const MISSING_KEY_CONFIG = {
  ...MOCK_CONFIG,
  defaultProvider: "openai",
  defaultModel: "gpt-4o-mini",
};

/** La mesure portant ce nom dans un relevé, ou l'échec explicite. */
function mesure<T extends { name: string }>(measures: T[], name: string): T {
  const found = measures.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`mesure « ${name} » absente`);
  return found;
}

afterEach(removeIsolatedHomes);

/** Toutes les combinaisons que ce système essaie, dans l'ordre. */
async function attemptedShortcuts(): Promise<string[]> {
  if (process.platform === "darwin") {
    return [
      "Command+Control+R",
      "Command+Control+N",
      "Command+Control+O",
      "Command+Control+Shift+R",
      "Command+Control+J",
      "Command+Control+K",
      "Command+Control+T",
      "Command+Control+Shift+J",
    ];
  }
  // Sous Windows, la liste dépend des claviers installés : l'application écarte
  // les lettres qu'AltGr tape (voir `windows-keyboard.ts`).
  if (process.platform === "win32") {
    setAltGrLetters(await readAltGrLetters(createPowershellRunner()));
  }
  return shortcutCandidates(process.platform).map((candidate) => candidate.accelerator);
}

/**
 * La page des Réglages dans une fenêtre de 900 × 680.
 *
 * macOS lui donne toute la fenêtre. Ailleurs, la barre de titre et les bords en
 * prennent une part, et c'est dans ce qui reste que les réglages doivent tenir.
 */
function expectSettingsPage(page: { width: number; height: number }): void {
  if (process.platform === "darwin") {
    expect(page).toEqual({ width: 900, height: 680 });
    return;
  }
  expect(page.width).toBeGreaterThan(860);
  expect(page.width).toBeLessThanOrEqual(900);
  expect(page.height).toBeGreaterThan(600);
  expect(page.height).toBeLessThanOrEqual(680);
}

async function runDesktopProbe(
  extraEnv: NodeJS.ProcessEnv = {},
  config?: Record<string, unknown>,
): Promise<DesktopE2eReadyPayload> {
  expect(
    existsSync(DESKTOP_MAIN_ENTRY),
    `${DESKTOP_MAIN_ENTRY} is missing; run pnpm build:desktop first`,
  ).toBe(true);

  const home = await createIsolatedHome();
  if (config !== undefined) {
    await writeConfig(home, config);
  }

  const child = spawnDesktop(home, path.join(home, "electron"), {
    ...extraEnv,
    REQUIGAMI_DESKTOP_E2E_PROBE: "1",
  });
  const payload = await waitForReadiness(child);
  await waitForExit(child);
  return payload;
}

describeElectron("desktop Electron smoke", () => {
  it(
    "starts the built desktop bundle and creates the durable hidden windows",
    async () => {
      const payload = await runDesktopProbe();

      expect(payload.ready).toBe(true);
      expect(payload.appName).toBe("Requigami");
      expect(payload.windowCount).toBeGreaterThanOrEqual(2);
      expect(payload.windows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ surface: "capsule", destroyed: false, visible: false }),
          expect.objectContaining({ surface: "popover", destroyed: false }),
        ]),
      );
      expect(
        payload.shortcuts.registered
          .map((shortcut) => shortcut.intent)
          .sort((a, b) => a.localeCompare(b)),
      ).toEqual(["capture", "choose", "input", "popover", "replace"]);
      expect(payload.shortcuts.conflicts).toEqual([]);
      expect(payload.permissions.message.length).toBeGreaterThan(0);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "keeps the capsule and the popover on screen when they lose the focus",
    async () => {
      const payload = await runDesktopProbe(
        { REQUIGAMI_DESKTOP_E2E_SCENARIO: "blur" },
        MOCK_CONFIG,
      );

      expect(payload.scenario?.error).toBeUndefined();
      expect(payload.scenario?.capsuleVisible).toBe(true);
      expect(payload.scenario?.popoverVisible).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "hides them on focus loss when the preference asks for it",
    async () => {
      const payload = await runDesktopProbe(
        { REQUIGAMI_DESKTOP_E2E_SCENARIO: "blur" },
        { ...MOCK_CONFIG, desktopKeepOpenOnBlur: false },
      );

      expect(payload.scenario?.error).toBeUndefined();
      expect(payload.scenario?.capsuleVisible).toBe(false);
      expect(payload.scenario?.popoverVisible).toBe(false);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "toggles the popover through its global shortcut handler",
    async () => {
      const payload = await runDesktopProbe({ REQUIGAMI_DESKTOP_E2E_SCENARIO: "popover" });

      expect(payload.scenario?.error).toBeUndefined();
      expect(payload.scenario?.popoverVisible).toBe(true);
      expect(payload.scenario?.popoverHidden).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "suspends and resumes every registered global shortcut",
    async () => {
      const payload = await runDesktopProbe({ REQUIGAMI_DESKTOP_E2E_SCENARIO: "suspension" });

      expect(payload.scenario?.error).toBeUndefined();
      expect(payload.scenario?.shortcutsSuspended).toBe(true);
      expect(payload.scenario?.shortcutsResumed).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "opens the capsule through the input shortcut handler",
    async () => {
      // Le handler utilisé par le raccourci global est exercé dans le vrai bundle,
      // mais sans envoyer de frappe ni modifier le presse-papiers de la machine.
      // Un profil déjà configuré : sur un profil neuf, la fenêtre de première
      // configuration s'ouvre au démarrage et, si elle se montre après la
      // capsule, lui prend le focus.
      const payload = await runDesktopProbe(
        { REQUIGAMI_DESKTOP_E2E_SCENARIO: "capsule" },
        MOCK_CONFIG,
      );

      expect(payload.scenario?.error).toBeUndefined();
      expect(payload.scenario?.capsuleVisible).toBe(true);
      expect(payload.scenario?.capsuleMode).toBe("input");
      // Le remplacement direct ne part pas d'une capsule qui perd le focus.
      expect(payload.scenario?.capsuleBlurs).toBe(0);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "runs a full reprompt through the real main-process service",
    async () => {
      const payload = await runDesktopProbe(
        { REQUIGAMI_DESKTOP_E2E_SCENARIO: "run" },
        {
          defaultProvider: "mock",
          defaultModel: "mock-model",
          defaultProfile: "writing",
          defaultLevel: "standard",
          telemetry: false,
        },
      );

      expect(payload.scenario?.error).toBeUndefined();
      expect(payload.scenario?.run?.rewritten).toContain("[mock]");
      expect(payload.scenario?.run?.model).toBe("mock-model");
      expect(payload.scenario?.run?.profile).toBe("writing");
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it.runIf(process.platform === "win32")(
    "keeps a key encrypted by Windows, gives it back, and erases it",
    async () => {
      const payload = await runDesktopProbe({
        REQUIGAMI_DESKTOP_E2E_SCENARIO: "windows-credentials",
      });

      expect(payload.scenario).toEqual({
        name: "windows-credentials",
        windowsCredentials: { readable: false, givenBack: true, erased: true },
      });
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "reports which macOS permission is missing instead of a bare boolean",
    async () => {
      // §5.9 : Accessibilité et Automatisation se demandent séparément, et le
      // message doit dire laquelle manque — sinon on envoie l'utilisateur dans
      // le mauvais panneau des Réglages Système.
      const payload = await runDesktopProbe();

      expect([
        "none",
        "accessibility",
        "automation",
        "both",
        "reading",
        "linux",
        "wayland",
      ]).toContain(payload.permissions.gap);
      if (payload.permissions.canReplace) {
        expect(payload.permissions.gap).toBe("none");
      } else {
        expect(payload.permissions.message).toMatch(
          /Accessibility|Automation|permission|in front|Linux|Wayland/,
        );
      }
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it("refuses to start a second instance instead of fighting for the shortcut", async () => {
    // §5.8 : deux instances se disputeraient le raccourci global, et la
    // seconde enregistrée gagnerait sans que rien ne le dise. Le verrou doit
    // donc faire quitter la seconde — le même verrou dont dépend l'isolation
    // des instances de test, qui échoue en silence avec le code 0 quand on
    // oublie `--user-data-dir`.
    const home = await createIsolatedHome();
    const userDataDir = path.join(home, "electron");
    const first = spawnDesktop(home, userDataDir, {
      REQUIGAMI_DESKTOP_E2E_PROBE: "1",
      REQUIGAMI_DESKTOP_E2E_HOLD: "1",
    });
    try {
      // La disponibilité prouve que la première a pris le verrou et terminé son
      // démarrage. Aucun délai lié à la vitesse de la machine.
      await waitForReadiness(first);
      expect(first.exitCode, "la première instance ne doit pas avoir quitté").toBeNull();

      const second = spawnDesktop(home, userDataDir, { REQUIGAMI_DESKTOP_E2E_PROBE: "1" });
      const outcome = await waitForExit(second);

      expect(outcome.code).toBe(0);
      // Elle quitte avant `bootstrap` : aucune ligne de disponibilité, donc
      // aucune fenêtre ni raccourci enregistré.
      expect(outcome.stdout).not.toContain("REQUIGAMI_DESKTOP_E2E_READY");
    } finally {
      await terminate(first);
    }
  }, 60_000);

  it(
    "surfaces rejected global shortcuts without crashing startup",
    async () => {
      const payload = await runDesktopProbe({ REQUIGAMI_DESKTOP_E2E_REJECT_SHORTCUTS: "1" });

      expect(payload.ready).toBe(true);
      expect(payload.shortcuts.registered).toEqual([]);
      expect(payload.shortcuts.rejected).toEqual(await attemptedShortcuts());
      expect(payload.shortcuts.conflicts).toEqual([]);
      expect(payload.windowCount).toBeGreaterThanOrEqual(2);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );
});

describeElectron("settings diagnostic — vraie fenêtre", () => {
  it(
    "garde les corrections et la relance visibles à 900 × 680",
    async () => {
      const payload = await runDesktopProbe(
        {
          REQUIGAMI_DESKTOP_E2E_SCENARIO: "settings-diagnostic",
          REQUIGAMI_DESKTOP_E2E_SHOTS: process.env.REQUIGAMI_DESKTOP_E2E_SHOTS ?? "",
        },
        // Les autorisations qui manquent souvent sur macOS n'existent pas ailleurs.
        MISSING_KEY_CONFIG,
      );

      expect(payload.scenario?.error).toBeUndefined();
      const ui = payload.scenario?.diagnosticUi;
      if (ui === undefined) throw new Error("le Diagnostic n'a rendu aucune mesure");
      expectSettingsPage(ui.window);
      expect(ui.failedChecks).toBeGreaterThan(0);
      expect(ui.actions).toBeGreaterThan(0);
      expect(ui.summaryGap).toBeGreaterThanOrEqual(12);
      expect(ui.rerunVisible).toBe(true);
      expect(ui.statusbarVisible).toBe(true);
      expect(ui.documentOverflows).toBe(false);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );
});

describeElectron("settings preferences — vraie fenêtre", () => {
  it(
    "garde les réglages de génération alignés à 900 × 680",
    async () => {
      const payload = await runDesktopProbe(
        {
          REQUIGAMI_DESKTOP_E2E_SCENARIO: "settings-preferences",
          REQUIGAMI_DESKTOP_E2E_SHOTS: process.env.REQUIGAMI_DESKTOP_E2E_SHOTS ?? "",
        },
        MOCK_CONFIG,
      );

      expect(payload.scenario?.error).toBeUndefined();
      const ui = payload.scenario?.preferencesUi;
      if (ui === undefined) throw new Error("les préférences n'ont rendu aucune mesure");
      expectSettingsPage(ui.window);
      expect(ui.generationRows).toBe(4);
      expect(ui.generationVisible).toBe(true);
      expect(ui.customLanguageVisible).toBe(true);
      expect(ui.autoLanguageAligned).toBe(true);
      expect(ui.controlsAligned).toBe(true);
      expect(ui.timeoutUnitBeforeInput).toBe(true);
      expect(ui.panelOverflowsHorizontally).toBe(false);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );
});

/**
 * La géométrie de la capsule, mesurée dans le vrai renderer.
 *
 * Ces cas ne relisent aucune feuille de style : le processus principal ouvre la
 * vraie fenêtre, la pilote, et rend les rectangles que le moteur de rendu a
 * calculés à 560 px de large. C'est la seule façon de prouver qu'un pied tient
 * dans une fenêtre de 172 px — une règle CSS ne le dit pas.
 */
describeElectron("capsule — géométrie et clavier dans la vraie fenêtre", () => {
  /**
   * Une seule campagne de mesures pour tous les cas.
   *
   * Le scénario enchaîne onze états dans la vraie fenêtre : le relancer par
   * assertion coûterait une minute de plus sans rien prouver de neuf. Les cas
   * qui suivent lisent chacun une facette du même relevé.
   */
  let campagne: Promise<{ ui: CapsuleUiReport; menuAccelerators: string[] }> | null = null;

  function releve(): Promise<{ ui: CapsuleUiReport; menuAccelerators: string[] }> {
    campagne ??= runDesktopProbe(
      { REQUIGAMI_DESKTOP_E2E_SCENARIO: "capsule-ui" },
      MOCK_CONFIG,
    ).then((payload) => {
      expect(payload.scenario?.error).toBeUndefined();
      const ui = payload.scenario?.ui;
      if (ui === undefined) throw new Error("le scénario n'a rendu aucune mesure");
      return { ui, menuAccelerators: payload.scenario?.menuAccelerators ?? [] };
    });
    return campagne;
  }

  async function capsuleUi(): Promise<CapsuleUiReport> {
    return (await releve()).ui;
  }

  it(
    "corrects only from comparison through the real IPC and engine",
    async () => {
      const payload = await runDesktopProbe(
        { REQUIGAMI_DESKTOP_E2E_SCENARIO: "capsule-correction" },
        MOCK_CONFIG,
      );
      expect(payload.scenario?.error).toBeUndefined();
      const ui = payload.scenario?.ui;
      if (ui === undefined) throw new Error("Missing correction report");
      expect(ui.correctionOnly?.profile).toBe("clean");
      expect(ui.correctionOnly?.metadata).toContain("minimal");
      expect(ui.correctionOnly?.text).toBe("[mock] salut paul a demain");
      expect(ui.correctionOnly?.actionVisible).toBe(false);
      expect(mesure(ui.measures, "correction-only").footerVisible).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "adapte sa hauteur à chaque état posé, sans jamais perdre son pied",
    async () => {
      const ui = await capsuleUi();

      for (const measure of ui.measures) {
        expect(measure.window.width, measure.name).toBe(CAPSULE_WIDTH);
        expect(measure.window.height, measure.name).toBeGreaterThanOrEqual(CAPSULE_MIN_HEIGHT);
        expect(measure.window.height, measure.name).toBeLessThanOrEqual(CAPSULE_MAX_HEIGHT);
        // §4.3 : le pied porte le verdict et les commandes. Une capsule dont
        // le pied passe sous le bord est une capsule sans issue.
        expect(measure.footerVisible, `${measure.name} : pied hors de la fenêtre`).toBe(true);
        expect(measure.footer.height, measure.name).toBeGreaterThan(0);
      }

      const court = mesure(ui.measures, "short");
      const moyen = mesure(ui.measures, "medium");
      const long = mesure(ui.measures, "long");

      // Un résultat court ne laisse pas un demi-écran de vide : c'est tout
      // l'objet de l'adaptation.
      expect(court.window.height).toBeLessThan(CAPSULE_RESERVED_HEIGHT);
      expect(court.body.overflows).toBe(false);
      expect(court.window.height - court.naturalHeight).toBeLessThan(CAPSULE_HEIGHT_STEP);

      // Chaque taille de contenu a sa hauteur, dans l'ordre.
      expect(moyen.window.height).toBeGreaterThan(court.window.height);
      expect(long.window.height).toBeGreaterThan(moyen.window.height);

      // Un résultat long est borné et défile : la capsule reste une capsule.
      expect(long.window.height).toBe(CAPSULE_MAX_HEIGHT);
      expect(long.body.overflows).toBe(true);
      expect(long.naturalHeight).toBeGreaterThan(CAPSULE_MAX_HEIGHT);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "ouvre la saisie libre à la hauteur annoncée, sans rétrécir après coup",
    async () => {
      const ui = await capsuleUi();
      const saisie = mesure(ui.measures, "input");

      // La constante sert à ouvrir la fenêtre AVANT que le renderer n'ait
      // mesuré quoi que ce soit. Si elle s'écarte du rendu réel, la capsule
      // apparaît puis saute — et ce test est ce qui l'annonce.
      expect(Math.abs(saisie.window.height - CAPSULE_INPUT_HEIGHT)).toBeLessThanOrEqual(
        CAPSULE_HEIGHT_STEP,
      );
      expect(saisie.body.overflows).toBe(false);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "ne bouge pas d'un pixel pendant qu'on édite le résultat",
    async () => {
      const ui = await capsuleUi();
      const avant = mesure(ui.measures, "short-again");
      const pendant = mesure(ui.measures, "editing-short");
      const apres = mesure(ui.measures, "edited-short-blurred");

      // Quatorze lignes collées dans une capsule de 172 px : le corps défile,
      // la fenêtre ne bronche pas. C'est la règle qui remplace le
      // `ResizeObserver` du POC, et elle se vérifie ici, pas en relisant du code.
      expect(pendant.window).toEqual(avant.window);
      expect(pendant.naturalHeight).toBeGreaterThan(pendant.window.height);
      expect(pendant.body.overflows).toBe(true);
      expect(pendant.footerVisible).toBe(true);

      // Puis, une seule fois, quand le champ rend la main.
      expect(apres.window.height).toBeGreaterThan(pendant.window.height);

      // Même chose sur un résultat déjà au plafond : rien à gagner, rien qui bouge.
      expect(mesure(ui.measures, "editing-long").window).toEqual(
        mesure(ui.measures, "long").window,
      );
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "retrouve exactement ses bornes après un aller-retour de comparaison",
    async () => {
      const ui = await capsuleUi();

      // La dérive est le défaut classique d'une fenêtre qui se replace à partir
      // de sa position courante : chaque cycle la décale un peu plus. La
      // position est ici recalculée depuis l'ancre de la session.
      expect(mesure(ui.measures, "long-again").window).toEqual(mesure(ui.measures, "long").window);
      expect(mesure(ui.measures, "short-again").window).toEqual(
        mesure(ui.measures, "short").window,
      );
      expect(mesure(ui.measures, "comparison").body.scrollTop).toBe(0);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "garde l'annonce dans la fenêtre et au-dessus du pied, à toutes les tailles",
    async () => {
      const ui = await capsuleUi();
      const annonces = ui.measures.filter((measure) => measure.name.endsWith("-toast"));

      expect(annonces.length).toBeGreaterThanOrEqual(3);
      for (const measure of annonces) {
        const toast = measure.toast;
        expect(toast, `${measure.name} : aucune annonce affichée`).not.toBeNull();
        if (toast === null) continue;
        expect(toast.top, measure.name).toBeGreaterThanOrEqual(0);
        expect(toast.bottom, measure.name).toBeLessThanOrEqual(measure.window.height);
        // Au-dessus du pied, jamais dessous : recouverte, elle ne sert à rien.
        expect(toast.bottom, measure.name).toBeLessThanOrEqual(measure.footer.top);
      }
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "ne recharge pas la fenêtre quand ⌘R arrive pendant l'édition",
    async () => {
      const ui = await capsuleUi();

      // Le rechargement jetterait le texte corrigé sans un mot. La frappe est
      // envoyée à la fenêtre réelle, et le marqueur posé dans la page prouve
      // que le document n'a pas été rejoué.
      expect(ui.reloadedOnRerunShortcut).toBe(false);
      expect(ui.textAfterRerunShortcut).toContain("ligne editee 14");
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "ne laisse aucun raccourci de menu confisquer ⌘R ni déformer la capsule",
    async () => {
      const { menuAccelerators: accelerators } = await releve();

      // Le menu par défaut d'Electron porte « Recharger ⌘R », et un raccourci
      // de menu passe AVANT le renderer sur macOS : aucun `preventDefault` de
      // la capsule ne peut l'arrêter. Le menu posé par l'application ne doit
      // donc pas le contenir — ni le zoom, qui déforme une géométrie calculée
      // à 560 px.
      expect(accelerators.length, "aucun menu applicatif installé").toBeGreaterThan(0);
      for (const entry of accelerators) {
        const [role = "", accelerator = ""] = entry.split(":");
        expect(["reload", "forcereload", "resetzoom", "zoomin", "zoomout"]).not.toContain(
          role.toLowerCase(),
        );
        expect(accelerator.replace("CommandOrControl", "CmdOrCtrl"), entry).not.toBe("CmdOrCtrl+R");
      }
      if (process.platform !== "darwin") {
        // Pas de menu dans l'application livrée ; ici, celui du développement.
        expect(accelerators).toEqual([expect.stringMatching(/^toggledevtools:/i)]);
        return;
      }
      // Le menu Édition reste entier : ⌘C, ⌘V et ⌘A des champs en dépendent.
      expect(accelerators).toContain("copy:CommandOrControl+C");
      expect(accelerators).toContain("paste:CommandOrControl+V");
      expect(accelerators).toContain("selectall:CommandOrControl+A");
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "resserre aussi l'écran d'erreur, plutôt que de l'étaler sur la hauteur de travail",
    async () => {
      const payload = await runDesktopProbe(
        { REQUIGAMI_DESKTOP_E2E_SCENARIO: "capsule-error" },
        MISSING_KEY_CONFIG,
      );

      expect(payload.scenario?.error).toBeUndefined();
      const erreur = payload.scenario?.ui?.measures[0];
      expect(erreur, "mesure d'erreur absente").toBeDefined();
      if (erreur === undefined) return;
      expect(erreur.name).toBe("error");
      expect(erreur.window.height).toBeLessThan(CAPSULE_RESERVED_HEIGHT);
      expect(erreur.footerVisible).toBe(true);
      expect(erreur.body.overflows).toBe(false);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );
});

/**
 * La géométrie du popover, mesurée dans la vraie fenêtre.
 *
 * Le panneau fait 320 × 260 et n'est pas redimensionnable : il n'a aucune
 * marge pour absorber un résultat long ou un champ qui grandit. Ce qui doit
 * être prouvé est donc toujours le même — seule la zone centrale défile, le
 * pied reste entier et atteignable, et rien ne sort de la fenêtre — dans tous
 * les états que le produit traverse.
 */
describeElectron("popover — géométrie et clavier dans la vraie fenêtre", () => {
  // Les bornes déclarées dans `main/windows/popover.ts`, recopiées : importer
  // ce module ici chargerait Electron dans le processus de test.
  const POPOVER_WIDTH = 320;
  const POPOVER_HEIGHT = 260;

  /**
   * Une seule campagne de mesures pour tous les cas.
   *
   * Le scénario enchaîne cinq états dans la vraie fenêtre ; le relancer par
   * assertion coûterait une minute de plus sans rien prouver de neuf.
   */
  let campagne: Promise<PopoverUiReport> | null = null;

  function releve(): Promise<PopoverUiReport> {
    campagne ??= runDesktopProbe(
      {
        REQUIGAMI_DESKTOP_E2E_SCENARIO: "popover-ui",
        REQUIGAMI_DESKTOP_E2E_SHOTS: process.env.REQUIGAMI_DESKTOP_E2E_SHOTS ?? "",
      },
      MOCK_CONFIG,
    ).then((payload) => {
      expect(payload.scenario?.error).toBeUndefined();
      const ui = payload.scenario?.popoverUi;
      if (ui === undefined) throw new Error("le scénario n'a rendu aucune mesure");
      return ui;
    });
    return campagne;
  }

  it(
    "garde le pied entier et dans la fenêtre à chaque état",
    async () => {
      const ui = await releve();

      expect(ui.measures.map((measure) => measure.name)).toEqual([
        "empty",
        "result",
        "edited",
        "typing",
        "rerun",
        "toast",
      ]);
      for (const measure of ui.measures) {
        expect(measure.window, measure.name).toEqual({
          width: POPOVER_WIDTH,
          height: POPOVER_HEIGHT,
        });
        // Un pied hors de la fenêtre est un popover sans issue : ni copie, ni
        // relance, ni réglages.
        expect(measure.footerVisible, `${measure.name} : pied hors de la fenêtre`).toBe(true);
        expect(measure.footer.height, measure.name).toBeGreaterThan(0);
        // La page ne défile jamais : c'est la zone centrale qui le fait.
        expect(measure.documentOverflows, `${measure.name} : la page déborde`).toBe(false);
        expect(measure.content.overflowsSideways, `${measure.name} : débordement latéral`).toBe(
          false,
        );
        expect(measure.promptInContent, measure.name).toBe(false);
      }
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "fait défiler le résultat seul, sans jamais emporter la copie",
    async () => {
      const ui = await releve();
      const vide = mesure(ui.measures, "empty");
      const resultat = mesure(ui.measures, "result");

      // Rien à montrer, rien à copier : le pied ne porte que la relance.
      expect(vide.resultValue).toBeNull();
      expect(vide.copy).toBeNull();
      expect(vide.content.overflows).toBe(false);

      expect(resultat.content.overflows).toBe(true);
      expect(resultat.resultInContent).toBe(true);
      expect(resultat.copyInFooter).toBe(true);
      expect(resultat.copyInContent).toBe(false);
      expect(resultat.copyVisible).toBe(true);
      expect(resultat.copy?.bottom ?? 0).toBeLessThanOrEqual(resultat.footer.bottom);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "absorbe une reprise multiligne sans déplacer le pied",
    async () => {
      const ui = await releve();
      const avant = mesure(ui.measures, "result");
      const pendant = mesure(ui.measures, "edited");

      // Le champ grandit avec le texte ; c'est le contenu qui défile, pas la
      // fenêtre qui s'ouvre — elle ne le peut pas.
      expect(pendant.resultValue).toContain("ligne reprise 14");
      expect(pendant.content.overflows).toBe(true);
      expect(pendant.footer).toEqual(avant.footer);
      expect(pendant.prompt).toEqual(avant.prompt);
      expect(pendant.copyVisible).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "suit le curseur quand on écrit au bas d'un résultat plus haut que la fenêtre",
    async () => {
      const ui = await releve();
      const frappe = mesure(ui.measures, "typing");

      // Trois caractères envoyés à la vraie fenêtre, curseur en fin de champ.
      // Le champ n'a pas de barre de défilement à lui : il grandit, et c'est
      // la zone centrale qui doit amener le curseur sous les yeux. Sans cela
      // on écrit sous le pied, à l'aveugle.
      expect(frappe.resultValue).toContain("ligne reprise 14!!!");
      expect(frappe.content.overflows).toBe(true);
      expect(frappe.content.scrollTop).toBeGreaterThan(0);
      expect(frappe.footerVisible).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "relance sur ⌘⏎ depuis le champ du résultat, sans recharger la fenêtre",
    async () => {
      const ui = await releve();
      const relance = mesure(ui.measures, "rerun");

      // Un rechargement jetterait le prompt sans un mot. Le marqueur posé dans
      // la page prouve que le document n'a pas été rejoué.
      expect(ui.reloadedOnRerunShortcut).toBe(false);
      expect(ui.promptAfterRerun).toContain("point 24 a reformuler proprement");
      // La relance a bien eu lieu : le champ ne porte plus la reprise.
      expect(relance.resultValue).not.toContain("ligne reprise 14");
      expect(relance.resultValue?.length ?? 0).toBeGreaterThan(0);
      // Et elle s'ouvre par son début. La frappe précédente avait laissé la
      // zone centrale défilée bas ; hériter de cette position ferait apparaître
      // le nouveau résultat au milieu de lui-même.
      expect(mesure(ui.measures, "typing").content.scrollTop).toBeGreaterThan(0);
      expect(relance.content.scrollTop).toBe(0);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "pose l'annonce dans la fenêtre et au-dessus du pied",
    async () => {
      const ui = await releve();
      const annonce = mesure(ui.measures, "toast");

      expect(annonce.toast, "aucune annonce affichée").not.toBeNull();
      if (annonce.toast === null) return;
      expect(annonce.toast.top).toBeGreaterThanOrEqual(0);
      expect(annonce.toast.bottom).toBeLessThanOrEqual(POPOVER_HEIGHT);
      // Recouverte, elle ne sert à rien.
      expect(annonce.toast.bottom).toBeLessThanOrEqual(annonce.footer.top);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "garde le pied visible quand le fournisseur refuse",
    async () => {
      const payload = await runDesktopProbe(
        { REQUIGAMI_DESKTOP_E2E_SCENARIO: "popover-error" },
        MISSING_KEY_CONFIG,
      );

      expect(payload.scenario?.error).toBeUndefined();
      const erreur = payload.scenario?.popoverUi?.measures[0];
      expect(erreur, "mesure d'erreur absente").toBeDefined();
      if (erreur === undefined) return;
      expect(erreur.name).toBe("error");
      expect(erreur.footerVisible).toBe(true);
      expect(erreur.documentOverflows).toBe(false);
      // L'erreur remplace le résultat : rien à copier, et pas de bouton qui
      // copierait le texte d'un run précédent.
      expect(erreur.resultValue).toBeNull();
      expect(erreur.copy).toBeNull();
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );
});

/**
 * Le bandeau du remplacement, dans sa vraie fenêtre.
 *
 * Il prend la place de la capsule pendant le collage, puis confirme. Sa
 * fenêtre ne doit jamais prendre le clavier — la frappe du collage partirait
 * au mauvais endroit — et il ne sert que s'il se pose là où était la capsule,
 * près du texte qu'on remplace.
 */
describeElectron("bandeau du remplacement — dans la vraie fenêtre", () => {
  it(
    "s'annonce puis confirme là où était la capsule, sans prendre le clavier",
    async () => {
      const payload = await runDesktopProbe(
        {
          REQUIGAMI_DESKTOP_E2E_SCENARIO: "replace-notice",
          REQUIGAMI_DESKTOP_E2E_SHOTS: process.env.REQUIGAMI_DESKTOP_E2E_SHOTS ?? "",
        },
        { ...MOCK_CONFIG, uiLocale: "fr" },
      );

      expect(payload.scenario?.error).toBeUndefined();
      const report = payload.scenario?.replaceNotice;
      if (report === undefined) throw new Error("le scénario n'a rendu aucun relevé");
      expect(report.focusable).toBe(false);
      expect(report.focusedBefore, "une fenêtre avait le clavier avant le bandeau").toBe(false);

      const pending = mesure(report.measures, "pending");
      const done = mesure(report.measures, "done");
      for (const phase of [pending, done]) {
        expect(phase.visible, phase.name).toBe(true);
        expect(phase.focused, phase.name).toBe(false);
        expect(phase.opacity, phase.name).toBe(1);
        if (phase.pill === null || phase.viewport === null) {
          throw new Error(`pastille absente (${phase.name})`);
        }
        // Entière dans sa fenêtre : ni le texte ni l'ombre ne sont coupés.
        expect(phase.pill.x, phase.name).toBeGreaterThan(0);
        expect(phase.pill.x + phase.pill.width, phase.name).toBeLessThan(phase.viewport.width);
        // Posée sur le haut de la capsule, qui s'ouvrait sous le curseur.
        expect(
          Math.abs(phase.window.y + phase.pill.y - report.capsule.y),
          phase.name,
        ).toBeLessThanOrEqual(1);
      }

      expect(pending.text).toBe("Remplacement…");
      expect(pending.tone).toBe("info");
      expect(done.text).toContain("Remplacé dans Notes");
      expect(done.text).toContain(
        process.platform === "darwin" ? "⌘Z pour annuler" : "Ctrl+Z pour annuler",
      );
      expect(done.tone).toBe("success");
      // Le libellé s'allonge : la pastille s'élargit au lieu de le couper.
      expect(done.pill?.width ?? 0).toBeGreaterThan(pending.pill?.width ?? 0);
      expect(report.hiddenAfterDismiss).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );
});

/**
 * La fenêtre Requigami, mesurée dans la vraie fenêtre.
 *
 * Le panneau y confie son texte et son résultat ; elle se redimensionne,
 * retrouve sa taille après fermeture, pose ses deux volets côte à côte ou l'un
 * sous l'autre selon la place, et sous macOS paraît dans le Dock le temps
 * qu'elle est ouverte. Une seule campagne pour tous les cas, comme le popover.
 */
describeElectron("fenêtre Requigami — du panneau à une fenêtre ordinaire", () => {
  let campagne: Promise<AppWindowUiReport> | null = null;

  function releve(): Promise<AppWindowUiReport> {
    campagne ??= runDesktopProbe(
      {
        REQUIGAMI_DESKTOP_E2E_SCENARIO: "app-window-ui",
        REQUIGAMI_DESKTOP_E2E_SHOTS: process.env.REQUIGAMI_DESKTOP_E2E_SHOTS ?? "",
      },
      MOCK_CONFIG,
    ).then((payload) => {
      expect(payload.scenario?.error).toBeUndefined();
      const ui = payload.scenario?.appWindowUi;
      if (ui === undefined) throw new Error("le scénario n'a rendu aucune mesure");
      return ui;
    });
    return campagne;
  }

  it(
    "reprend le texte et le résultat du panneau, qui se range et se vide",
    async () => {
      const ui = await releve();
      const reprise = mesure(ui.measures, "handover");

      expect(reprise.promptValue).toContain("le point du lundi passe au jeudi");
      expect(reprise.resultValue).toContain("le point du lundi passe au jeudi");
      expect(ui.popoverHiddenOnHandover).toBe(true);
      expect(ui.panelEmptied).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "reste une fenêtre ordinaire : redimensionnable, jamais au-dessus des autres",
    async () => {
      const ui = await releve();
      for (const measure of ui.measures) {
        expect(measure.resizable, measure.name).toBe(true);
        expect(measure.alwaysOnTop, measure.name).toBe(false);
        expect(measure.footerVisible, `${measure.name} : pied hors de la fenêtre`).toBe(true);
        expect(measure.documentOverflows, `${measure.name} : la page déborde`).toBe(false);
      }
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "pose prompt et résultat côte à côte, puis l'un sous l'autre quand elle est étroite",
    async () => {
      const ui = await releve();
      expect(mesure(ui.measures, "handover").sideBySide).toBe(true);
      expect(mesure(ui.measures, "long").sideBySide).toBe(true);
      expect(mesure(ui.measures, "reopened").sideBySide).toBe(true);
      const etroite = mesure(ui.measures, "narrow");
      expect(etroite.sideBySide).toBe(false);
      expect(etroite.stacked).toBe(true);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it(
    "se rouvre avec ce qu'elle contenait, à la taille qu'on lui avait laissée",
    async () => {
      const ui = await releve();
      const rouverte = mesure(ui.measures, "reopened");

      expect(ui.sizeFound).toEqual(ui.sizeLeft);
      expect(rouverte.promptValue).toContain("point 40");
      expect(rouverte.resultValue).toContain("point 40");
      expect(rouverte.placeholder).toBe(false);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );

  it.runIf(process.platform === "darwin")(
    "paraît dans le Dock tant qu'elle est ouverte, et le quitte en se fermant",
    async () => {
      const ui = await releve();
      expect(ui.dockWhileOpen).toBe(true);
      expect(ui.dockAfterClose).toBe(false);
    },
    ELECTRON_TEST_TIMEOUT_MS,
  );
});
