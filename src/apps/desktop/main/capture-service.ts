import { setTimeout as delay } from "node:timers/promises";
import {
  captureSelection,
  describeNativeFailure,
  replaceSelection,
  type CaptureClipboard,
  type GiveBack,
  type ReplaceOutcome,
} from "./capture.js";
import { FocusTracker, type FrontReturn } from "./focus.js";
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
  /** Before a capture: after a click in the panel, ⌘C would stay in Requigami. */
  giveFrontBack?: FrontReturn;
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
  /** What the accessibility API gave for the stashed text: see `ReplacedSelection`. */
  private exposed: string | null = null;
  private reading: Promise<CaptureSelectionResponse | null> | null = null;
  private pasting: Promise<ReplaceOutcome> | null = null;
  /** Gives the user's clipboard back, while something of Requigami's is on it. */
  private owed: GiveBack | null = null;
  private readonly owes = (giveBack: GiveBack | null): void => {
    this.owed = giveBack;
  };
  /** Over once the application of the last paste had its time to read that result. */
  private loan: Promise<void> = Promise.resolve();
  /** The last result a window of Requigami copied. */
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
    const { bridge, clipboard, giveFrontBack } = this.dependencies;
    await giveFrontBack?.();
    const sourceApp = await this.focus.remember(bridge);
    // A busy application would paste what the capture puts on the clipboard.
    const clipboardFree = (): Promise<void> => this.loan;
    const { owes } = this;
    const outcome = await captureSelection({ ...bridge, clipboard, clipboardFree, owes });

    // A source app that could not be identified no longer drops the text:
    // the capsule still rewrites it, and the result is copied instead of
    // pasted back.
    this.exposed = "text" in outcome ? (outcome.exposed ?? null) : null;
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
   * A result a window of Requigami just copied. A capture that finds nothing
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
   * a text selected in a window of Requigami: the clipboard gets back what it held.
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
    this.exposed = null;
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

  /** Gives the clipboard back at once: Requigami quits. */
  async giveBackClipboard(): Promise<void> {
    const { owed } = this;
    this.owed = null;
    await owed?.();
  }

  private async paste(text: string, released?: Promise<void>): Promise<ReplaceOutcome> {
    const { current: sourceApp, blocked } = this.focus;
    const { bridge, clipboard } = this.dependencies;
    const selection = { text: this.capturedText() ?? "", exposed: this.exposed };
    const { owes } = this;
    const later = (giveBack: GiveBack): void => {
      this.lend(giveBack);
    };
    try {
      // Even when nothing will be pasted: brought back before it has let the
      // keyboard go, the capsule was hidden again, with the reason in it.
      await released;
      if (sourceApp === null) {
        return {
          applied: false,
          reason: t("main.replaceSourceUnknown"),
          ...(blocked === null ? {} : { permission: blocked }),
        };
      }
      await this.loan;
      const deps = { ...bridge, clipboard, later, owes };
      return await replaceSelection(text, sourceApp, deps, selection);
    } catch (error) {
      return {
        applied: false,
        reason: describeNativeFailure(error, (detail) => t("main.replaceFailed", { detail })),
        ...permissionField(error),
      };
    }
  }

  /** Leaves the result on the clipboard for a while: see `CLIPBOARD_LOAN_MS`. */
  private lend(giveBack: GiveBack): void {
    const { clipboardLoanMs = CLIPBOARD_LOAN_MS } = this.dependencies;
    this.owed = giveBack;
    this.loan = delay(clipboardLoanMs, undefined, { ref: false })
      .then(async () => {
        if (this.owed === giveBack) await this.giveBackClipboard();
      })
      .catch((error: unknown) => {
        // The captures to come wait for this.
        console.error("Requigami: could not give the clipboard back:", error);
      });
  }

  private capturedText(): string | undefined {
    return this.stashed !== null && "text" in this.stashed ? this.stashed.text : undefined;
  }

  clear(): void {
    this.stashed = null;
    this.exposed = null;
    this.focus.clear();
  }
}
