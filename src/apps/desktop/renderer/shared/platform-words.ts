import type { DesktopPlatform } from "@/apps/desktop/shared/ipc-contract.js";
import { CAPSULE_SHORTCUTS, formatCapsuleShortcut } from "./shortcut-labels.js";

/**
 * Les touches et les mots qui changent d'un système à l'autre, offerts à
 * chaque libellé.
 *
 * Les catalogues écrivaient « ⌘V » et « barre de menus » en dur : Windows
 * affichait des touches qu'aucun clavier PC ne porte. Un libellé dit
 * `{paste}` ou `{trayArea}`, et la fenêtre y met ce que son système appelle
 * ainsi. Un paramètre passé à l'appel garde la priorité.
 */
export function platformWords(
  platform: DesktopPlatform,
  messages: Readonly<Record<string, string>> | null,
): Record<string, string> {
  return {
    paste: formatCapsuleShortcut("CommandOrControl+V", platform),
    undo: formatCapsuleShortcut("CommandOrControl+Z", platform),
    compare: formatCapsuleShortcut(CAPSULE_SHORTCUTS.compare, platform),
    hold: formatCapsuleShortcut("Alt", platform),
    trayArea: messages?.[`platform.trayArea.${platform}`] ?? "",
    textEditor: messages?.[`platform.textEditor.${platform}`] ?? "",
  };
}
