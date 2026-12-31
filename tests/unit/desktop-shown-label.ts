import { platformWords } from "@/apps/desktop/renderer/shared/platform-words.js";
import type { DesktopPlatform } from "@/apps/desktop/shared/ipc-contract.js";
import { DESKTOP_EN } from "@/i18n/desktop/en.js";
import { formatMessage } from "@/i18n/desktop/format.js";

/**
 * Un libellé anglais tel que la fenêtre l'affiche.
 *
 * Le catalogue dit `{paste}` ou `{trayArea}` ; l'écran porte les touches et
 * les mots du système. Chercher le texte brut chercherait un libellé qu'aucune
 * fenêtre n'affiche.
 */
export function shownLabel(
  key: keyof typeof DESKTOP_EN,
  platform: DesktopPlatform = "darwin",
): string {
  return formatMessage(DESKTOP_EN[key], platformWords(platform, DESKTOP_EN));
}
