import {
  captureSelection,
  describeNativeFailure,
  replaceSelection,
  type CaptureClipboard,
  type GiveBack,
  type ReplaceOutcome,
} from "./capture.js";
import { FocusTracker } from "./focus.js";
import { permissionField } from "./native-permission.js";
import type { DesktopNativeBridge } from "./native-bridge.js";
import type { CaptureSelectionResponse } from "@/apps/desktop/shared/ipc-contract.js";
import { t } from "./i18n.js";
import { fromSystemLineBreaks } from "./line-breaks.js";

/**
 * Orchestrates the trigger cycle: global shortcut → record the source app →
 * capture its selection → hand the text to the capsule → reinject on accept.
 *
 * The captured text is stashed, not pushed: the renderer asks for it through
 * `capture:selection` once the capsule is ready, which keeps §8.1's contract
 * as the single definition of channels.
 */
export interface CaptureServiceDependencies {
  bridge: DesktopNativeBridge;
  clipboard: CaptureClipboard;
  focus?: FocusTracker;
  /** See `CLIPBOARD_LOAN_MS`. */
  clipboardLoanMs?: number;
}

/**
 * How much longer a result stays on the clipboard after a paste that nothing
 * confirms, on top of `PASTE_SETTLE_MS`.
 *
 * Claude, Discord and most applications made like a web page do not expose
 * their selection: nothing says when they have read the clipboard. Given back
 * after 400 ms, it made a busy one paste what the user had copied before.
 */
const CLIPBOARD_LOAN_MS = 1600;

export class CaptureService {
  private readonly focus: FocusTracker;
  private stashed: CaptureSelectionResponse | null = null;
  /** The stashed text was read through the accessibility API. */
  private exposed = false;
  private reading: Promise<CaptureSelectionResponse | null> | null = null;
  private pasting: Promise<ReplaceOutcome> | null = null;
  /** Gives the user's clipboard back, while a result just pasted is on it. */
  private owed: GiveBack | null = null;
  /** The last result a window of Reqraft copied. */
  private copiedResult: string | null = null;

  constructor(private readonly dependencies: CaptureServiceDependencies) {
    this.focus = dependencies.focus ?? new FocusTracker();
  }

  /**
   * Runs when the global shortcut fires: records the frontmost app BEFORE
   * the capsule takes the focus, then captures its selection.
   *
   * `null` when there is no capsule to open: a second press while a capture
   * runs would start a second rewrite of the same text. A capture also waits
   * for the end of a replacement. Both borrow the clipboard: mixed, they gave
   * it back in the wrong order, or pasted the sentinel over the selection. When
   * that replacement failed, its capsule is back on screen with the result and
   * the reason, and stays there.
   */
  async trigger(): Promise<CaptureSelectionResponse | null> {
    if (this.reading !== null) return null;
    this.reading = this.read();
    try {
      return await this.reading;
    } finally {
      this.reading = null;
    }
  }

  private async read(): Promise<CaptureSelectionResponse | null> {
    const replacement = await this.pasting;
    return replacement?.applied === false ? null : await this.capture();
  }

  private async capture(): Promise<CaptureSelectionResponse> {
    const { bridge, clipboard } = this.dependencies;
    await this.giveBackClipboard();
    const sourceApp = await this.focus.remember(bridge);
    const outcome = await captureSelection({ ...bridge, clipboard });

    // A source app that could not be identified no longer drops the text:
    // the capsule still rewrites it, and the result is copied instead of
    // pasted back.
    this.exposed = "text" in outcome && outcome.exposed === true;
    this.stashed =
      "text" in outcome
        ? { text: outcome.text, sourceApp }
        : {
            empty: true,
            sourceApp,
            // La raison remonte telle quelle : c'est la seule chose qui distingue
            // « rien de sélectionné » de « permission refusée ».
            reason: outcome.reason,
            ...(outcome.permission === undefined ? {} : { permission: outcome.permission }),
            ...(this.isUsersOwn(outcome.clipboardText)
              ? { clipboardText: outcome.clipboardText }
              : {}),
          };
    return this.stashed;
  }

  /**
   * A result a window of Reqraft just copied. A capture that finds nothing
   * offers the text the user had copied: that result is not theirs to rewrite
   * again, and it read as the previous rewrite coming back in place of the
   * selection.
   */
  rememberCopy(result: string): void {
    this.copiedResult = fromSystemLineBreaks(result);
    // Asked for: it must not give way to what the clipboard held before.
    this.owed = null;
  }

  /**
   * The same for a result, or a part of it, that was selected and copied like
   * any other text. During a capture or a replacement that copy is its own, of
   * a text selected in a window of Reqraft: the clipboard gets back what it held.
   */
  rememberCopyByHand(taken: string): void {
    if (this.reading === null && this.pasting === null) this.rememberCopy(taken);
  }

  private isUsersOwn(clipboardText: string | undefined): clipboardText is string {
    return clipboardText !== undefined && clipboardText !== this.copiedResult;
  }

  /** The capsule was given a selection, and still works on it. */
  get holdsSelection(): boolean {
    return this.capturedText() !== undefined;
  }

  /**
   * An agent's draft, handed over by `rp edit`: kept as a selection is, with
   * the application in front, its terminal, recorded as the one to go back to.
   */
  async holdAgentDraft(text: string): Promise<void> {
    const sourceApp = await this.focus.remember(this.dependencies.bridge);
    this.stashed = { text, sourceApp, agentDraft: true };
  }

  /**
   * What the renderer gets through `capture:selection`. The capsule is on
   * screen before the selection is read, and waits for it here. Without a
   * trigger there is nothing to give: it opens in free-input mode.
   */
  async selection(): Promise<CaptureSelectionResponse> {
    // Why a capture broke is told where it was asked for.
    await this.reading?.catch(() => null);
    return this.stashed ?? { empty: true, sourceApp: null };
  }

  /** The recorded source app, used by `result:accept` in replace mode. */
  get sourceApp(): string | null {
    return this.focus.current;
  }

  /**
   * Reinjects `text` into the recorded source app. Never targets whatever is
   * frontmost now — that would be the capsule itself (§5.2).
   *
   * A failure is an outcome, never a rejection. The capsule is hidden while
   * the paste runs, and only `applied: false` brings it back: a rejection left
   * it hidden, with the result and the error message inside it.
   *
   * `released` is when that application has the keyboard again.
   */
  async replace(text: string, released?: Promise<void>): Promise<ReplaceOutcome> {
    this.pasting = this.paste(text, released);
    try {
      return await this.pasting;
    } finally {
      this.pasting = null;
    }
  }

  /**
   * Once no replacement runs: a window shown before would take its ⌘V.
   *
   * `false` when that replacement failed: its capsule is back on screen with
   * the result and the reason, and nothing should take their place.
   */
  async settled(): Promise<boolean> {
    return (await this.pasting)?.applied !== false;
  }

  /**
   * Gives back at once the clipboard a paste still borrows: before it is
   * borrowed again, and when Reqraft quits.
   */
  async giveBackClipboard(): Promise<void> {
    const { owed } = this;
    this.owed = null;
    await owed?.();
  }

  private async paste(text: string, released?: Promise<void>): Promise<ReplaceOutcome> {
    const sourceApp = this.focus.current;
    if (sourceApp === null) {
      const blocked = this.focus.blocked;
      return {
        applied: false,
        reason: t("main.replaceSourceUnknown"),
        ...(blocked === null ? {} : { permission: blocked }),
      };
    }
    const { bridge, clipboard, clipboardLoanMs = CLIPBOARD_LOAN_MS } = this.dependencies;
    const selection = { text: this.capturedText() ?? "", exposed: this.exposed };
    const later = (giveBack: GiveBack): void => {
      this.owed = giveBack;
      setTimeout(() => {
        if (this.owed === giveBack) void this.giveBackClipboard();
      }, clipboardLoanMs).unref();
    };
    try {
      await released;
      await this.giveBackClipboard();
      return await replaceSelection(text, sourceApp, { ...bridge, clipboard, later }, selection);
    } catch (error) {
      return {
        applied: false,
        reason: describeNativeFailure(error, (detail) => t("main.replaceFailed", { detail })),
        ...permissionField(error),
      };
    }
  }

  private capturedText(): string | undefined {
    return this.stashed !== null && "text" in this.stashed ? this.stashed.text : undefined;
  }

  clear(): void {
    this.stashed = null;
    this.exposed = false;
    this.focus.clear();
  }
}
