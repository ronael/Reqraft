import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import process from "node:process";

export const KNOWN_SHELLS = ["zsh", "bash", "fish", "powershell"] as const;

/** A shell whose file Requigami knows how to find, read and write. */
export type KnownShell = (typeof KNOWN_SHELLS)[number];
export type ShellType = KnownShell | "unknown";

/**
 * Where a shell would start: its variables, its system, its account.
 *
 * The command line has them of its own. The desktop app, opened from the
 * Finder, asks the person's shell for the ones a terminal would have.
 */
export interface ShellEnvironment {
  env: Readonly<Record<string, string | undefined>>;
  platform: NodeJS.Platform;
  /** The account's home as the system knows it, for when `HOME` is unset. */
  home: string | undefined;
}

/**
 * The account's home as the system knows it. Under Windows, asking for it
 * throws when the account has none, or when USERPROFILE is left empty.
 */
export function accountHome(): string | undefined {
  try {
    return os.homedir() || undefined;
  } catch {
    return undefined;
  }
}

/** The environment of the running process. */
export function currentShellEnvironment(): ShellEnvironment {
  return { env: process.env, platform: process.platform, home: accountHome() };
}

export function detectShell(environment = currentShellEnvironment()): ShellType {
  const { env, platform } = environment;
  // The program alone: a folder on the way may be called anything.
  const program = (env.SHELL ?? "").toLowerCase().replace(/^.*[\\/]/, "");

  if (program.includes("zsh")) return "zsh";
  if (program.includes("bash")) return "bash";
  if (program.includes("fish")) return "fish";
  // PowerShell as the login shell, which SHELL names outside Windows too.
  if (program.includes("pwsh") || program.includes("powershell")) return "powershell";

  if (platform === "win32") {
    if (env.PSModulePath) return "powershell";
    if ((env.ComSpec ?? "").toLowerCase().includes("powershell")) return "powershell";
  }

  return "unknown";
}

/** The folder a variable names. Left empty, the variable is not set. */
function folderFrom({ env }: ShellEnvironment, variable: string): string | undefined {
  const folder = env[variable];
  return folder === "" ? undefined : folder;
}

/**
 * The account's home: HOME, or what the system knows of the account when HOME
 * is unset. Undefined when neither names one, rather than the root of the disk.
 */
function homeDirectory(environment: ShellEnvironment): string | undefined {
  const home = folderFrom(environment, "HOME") ?? environment.home;
  return home === "" ? undefined : home;
}

/** Whether a profile goes on to read `.bashrc`, as many do. A comment does not. */
function readsBashrc(profile: string): boolean {
  try {
    const lines = readFileSync(profile, "utf8").split("\n");
    return lines.some((line) => line.split("#")[0]?.includes(".bashrc"));
  } catch {
    return false;
  }
}

/**
 * The file that bash reads in a new window.
 *
 * On macOS, a new window is a login shell: bash reads the first of its three
 * profiles that exists, and `.bashrc` only if that one asks for it. Creating
 * another profile could hide the one the person has.
 */
function bashConfigPath(home: string, platform: NodeJS.Platform): string {
  const bashrc = `${home}/.bashrc`;
  if (platform !== "darwin") return bashrc;

  const profile = [".bash_profile", ".bash_login", ".profile"]
    .map((name) => `${home}/${name}`)
    .find((file) => existsSync(file));
  if (profile === undefined) return `${home}/.bash_profile`;
  return readsBashrc(profile) ? bashrc : profile;
}

const POWERSHELL_PROFILE = "Microsoft.PowerShell_profile.ps1";

/**
 * The profile of the PowerShell that started Requigami.
 *
 * Windows PowerShell 5.1, which every Windows has, and PowerShell 7 read two
 * different folders, under a Documents folder that OneDrive may have moved.
 * Each puts its own user modules first in PSModulePath, right next to its
 * profile. From another shell, only the machine's modules are there: the
 * answer is then the PowerShell that is always installed.
 */
function windowsPowershellProfile(environment: ShellEnvironment): string | null {
  const userModules = (environment.env.PSModulePath ?? "")
    .split(";")
    .find(
      (entry) =>
        /[\\/](?:Windows)?PowerShell[\\/]Modules[\\/]?$/i.test(entry) &&
        !/[\\/]Program Files(?: \(x86\))?[\\/]/i.test(entry),
    );
  if (userModules !== undefined) {
    return userModules.replace(/Modules[\\/]?$/i, POWERSHELL_PROFILE);
  }
  const home = folderFrom(environment, "USERPROFILE") ?? homeDirectory(environment);
  return home === undefined ? null : `${home}/Documents/WindowsPowerShell/${POWERSHELL_PROFILE}`;
}

/** The file a shell reads in every new window, where Requigami writes its lines. */
export function getShellConfigPath(
  shell: ShellType,
  environment = currentShellEnvironment(),
): string | null {
  if (shell === "powershell" && environment.platform === "win32") {
    return windowsPowershellProfile(environment);
  }
  const home = homeDirectory(environment);
  if (home === undefined) {
    return null;
  }
  const configHome = folderFrom(environment, "XDG_CONFIG_HOME") ?? `${home}/.config`;
  switch (shell) {
    case "bash":
      return bashConfigPath(home, environment.platform);
    case "zsh":
      return `${folderFrom(environment, "ZDOTDIR") ?? home}/.zshrc`;
    case "fish":
      return `${configHome}/fish/config.fish`;
    case "powershell":
      return `${configHome}/powershell/${POWERSHELL_PROFILE}`;
    default:
      return null;
  }
}
