/**
 * La fenêtre Requigami, mesurée dans la vraie fenêtre.
 *
 * Même principe que `e2e-popover.ts` : le vrai renderer, le vrai preload, le
 * vrai IPC, le moteur derrière le fournisseur `mock`. Les tests unitaires
 * vérifient le composant et le contrôleur chacun de son côté ; ici, on vérifie
 * ce qu'une personne verrait : le panneau qui confie son texte et son résultat
 * à une fenêtre qui s'ouvre, ses deux volets côte à côte puis l'un sous
 * l'autre, son texte et sa taille retrouvés après fermeture, et sous macOS son
 * icône dans le Dock le temps qu'elle est ouverte.
 *
 * Il ne s'exécute que sous `REQUIGAMI_DESKTOP_E2E_PROBE` : hors scénario, rien de
 * ce fichier ne tourne.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CapsuleUiWindow } from "./e2e-capsule.js";
import {
  clickScript,
  evaluate,
  fillScript,
  PROMPT_FIELD,
  RESULT_FIELD,
  settle,
  valueScript,
  waitFor,
  waitForSelector,
} from "./e2e-popover.js";
import type { AppWindowMeasure, AppWindowUiReport } from "@/apps/desktop/shared/e2e-report.js";

/** Ce que le scénario demande à la fenêtre Requigami, en plus de la mesurer. */
export interface AppWindowUiWindow extends CapsuleUiWindow {
  getSize(): number[];
  setSize(width: number, height: number): void;
  close(): void;
  isResizable(): boolean;
  isAlwaysOnTop(): boolean;
}

export interface AppWindowUiTargets {
  openPopover(): void;
  popoverWindow(): CapsuleUiWindow;
  popoverVisible(): boolean;
  /** Le menu de l'icône : la fenêtre, vide. */
  openAppWindow(): void;
  appWindow(): AppWindowUiWindow | null;
  /** macOS : l'icône du Dock est-elle là ? `null` sur les autres systèmes. */
  dockVisible(): boolean | null;
  shotsDir?: string;
}

// Sans accents, comme les textes du scénario du panneau : un littéral accentué
// dans le processus principal passe pour du français oublié hors du catalogue.
const PROMPT = "fais un mail court pour dire que le point du lundi passe au jeudi";

/** Plus haut que les deux volets : chacun doit défiler seul. */
const LONG_PROMPT = Array.from(
  { length: 40 },
  (_, index) => `point ${String(index + 1)} a reformuler proprement`,
).join("\n");

/** La taille laissée avant de fermer, que la réouverture doit retrouver. */
const SIZE_LEFT = { width: 1000, height: 640 };
/** Sous 720 px, les volets s'empilent. */
const NARROW = { width: 600, height: 620 };

const MEASURE_SCRIPT = `(name) => {
  const rect = (node) => {
    if (node === null) return null;
    const box = node.getBoundingClientRect();
    return {
      top: Math.round(box.top),
      bottom: Math.round(box.bottom),
      height: Math.round(box.height),
      left: Math.round(box.left),
      right: Math.round(box.right),
    };
  };
  const promptNode = document.querySelector(${JSON.stringify(PROMPT_FIELD)});
  const resultNode = document.querySelector(${JSON.stringify(RESULT_FIELD)});
  const prompt = rect(promptNode);
  const content = rect(document.querySelector(".popover-content"));
  const footer = rect(document.querySelector(".popover-footer"));
  return {
    name,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    prompt,
    content,
    footer,
    sideBySide:
      prompt !== null && content !== null &&
      Math.abs(prompt.top - content.top) <= 1 && content.left >= prompt.right - 1,
    stacked: prompt !== null && content !== null && content.top >= prompt.bottom - 1,
    footerVisible: footer !== null && footer.top >= 0 && footer.bottom <= window.innerHeight + 1,
    documentOverflows:
      document.documentElement.scrollHeight > window.innerHeight + 1 ||
      document.documentElement.scrollWidth > window.innerWidth + 1,
    promptValue: promptNode === null ? "" : promptNode.value,
    resultValue: resultNode === null ? null : resultNode.value,
    placeholder: document.querySelector(".popover-placeholder") !== null,
  };
}`;

type RendererMeasure = Omit<AppWindowMeasure, "window" | "resizable" | "alwaysOnTop" | "shot">;

async function measure(
  target: AppWindowUiWindow,
  name: string,
  shotsDir?: string,
): Promise<AppWindowMeasure> {
  const fromRenderer = await evaluate<RendererMeasure>(
    target,
    `(${MEASURE_SCRIPT})(${JSON.stringify(name)})`,
  );
  let shot: string | undefined;
  if (shotsDir !== undefined) {
    await mkdir(shotsDir, { recursive: true });
    shot = path.join(shotsDir, `app-window-${name}.png`);
    // Deux prises, la seconde gardée : la première peut rendre l'état d'avant.
    await target.webContents.capturePage();
    await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  }
  const [width = 0, height = 0] = target.getSize();
  return {
    ...fromRenderer,
    window: { width, height },
    resizable: target.isResizable(),
    alwaysOnTop: target.isAlwaysOnTop(),
    ...(shot === undefined ? {} : { shot }),
  };
}

/** La fenêtre Requigami une fois créée et son renderer monté. */
async function appWindowReady(targets: AppWindowUiTargets): Promise<AppWindowUiWindow> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const window = targets.appWindow();
    if (window !== null) {
      await waitForSelector(window, ".popover-window");
      return window;
    }
    if (Date.now() >= deadline) throw new Error("timed out waiting for the Requigami window");
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

async function until(condition: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/** Le panneau, avec un résultat, puis « Ouvrir dans une fenêtre ». */
async function handOverFromPanel(targets: AppWindowUiTargets): Promise<string> {
  targets.openPopover();
  const popover = targets.popoverWindow();
  await waitForSelector(popover, PROMPT_FIELD);
  await evaluate<boolean>(popover, fillScript(PROMPT_FIELD, PROMPT));
  await evaluate<boolean>(popover, clickScript(".popover-reformulate"));
  await waitForSelector(popover, RESULT_FIELD);
  const result = await evaluate<string>(popover, valueScript(RESULT_FIELD));
  await evaluate<boolean>(popover, clickScript(".popover-open-window"));
  return result;
}

/**
 * Pilote la fenêtre Requigami à travers ce qui décide de sa forme.
 *
 * Le texte reçu du panneau d'abord, puis un texte plus long que les volets,
 * puis une fermeture à une autre taille, la réouverture avec ce même texte, et
 * enfin une fenêtre trop étroite pour deux colonnes.
 */
export async function runAppWindowUiScenario(
  targets: AppWindowUiTargets,
): Promise<AppWindowUiReport> {
  const panelResult = await handOverFromPanel(targets);
  const window = await appWindowReady(targets);
  await waitFor(
    window,
    `document.querySelector(${JSON.stringify(RESULT_FIELD)})?.value === ${JSON.stringify(panelResult)}`,
    "the result handed over by the panel",
  );
  await settle();
  const popoverHiddenOnHandover = !targets.popoverVisible();
  const panelEmptied =
    (await evaluate<string>(targets.popoverWindow(), valueScript(PROMPT_FIELD))) === "";
  const dockWhileOpen = targets.dockVisible();
  const measures = [await measure(window, "handover", targets.shotsDir)];

  await evaluate<boolean>(window, fillScript(PROMPT_FIELD, LONG_PROMPT));
  await evaluate<boolean>(window, clickScript(".popover-reformulate"));
  await waitFor(
    window,
    `document.querySelector(${JSON.stringify(RESULT_FIELD)})?.value.includes("point 40") === true`,
    "the long result",
  );
  await settle();
  measures.push(await measure(window, "long", targets.shotsDir));

  window.setSize(SIZE_LEFT.width, SIZE_LEFT.height);
  await settle();
  const [leftWidth = 0, leftHeight = 0] = window.getSize();
  window.close();
  await until(() => targets.appWindow() === null, "the window to close");
  // Electron ignore un retrait du Dock moins d'une seconde après son affichage :
  // la fenêtre le redemande ensuite, et c'est cet état final qui compte.
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const dockAfterClose = targets.dockVisible();

  targets.openAppWindow();
  const reopened = await appWindowReady(targets);
  await waitForSelector(reopened, RESULT_FIELD);
  await settle();
  measures.push(await measure(reopened, "reopened", targets.shotsDir));
  const [foundWidth = 0, foundHeight = 0] = reopened.getSize();

  reopened.setSize(NARROW.width, NARROW.height);
  await settle();
  measures.push(await measure(reopened, "narrow", targets.shotsDir));
  reopened.close();

  return {
    measures,
    popoverHiddenOnHandover,
    panelEmptied,
    dockWhileOpen,
    dockAfterClose,
    sizeLeft: { width: leftWidth, height: leftHeight },
    sizeFound: { width: foundWidth, height: foundHeight },
  };
}
