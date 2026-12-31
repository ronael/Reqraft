import { setTimeout as delay } from "node:timers/promises";

/** What a write needs, and what it is checked with. */
export interface WritableClipboard {
  readText: () => string;
  writeText: (text: string) => void;
}

type Wait = (ms: number) => Promise<unknown>;

const ATTEMPTS = 5;
const PAUSE_MS = 40;

/**
 * Puts `text` on the clipboard, and says whether it is there.
 *
 * Windows lends the clipboard to one program at a time, and a remote desktop
 * session or a clipboard manager may hold it just after a copy. Electron does
 * not say when a write did not go through: the previous content stayed, was
 * taken for the selection, or was pasted in place of the result.
 */
export async function writeClipboard(
  clipboard: WritableClipboard,
  text: string,
  wait: Wait = delay,
): Promise<boolean> {
  const before = clipboard.readText();
  return await retryWhileHeld(() => {
    clipboard.writeText(text);
    return before === text || clipboard.readText() !== before;
  }, wait);
}

/** Tries again while another program holds the clipboard, for some 160 ms. */
export async function retryWhileHeld(attempt: () => boolean, wait: Wait = delay): Promise<boolean> {
  for (let left = ATTEMPTS; left > 1; left -= 1) {
    if (attempt()) return true;
    await wait(PAUSE_MS);
  }
  return attempt();
}
