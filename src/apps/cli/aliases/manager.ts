import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { ShellType } from "./detector.js";
import { bashHandler } from "./shells/bash.js";
import { fishHandler } from "./shells/fish.js";
import { powershellHandler } from "./shells/powershell.js";
import { zshHandler } from "./shells/zsh.js";
import { ReqraftError } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const HANDLERS: Record<Exclude<ShellType, "unknown">, typeof bashHandler> = {
  bash: bashHandler,
  zsh: zshHandler,
  fish: fishHandler,
  powershell: powershellHandler,
};

export interface AliasOperation {
  path: string;
  shell: string;
  added: string[];
  removed: string[];
  content: string;
  /** What to run so the current shell picks up the change. */
  reloadCommand: string;
}

export function validateAlias(name: string): void {
  if (!name || name.length === 0) {
    throw new ReqraftError("alias.name_empty", EXIT_CODES.INVALID_INPUT);
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new ReqraftError("alias.name_invalid", EXIT_CODES.INVALID_INPUT, { params: { name } });
  }
  if (["rp", "reprompt", "rm", "sudo", "cd"].includes(name)) {
    throw new ReqraftError("alias.name_reserved", EXIT_CODES.INVALID_INPUT, { params: { name } });
  }
}

const UTF8_MARK = "\uFEFF";

/**
 * A shell's file, or a refusal when it is not UTF-8.
 *
 * `>> $PROFILE` in Windows PowerShell writes UTF-16, and older editors use the
 * system's own encoding. Read as UTF-8 and written back, such a file came out
 * garbled, all of it. The mark that Windows PowerShell needs to read accents is
 * returned apart: trimming the content would drop it.
 */
async function readShellConfig(configPath: string): Promise<{ mark: string; content: string }> {
  if (!existsSync(configPath)) return { mark: "", content: "" };
  const bytes = await readFile(configPath);
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.startsWith(UTF8_MARK)
      ? { mark: UTF8_MARK, content: text.slice(UTF8_MARK.length) }
      : { mark: "", content: text };
  } catch (cause) {
    throw new ReqraftError("alias.file_encoding", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { path: configPath },
      cause,
    });
  }
}

export async function listAliases(
  configPath: string,
  shell: Exclude<ShellType, "unknown">,
): Promise<string[]> {
  const handler = HANDLERS[shell];
  if (!existsSync(configPath)) return [];
  const content = await readFile(configPath, "utf8");
  const { inside } = handler.parseExisting(content);
  return inside
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => parseAliasLine(line, handler.name))
    .filter((name): name is string => name !== null);
}

export async function setAlias(
  configPath: string,
  shell: Exclude<ShellType, "unknown">,
  alias: string,
  dryRun = false,
): Promise<AliasOperation> {
  validateAlias(alias);
  const handler = HANDLERS[shell];
  const existing = await readShellConfig(configPath);
  const { before, inside, after } = handler.parseExisting(existing.content);

  const existingAliases = inside
    .split("\n")
    .map((line) => parseAliasLine(line, handler.name))
    .filter((name): name is string => name !== null);

  if (existingAliases.includes(alias)) {
    throw new ReqraftError("alias.exists", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath },
    });
  }

  const newInside = [...existingAliases, alias].map((a) => handler.formatAlias(a)).join("\n");
  const newContent =
    `${before.trimEnd()}\n\n${handler.beginMarker}\n${newInside}\n${handler.endMarker}\n${after.trimStart()}`.trim();

  const operation: AliasOperation = {
    path: configPath,
    shell: handler.name,
    added: [alias],
    removed: [],
    content: newContent,
    reloadCommand: handler.reloadCommand(configPath),
  };

  if (!dryRun) {
    // PowerShell's profile folder does not exist until someone creates it.
    await mkdir(path.dirname(configPath), { recursive: true });
    await writeFile(configPath, `${existing.mark}${newContent}\n`, "utf8");
  }

  return operation;
}

export async function removeAlias(
  configPath: string,
  shell: Exclude<ShellType, "unknown">,
  alias: string,
  dryRun = false,
): Promise<AliasOperation> {
  const handler = HANDLERS[shell];
  const existing = await readShellConfig(configPath);
  const { before, inside, after } = handler.parseExisting(existing.content);

  const existingAliases = inside
    .split("\n")
    .map((line) => parseAliasLine(line, handler.name))
    .filter((name): name is string => name !== null);

  if (!existingAliases.includes(alias)) {
    throw new ReqraftError("alias.not_found", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { name: alias, path: configPath },
    });
  }

  const remainingAliases = existingAliases.filter((a) => a !== alias);

  let newContent: string;
  if (remainingAliases.length === 0) {
    newContent = `${before.trimEnd()}\n${after.trimStart()}`.trim();
  } else {
    const newInside = remainingAliases.map((a) => handler.formatAlias(a)).join("\n");
    newContent =
      `${before.trimEnd()}\n\n${handler.beginMarker}\n${newInside}\n${handler.endMarker}\n${after.trimStart()}`.trim();
  }

  const operation: AliasOperation = {
    path: configPath,
    shell: handler.name,
    added: [],
    removed: [alias],
    content: newContent,
    reloadCommand: handler.reloadCommand(configPath),
  };

  if (!dryRun) {
    await writeFile(configPath, `${existing.mark}${newContent}\n`, "utf8");
  }

  return operation;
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
