import type { CaptureClipboard, ClipboardSnapshot } from "./capture.js";
import { fromSystemLineBreaks, toSystemLineBreaks } from "./line-breaks.js";

/** The part of Electron's clipboard the capture uses, injectable in tests. */
export type ElectronClipboard = Pick<
  Electron.Clipboard,
  | "readText"
  | "writeText"
  | "availableFormats"
  | "readHTML"
  | "readRTF"
  | "readImage"
  | "readBuffer"
  | "write"
  | "clear"
>;

/**
 * What VS Code, and Cursor which is built on it, write beside a line copied
 * with nothing selected, in UTF-16.
 */
const COPIED_WITHOUT_SELECTION = Buffer.from('"isFromEmptySelection":true', "utf16le");

/** Where Chromium puts what a page copies under a name of its own, as that one. */
function webCustomData(platform: NodeJS.Platform): string {
  return platform === "win32"
    ? "Chromium Web Custom MIME Data Format"
    : "org.chromium.web-custom-data";
}

/**
 * The capture's clipboard on top of Electron's.
 *
 * The snapshot keeps every format Electron can write back in a single
 * `clipboard.write`: plain text, HTML, rich text and image. Saving the text
 * alone turned a rich-text copy from Word or a web page into plain text each
 * time the capture had to fall back on ⌘C. Other formats, such as files copied
 * in the Finder, still cannot be put back.
 *
 * Text goes in and out with `\n`; the clipboard itself holds what the system's
 * applications expect. The snapshot puts back exactly what was there.
 */
export function createCaptureClipboard(
  clipboard: ElectronClipboard,
  platform: NodeJS.Platform = process.platform,
): CaptureClipboard {
  return {
    readText: () => fromSystemLineBreaks(clipboard.readText()),
    writeText: (text) => {
      clipboard.writeText(toSystemLineBreaks(text, platform));
    },
    availableFormats: () => clipboard.availableFormats(),
    snapshot: () => snapshotOf(clipboard),
    copiedWithoutSelection: () =>
      clipboard.readBuffer(webCustomData(platform)).includes(COPIED_WITHOUT_SELECTION),
  };
}

function snapshotOf(clipboard: ElectronClipboard): ClipboardSnapshot {
  const text = clipboard.readText();
  const html = clipboard.readHTML();
  const rtf = clipboard.readRTF();
  const image = clipboard.readImage();

  const data: Electron.Data = {};
  if (text !== "") data.text = text;
  if (html !== "") data.html = html;
  if (rtf !== "") data.rtf = rtf;
  if (!image.isEmpty()) data.image = image;

  return {
    text: fromSystemLineBreaks(text),
    restore: () => {
      if (Object.keys(data).length === 0) {
        clipboard.clear();
        return;
      }
      clipboard.write(data);
    },
  };
}
