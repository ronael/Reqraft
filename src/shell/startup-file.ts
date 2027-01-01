import { readFile } from "node:fs/promises";
import { RequigamiError } from "@/core/errors.js";
import { writeAtomicFile } from "@/utils/atomic-write.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/**
 * The file a shell reads when it starts, which belongs to the person.
 *
 * Requigami only writes there between two marks of its own: its aliases, and the
 * lines that connect it to the terminal agents. Everything else has to come
 * back byte for byte, whichever of the two is writing.
 */

/** The two lines that say which ones are Requigami's. */
export interface BlockMarks {
  readonly beginMarker: string;
  readonly endMarker: string;
}

/** Where Requigami's block starts and ends in a file, as indexes of its lines. */
export interface ShellBlock {
  begin: number;
  end: number;
}

export interface ShellFile {
  /** What a file saved with a byte order mark starts with, kept apart from its first line. */
  mark: string;
  /**
   * Every line with its own ending: put together again, they give the file back
   * byte for byte. What Requigami does not change stays as the person wrote it.
   */
  lines: string[];
  /** Null while the file holds no block. */
  block: ShellBlock | null;
}

const UTF8_MARK = "\uFEFF";
const NEWLINE = 0x0a;

/**
 * The text of a file, or a refusal naming the first line that is not UTF-8.
 *
 * `>> $PROFILE` in Windows PowerShell writes UTF-16, and older editors use the
 * system's own encoding. Read as UTF-8 and written back, such a file came out
 * garbled, all of it. A zero gives away UTF-16 that would pass for UTF-8.
 */
function decode(bytes: Buffer, configPath: string): string {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const lines: string[] = [];
  for (let start = 0; start < bytes.length;) {
    const newline = bytes.indexOf(NEWLINE, start);
    const end = newline === -1 ? bytes.length : newline + 1;
    const line = bytes.subarray(start, end);
    try {
      if (line.includes(0)) throw new Error("Not text: the line holds a zero byte.");
      lines.push(decoder.decode(line));
    } catch (cause) {
      throw new RequigamiError("shell.file_encoding", EXIT_CODES.INVALID_CONFIGURATION, {
        params: { path: configPath, line: lines.length + 1 },
        cause,
      });
    }
    start = end;
  }
  return lines.join("");
}

/** A shell's file as text, empty when there is none yet. */
export async function readShellText(configPath: string): Promise<string> {
  let bytes: Buffer;
  try {
    bytes = await readFile(configPath);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw new RequigamiError("input.file_unreadable", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { path: configPath },
      cause,
    });
  }
  return decode(bytes, configPath);
}

/** Replaces a shell's file in one go, with the permissions it had. */
export async function writeShellText(configPath: string, text: string): Promise<void> {
  try {
    await writeAtomicFile(configPath, text, {
      mode: 0o644,
      keepPermissions: true,
      flush: true,
    });
  } catch (cause) {
    throw new RequigamiError("shell.file_unwritable", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { path: configPath },
      cause,
    });
  }
}

/**
 * Requigami's block, or a refusal when its two marks do not make exactly one.
 *
 * A mark deleted by hand, or a block pasted twice, leaves no way to tell which
 * lines are Requigami's. Guessing deleted everything up to the next mark.
 */
function findBlock(
  lines: readonly string[],
  marks: BlockMarks,
  configPath: string,
): ShellBlock | null {
  const found = lines.flatMap((line, index) => {
    const text = line.trim();
    return text === marks.beginMarker || text === marks.endMarker ? [{ text, index }] : [];
  });
  const [first, second, extra] = found;
  if (first === undefined) return null;

  const paired = first.text === marks.beginMarker && second?.text === marks.endMarker;
  if (paired && extra === undefined) return { begin: first.index, end: second.index };

  // After a whole block, another mark starts a second one. Otherwise, the first
  // mark is the one that has lost its pair.
  const wrong = paired && extra !== undefined ? extra : first;
  throw new RequigamiError("shell.block_damaged", EXIT_CODES.INVALID_CONFIGURATION, {
    params: {
      path: configPath,
      line: wrong.index + 1,
      begin: marks.beginMarker,
      end: marks.endMarker,
    },
  });
}

/**
 * A file's lines, and Requigami's block among them.
 *
 * The mark that Windows PowerShell needs to read accents is kept apart: it
 * belongs to the file, not to its first line.
 */
export function parseShellFile(text: string, marks: BlockMarks, configPath: string): ShellFile {
  const mark = text.startsWith(UTF8_MARK) ? UTF8_MARK : "";
  const lines = text.slice(mark.length).split(/(?<=\n)/);
  return { mark, lines, block: findBlock(lines, marks, configPath) };
}

/** The lines between the two marks, the person's own among them. */
export function linesInBlock({ lines, block }: ShellFile): string[] {
  return block === null ? [] : lines.slice(block.begin + 1, block.end);
}

/** A file that has no block yet, with one at its end, after a blank line. */
export function appendBlock(
  { lines }: ShellFile,
  marks: BlockMarks,
  added: readonly string[],
): string {
  const block = `${[marks.beginMarker, ...added, marks.endMarker].join("\n")}\n`;
  const content = lines.join("");
  if (content === "") return block;
  // `withoutBlock` takes this blank line back with the block.
  return `${content}${content.endsWith("\n") ? "" : "\n"}\n${block}`;
}

/** The file as it was before its block, and before the blank line that came with it. */
export function withoutBlock({ lines, block }: ShellFile): string {
  if (block === null) return lines.join("");
  const before = lines.slice(0, block.begin);
  if (/^\r?\n$/.test(before.at(-1) ?? "")) before.pop();
  return [...before, ...lines.slice(block.end + 1)].join("");
}
