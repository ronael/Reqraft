/**
 * Global shortcut registration (DESKTOP.md §5.5, updated after the spike).
 *
 * `globalShortcut.register()` returns false for a taken shortcut: it fails
 * silently — the worst possible failure mode for this product. And the boolean
 * can even lie: macOS intercepts some combos (⌘Space → Spotlight) while
 * `register()` still returns true. The answer is an ordered candidate list, a
 * visible result, and a usage confirmation in the settings (lot 5).
 *
 * It also throws, on an accelerator it cannot parse: `desktopShortcuts`
 * accepts any non-empty string, so a hand edit or a newer `rp` can put one
 * there. A throw is read as a refusal, for that shortcut only.
 *
 * Electron-free: the register function is injected.
 */

import { t } from "./i18n.js";
import {
  SHORTCUT_PRESETS,
  type DesktopPlatform,
  type ShortcutIntent,
} from "@/apps/desktop/shared/ipc-contract.js";

export type { ShortcutIntent };

export interface ShortcutCandidate {
  /** Electron accelerator attempted for this intent. */
  accelerator: string;
  /**
   * What the shortcut opens: capture-first capsule, free-input capsule, the
   * menu-bar popover, or the capture-first capsule that replaces on its own, or
   * that asks for the profile and the level first.
   */
  intent: ShortcutIntent;
}

/**
 * Combinations no candidate list may contain, and why.
 *
 * Two different reasons, both fatal for a default:
 *
 * macOS claims the first group before any application sees the keystroke, and
 * `register()` still returns true — so the boolean is not evidence and the
 * shortcut is simply dead.
 *
 * The second group registers fine but is the published default of software
 * people run alongside this one: ⌥Espace belongs to ChatGPT, Alfred and
 * Raycast. Whichever application starts last loses, silently. A combination
 * whose owner depends on launch order is not a default.
 */
export const EXCLUDED_ACCELERATORS: readonly string[] = [
  // Claimed by macOS itself.
  "Command+Space",
  "Control+Space",
  "Command+Control+Space",
  "Command+Control+F",
  "Command+Control+Q",
  "Command+Control+D",
  // Claimed by the launchers people run alongside Requigami.
  "Alt+Space",
  "Alt+Shift+Space",
];

/**
 * Ordered candidates, most to least desirable.
 *
 * macOS retains the ⌘⌃ family, which its common applications rarely claim.
 * Electron ignores `Command` on Windows and Linux, so those platforms use
 * `CommandOrControl+Alt`: CommandOrControl means Ctrl outside macOS.
 *
 * The letters avoid browser reloads and the key combinations commonly claimed
 * by the operating systems. Registration is still confirmed with Electron, so
 * a binding claimed by an installed application visibly falls back.
 */
export const SHORTCUT_CANDIDATES: ShortcutCandidate[] = [
  { accelerator: "Command+Control+R", intent: "capture" },
  { accelerator: "Command+Control+N", intent: "input" },
  { accelerator: "Command+Control+O", intent: "popover" },
  { accelerator: "Command+Control+Shift+R", intent: "replace" },
  { accelerator: "Command+Control+Alt+R", intent: "choose" },
  { accelerator: "Command+Control+J", intent: "capture" },
  { accelerator: "Command+Control+K", intent: "input" },
  { accelerator: "Command+Control+T", intent: "popover" },
  { accelerator: "Command+Control+Shift+J", intent: "replace" },
  { accelerator: "Command+Control+Alt+J", intent: "choose" },
];

export const PORTABLE_SHORTCUT_CANDIDATES: ShortcutCandidate[] = [
  { accelerator: "CommandOrControl+Alt+R", intent: "capture" },
  { accelerator: "CommandOrControl+Alt+N", intent: "input" },
  { accelerator: "CommandOrControl+Alt+O", intent: "popover" },
  { accelerator: "CommandOrControl+Alt+Shift+R", intent: "replace" },
  { accelerator: "CommandOrControl+Alt+C", intent: "choose" },
  { accelerator: "CommandOrControl+Alt+J", intent: "capture" },
  { accelerator: "CommandOrControl+Alt+K", intent: "input" },
  { accelerator: "CommandOrControl+Alt+T", intent: "popover" },
  { accelerator: "CommandOrControl+Alt+Shift+J", intent: "replace" },
  { accelerator: "CommandOrControl+Alt+H", intent: "choose" },
];

function desktopPlatform(platform: NodeJS.Platform): DesktopPlatform {
  return platform === "darwin" || platform === "win32" ? platform : "linux";
}

/**
 * Les lettres qu'AltGr transforme en caractère sur les claviers de la machine.
 *
 * Windows ne distingue pas AltGr de Ctrl+Alt : un raccourci Ctrl+Alt+N
 * avale le « ń » polonais dans toutes les applications. Lues au démarrage par
 * `windows-keyboard.ts`, pour chaque disposition installée.
 */
export interface AltGrLetters {
  /** AltGr+lettre, c'est-à-dire Ctrl+Alt+lettre, tape un caractère. */
  readonly plain: ReadonlySet<string>;
  /** AltGr+Maj+lettre tape un caractère. */
  readonly shift: ReadonlySet<string>;
}

/**
 * Retenues une fois pour toutes : les dispositions sont une propriété de la
 * machine, et les Réglages rejouent le même choix quand ils remplacent les
 * raccourcis. `null` tant qu'on ne sait pas — rien n'est alors écarté.
 */
let altGrLetters: AltGrLetters | null = null;

export function setAltGrLetters(letters: AltGrLetters | null): void {
  altGrLetters = letters;
}

/** Ctrl+Alt+lettre, avec ou sans Maj : la forme qu'AltGr reproduit. */
export function typesWithAltGr(accelerator: string, letters: AltGrLetters): boolean {
  const parts = accelerator.split("+");
  const key = parts.at(-1) ?? "";
  const control = parts.includes("CommandOrControl") || parts.includes("Control");
  if (!control || !parts.includes("Alt") || !/^[A-Za-z]$/.test(key)) return false;
  const typed = parts.includes("Shift") ? letters.shift : letters.plain;
  return typed.has(key.toUpperCase());
}

/**
 * La chaîne Windows une fois les claviers connus.
 *
 * Les quatre combinaisons Ctrl+Alt que les Réglages proposent pour chaque
 * commande, dans le même ordre, moins celles qu'AltGr tape ici. Un clavier
 * français ou allemand garde donc Ctrl+Alt+R, N et O ; un clavier polonais
 * passe à Ctrl+Alt+K et T pour la saisie libre et le popover. En dernier
 * recours seulement, Ctrl+Maj, que Microsoft conseille parce qu'il n'est jamais
 * AltGr — au prix d'un raccourci d'application qu'il éclipse, d'où sa place.
 * Rien pour le remplacement direct : sans Alt, il n'aurait plus de quoi se
 * distinguer de la capture. Ni pour le choix du profil : Ctrl+Maj+C copie dans
 * les terminaux.
 */
function windowsCandidates(letters: AltGrLetters): ShortcutCandidate[] {
  const ranks = [0, 1, 2, 3] as const;
  const ctrlAlt = ranks.flatMap((rank) =>
    SHORTCUT_INTENTS.map((intent) => ({ accelerator: SHORTCUT_PRESETS[intent][rank], intent })),
  );
  const lastResort: ShortcutCandidate[] = (["capture", "input", "popover"] as const).map(
    (intent) => ({
      accelerator: SHORTCUT_PRESETS[intent][0].replace("+Alt+", "+Shift+"),
      intent,
    }),
  );
  return [
    ...ctrlAlt.filter((candidate) => !typesWithAltGr(candidate.accelerator, letters)),
    ...lastResort,
  ];
}

export function shortcutCandidates(platform: NodeJS.Platform): readonly ShortcutCandidate[] {
  const desktop = desktopPlatform(platform);
  if (desktop === "darwin") return SHORTCUT_CANDIDATES;
  if (desktop === "win32" && altGrLetters !== null) return windowsCandidates(altGrLetters);
  return PORTABLE_SHORTCUT_CANDIDATES;
}

/**
 * Whether an accelerator may be offered or accepted at all.
 *
 * The check a user-chosen shortcut goes through before anything tries to
 * register it: a refusal here is explainable, whereas an excluded combination
 * that "registers" leaves the user pressing a key that does nothing.
 */
export function isUsableAccelerator(
  accelerator: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const trimmed = accelerator.trim();
  if (trimmed === "") return false;
  if (EXCLUDED_ACCELERATORS.includes(trimmed)) return false;
  // Electron documents `Command` as a no-op on Windows and Linux. A choice
  // saved on macOS must therefore fall back to a usable cross-platform default
  // when that same configuration is opened elsewhere.
  if (platform !== "darwin" && trimmed.split("+").includes("Command")) return false;
  // A bare key with no modifier would swallow that key everywhere on the
  // system, which is never what someone means by a global shortcut.
  return trimmed.includes("+");
}

export type ShortcutRegistrar = (accelerator: string, handler: () => void) => boolean;

export interface ShortcutResolution {
  registered: { accelerator: string; label: string; intent: ShortcutIntent }[];
  /**
   * Accelerators whose registration returned false — already taken — or threw
   * because Electron could not parse them.
   */
  rejected: string[];
  /**
   * Accelerators skipped because another intent of ours already holds them.
   *
   * Never handed to `register()`: one accelerator cannot reliably represent
   * two commands. The combination is dropped for this intent, the fallback
   * chain continues, and the collision is reported instead of being absorbed.
   */
  conflicts: string[];
}

/** Human-readable label appropriate to the operating system. */
export function prettyAccelerator(
  accelerator: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const macOS = desktopPlatform(platform) === "darwin";
  return accelerator
    .split("+")
    .map((part) => {
      if (part === "CommandOrControl") return macOS ? "⌘" : "Ctrl";
      if (part === "Command") return "⌘";
      if (part === "Control") return macOS ? "⌃" : "Ctrl";
      if (part === "Alt") return macOS ? "⌥" : "Alt";
      if (part === "Shift") return macOS ? "⇧" : "Shift";
      return part === "Space" ? t("shortcut.space") : part;
    })
    .join(macOS ? "" : "+");
}

/** The intents, in the order they are served. */
export const SHORTCUT_INTENTS = ["capture", "input", "popover", "replace", "choose"] as const;

export interface ShortcutHandlers {
  onCapture: () => void;
  onInput: () => void;
  /** Opens or hides the menu-bar popover without touching the tray icon. */
  onPopover: () => void;
  /** Captures like `onCapture`, then applies the result without waiting for ⏎. */
  onReplace: () => void;
  /** Captures like `onCapture`, then asks for the profile and the level. */
  onChoose: () => void;
}

export type PreferredShortcuts = Partial<Record<ShortcutIntent, string>>;

export interface ShortcutRegistryController {
  unregisterAll(): void;
  isSuspended(): boolean;
  setSuspended(suspended: boolean): void;
}

/**
 * Registers one shortcut per intent (capture, free input, popover, direct
 * replace, choice first), walking the candidate list in order.
 *
 * `forced` (env `REQUIGAMI_SHORTCUT` in dev) pins a single accelerator for the
 * capture intent: an explicit choice that fails must be visible, not silently
 * worked around. It leaves the other intents unregistered, which is the point —
 * it is a development override for one combination, not a keymap.
 */
export function registerShortcuts(
  register: ShortcutRegistrar,
  handlers: ShortcutHandlers,
  forced?: string,
  preferred?: PreferredShortcuts,
  platform: NodeJS.Platform = process.platform,
): ShortcutResolution {
  const registered: ShortcutResolution["registered"] = [];
  const rejected: string[] = [];
  const conflicts: string[] = [];
  const intents = new Set<ShortcutIntent>(SHORTCUT_INTENTS);
  // What we already hold. Two intents may not depend on platform-specific
  // behaviour for a second registration of the same accelerator.
  const claimed = new Set<string>();
  // A preferred choice can also be the first built-in candidate. If it is
  // unavailable, retrying the exact same pair only duplicates the warning.
  const attempted = new Set<string>();

  // A configured choice is tried first, then the built-in chain takes over —
  // so a shortcut that stops working (a newly installed application took it)
  // degrades to a working one instead of to nothing.
  const chosen: ShortcutCandidate[] = [];
  for (const intent of SHORTCUT_INTENTS) {
    const accelerator = preferred?.[intent];
    if (accelerator !== undefined && isUsableAccelerator(accelerator, platform)) {
      chosen.push({ accelerator, intent });
    }
  }

  const candidates = forced
    ? [{ accelerator: forced, intent: "capture" as const }]
    : [...chosen, ...shortcutCandidates(platform)];

  for (const candidate of candidates) {
    const attempt = `${candidate.intent}:${candidate.accelerator}`;
    if (intents.has(candidate.intent) && !attempted.has(attempt)) {
      attempted.add(attempt);
      if (claimed.has(candidate.accelerator)) {
        conflicts.push(candidate.accelerator);
      } else if (
        tryRegister(
          register,
          candidate.accelerator,
          onceAwake(handlerFor(candidate.intent, handlers)),
        )
      ) {
        registered.push({
          accelerator: candidate.accelerator,
          label: prettyAccelerator(candidate.accelerator, platform),
          intent: candidate.intent,
        });
        claimed.add(candidate.accelerator);
        intents.delete(candidate.intent);
      } else {
        rejected.push(candidate.accelerator);
      }
    }
  }

  return { registered, rejected, conflicts };
}

/**
 * Replaces the active keymap without losing it when shortcuts are suspended.
 * Electron refuses registrations while suspended, so settings changes briefly
 * resume the registry, replace every binding, then restore the previous state.
 */
export function replaceShortcuts(
  controller: ShortcutRegistryController,
  register: ShortcutRegistrar,
  handlers: ShortcutHandlers,
  forced?: string,
  preferred?: PreferredShortcuts,
  platform: NodeJS.Platform = process.platform,
): ShortcutResolution {
  const suspended = controller.isSuspended();
  if (suspended) controller.setSuspended(false);
  try {
    controller.unregisterAll();
    return registerShortcuts(register, handlers, forced, preferred, platform);
  } finally {
    if (suspended) controller.setSuspended(true);
  }
}

/**
 * One registration, where a throw counts as a refusal.
 *
 * Electron throws instead of answering false when it cannot parse the
 * accelerator. Uncaught, that throw stopped the whole keymap, and at start-up
 * the rest of the start-up with it. Read as false, the combination is listed
 * as unavailable in Settings and Diagnostics like a taken one, and the
 * fallback chain carries on.
 */
function tryRegister(
  register: ShortcutRegistrar,
  accelerator: string,
  handler: () => void,
): boolean {
  try {
    return register(accelerator, handler);
  } catch (error) {
    console.error(`Requigami: could not register the shortcut ${accelerator}:`, error);
    return false;
  }
}

/**
 * Runs a handler once the main process is awake, not inside the key press.
 *
 * The system calls a global shortcut outside Electron's own tasks, and Electron
 * only goes on with promises at the end of one. Whatever the handler awaited
 * then waited for something else to happen: up to 3.4 s, with nothing on
 * screen. `setImmediate` is one of the few calls Electron wakes up for.
 */
function onceAwake(handler: () => void): () => void {
  return () => {
    setImmediate(handler);
  };
}

function handlerFor(intent: ShortcutIntent, handlers: ShortcutHandlers): () => void {
  if (intent === "capture") return handlers.onCapture;
  if (intent === "input") return handlers.onInput;
  if (intent === "replace") return handlers.onReplace;
  if (intent === "choose") return handlers.onChoose;
  return handlers.onPopover;
}
