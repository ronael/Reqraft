import { bashHandler } from "./shells/bash.js";
import { fishHandler } from "./shells/fish.js";
import { powershellHandler } from "./shells/powershell.js";
import type { ShellHandler } from "./shells/types.js";
import { zshHandler } from "./shells/zsh.js";
import { RequigamiError } from "@/core/errors.js";
import { findDefinitions, type NameDefinition } from "@/shell/definitions.js";
import type { KnownShell } from "@/shell/detector.js";
import {
  appendBlock,
  linesInBlock,
  parseShellFile,
  readShellText,
  withoutBlock,
  writeShellText,
  type ShellFile,
} from "@/shell/startup-file.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const HANDLERS: Record<KnownShell, ShellHandler> = {
  bash: bashHandler,
  zsh: zshHandler,
  fish: fishHandler,
  powershell: powershellHandler,
};

/** A line the person wrote for the same name, which gives way to Requigami's. */
export interface ReplacedLine {
  /** Counted from 1, as an editor shows it. */
  line: number;
  text: string;
  /** Requigami writes over it in its own block. Elsewhere it stays, without effect. */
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

function isReserved(name: string, shell: KnownShell): boolean {
  // PowerShell alone takes `RM` and `rm` for one name.
  const word = shell === "powershell" ? name.toLowerCase() : name;
  return (
    ["rp", "reprompt", "rm", "sudo", "cd"].includes(word) ||
    HANDLERS[shell].keepsName?.(word) === true
  );
}

function validateAlias(name: string, shell: KnownShell): void {
  if (!name || name.length === 0) {
    throw new RequigamiError("alias.name_empty", EXIT_CODES.INVALID_INPUT);
  }
  if (!/^\w[\w-]*$/.test(name)) {
    throw new RequigamiError("alias.name_invalid", EXIT_CODES.INVALID_INPUT, { params: { name } });
  }
  if (isReserved(name, shell)) {
    throw new RequigamiError("alias.name_reserved", EXIT_CODES.INVALID_INPUT, { params: { name } });
  }
}

async function readShellFile(configPath: string, handler: ShellHandler): Promise<ShellFile> {
  return parseShellFile(await readShellText(configPath), handler, configPath);
}

/**
 * An alias line as this version writes it.
 *
 * Only a line Requigami wrote differently in an earlier version changes. One it
 * does not recognise, such as an alias the person gave options to, is theirs.
 */
function upToDate(line: string, handler: ShellHandler): string {
  const name = parseAliasLine(line, handler.name);
  return name === null ? line : line.replace(line.trim(), () => handler.formatAlias(name));
}

export async function listAliases(configPath: string, shell: KnownShell): Promise<string[]> {
  const handler = HANDLERS[shell];
  return linesInBlock(await readShellFile(configPath, handler))
    .map((line) => parseAliasLine(line, handler.name))
    .filter((name): name is string => name !== null);
}

/** Where Requigami wrote an alias, as an index of the file's lines. */
function ownLine(file: ShellFile, alias: string, handler: ShellHandler): number | undefined {
  const names = linesInBlock(file).map((line) => parseAliasLine(line, handler.name));
  const place = names.lastIndexOf(alias);
  return file.block === null || place === -1 ? undefined : file.block.begin + 1 + place;
}

/**
 * Whether Requigami's alias can take over a name from what the person wrote.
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
  if (block === null) return appendBlock(file, handler, [added]);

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
  return withoutBlock(file);
}

export async function setAlias(
  configPath: string,
  shell: KnownShell,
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
    throw new RequigamiError("alias.name_taken", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath, line: rival.index + 1, text: textOf(rival.index) },
    });
  }
  if (own !== undefined && textOf(own) === handler.formatAlias(alias)) {
    throw new RequigamiError("alias.exists", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath },
    });
  }

  const content = withAlias(file, alias, handler, others);
  if (!dryRun) await writeShellText(configPath, file.mark + content);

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
  shell: KnownShell,
  alias: string,
  dryRun = false,
): Promise<AliasOperation> {
  const handler = HANDLERS[shell];
  const file = await readShellFile(configPath, handler);

  if (!linesInBlock(file).some((line) => parseAliasLine(line, handler.name) === alias)) {
    throw new RequigamiError("alias.not_found", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath },
    });
  }

  const content = withoutAlias(file, alias, handler);
  if (!dryRun) await writeShellText(configPath, file.mark + content);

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
