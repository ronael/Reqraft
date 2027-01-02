/**
 * Line breaks, between Requigami and the applications it reads and pastes into.
 *
 * Requigami and the models write `\n`. Windows applications copy `\r\n`, and a
 * selection read through UI Automation can come back with `\r` alone: the
 * checks that compare the structure of both texts then saw a single line. The
 * other way round, Electron puts `\n` on the Windows clipboard as it is, and a
 * classic Windows text field shows no line break for it: a pasted list came
 * out as one line.
 */

/** Text coming from an application, with `\n` whatever that application uses. */
export function fromSystemLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Text going to an application, with the line breaks its system expects. */
export function toSystemLineBreaks(text: string, platform: NodeJS.Platform): string {
  const normalized = fromSystemLineBreaks(text);
  return platform === "win32" ? normalized.replaceAll("\n", "\r\n") : normalized;
}
