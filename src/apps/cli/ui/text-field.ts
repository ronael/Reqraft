/**
 * A field or a filter of one line, edited at its end.
 *
 * The prompt and the instructions of a profile have a real text area, with a
 * cursor; these have a string.
 */

const CHARACTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** What Backspace leaves. An emoji goes whole: it can be several units long. */
export function dropLastCharacter(text: string): string {
  const last = [...CHARACTERS.segment(text)].at(-1);
  return last === undefined ? text : text.slice(0, last.index);
}

/** A pasted text, for a place that holds one line. */
export function onOneLine(text: string): string {
  return text.trim().replaceAll(/\p{Cc}+/gu, " ");
}
