import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  runCapsuleCorrectionScenario,
  runCapsuleErrorScenario,
  runCapsuleUiScenario,
  type CapsuleUiTargets,
  type CapsuleUiWindow,
} from "./e2e-capsule.js";
import { runPopoverErrorScenario, runPopoverUiScenario } from "./e2e-popover.js";
import { runReplaceNoticeScenario, type ReplaceNoticeUiTargets } from "./e2e-replace-notice.js";
import {
  runAppWindowUiScenario,
  type AppWindowUiTargets,
  type AppWindowUiWindow,
} from "./e2e-app-window.js";
import type {
  DiagnosticUiReport,
  E2eScenarioReport,
  PreferencesUiReport,
} from "@/apps/desktop/shared/e2e-report.js";
import type { RepromptService } from "./reprompt-service.js";
import type { ShortcutHandlers } from "./shortcuts.js";
import type { WindowsCredentialStore } from "./windows-credential-store.js";
import type { CapsuleOpenedPayload, RepromptResult } from "@/apps/desktop/shared/ipc-contract.js";

/**
 * Ce que le processus principal fait pour se laisser observer de bout en bout.
 *
 * Les tests e2e lancent le vrai bundle Electron : il n'y a pas d'autre moyen de
 * vérifier que le bundle démarre, que le handler d'un raccourci ouvre la
 * capsule et qu'un run traverse le vrai service principal. Les comportements
 * qui exigeraient une frappe ou le presse-papiers système restent dans les tests
 * d'intégration injectés : une suite automatique ne doit pas modifier l'état de
 * la machine qui la lance.
 *
 * Isolé ici pour deux raisons : `bootstrap` est déjà à la limite de longueur
 * autorisée, et ce code ne doit jamais se mélanger au démarrage normal — hors
 * scénario, rien de ce fichier ne s'exécute.
 */

export const DESKTOP_E2E_PROBE = "REQUIGAMI_DESKTOP_E2E_PROBE";
export const DESKTOP_E2E_REJECT_SHORTCUTS = "REQUIGAMI_DESKTOP_E2E_REJECT_SHORTCUTS";
export const DESKTOP_E2E_SCENARIO = "REQUIGAMI_DESKTOP_E2E_SCENARIO";
export const DESKTOP_E2E_HOLD = "REQUIGAMI_DESKTOP_E2E_HOLD";
/** Dossier où déposer une capture par état de capsule ; vide = aucune. */
export const DESKTOP_E2E_SHOTS = "REQUIGAMI_DESKTOP_E2E_SHOTS";

export interface E2eScenarioTargets {
  repromptService: RepromptService;
  shortcutHandlers: ShortcutHandlers;
  capsuleVisible: () => boolean;
  capsulePending: () => CapsuleOpenedPayload | null;
  popoverVisible: () => boolean;
  popoverWindow: () => CapsuleUiWindow;
  settingsWindow: () => CapsuleUiWindow;
  openSettings: (tab?: string) => void;
  setShortcutsSuspended: (suspended: boolean) => void;
  shortcutsSuspended: () => boolean;
  /**
   * La fenêtre capsule elle-même.
   *
   * Les scénarios d'interface pilotent le vrai renderer et mesurent des
   * rectangles rendus : c'est la seule façon de prouver qu'un pied tient dans
   * la fenêtre à 560 px de large. Voir `e2e-capsule.ts`.
   */
  capsuleWindow: () => CapsuleUiWindow;
  /**
   * Émet sur la vraie fenêtre l'événement qu'Electron envoie quand une autre
   * application prend le focus, sans toucher au bureau de la machine.
   */
  loseFocus: (surface: "capsule" | "popover") => void;
  /** Les libellés des accélérateurs du menu applicatif, tels qu'installés. */
  menuAccelerators: () => string[];
  /** Le fichier des clés sous Windows, et de quoi l'ouvrir comme au démarrage. */
  windowsCredentials: { file: () => string; open: () => WindowsCredentialStore };
  /** Le bandeau du remplacement, sa fenêtre, et une place de capsule où le poser. */
  replaceNotice: Omit<ReplaceNoticeUiTargets, "shotsDir">;
  /** La fenêtre Requigami : l'ouvrir vide, la trouver, et son icône du Dock. */
  openAppWindow: () => void;
  appWindow: () => AppWindowUiWindow | null;
  dockVisible: () => boolean | null;
}

/**
 * Attend que la condition soit vraie, plutôt qu'un délai fixe.
 *
 * Une attente de 1,5 s passait la plupart du temps et échouait environ une fois
 * sur trois : `trigger()` lance `osascript`, dont le coût dépend de la charge
 * de la machine. Un test qui dépend de la vitesse de l'hôte mesure l'hôte.
 */
async function waitUntil(condition: () => boolean, timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return condition();
}

/**
 * La capsule a fini de s'ouvrir.
 *
 * `annonce()` est appelé APRÈS que la capture a rendu la main, donc une
 * ouverture en attente prouve que le cycle complet est terminé — la fenêtre
 * visible seule ne le prouverait pas.
 */
function capsuleOpened(targets: E2eScenarioTargets): boolean {
  return targets.capsulePending() !== null && targets.capsuleVisible();
}

export async function runE2eScenario(
  name: string,
  targets: E2eScenarioTargets,
): Promise<E2eScenarioReport> {
  try {
    switch (name) {
      case "capsule":
        return await capsuleScenario(name, targets);
      case "popover":
        return await popoverScenario(name, targets);
      case "blur":
        return await blurScenario(name, targets);
      case "suspension":
        return suspensionScenario(name, targets);
      case "run":
        return await runScenario(name, targets);
      case "windows-credentials":
        return await windowsCredentialsScenario(name, targets.windowsCredentials);
      case "capsule-ui":
        return {
          name,
          ui: await runCapsuleUiScenario(uiTargets(targets)),
          menuAccelerators: targets.menuAccelerators(),
        };
      case "capsule-error":
        return { name, ui: await runCapsuleErrorScenario(uiTargets(targets)) };
      case "capsule-correction":
        return { name, ui: await runCapsuleCorrectionScenario(uiTargets(targets)) };
      case "popover-ui":
        return { name, popoverUi: await runPopoverUiScenario(popoverTargets(targets)) };
      case "popover-error":
        return { name, popoverUi: await runPopoverErrorScenario(popoverTargets(targets)) };
      case "app-window-ui":
        return { name, appWindowUi: await runAppWindowUiScenario(appWindowTargets(targets)) };
      case "settings-diagnostic":
        return { name, diagnosticUi: await diagnosticScenario(targets) };
      case "settings-preferences":
        return { name, preferencesUi: await preferencesScenario(targets) };
      case "replace-notice":
        return {
          name,
          replaceNotice: await runReplaceNoticeScenario({
            ...targets.replaceNotice,
            ...shotsDir(),
          }),
        };
      default:
        return { name, error: `unknown scenario: ${name}` };
    }
  } catch (cause) {
    return { name, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

async function preferencesScenario(targets: E2eScenarioTargets): Promise<PreferencesUiReport> {
  targets.openSettings("preferences");
  const target = targets.settingsWindow();
  await waitForRenderer(
    target,
    `document.querySelector(".settings-input-compact") !== null`,
    "generation preferences",
  );
  const autoLanguageAligned = (await target.webContents.executeJavaScript(
    `(() => {
      const controls = [...document.querySelectorAll(".settings-input-compact")];
      const language = document.querySelector(".settings-row-control-language > .design-select");
      return Math.abs(language.getBoundingClientRect().right - controls.at(-1).getBoundingClientRect().right) <= 1;
    })()`,
    true,
  )) as boolean;
  // Depuis 0.6.4 les sélecteurs des réglages sont le composant maison, plus un
  // `<select>` natif : le scénario cherchait encore ce dernier et échouait avant
  // toute mesure. On ouvre donc le menu comme une personne, puis on choisit
  // « personnalisée », deuxième option, par l'identifiant que le déclencheur
  // annonce dans `aria-controls` — sans dépendre de la langue des libellés.
  const trigger = `document.querySelector(".settings-row-control-language .design-select-trigger")`;
  const customOption = `document.getElementById(${trigger}?.getAttribute("aria-controls") + "-option-1")`;
  await target.webContents.executeJavaScript(`${trigger}?.click()`, true);
  await waitForRenderer(target, `${customOption} !== null`, "output language options");
  await target.webContents.executeJavaScript(`${customOption}.click()`, true);
  await waitForRenderer(
    target,
    `document.querySelector(".settings-row-control-language > .settings-input") !== null`,
    "custom output language",
  );
  await target.webContents.executeJavaScript(
    `document.querySelector(".settings-input-compact")?.closest(".settings-section")?.scrollIntoView({ block: "center" })`,
    true,
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
  const measured = (await target.webContents.executeJavaScript(
    `(() => {
      const input = document.querySelector(".settings-input-compact");
      const section = input?.closest(".settings-section");
      const panel = document.querySelector(".settings-panel");
      const rect = section?.getBoundingClientRect();
      return {
        window: { width: window.innerWidth, height: window.innerHeight },
        generationRows: section?.querySelectorAll(".settings-group-row").length ?? 0,
        generationVisible: rect !== undefined && rect.top >= 0 && rect.bottom <= window.innerHeight,
        controlsAligned: (() => {
          const controls = [...section.querySelectorAll(".settings-row-control > :last-child")];
          const edges = controls.map((node) => node.getBoundingClientRect().right);
          return Math.max(...edges) - Math.min(...edges) <= 1;
        })(),
        timeoutUnitBeforeInput: input?.previousElementSibling?.classList.contains("settings-row-detail") === true,
        customLanguageVisible: document.querySelector(".settings-row-control-language > .settings-input") !== null,
        panelOverflowsHorizontally: panel !== null && panel.scrollWidth > panel.clientWidth + 1,
      };
    })()`,
    true,
  )) as Omit<PreferencesUiReport, "shot" | "autoLanguageAligned">;
  const directory = process.env[DESKTOP_E2E_SHOTS];
  if (directory === undefined || directory === "") return { ...measured, autoLanguageAligned };
  await mkdir(directory, { recursive: true });
  const shot = path.join(directory, "settings-preferences.png");
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  return { ...measured, autoLanguageAligned, shot };
}

/** Ouvre et mesure le Diagnostic dans la vraie fenêtre de réglages. */
async function diagnosticScenario(targets: E2eScenarioTargets): Promise<DiagnosticUiReport> {
  targets.openSettings("diagnostic");
  const target = targets.settingsWindow();
  await waitForRenderer(
    target,
    `document.querySelector(".diagnostic-row:not(.diagnostic-row-skeleton)") !== null && document.querySelector(".diagnostic-head-actions [aria-busy=true]") === null`,
    "completed diagnostic",
  );
  await new Promise((resolve) => setTimeout(resolve, 250));
  const measured = (await target.webContents.executeJavaScript(
    `(() => {
    const inside = (node) => {
      if (node === null) return false;
      const rect = node.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight + 1;
    };
    const summary = document.querySelector(".diagnostic-summary");
    const failures = document.querySelector(".diagnostic-section > .diagnostic-list");
    return {
      window: { width: window.innerWidth, height: window.innerHeight },
      failedChecks: document.querySelectorAll(".diagnostic-row-risk").length,
      actions: document.querySelectorAll(".diagnostic-row-actions button").length,
      summaryGap:
        summary === null || failures === null
          ? 0
          : Math.round(failures.getBoundingClientRect().top - summary.getBoundingClientRect().bottom),
      rerunVisible: inside(document.querySelector(".diagnostic-head-actions button:last-child")),
      statusbarVisible: inside(document.querySelector(".settings-statusbar")),
      documentOverflows:
        document.documentElement.scrollHeight > window.innerHeight + 1 ||
        document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  })()`,
    true,
  )) as Omit<DiagnosticUiReport, "shot">;
  const directory = process.env[DESKTOP_E2E_SHOTS];
  if (directory === undefined || directory === "") return measured;
  await mkdir(directory, { recursive: true });
  const shot = path.join(directory, "settings-diagnostic.png");
  await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  return { ...measured, shot };
}

async function waitForRenderer(
  target: CapsuleUiWindow,
  expression: string,
  label: string,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await target.webContents.executeJavaScript(`Boolean(${expression})`, true)) return;
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/** Ce dont les scénarios d'interface ont besoin, extrait des cibles. */
function uiTargets(targets: E2eScenarioTargets): CapsuleUiTargets {
  return {
    capsuleWindow: targets.capsuleWindow,
    openInput: () => {
      targets.shortcutHandlers.onInput();
    },
    ...shotsDir(),
  };
}

/** Les mêmes, pour la fenêtre du popover. */
function popoverTargets(targets: E2eScenarioTargets): Parameters<typeof runPopoverUiScenario>[0] {
  return {
    window: targets.popoverWindow,
    open: targets.shortcutHandlers.onPopover,
    ...shotsDir(),
  };
}

/** Les mêmes, pour la fenêtre Requigami et le panneau d'où elle part. */
function appWindowTargets(targets: E2eScenarioTargets): AppWindowUiTargets {
  return {
    openPopover: targets.shortcutHandlers.onPopover,
    popoverWindow: targets.popoverWindow,
    popoverVisible: targets.popoverVisible,
    openAppWindow: targets.openAppWindow,
    appWindow: targets.appWindow,
    dockVisible: targets.dockVisible,
    ...shotsDir(),
  };
}

/** Le dossier de captures demandé, ou rien du tout. */
function shotsDir(): { shotsDir?: string } {
  const directory = process.env[DESKTOP_E2E_SHOTS];
  return directory === undefined || directory === "" ? {} : { shotsDir: directory };
}

/** Le chemin du raccourci de saisie ouvre la vraie capsule sans toucher à l'OS. */
async function capsuleScenario(
  name: string,
  targets: E2eScenarioTargets,
): Promise<E2eScenarioReport> {
  // Un `blur` de trop à l'ouverture empêcherait tout remplacement direct.
  const { webContents } = targets.capsuleWindow();
  await webContents.executeJavaScript(
    `window.blurs = 0; window.addEventListener("blur", () => { window.blurs += 1; });`,
  );
  targets.shortcutHandlers.onInput();
  await waitUntil(() => capsuleOpened(targets));
  await new Promise((resolve) => setTimeout(resolve, 500));

  return {
    name,
    capsuleVisible: targets.capsuleVisible(),
    capsuleMode: targets.capsulePending()?.mode,
    capsuleBlurs: Number(await webContents.executeJavaScript("window.blurs")),
  };
}

function suspensionScenario(name: string, targets: E2eScenarioTargets): E2eScenarioReport {
  targets.setShortcutsSuspended(true);
  const suspended = targets.shortcutsSuspended();
  targets.setShortcutsSuspended(false);
  return {
    name,
    shortcutsSuspended: suspended,
    shortcutsResumed: !targets.shortcutsSuspended(),
  };
}

/**
 * Le raccourci du popover ouvre la vraie fenêtre, puis la referme.
 *
 * Les deux mesures comptent : sans la seconde, un handler qui n'aurait su
 * qu'ouvrir passerait le test, et le raccourci ne serait plus une bascule mais
 * une porte à sens unique — l'icône du tray restant le seul moyen de refermer.
 */
async function popoverScenario(
  name: string,
  targets: E2eScenarioTargets,
): Promise<E2eScenarioReport> {
  targets.shortcutHandlers.onPopover();
  await waitUntil(() => targets.popoverVisible());
  const opened = targets.popoverVisible();

  targets.shortcutHandlers.onPopover();
  await waitUntil(() => !targets.popoverVisible());

  return { name, popoverVisible: opened, popoverHidden: !targets.popoverVisible() };
}

/**
 * La capsule et le popover qui perdent le focus.
 *
 * Le `blur` est émis sur les vraies fenêtres de l'application lancée : ce que
 * le scénario vérifie, c'est le câblage du démarrage — la préférence lue dans
 * la configuration et confiée aux deux fenêtres. L'événement est celui
 * qu'Electron émet quand une autre application prend le focus.
 */
async function blurScenario(name: string, targets: E2eScenarioTargets): Promise<E2eScenarioReport> {
  targets.shortcutHandlers.onInput();
  await waitUntil(() => capsuleOpened(targets));
  targets.loseFocus("capsule");

  targets.shortcutHandlers.onPopover();
  await waitUntil(() => targets.popoverVisible());
  targets.loseFocus("popover");

  // Un masquage est synchrone ; ce délai laisse seulement passer un éventuel
  // effet de bord asynchrone avant de relever l'état.
  await new Promise((resolve) => setTimeout(resolve, 150));
  return {
    name,
    capsuleVisible: targets.capsuleVisible(),
    popoverVisible: targets.popoverVisible(),
  };
}

/**
 * Une clé confiée à Windows : chiffrée sur le disque, relue, puis effacée.
 *
 * Le coffre seul, sans passer par les Réglages : eux vérifient la clé auprès du
 * fournisseur avant de l'enregistrer, et demanderaient donc une vraie clé. Il
 * est rouvert à chaque étape, comme après un redémarrage.
 */
async function windowsCredentialsScenario(
  name: string,
  { file, open }: E2eScenarioTargets["windowsCredentials"],
): Promise<E2eScenarioReport> {
  const secret = "cle-de-test-sans-valeur";
  const readBack = async (): Promise<string | undefined> => {
    const env: NodeJS.ProcessEnv = {};
    await open().hydrate(env);
    return env.OPENAI_API_KEY;
  };

  await open().set("openai", secret);
  const readable = (await readFile(file(), "utf8")).includes(secret);
  const givenBack = (await readBack()) === secret;
  await open().delete("openai");
  return {
    name,
    windowsCredentials: { readable, givenBack, erased: (await readBack()) === undefined },
  };
}

/** Un run complet, du démarrage au résultat, à travers le service réel. */
async function runScenario(name: string, targets: E2eScenarioTargets): Promise<E2eScenarioReport> {
  const result = await new Promise<RepromptResult>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("run scenario timed out"));
    }, 10_000);
    const sender = {
      isDestroyed: () => false,
      send(channel: string, payload: unknown) {
        if (channel.endsWith(":done")) {
          clearTimeout(timer);
          resolve((payload as { result: RepromptResult }).result);
        }
        if (channel.endsWith(":error")) {
          clearTimeout(timer);
          reject(new Error(JSON.stringify(payload)));
        }
      },
    };
    void targets.repromptService
      .start({ input: "je voudrais quon fasse le point demain", level: "standard" }, sender)
      .catch((cause: unknown) => {
        clearTimeout(timer);
        reject(cause instanceof Error ? cause : new Error(String(cause)));
      });
  });

  return {
    name,
    run: { rewritten: result.rewritten, model: result.model, profile: result.profile },
  };
}
