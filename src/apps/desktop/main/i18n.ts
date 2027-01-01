import { createDesktopTranslator, type Translate } from "@/i18n/desktop/index.js";
import {
  resolveUiLocale,
  systemLocaleCandidates,
  uiLocaleVariable,
  type UiLocale,
} from "@/i18n/locale.js";

/**
 * La langue du processus principal.
 *
 * Le menu de la barre, l'infobulle, les messages de permission et les erreurs
 * levées par l'IPC sont écrits ici puis lus dans le renderer : les faire
 * traverser en clair est le seul moyen de ne pas dupliquer le catalogue côté
 * fenêtre. La langue est résolue au démarrage. La configuration du premier
 * lancement peut encore la changer (`showChosenLocale` dans `index.ts`) ; dans
 * les Réglages, la changer relance l'application.
 *
 * L'anglais est en place avant même la lecture de la configuration : un
 * démarrage qui échoue doit encore pouvoir dire pourquoi.
 */
let current: Translate = createDesktopTranslator("en");
let currentLocale: UiLocale = "en";

export function setMainLocale(locale: UiLocale): void {
  currentLocale = locale;
  current = createDesktopTranslator(locale);
}

export function mainLocale(): UiLocale {
  return currentLocale;
}

/**
 * Les mots du système, offerts à chaque libellé comme dans les fenêtres
 * (`renderer/shared/platform-words.ts`) : le diagnostic dit « zone de
 * notification » sous Windows, pas « barre de menus ».
 *
 * Ceux du système qui fait tourner le processus, sauf quand l'appelant en
 * décrit un autre : un rapport établi pour une plateforme injectée doit en
 * parler la langue, pas celle de la machine qui l'écrit.
 */
export function platformWords(
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const family = platform === "darwin" || platform === "win32" ? platform : "linux";
  return { trayArea: current(`platform.trayArea.${family}`) };
}

/** Le traducteur du processus principal, stable à l'import. */
export const t: Translate = (key, params) => current(key, { ...platformWords(), ...params });

/** La langue déduite de la configuration, de l'environnement puis du système. */
export function resolveMainLocale(
  configuredLocale: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): UiLocale {
  return resolveUiLocale({
    config: configuredLocale,
    env: uiLocaleVariable(env),
    systemLocales: systemLocaleCandidates(env),
  });
}
