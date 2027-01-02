import { t } from "./i18n.js";

/**
 * Le menu applicatif, posé explicitement.
 *
 * Electron installe un menu par défaut quand l'application n'en pose aucun.
 * Sur macOS ce menu détient `⌘R` (Recharger), `⇧⌘R` (Recharger sans le cache)
 * et `⌥⌘I` (Outils de développement) — et un raccourci de menu est traité par
 * le système AVANT que la frappe n'atteigne la page. Aucun `preventDefault` du
 * renderer ne peut l'arrêter.
 *
 * Trois conséquences, toutes mesurées sur le menu réel :
 *
 * - `⌘R` est déjà la commande « relancer » de la capsule. Partagée avec un
 *   accélérateur de menu, la relance devient un rechargement de fenêtre.
 * - Pendant l'édition du résultat, la capsule suspend ses propres commandes
 *   pour rendre les touches au champ. Un rechargement à cet instant jette le
 *   texte corrigé, sans un mot.
 * - Le zoom (`⌘0`, `⌘+`, `⌘-`) déforme une fenêtre dont toute la géométrie est
 *   calculée à 560 px de large.
 *
 * Le menu Édition est conservé intégralement, et ce n'est pas cosmétique : sur
 * macOS, `⌘C`, `⌘V`, `⌘A` et l'annulation dans un champ de texte passent par
 * les rôles de ce menu. Le supprimer casserait la saisie dans les réglages,
 * l'onboarding et la capsule elle-même.
 *
 * Ailleurs, l'application n'a pas de menu. Chromium y traite lui-même Ctrl+C,
 * Ctrl+V, Ctrl+A et l'annulation dans les champs. Un menu n'y servirait qu'à
 * montrer, sur un appui d'Alt dans les réglages, des commandes propres à macOS
 * (Services, Masquer les autres), et à donner à Ctrl+M et Ctrl+W, pris par
 * « Fenêtre », le pouvoir de réduire ou de fermer la capsule.
 *
 * Chaque entrée porte son libellé : ceux qu'Electron donne à ses rôles sont en
 * anglais, dans une application qui parle français partout ailleurs. Les rôles
 * restent, ce sont eux qui agissent. Les mots sont ceux de macOS.
 */

export interface MenuTemplateItem {
  role?: string;
  type?: "separator";
  label?: string;
  accelerator?: string;
  click?: (item: unknown, window: ClosableWindow | undefined) => void;
  submenu?: MenuTemplateItem[];
}

/** The window holding the keyboard, as Electron hands it to a menu entry. */
export interface ClosableWindow {
  close(): void;
}

export interface MenuFactory {
  buildFromTemplate(template: MenuTemplateItem[]): unknown;
  setApplicationMenu(menu: unknown): void;
}

export interface DesktopMenuOptions {
  devTools: boolean;
  platform: NodeJS.Platform;
}

/**
 * Le gabarit du menu, testable sans Electron.
 *
 * `viewMenu` est volontairement absent, et `toggleDevTools` ne revient qu'en
 * développement : il n'a pas d'accélérateur qui entre en conflit avec une
 * commande de la capsule, mais il n'a rien à faire dans un produit livré.
 */
export function desktopMenuTemplate(options: DesktopMenuOptions): MenuTemplateItem[] {
  const developer = options.devTools
    ? [{ label: "Developer", submenu: [{ role: "toggleDevTools" }] }]
    : [];
  if (options.platform !== "darwin") return developer;
  return [appMenu(), editMenu(), ...developer, windowMenu()];
}

const SEPARATOR: MenuTemplateItem = { type: "separator" };

function appMenu(): MenuTemplateItem {
  return {
    role: "appMenu",
    submenu: [
      { role: "about", label: t("main.menuAbout") },
      SEPARATOR,
      { role: "services", label: t("main.menuServices") },
      SEPARATOR,
      { role: "hide", label: t("main.menuHide") },
      { role: "hideOthers", label: t("main.menuHideOthers") },
      { role: "unhide", label: t("main.menuShowAll") },
      SEPARATOR,
      { role: "quit", label: t("main.trayQuit") },
    ],
  };
}

function editMenu(): MenuTemplateItem {
  return {
    role: "editMenu",
    label: t("main.menuEdit"),
    submenu: [
      { role: "undo", label: t("main.menuUndo") },
      { role: "redo", label: t("main.menuRedo") },
      SEPARATOR,
      { role: "cut", label: t("main.menuCut") },
      { role: "copy", label: t("main.menuCopy") },
      { role: "paste", label: t("main.menuPaste") },
      { role: "pasteAndMatchStyle", label: t("main.menuPasteAndMatchStyle") },
      { role: "delete", label: t("main.menuDelete") },
      { role: "selectAll", label: t("main.menuSelectAll") },
      SEPARATOR,
      {
        label: t("main.menuSubstitutions"),
        submenu: [
          { role: "showSubstitutions", label: t("main.menuShowSubstitutions") },
          SEPARATOR,
          { role: "toggleSmartQuotes", label: t("main.menuSmartQuotes") },
          { role: "toggleSmartDashes", label: t("main.menuSmartDashes") },
          { role: "toggleTextReplacement", label: t("main.menuTextReplacement") },
        ],
      },
      {
        label: t("main.menuSpeech"),
        submenu: [
          { role: "startSpeaking", label: t("main.menuStartSpeaking") },
          { role: "stopSpeaking", label: t("main.menuStopSpeaking") },
        ],
      },
    ],
  };
}

/**
 * Not the `close` role: macOS may grey it out for a window with no close
 * button, which the capsule and the panel are. Asked this way, they get their
 * `close` event, and hide instead.
 */
function closeFocusedWindow(_item: unknown, window: ClosableWindow | undefined): void {
  window?.close();
}

function windowMenu(): MenuTemplateItem {
  return {
    role: "windowMenu",
    label: t("main.menuWindow"),
    submenu: [
      {
        label: t("main.menuCloseWindow"),
        accelerator: "Command+W",
        click: closeFocusedWindow,
      },
      { role: "minimize", label: t("main.menuMinimize") },
      { role: "zoom", label: t("main.menuZoom") },
      SEPARATOR,
      { role: "front", label: t("main.menuBringAllToFront") },
    ],
  };
}

/** Les rôles qu'aucun menu Requigami ne doit porter, quelle que soit la plateforme. */
export const FORBIDDEN_MENU_ROLES: readonly string[] = [
  "reload",
  "forceReload",
  "resetZoom",
  "zoomIn",
  "zoomOut",
];

/** Sans entrée à montrer, `null` : c'est ce qui retire aussi le menu par défaut d'Electron. */
export function installDesktopMenu(menu: MenuFactory, options: DesktopMenuOptions): void {
  const template = desktopMenuTemplate(options);
  menu.setApplicationMenu(template.length === 0 ? null : menu.buildFromTemplate(template));
}
