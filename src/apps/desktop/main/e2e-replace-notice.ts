/**
 * Le bandeau du remplacement dans sa vraie fenêtre.
 *
 * Aucun collage ici : un scénario n'envoie jamais de frappe et ne touche pas au
 * presse-papiers du système. Il pilote donc le bandeau comme le collage le
 * ferait, et relève ce que la fenêtre montre à chaque phase — la pastille, son
 * texte, son opacité, sa place — et qu'aucune fenêtre de l'application n'a pris
 * le clavier, sans quoi la frappe du collage partirait au mauvais endroit.
 *
 * Il ne s'exécute que sous `REQUIGAMI_DESKTOP_E2E_PROBE`.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  Box,
  ReplaceNoticeMeasure,
  ReplaceNoticeUiReport,
} from "@/apps/desktop/shared/e2e-report.js";
import { REPLACE_NOTICE_FADE_MS } from "@/apps/desktop/shared/replace-notice.js";
import type { ReplaceNotice } from "./replace-notice.js";
import type { CapsulePlacement } from "./windows/placement.js";

/** Le strict nécessaire de la fenêtre du bandeau pour la mesurer. */
export interface ReplaceNoticeUiWindow {
  getBounds(): Box;
  isVisible(): boolean;
  isFocusable(): boolean;
  webContents: {
    capturePage(): Promise<{ toPNG(): Buffer }>;
    executeJavaScript(code: string): Promise<unknown>;
  };
}

export interface ReplaceNoticeUiTargets {
  controller: Pick<ReplaceNotice, "pending" | "done" | "dismiss">;
  window: () => ReplaceNoticeUiWindow;
  /** Une capsule plausible, ouverte sous le curseur sur l'écran principal. */
  placement: () => CapsulePlacement;
  /** Une fenêtre de l'application a-t-elle le clavier ? */
  anyWindowFocused: () => boolean;
  shotsDir?: string;
}

/** Ce que le renderer dit de la pastille. */
type PillMeasure = Pick<ReplaceNoticeMeasure, "text" | "tone" | "opacity" | "pill" | "viewport">;

const MEASURE_SCRIPT = `(() => {
  const pill = document.querySelector(".replace-notice-pill");
  if (pill === null) return null;
  const box = pill.getBoundingClientRect();
  return {
    text: pill.textContent,
    tone: pill.dataset.tone ?? null,
    opacity: Number(getComputedStyle(pill).opacity),
    pill: {
      x: Math.round(box.x),
      y: Math.round(box.y),
      width: Math.round(box.width),
      height: Math.round(box.height),
    },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`;

/** Laisse passer le fondu, plus une marge : la mesure décrit l'état posé. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, REPLACE_NOTICE_FADE_MS + 200));
}

async function waitUntil(
  condition: () => Promise<boolean> | boolean,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return await condition();
}

async function measure(
  targets: ReplaceNoticeUiTargets,
  name: string,
): Promise<ReplaceNoticeMeasure> {
  const target = targets.window();
  const fromRenderer = (await target.webContents.executeJavaScript(
    MEASURE_SCRIPT,
  )) as PillMeasure | null;
  let shot: string | undefined;
  if (targets.shotsDir !== undefined) {
    await mkdir(targets.shotsDir, { recursive: true });
    shot = path.join(targets.shotsDir, `replace-notice-${name}.png`);
    // Deux prises, la seconde gardée : une fenêtre sans le focus ne recompose
    // pas à chaque appel (voir `e2e-popover.ts`).
    await target.webContents.capturePage();
    await writeFile(shot, (await target.webContents.capturePage()).toPNG());
  }
  return {
    name,
    visible: target.isVisible(),
    focused: targets.anyWindowFocused(),
    text: fromRenderer?.text ?? null,
    tone: fromRenderer?.tone ?? null,
    opacity: fromRenderer?.opacity ?? null,
    pill: fromRenderer?.pill ?? null,
    viewport: fromRenderer?.viewport ?? null,
    window: target.getBounds(),
    ...(shot === undefined ? {} : { shot }),
  };
}

/**
 * Annonce, confirme, puis efface le bandeau, en le relevant à chaque phase.
 *
 * La sortie est demandée tout de suite plutôt qu'après le temps de lecture :
 * c'est le même fondu, et la campagne n'a pas à attendre trois secondes.
 */
export async function runReplaceNoticeScenario(
  targets: ReplaceNoticeUiTargets,
): Promise<ReplaceNoticeUiReport> {
  const target = targets.window();
  // Le renderer écoute une fois la pastille montée : un message poussé plus
  // tôt serait perdu.
  const mounted = await waitUntil(
    async () =>
      (await target.webContents.executeJavaScript(
        `document.querySelector(".replace-notice-pill") !== null`,
      )) === true,
    10_000,
  );
  if (!mounted) throw new Error("the replace notice was never rendered");
  await settle();

  const capsule = targets.placement();
  const focusedBefore = targets.anyWindowFocused();
  const measures: ReplaceNoticeMeasure[] = [];

  targets.controller.pending(capsule, "Notes");
  await settle();
  measures.push(await measure(targets, "pending"));

  targets.controller.done(true);
  await settle();
  measures.push(await measure(targets, "done"));

  targets.controller.dismiss();
  const hiddenAfterDismiss = await waitUntil(() => !targets.window().isVisible(), 2_000);

  return {
    focusable: target.isFocusable(),
    capsule: capsule.bounds,
    focusedBefore,
    measures,
    hiddenAfterDismiss,
  };
}
