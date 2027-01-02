import { accessSync, constants, existsSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { RepromptCliOptions } from "@/apps/cli/commands/reprompt.js";
import { RequigamiError } from "@/core/errors.js";
import type { UiLocale } from "@/i18n/locale.js";
import { accountHome } from "@/shell/detector.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/** True when the interface can start here: built, and Bun installed. */
export function canRunOpenTui(): boolean {
  return resolveStandaloneEntry() !== null && resolveBunBinary() !== null;
}

/**
 * Runs the interface and waits for it. `draftFile` is the agent's draft that
 * `rp edit` opens it on: an argument, not a variable, which every program
 * started from there would inherit.
 */
export function runOpenTuiAppLauncher(
  uiLocale?: UiLocale,
  options: RepromptCliOptions = {},
  draftFile?: string,
): number {
  const entry = resolveStandaloneEntry();
  if (!entry) {
    throw new RequigamiError("interactive.entry_missing", EXIT_CODES.GENERAL_ERROR);
  }
  const bun = resolveBunBinary();
  if (!bun) {
    throw new RequigamiError("interactive.bun_missing", EXIT_CODES.GENERAL_ERROR);
  }

  const handedOver = [JSON.stringify(options), ...(draftFile === undefined ? [] : [draftFile])];
  const result = spawnSync(bun, [entry, ...handedOver], {
    env: uiLocale ? { ...process.env, REQUIGAMI_UI_LOCALE: uiLocale } : process.env,
    stdio: "inherit",
  });

  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

function resolveStandaloneEntry(): string | null {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(currentDir, "standalone.js"),
    path.join(currentDir, "opentui", "standalone.js"),
    path.join(currentDir, "standalone.tsx"),
    path.join(currentDir, "opentui", "standalone.tsx"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** Package managers' usual folders, the only places looked at before. */
const USUAL_BUN_PATHS = ["/opt/homebrew/bin/bun", "/usr/local/bin/bun", "/usr/bin/bun", "/bin/bun"];

/**
 * Where Bun may be, in order.
 *
 * The PATH comes first: it holds the `bun` the person runs. Bun's own
 * installer puts it in `$BUN_INSTALL/bin`, `~/.bun/bin` by default, and only
 * adds that folder to the PATH of shells opened afterwards, so those come
 * next; the package managers' folders close the list. A relative PATH entry is
 * skipped: it would run whatever `bun` sits in the current folder.
 *
 * Under Windows, npm puts a `bun.cmd` on the PATH, which only a shell can run,
 * beside the `node_modules` that holds the program itself.
 */
export function bunCandidates(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string,
): string[] {
  const isWindows = platform === "win32";
  const paths = isWindows ? path.win32 : path.posix;
  const executable = isWindows ? "bun.exe" : "bun";
  const absolute = (folder: string | undefined): folder is string =>
    folder !== undefined && folder !== "" && paths.isAbsolute(folder);
  const onPath = (env.PATH ?? "")
    .split(paths.delimiter)
    .filter(absolute)
    .flatMap((folder) => [
      paths.join(folder, executable),
      ...(isWindows ? [paths.join(folder, "node_modules", "bun", "bin", executable)] : []),
    ]);
  const installed = [env.BUN_INSTALL, paths.join(home, ".bun")]
    .filter(absolute)
    .map((folder) => paths.join(folder, "bin", executable));
  const usual = isWindows ? [] : USUAL_BUN_PATHS;
  return [...new Set([...onPath, ...installed, ...usual])];
}

export function resolveBunBinary(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = accountHome() ?? "",
): string | null {
  return bunCandidates(env, platform, home).find(isExecutableFile) ?? null;
}

function isExecutableFile(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
