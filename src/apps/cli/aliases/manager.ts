import { readFile } from "node:fs/promises";
import { findDefinitions, type NameDefinition } from "./definitions.js";
import type { ShellType } from "./detector.js";
import { bashHandler } from "./shells/bash.js";
import { fishHandler } from "./shells/fish.js";
import { powershellHandler } from "./shells/powershell.js";
import type { ShellHandler } from "./shells/types.js";
import { zshHandler } from "./shells/zsh.js";
import { ReqraftError } from "@/core/errors.js";
import { writeAtomicFile } from "@/utils/atomic-write.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const HANDLERS: Record<Exclude<ShellType, "unknown">, ShellHandler> = {
  bash: bashHandler,
  zsh: zshHandler,
  fish: fishHandler,
  powershell: powershellHandler,
};

/** A line the person wrote for the same name, which gives way to Reqraft's. */
export interface ReplacedLine {
  /** Counted from 1, as an editor shows it. */
  line: number;
  text: string;
  /** Reqraft writes over it in its own block. Elsewhere it stays, without effect. */
  inBlock: boolean;
}

export interface AliasOperation {
  path: string;
  shell: string;
  added: string[];
  removed: string[];
  replaced: ReplacedLine[];
  content: string;
  /** What to run so the current shell picks up the change. */
  reloadCommand: string;
}

function isReserved(name: string, shell: Exclude<ShellType, "unknown">): boolean {
  // PowerShell alone takes `RM` and `rm` for one name.
  const word = shell === "powershell" ? name.toLowerCase() : name;
  return (
    ["rp", "reprompt", "rm", "sudo", "cd"].includes(word) ||
    HANDLERS[shell].keepsName?.(word) === true
  );
}

function validateAlias(name: string, shell: Exclude<ShellType, "unknown">): void {
  if (!name || name.length === 0) {
    throw new ReqraftError("alias.name_empty", EXIT_CODES.INVALID_INPUT);
  }
  if (!/^\w[\w-]*$/.test(name)) {
    throw new ReqraftError("alias.name_invalid", EXIT_CODES.INVALID_INPUT, { params: { name } });
  }
  if (isReserved(name, shell)) {
    throw new ReqraftError("alias.name_reserved", EXIT_CODES.INVALID_INPUT, { params: { name } });
  }
}

const UTF8_MARK = "\uFEFF";
const NEWLINE = 0x0a;

/** Where Reqraft's block starts and ends in a file, as indexes of its lines. */
interface AliasBlock {
  begin: number;
  end: number;
}

interface ShellFile {
  mark: string;
  /**
   * Every line with its own ending: put together again, they give the file back
   * byte for byte. What Reqraft does not change stays as the person wrote it.
   */
  lines: string[];
  /** Null while the file holds no block. */
  block: AliasBlock | null;
}

/**
 * The lines of a file, or a refusal naming the first that is not UTF-8 text.
 *
 * `>> $PROFILE` in Windows PowerShell writes UTF-16, and older editors use the
 * system's own encoding. Read as UTF-8 and written back, such a file came out
 * garbled, all of it. A zero gives away UTF-16 that would pass for UTF-8.
 */
function decodeLines(bytes: Buffer, configPath: string): string[] {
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
      throw new ReqraftError("alias.file_encoding", EXIT_CODES.INVALID_CONFIGURATION, {
        params: { path: configPath, line: lines.length + 1 },
        cause,
      });
    }
    start = end;
  }
  return lines;
}

/**
 * Reqraft's block, or a refusal when its two marks do not make exactly one.
 *
 * A mark deleted by hand, or a block pasted twice, leaves no way to tell which
 * lines are Reqraft's. Guessing deleted everything up to the next mark.
 */
function findBlock(
  lines: readonly string[],
  handler: ShellHandler,
  configPath: string,
): AliasBlock | null {
  const marks = lines.flatMap((line, index) => {
    const text = line.trim();
    return text === handler.beginMarker || text === handler.endMarker ? [{ text, index }] : [];
  });
  const [first, second, extra] = marks;
  if (first === undefined) return null;

  const paired = first.text === handler.beginMarker && second?.text === handler.endMarker;
  if (paired && extra === undefined) return { begin: first.index, end: second.index };

  // After a whole block, another mark starts a second one. Otherwise, the first
  // mark is the one that has lost its pair.
  const wrong = paired && extra !== undefined ? extra : first;
  throw new ReqraftError("alias.block_damaged", EXIT_CODES.INVALID_CONFIGURATION, {
    params: {
      path: configPath,
      line: wrong.index + 1,
      begin: handler.beginMarker,
      end: handler.endMarker,
    },
  });
}

/**
 * A shell's file, empty when there is none yet.
 *
 * The mark that Windows PowerShell needs to read accents is kept apart: it
 * belongs to the file, not to its first line.
 */
async function readShellFile(configPath: string, handler: ShellHandler): Promise<ShellFile> {
  let bytes: Buffer;
  try {
    bytes = await readFile(configPath);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") {
      return { mark: "", lines: [], block: null };
    }
    throw new ReqraftError("input.file_unreadable", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { path: configPath },
      cause,
    });
  }

  const [first = "", ...rest] = decodeLines(bytes, configPath);
  const mark = first.startsWith(UTF8_MARK) ? UTF8_MARK : "";
  const lines = [first.slice(mark.length), ...rest];
  return { mark, lines, block: findBlock(lines, handler, configPath) };
}

async function writeShellFile(configPath: string, content: string): Promise<void> {
  try {
    await writeAtomicFile(configPath, content, {
      mode: 0o644,
      keepPermissions: true,
      flush: true,
    });
  } catch (cause) {
    throw new ReqraftError("alias.file_unwritable", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { path: configPath },
      cause,
    });
  }
}

/** The lines between the two marks, the person's own among them. */
function linesInBlock({ lines, block }: ShellFile): string[] {
  return block === null ? [] : lines.slice(block.begin + 1, block.end);
}

/**
 * An alias line as this version writes it.
 *
 * Only a line Reqraft wrote differently in an earlier version changes. One it
 * does not recognise, such as an alias the person gave options to, is theirs.
 */
function upToDate(line: string, handler: ShellHandler): string {
  const name = parseAliasLine(line, handler.name);
  return name === null ? line : line.replace(line.trim(), () => handler.formatAlias(name));
}

export async function listAliases(
  configPath: string,
  shell: Exclude<ShellType, "unknown">,
): Promise<string[]> {
  const handler = HANDLERS[shell];
  return linesInBlock(await readShellFile(configPath, handler))
    .map((line) => parseAliasLine(line, handler.name))
    .filter((name): name is string => name !== null);
}

/** Where Reqraft wrote an alias, as an index of the file's lines. */
function ownLine(file: ShellFile, alias: string, handler: ShellHandler): number | undefined {
  const names = linesInBlock(file).map((line) => parseAliasLine(line, handler.name));
  const place = names.lastIndexOf(alias);
  return file.block === null || place === -1 ? undefined : file.block.begin + 1 + place;
}

/**
 * Whether Reqraft's alias can take over a name from what the person wrote.
 *
 * Not from a line read after it, which wins. Nor from a function, more than a
 * line to write over: once its name is an alias, zsh stops there when it reads
 * the file again, and bash calls the function `rp`. As for an abbreviation,
 * fish replaces it while it is typed, before any alias.
 */
function givesWay(
  { index, isAlias }: NameDefinition,
  { block, lines }: ShellFile,
  own: number | undefined,
): boolean {
  return isAlias && index < (own ?? block?.end ?? lines.length);
}

/**
 * The file with one more alias, at the end of the block or in a new one.
 *
 * In the block, it takes the place of the lines the person gave the same name:
 * a name keeps one meaning. Their other lines are left where they are.
 */
function withAlias(
  file: ShellFile,
  alias: string,
  handler: ShellHandler,
  others: readonly NameDefinition[],
): string {
  const { lines, block } = file;
  const added = handler.formatAlias(alias);
  if (block === null) {
    const newBlock = `${handler.beginMarker}\n${added}\n${handler.endMarker}\n`;
    const content = lines.join("");
    if (content === "") return newBlock;
    // One blank line before the block, which `withoutAlias` takes back with it.
    return `${content}${content.endsWith("\n") ? "" : "\n"}\n${newBlock}`;
  }

  const inside = linesInBlock(file).map((line, place) =>
    others.some(({ index }) => index === block.begin + 1 + place)
      ? line.replace(line.trim(), () => added)
      : upToDate(line, handler),
  );
  return [
    ...lines.slice(0, block.begin + 1),
    ...inside,
    ...(inside.some((line) => line.trim() === added) ? [] : [`${added}\n`]),
    ...lines.slice(block.end),
  ].join("");
}

/** The file without an alias, and without the block once nothing is left in it. */
function withoutAlias(file: ShellFile, alias: string, handler: ShellHandler): string {
  const { lines, block } = file;
  if (block === null) return lines.join("");

  const kept = linesInBlock(file)
    .filter((line) => parseAliasLine(line, handler.name) !== alias)
    .map((line) => upToDate(line, handler));
  if (kept.some((line) => line.trim() !== "")) {
    return [...lines.slice(0, block.begin + 1), ...kept, ...lines.slice(block.end)].join("");
  }

  const before = lines.slice(0, block.begin);
  if (/^\r?\n$/.test(before.at(-1) ?? "")) before.pop();
  return [...before, ...lines.slice(block.end + 1)].join("");
}

export async function setAlias(
  configPath: string,
  shell: Exclude<ShellType, "unknown">,
  alias: string,
  dryRun = false,
): Promise<AliasOperation> {
  validateAlias(alias, shell);
  const handler = HANDLERS[shell];
  const file = await readShellFile(configPath, handler);

  const own = ownLine(file, alias, handler);
  const textOf = (index: number): string => (file.lines[index] ?? "").trim();
  const others = findDefinitions(file.lines, alias, shell).filter(({ index }) => index !== own);
  const rival = others.find((definition) => !givesWay(definition, file, own));
  if (rival !== undefined) {
    throw new ReqraftError("alias.name_taken", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath, line: rival.index + 1, text: textOf(rival.index) },
    });
  }
  if (own !== undefined && textOf(own) === handler.formatAlias(alias)) {
    throw new ReqraftError("alias.exists", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath },
    });
  }

  const content = withAlias(file, alias, handler, others);
  if (!dryRun) await writeShellFile(configPath, file.mark + content);

  return {
    path: configPath,
    shell: handler.name,
    added: [alias],
    removed: [],
    replaced: others.map(({ index }) => ({
      line: index + 1,
      text: textOf(index),
      inBlock: file.block !== null && index > file.block.begin,
    })),
    content,
    reloadCommand: handler.reloadCommand(configPath),
  };
}

export async function removeAlias(
  configPath: string,
  shell: Exclude<ShellType, "unknown">,
  alias: string,
  dryRun = false,
): Promise<AliasOperation> {
  const handler = HANDLERS[shell];
  const file = await readShellFile(configPath, handler);

  if (!linesInBlock(file).some((line) => parseAliasLine(line, handler.name) === alias)) {
    throw new ReqraftError("alias.not_found", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath },
    });
  }

  const content = withoutAlias(file, alias, handler);
  if (!dryRun) await writeShellFile(configPath, file.mark + content);

  return {
    path: configPath,
    shell: handler.name,
    added: [],
    removed: [alias],
    replaced: [],
    content,
    reloadCommand: handler.reloadCommand(configPath),
  };
}

function parseAliasLine(line: string, shellName: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  if (shellName === "Fish") {
    const match = /^alias\s+(\S+)\s+rp$/.exec(trimmed);
    return match?.[1] ?? null;
  }
  if (shellName === "PowerShell") {
    // `rp` is what versions up to 0.6.5 wrote: still listed, and rewritten with
    // the block at the next change.
    const match = /^Set-Alias\s+-Name\s+(\S+)\s+-Value\s+(?:rp|reprompt)$/.exec(trimmed);
    return match?.[1] ?? null;
  }
  const match = /^alias\s+(\S+)="rp"$/.exec(trimmed);
  return match?.[1] ?? null;
}
