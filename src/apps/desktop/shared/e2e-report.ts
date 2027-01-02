import type { ShortcutIntent } from "./ipc-contract.js";

/**
 * Ce que la sonde e2e du processus principal écrit sur `stdout`, décrit une
 * seule fois.
 *
 * La ligne `REQUIGAMI_DESKTOP_E2E_READY` est un format entre deux processus : le
 * bundle Electron l'écrit, la suite `tests/e2e/desktop.test.ts` la relit. Les
 * deux côtés en portaient chacun leur propre description — l'un dans
 * `main/e2e-probe.ts`, l'autre recopié en tête du fichier de test — et rien ne
 * les empêchait de diverger : un champ ajouté d'un côté restait invisible de
 * l'autre jusqu'à ce qu'une assertion échoue sans expliquer pourquoi.
 *
 * Ce module ne contient que des formes de données. Aucun import Electron,
 * aucun import Node : ni le principal ni les tests n'ont à charger quoi que ce
 * soit d'exécutable pour se mettre d'accord sur ce format. Ce qui pilote les
 * fenêtres (`CapsuleUiWindow`, les cibles de scénario) reste dans `main/`, où
 * il s'exécute.
 */

/** Un rectangle tel que le moteur de rendu le donne, arrondi au pixel. */
export interface Rect {
  top: number;
  bottom: number;
  height: number;
}

/** Ce qu'un état de la capsule occupe réellement à l'écran. */
export interface CapsuleMeasure {
  name: string;
  window: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
  band: Rect;
  footer: Rect;
  bar: Rect;
  body: { clientHeight: number; scrollHeight: number; scrollTop: number; overflows: boolean };
  /**
   * La hauteur que le contenu demanderait sans borne.
   *
   * C'est l'entrée d'une décision de hauteur adaptative : bandeau + barre +
   * corps déroulé + pied. Elle est prise dans le rendu réel, jamais estimée à
   * partir d'un nombre de caractères.
   */
  naturalHeight: number;
  /** Le pied tient-il entièrement dans la fenêtre ? */
  footerVisible: boolean;
  /** Le vide sous le contenu quand il n'occupe pas toute la hauteur offerte. */
  slack: number;
  toast: Rect | null;
  /** Le fichier PNG écrit pour cet état, quand les captures sont demandées. */
  shot?: string;
}

export interface CapsuleUiReport {
  measures: CapsuleMeasure[];
  /** `⌘R` pendant l'édition a-t-il rechargé la fenêtre ? */
  reloadedOnRerunShortcut: boolean;
  /** Le nombre de runs ouverts après la frappe : la relance a-t-elle eu lieu ? */
  textAfterRerunShortcut: string;
  correctionOnly?: { profile: string; metadata: string; text: string; actionVisible: boolean };
  error?: string;
}

/** Ce qu'un état du popover occupe réellement à l'écran. */
export interface PopoverMeasure {
  name: string;
  window: { width: number; height: number };
  viewport: { width: number; height: number };
  prompt: Rect;
  content: {
    clientHeight: number;
    scrollHeight: number;
    scrollTop: number;
    /** Le contenu déborde en hauteur, donc il défile. */
    overflows: boolean;
    /** Il déborde en largeur : un texte long coupé sur le bord droit. */
    overflowsSideways: boolean;
  };
  footer: Rect;
  copy: Rect | null;
  /** Le pied tient-il entièrement dans la fenêtre ? */
  footerVisible: boolean;
  /** L'action de copie est-elle atteignable, et au bon endroit ? */
  copyVisible: boolean;
  copyInFooter: boolean;
  copyInContent: boolean;
  /** Le texte que le champ du résultat porte, ou `null` s'il n'existe pas. */
  resultValue: string | null;
  /** Le résultat défile avec le contenu ; le prompt reste hors de cette zone. */
  resultInContent: boolean;
  promptInContent: boolean;
  toast: Rect | null;
  /** La page elle-même déborde-t-elle de la fenêtre ? Elle ne doit jamais. */
  documentOverflows: boolean;
  /** Le fichier PNG écrit pour cet état, quand les captures sont demandées. */
  shot?: string;
}

export interface PopoverUiReport {
  measures: PopoverMeasure[];
  /** `⌘⏎` depuis le champ du résultat a-t-il rechargé la fenêtre ? */
  reloadedOnRerunShortcut: boolean;
  /** Le prompt tel qu'il est resté après la relance au clavier. */
  promptAfterRerun: string;
}

/** Un volet de la fenêtre Requigami : sa boîte, bords gauche et droit compris. */
export interface PaneRect extends Rect {
  left: number;
  right: number;
}

/** Ce qu'un état de la fenêtre Requigami occupe réellement à l'écran. */
export interface AppWindowMeasure {
  name: string;
  /** La taille que le système donne à la fenêtre, cadre compris. */
  window: { width: number; height: number };
  viewport: { width: number; height: number };
  resizable: boolean;
  alwaysOnTop: boolean;
  prompt: PaneRect | null;
  content: PaneRect | null;
  footer: PaneRect | null;
  /** Le prompt à gauche, le résultat à droite, leurs textes à la même hauteur. */
  sideBySide: boolean;
  /** Le prompt au-dessus du résultat, dans une fenêtre étroite. */
  stacked: boolean;
  footerVisible: boolean;
  documentOverflows: boolean;
  promptValue: string;
  /** Le texte du résultat, ou `null` tant qu'il n'existe pas. */
  resultValue: string | null;
  /** La place du résultat, annoncée tant qu'il n'existe pas. */
  placeholder: boolean;
  /** Le fichier PNG écrit pour cet état, quand les captures sont demandées. */
  shot?: string;
}

export interface AppWindowUiReport {
  measures: AppWindowMeasure[];
  /** Le panneau s'est rangé quand la fenêtre a pris son texte. */
  popoverHiddenOnHandover: boolean;
  /** Le panneau a laissé son texte à la fenêtre. */
  panelEmptied: boolean;
  /** macOS : l'icône du Dock, fenêtre ouverte puis fermée ; `null` ailleurs. */
  dockWhileOpen: boolean | null;
  dockAfterClose: boolean | null;
  /** La taille laissée en fermant, puis celle retrouvée à la réouverture. */
  sizeLeft: { width: number; height: number };
  sizeFound: { width: number; height: number };
}

export interface DiagnosticUiReport {
  window: { width: number; height: number };
  failedChecks: number;
  actions: number;
  summaryGap: number;
  rerunVisible: boolean;
  statusbarVisible: boolean;
  documentOverflows: boolean;
  shot?: string;
}

export interface PreferencesUiReport {
  autoLanguageAligned: boolean;
  controlsAligned: boolean;
  timeoutUnitBeforeInput: boolean;
  window: { width: number; height: number };
  generationRows: number;
  generationVisible: boolean;
  customLanguageVisible: boolean;
  panelOverflowsHorizontally: boolean;
  shot?: string;
}

/** Un rectangle entier, position comprise : celui d'une fenêtre à l'écran. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Une phase du bandeau de remplacement, relevée dans sa vraie fenêtre. */
export interface ReplaceNoticeMeasure {
  name: string;
  /** La fenêtre du bandeau est-elle à l'écran ? */
  visible: boolean;
  /** Une fenêtre de l'application a-t-elle le clavier ? Jamais attendu. */
  focused: boolean;
  text: string | null;
  tone: string | null;
  opacity: number | null;
  /** La pastille, dans la fenêtre. */
  pill: Box | null;
  viewport: { width: number; height: number } | null;
  /** La fenêtre, à l'écran. */
  window: Box;
  shot?: string;
}

export interface ReplaceNoticeUiReport {
  /** La fenêtre peut-elle prendre le clavier ? Elle ne le doit jamais. */
  focusable: boolean;
  /** La capsule dont le bandeau prend la place, ouverte sous le curseur. */
  capsule: Box;
  /**
   * Une fenêtre de l'application avait-elle le clavier avant le bandeau ? Au
   * collage, aucune : la capsule vient de se cacher. Sinon, les relevés
   * `focused` ne disent plus rien du bandeau.
   */
  focusedBefore: boolean;
  measures: ReplaceNoticeMeasure[];
  /** La fenêtre cachée une fois le fondu de sortie fini. */
  hiddenAfterDismiss: boolean;
}

export interface E2eScenarioReport {
  name: string;
  capsuleVisible?: boolean;
  capsuleMode?: string;
  /** Combien de fois la capsule a cru perdre le focus en s'ouvrant : jamais. */
  capsuleBlurs?: number;
  /** Le popover après le premier appui, puis après le second : une bascule. */
  popoverVisible?: boolean;
  popoverHidden?: boolean;
  shortcutsSuspended?: boolean;
  shortcutsResumed?: boolean;
  run?: { rewritten: string; model: string; profile: string };
  /** Les mesures prises dans le vrai renderer (scénarios `capsule-ui*`). */
  ui?: CapsuleUiReport;
  popoverUi?: PopoverUiReport;
  appWindowUi?: AppWindowUiReport;
  diagnosticUi?: DiagnosticUiReport;
  preferencesUi?: PreferencesUiReport;
  replaceNotice?: ReplaceNoticeUiReport;
  /** Les accélérateurs que le menu applicatif détient réellement. */
  menuAccelerators?: string[];
  /** Une clé d'essai : lisible dans le fichier, rendue telle quelle, effacée. */
  windowsCredentials?: { readable: boolean; givenBack: boolean; erased: boolean };
  error?: string;
}

/** Une fenêtre de l'inventaire pris juste avant que l'application se retire. */
export interface DesktopE2eWindowInfo {
  surface: string;
  destroyed: boolean;
  visible: boolean;
  /** La page chargée : celle de l'app, ou celle du serveur de dev. */
  url: string;
}

/**
 * Les raccourcis globaux tels que l'enregistrement les a laissés.
 *
 * Même forme que `ShortcutResolution` côté principal, sans en dépendre : ce
 * module ne doit rien importer de `main/`, qui parle à Electron.
 */
export interface DesktopE2eShortcutsInfo {
  registered: { accelerator: string; label: string; intent: ShortcutIntent }[];
  rejected: string[];
  conflicts: string[];
}

/**
 * Les permissions telles que la sonde les a trouvées.
 *
 * `gap` et `message` restent des chaînes : le premier est un identifiant que
 * `main/permissions.ts` énumère, le second une phrase traduite. Les figer ici
 * ferait dépendre le format d'un module qui appelle Electron.
 */
export interface DesktopE2ePermissionsInfo {
  accessibility: boolean;
  automation: boolean;
  canReplace: boolean;
  gap: string;
  message: string;
}

/** La ligne `REQUIGAMI_DESKTOP_E2E_READY`, en entier. */
export interface DesktopE2eReadyPayload {
  ready: boolean;
  platform: NodeJS.Platform;
  appName: string;
  version: string;
  windowCount: number;
  windows: DesktopE2eWindowInfo[];
  shortcuts: DesktopE2eShortcutsInfo;
  permissions: DesktopE2ePermissionsInfo;
  scenario?: E2eScenarioReport;
}
