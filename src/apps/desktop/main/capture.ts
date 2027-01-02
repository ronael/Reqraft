import type { SystemPermissionPane } from "@/apps/desktop/shared/ipc-contract.js";
import { retryWhileHeld, writeClipboard } from "./clipboard-write.js";
import { t } from "./i18n.js";
import { fromSystemLineBreaks } from "./line-breaks.js";
import { DisturbedError, NothingTypedError, type DesktopNativeBridge } from "./native-bridge.js";
import { permissionField, permissionOf } from "./native-permission.js";
import { isTerminal } from "./terminals.js";

/**
 * Selection capture and reinjection — the product's critical path
 * (DESKTOP.md §5.1 and §5.2), ported from the spike.
 *
 * The selection is first read through the accessibility API, which leaves the
 * clipboard alone. Only when the application does not expose it (Chromium and
 * Electron apps, terminals) does the capture simulate a copy, and that path
 * has three silent-failure traps, each handled explicitly:
 *  1. the copy is asynchronous — reading immediately returns the old content ;
 *  2. without a sentinel, "no selection" and "selection identical to the
 *     clipboard" are indistinguishable ;
 *  3. the user's clipboard must be handed back intact, even on error.
 *
 * Electron-free: the clipboard and the keystroke channel are injected.
 */

/**
 * NUL-bracketed so it can never collide with real user text. Written with
 * escapes to keep this file plain UTF-8 text.
 */
const SENTINEL = "\u0000requigami-desktop-sentinel\u0000";
/**
 * What an accessibility read gives in place of an image. In a chat application
 * that image is often an emoji, which the copy gives as a character.
 */
const IMAGE_PLACEHOLDER = "\uFFFC";
/**
 * Long enough for Electron apps such as VS Code or Slack, which answer ⌘C in
 * 100 to 400 ms. At 300 ms a slow copy landed after the restore and replaced
 * the user's clipboard with the selection, while the capsule said "no
 * selection".
 */
const COPY_TIMEOUT_MS = 600;
const POLL_INTERVAL_MS = 10;
/**
 * Battement entre l'activation confirmée et la frappe.
 *
 * `activateApp` confirme que le *processus* est au premier plan. Sa fenêtre
 * n'accepte pas les frappes pour autant : ⌘V envoyé dans la foulée atterrit
 * dans la fenêtre précédente — la capsule — qui n'a aucun champ à ce
 * moment-là. La sélection reste alors intacte et le remplacement se déclare
 * quand même réussi. C'est la seconde moitié du constat du spike (§5.2), dont
 * seule la confirmation avait été implémentée.
 */
const ACTIVATE_SETTLE_MS = 120;

/**
 * Temps laissé à l'application cible pour consommer le collage.
 *
 * La frappe est asynchrone : `osascript` rend la main quand l'événement est
 * posté, pas quand l'application l'a traité. Restaurer le presse-papiers trop
 * tôt fait coller à l'application l'ancien contenu — la sélection n'est pas
 * remplacée, et rien ne le signale. 150 ms suffisaient à un éditeur de texte,
 * pas à une application lourde.
 */
const PASTE_SETTLE_MS = 400;

/** What a long text may take to be inserted, on top of `PASTE_SETTLE_MS`. */
const SLOW_PASTE_MS = 300;

/** Each one is stopped by a click or a key of the person, just before ⌘V. */
const PASTE_ATTEMPTS = 3;

/** What the clipboard held before Requigami wrote to it. */
export interface ClipboardSnapshot {
  /** The plain-text part, `""` when there is none. */
  readonly text: string;
  /** Puts every saved format back: text, but also rich text, HTML, image. */
  restore: () => void;
}

/** Gives back the clipboard a paste borrowed, unless someone copied since. */
export type GiveBack = () => Promise<void>;

/** Text goes in and out with `\n`, whatever the system puts on its clipboard. */
export interface CaptureClipboard {
  readText: () => string;
  writeText: (text: string) => void;
  availableFormats: () => string[];
  snapshot: () => ClipboardSnapshot;
  /**
   * The copy on the clipboard was made with nothing selected, as far as the
   * application says: VS Code and Cursor then copy the whole line.
   */
  copiedWithoutSelection: () => boolean;
}

export interface CaptureDependencies {
  clipboard: CaptureClipboard;
  /** Absent, the capture goes straight to the simulated copy. */
  readSelection?: DesktopNativeBridge["readSelection"];
  sendKeystroke: DesktopNativeBridge["sendKeystroke"];
  activateApp: DesktopNativeBridge["activateApp"];
  copiesToCheck: DesktopNativeBridge["copiesToCheck"];
  /**
   * Takes what gives the user's clipboard back after a paste nothing confirms:
   * the application may still be reading it. Absent, it is given back at once.
   */
  later?: (giveBack: GiveBack) => void;
  /** Resolves once the application of the paste before no longer reads the clipboard. */
  clipboardFree?: () => Promise<void>;
  /**
   * Told how to give the user's clipboard back as soon as a copy borrows it,
   * then `null` once it was given back: Requigami may quit in between.
   */
  owes?: (giveBack: GiveBack | null) => void;
  wait?: (ms: number) => Promise<void>;
  copyTimeoutMs?: number;
  pollIntervalMs?: number;
  pasteSettleMs?: number;
  activateSettleMs?: number;
}

/**
 * `clipboardText` is what the user had copied when nothing could be captured:
 * the capsule offers it instead of an empty field. It never leaves the
 * machine unless the user then asks for a rewrite.
 */
export type CaptureOutcome =
  /** `exposed`: see `ReplacedSelection`. */
  | { text: string; exposed?: string }
  | {
      empty: true;
      reason: string;
      clipboardText?: string;
      /** The macOS permission that stopped the copy, when one did. */
      permission?: SystemPermissionPane;
    };

/** What a result takes the place of, as the capture saw it. */
export interface ReplacedSelection {
  /** Empty when nothing was selected: the result goes where the cursor is. */
  readonly text: string;
  /**
   * What the accessibility API gave for it, which can be asked again, or `null`
   * when the application does not expose its selection. It is not `text` when
   * an emoji is drawn as an image: only a copy gives its character.
   */
  readonly exposed: string | null;
}

export interface ReplaceOutcome {
  applied: boolean;
  /** The selection was seen gone after the paste. Without it, ⌘V was only typed. */
  confirmed?: true;
  reason?: string;
  /** The macOS permission that stopped the replacement, when one did. */
  permission?: SystemPermissionPane;
}

/**
 * Reads the selection of the frontmost application. `{ empty: true }` is a
 * normal outcome: the capsule then opens in free-input mode.
 */
export async function captureSelection(deps: CaptureDependencies): Promise<CaptureOutcome> {
  const direct = await readDirectly(deps.readSelection);
  if (direct !== null && !direct.includes(IMAGE_PLACEHOLDER)) {
    return { text: direct, exposed: direct };
  }
  const copied = await captureByCopy(deps);
  if (direct === null) return copied;
  if ("text" in copied) return { ...copied, exposed: direct };
  // The copy could not do better: the text without its images is still the
  // selection.
  const text = withoutImages(direct);
  return text.trim() === "" ? copied : { text, exposed: direct };
}

/**
 * The accessibility read. An empty answer is not taken as "no selection":
 * some apps report an empty selected text while text is selected, so the
 * copy decides. A failure only means the copy has to be tried.
 */
async function readDirectly(read: CaptureDependencies["readSelection"]): Promise<string | null> {
  const text = await readExposed(read);
  return text === null || text.trim() === "" ? null : text;
}

/** What the accessibility API says is selected, `null` when it gives no answer. */
async function readExposed(read: CaptureDependencies["readSelection"]): Promise<string | null> {
  if (read === undefined) return null;
  try {
    const text = await read();
    return text === null ? null : fromSystemLineBreaks(text);
  } catch {
    return null;
  }
}

function withoutImages(text: string): string {
  return text.replaceAll(IMAGE_PLACEHOLDER, "");
}

async function captureByCopy(deps: CaptureDependencies): Promise<CaptureOutcome> {
  const { clipboard } = deps;
  await deps.clipboardFree?.();

  // A clipboard without text (an image, files) would not survive the round
  // trip: do not touch it, open the capsule centred in free-input mode
  // instead (§5.1).
  if (clipboard.readText() === "" && clipboard.availableFormats().length > 0) {
    return { empty: true, reason: t("main.captureClipboardNotText") };
  }

  const saved = clipboard.snapshot();
  try {
    const { text } = await copySelection(deps, saved);
    return text === null
      ? { empty: true, reason: t("main.captureNoSelection"), ...suggestion(saved.text) }
      : { text };
  } catch (error) {
    // A capture that cannot run is, from the capsule's point of view, the same
    // as no selection: it opens in free-input mode. Letting this reject instead
    // left an unhandled rejection on the console and no capsule at all — the
    // shortcut simply did nothing, which is the failure §5.9 exists to avoid.
    return {
      empty: true,
      reason: describeNativeFailure(error, (detail) => t("main.captureFailed", { detail })),
      ...permissionField(error),
      ...suggestion(saved.text),
    };
  }
}

/**
 * What ⌘C copies, `null` when nothing is selected, and when it was typed.
 * `saved` is put back.
 */
async function copySelection(
  deps: CaptureDependencies,
  saved: ClipboardSnapshot,
  since?: number,
): Promise<{ text: string | null; typedAt: number }> {
  const { clipboard } = deps;
  const wait = deps.wait ?? defaultWait;
  const restore: GiveBack = () => giveBack(clipboard, saved, wait);
  deps.owes?.(restore);
  try {
    if (!(await plantSentinel(clipboard, saved, wait))) {
      throw new NothingTypedError(t("main.clipboardBusy"));
    }
    await deps.sendKeystroke("c", since);
    const typedAt = Date.now();
    const text = await waitForCopy(
      clipboard,
      wait,
      deps.copyTimeoutMs ?? COPY_TIMEOUT_MS,
      deps.pollIntervalMs ?? POLL_INTERVAL_MS,
    );
    return { text, typedAt };
  } finally {
    // Systematic restoration, including when the copy failed.
    await restore();
    deps.owes?.(null);
  }
}

/**
 * Without text before, nothing could be taken for the selection: no check. It
 * would never pass on Windows, where the sentinel reads back as an empty text.
 */
async function plantSentinel(
  clipboard: CaptureClipboard,
  before: ClipboardSnapshot,
  wait: (ms: number) => Promise<void>,
): Promise<boolean> {
  if (before.text !== "") return await writeClipboard(clipboard, SENTINEL, wait);
  clipboard.writeText(SENTINEL);
  return true;
}

/** Without text, there is nothing to check the restoration with. */
async function giveBack(
  clipboard: CaptureClipboard,
  saved: ClipboardSnapshot,
  wait: (ms: number) => Promise<void>,
): Promise<void> {
  await retryWhileHeld(() => {
    saved.restore();
    return saved.text === "" || clipboard.readText() === saved.text;
  }, wait);
}

/** Only real text is worth offering: a blank clipboard offers nothing. */
function suggestion(text: string): { clipboardText?: string } {
  return text.trim() === "" ? {} : { clipboardText: text };
}

/**
 * Why a native call could not run, in words the user can act on.
 *
 * macOS reports a missing Accessibility grant as osascript error 1002, whose
 * own wording names `osascript` — a program the user never launched. The
 * substitution says what to do instead of what failed.
 */
export function describeNativeFailure(
  error: unknown,
  otherwise: (detail: string) => string,
): string {
  if (error instanceof NothingTypedError) return error.message;
  switch (permissionOf(error)) {
    case "accessibility":
      return t("main.captureAccessibilityDenied");
    case "automation":
      return t("main.captureAutomationDenied");
    case null:
      return otherwise(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Reinjects the text into the source application, in place of `selection`.
 *
 * Rejects when nothing was pasted, and leaves the user's clipboard as it was:
 * the capsule is what copies the result then.
 */
export async function replaceSelection(
  result: string,
  sourceApp: string,
  deps: CaptureDependencies,
  selection: ReplacedSelection,
): Promise<ReplaceOutcome> {
  // As the clipboard gives it back: the check before the restore compares both.
  const text = fromSystemLineBreaks(result);
  const wait = deps.wait ?? defaultWait;

  const giveBackClipboard = await pasteOver(selection, text, sourceApp, deps);
  await wait(deps.pasteSettleMs ?? PASTE_SETTLE_MS);

  // A terminal adds the text at its prompt and keeps its selection.
  if (selection.exposed !== null && selection.text !== text && !isTerminal(sourceApp)) {
    const now = await selectedAfterPaste(selection.exposed, deps, wait);
    // Without an answer, the application may not have pasted yet.
    if (now !== null) {
      await giveBackClipboard();
      return now === selection.exposed
        ? { applied: false, reason: t("main.replaceNotEditable") }
        : { applied: true, confirmed: true };
    }
  }
  if (deps.later === undefined) await giveBackClipboard();
  else deps.later(giveBackClipboard);
  return { applied: true };
}

/**
 * Checks where the result goes, then pastes it. What the person does in between
 * may change it, as ⌘Tab does: it is then checked again.
 */
async function pasteOver(
  selection: ReplacedSelection,
  text: string,
  sourceApp: string,
  deps: CaptureDependencies,
): Promise<GiveBack> {
  for (let left = PASTE_ATTEMPTS; ; left -= 1) {
    try {
      return await checkThenPaste(selection, text, sourceApp, deps);
    } catch (error) {
      if (left === 1 || !(error instanceof DisturbedError)) throw error;
    }
  }
}

/**
 * Order matters: reactivate, CONFIRM the switch, check that `selection` is
 * still what is selected there, and only then write and paste (§5.2).
 */
async function checkThenPaste(
  selection: ReplacedSelection,
  text: string,
  sourceApp: string,
  deps: CaptureDependencies,
): Promise<GiveBack> {
  const { clipboard } = deps;
  const wait = deps.wait ?? defaultWait;

  if (!(await deps.activateApp(sourceApp))) {
    throw new NothingTypedError(t("main.replaceSourceInactive"));
  }
  const activatedAt = Date.now();
  // Laisser la fenêtre devenir vraiment active avant de frapper.
  await wait(deps.activateSettleMs ?? ACTIVATE_SETTLE_MS);

  const saved = clipboard.snapshot();
  const seenAt = await lastSeen(selection, deps, saved, activatedAt);
  if (seenAt === null) throw new NothingTypedError(t("main.selectionChanged"));

  if (!(await writeClipboard(clipboard, text, wait))) {
    throw new NothingTypedError(t("main.clipboardBusy"));
  }
  const formats = clipboard.availableFormats().join();
  // Ne rendre le presse-papiers que s'il porte encore notre texte, et rien
  // d'autre : entre-temps l'utilisateur a pu copier autre chose, ou ce même
  // texte dans l'application, et le lui écraser serait pire que de laisser le
  // résultat en place.
  const giveBackClipboard: GiveBack = async () => {
    if (clipboard.readText() !== text) return;
    if (clipboard.availableFormats().join() === formats) await giveBack(clipboard, saved, wait);
  };
  try {
    await deps.sendKeystroke("v", seenAt);
  } catch (error) {
    await giveBackClipboard();
    throw error;
  }
  return giveBackClipboard;
}

/**
 * When what the capture saw was last seen selected, or `null` when something
 * else is.
 *
 * The rewrite takes seconds. Someone may have opened another conversation
 * meanwhile, another window of the same application, or selected something
 * else: the result replaced that instead. Read the way the capture did it,
 * then by a copy when the answer differs. Where a copy could do harm
 * (`copiesToCheck`), an application that never exposed its selection cannot be
 * checked, and gets the paste.
 */
async function lastSeen(
  before: ReplacedSelection,
  deps: CaptureDependencies,
  saved: ClipboardSnapshot,
  activatedAt: number,
): Promise<number | null> {
  if (before.exposed !== null || !deps.copiesToCheck) {
    const now = await readDirectly(deps.readSelection);
    if (now !== null && isSame(now, before.exposed ?? before.text)) return activatedAt;
    if (!deps.copiesToCheck) return now === null && before.exposed === null ? activatedAt : null;
  }
  const { text, typedAt } = await copySelection(deps, saved, activatedAt);
  return isSame(text ?? "", before.text) ? typedAt : null;
}

/** Two reads of one text do not always agree on its spaces and images. */
function isSame(one: string, other: string): boolean {
  const withoutSpacing = (text: string): string => withoutImages(text).replace(/\s+/g, "");
  return withoutSpacing(one) === withoutSpacing(other);
}

/**
 * What is selected once the paste had its time, `null` when the application
 * does not answer.
 *
 * A web page, a PDF or a received message ignores ⌘V without a word, and keeps
 * `exposed` selected: the result was lost, and the replacement announced as
 * done. Read twice then, because a long text can take a while to appear.
 */
async function selectedAfterPaste(
  exposed: string,
  deps: CaptureDependencies,
  wait: (ms: number) => Promise<void>,
): Promise<string | null> {
  const now = await readExposed(deps.readSelection);
  if (now !== exposed) return now;
  await wait(SLOW_PASTE_MS);
  return await readExposed(deps.readSelection);
}

async function waitForCopy(
  clipboard: CaptureClipboard,
  wait: (ms: number) => Promise<void>,
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = clipboard.readText();
    if (current !== SENTINEL && current !== "") {
      // The formats of one copy are written one after the other.
      await wait(pollIntervalMs);
      return clipboard.copiedWithoutSelection() ? null : current;
    }
    await wait(pollIntervalMs);
  }
  return null;
}

function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exposed for tests only: the exact sentinel planted in the clipboard. */
export const CAPTURE_SENTINEL_FOR_TESTS = SENTINEL;
