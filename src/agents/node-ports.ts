import { access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { readShellText, writeShellText } from "@/shell/startup-file.js";
import type { AgentsPorts } from "./setup.js";

/**
 * The agents' ports on Node: the real disk, and executables looked up along a
 * `PATH` the caller chooses. The CLI passes its own; the desktop app passes
 * the login shell's, which it has to ask for.
 */
export function nodeAgentsPorts(
  searchPath: string | undefined,
  platform: NodeJS.Platform = process.platform,
  pathExt: string | undefined = process.env.PATHEXT,
): AgentsPorts {
  return {
    readText: readShellText,
    writeText: writeShellText,
    findExecutable(command) {
      return findOnPath(command, searchPath, platform, pathExt);
    },
  };
}

/** Where `command` runs from along `searchPath`, or null. */
export async function findOnPath(
  command: string,
  searchPath: string | undefined,
  platform: NodeJS.Platform,
  pathExt: string | undefined,
): Promise<string | null> {
  const separator = platform === "win32" ? ";" : ":";
  const extensions =
    platform === "win32"
      ? ["", ...(pathExt ?? ".COM;.EXE;.BAT;.CMD").split(";").map((ext) => ext.toLowerCase())]
      : [""];
  for (const directory of (searchPath ?? "").split(separator)) {
    if (directory === "") continue;
    for (const extension of extensions) {
      const candidate = path.join(directory, `${command}${extension}`);
      try {
        await access(candidate, platform === "win32" ? constants.F_OK : constants.X_OK);
        return candidate;
      } catch {
        // Not here: keep looking.
      }
    }
  }
  return null;
}
