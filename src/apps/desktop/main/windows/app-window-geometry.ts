import { z } from "zod";
import type {
  AppWindowDraft,
  AppWindowSession,
  LastRun,
} from "@/apps/desktop/shared/ipc-contract.js";
import {
  sizeOnScreen,
  type Point,
  type Size,
  type SizeOnScreen,
  type WorkArea,
} from "./placement.js";

/**
 * La géométrie de la fenêtre Requigami, et ce qu'elle reprend du panneau.
 *
 * Module pur, comme `placement.ts` : l'écran et le fichier lu entrent, une
 * taille et une position sortent. Testé sans Electron.
 */

/**
 * Assez large pour poser le texte de départ et sa reformulation côte à côte,
 * comme le fait le renderer à partir de 720 px. Plus étroite, la fenêtre les
 * empile.
 */
export const APP_WINDOW_DEFAULT_SIZE: Size = { width: 880, height: 560 };

/**
 * En dessous, le pied ne tient plus sur une ligne avec « copier »,
 * « reformuler » et « Réglages… », ni le texte et son résultat l'un au-dessus
 * de l'autre avec quelques lignes chacun.
 */
export const APP_WINDOW_MIN_SIZE: Size = { width: 440, height: 380 };

const SavedSizeSchema = z
  .object({ width: z.number().int().positive(), height: z.number().int().positive() })
  .strict();

/**
 * La taille gardée au dernier passage, ou `null`.
 *
 * Un fichier absent, illisible ou réécrit à la main donne `null`, jamais une
 * erreur : la fenêtre s'ouvre alors à sa taille par défaut.
 */
export function parseSavedSize(text: string | undefined): Size | null {
  if (text === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Un fichier coupé par un arrêt brutal ne vaut pas mieux qu'aucun fichier.
    return null;
  }
  const parsed = SavedSizeSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * La taille à donner à la fenêtre sur cet écran.
 *
 * Celle gardée l'emporte, mais jamais plus grande que la zone de travail : une
 * fenêtre agrandie sur un grand écran puis rouverte sur celui d'un portable
 * aurait son pied, et ses commandes, sous le bord de l'écran.
 */
export function fitAppWindowSize(saved: Size | null, workArea: WorkArea): SizeOnScreen {
  return sizeOnScreen(saved ?? APP_WINDOW_DEFAULT_SIZE, APP_WINDOW_MIN_SIZE, workArea);
}

/** Au centre de la zone de travail, celle de l'écran où se trouve le pointeur. */
export function centerInWorkArea(size: Size, workArea: WorkArea): Point {
  return {
    x: Math.round(workArea.x + (workArea.width - size.width) / 2),
    y: Math.round(workArea.y + (workArea.height - size.height) / 2),
  };
}

/**
 * Ce que la fenêtre reprend du panneau.
 *
 * Le résultat n'est repris qu'avec son run, que le processus principal vient
 * de confier à la fenêtre : sans lui, la copie dans la fenêtre nommerait un run
 * qui ne lui appartient pas. La reprise du résultat suit le résultat.
 */
export function appWindowSession(draft: AppWindowDraft, run: LastRun | null): AppWindowSession {
  const { edited, ...text } = draft;
  if (run === null) return text;
  return { ...text, result: edited === undefined ? run : { ...run, edited } };
}
