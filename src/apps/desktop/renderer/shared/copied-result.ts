/** Where a result can be selected: while it arrives, then in its field. */
const RESULT_SURFACES = ".capsule-stream, .capsule-result, .popover-result";

/**
 * The part of a result that someone takes by hand, or `null` for anything else.
 *
 * The browser announces a copy even with nothing selected, and ⌘C as a command
 * comes with one: neither takes anything, nor does copying the text the result
 * was made from.
 */
export function takenFromResult(target: EventTarget): string | null {
  if (!(target instanceof Element) || target.closest(RESULT_SURFACES) === null) return null;
  const taken =
    target instanceof HTMLTextAreaElement
      ? target.value.slice(target.selectionStart, target.selectionEnd)
      : (document.getSelection()?.toString() ?? "");
  return taken === "" ? null : taken;
}

/**
 * Says that the clipboard now holds a result, or a part of one.
 *
 * A capture that finds nothing selected offers the copied text as the person's
 * own. Unanswered, this only makes it offer that result.
 */
export function announceCopiedByHand(taken: string): void {
  void window.requigami.resultCopied(taken).catch(() => undefined);
}
