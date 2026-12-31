import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import process from "node:process";

export type ShellType = "bash" | "zsh" | "fish" | "powershell" | "unknown";

export function detectShell(): ShellType {
  const shellPath = process.env.SHELL ?? "";
  const lower = shellPath.toLowerCase();

  if (lower.includes("zsh")) return "zsh";
  if (lower.includes("bash")) return "bash";
  if (lower.includes("fish")) return "fish";
  // PowerShell as the login shell, which SHELL names outside Windows too.
  if (lower.includes("pwsh") || lower.includes("powershell")) return "powershell";

  if (process.platform === "win32") {
    const pwsh = process.env.PSModulePath;
    if (pwsh) return "powershell";
    const comSpec = process.env.ComSpec ?? "";
    if (comSpec.toLowerCase().includes("powershell")) return "powershell";
  }

  return "unknown";
}

/** The folder a variable names. Left empty, the variable is not set. */
function folderFrom(variable: string): string | undefined {
  const folder = process.env[variable];
  return folder === "" ? undefined : folder;
}

/**
 * The account's home: HOME, or what the system knows of the account when HOME
 * is unset. Undefined when neither names one, rather than the root of the disk.
 */
function homeDirectory(): string | undefined {
  const home = folderFrom("HOME") ?? os.homedir();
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
function bashConfigPath(home: string): string {
  const bashrc = `${home}/.bashrc`;
  if (process.platform !== "darwin") return bashrc;

  const profile = [".bash_profile", ".bash_login", ".profile"]
    .map((name) => `${home}/${name}`)
    .find((file) => existsSync(file));
  if (profile === undefined) return `${home}/.bash_profile`;
  return readsBashrc(profile) ? bashrc : profile;
}

const POWERSHELL_PROFILE = "Microsoft.PowerShell_profile.ps1";

/**
 * The profile of the PowerShell that started Reqraft.
 *
 * Windows PowerShell 5.1, which every Windows has, and PowerShell 7 read two
 * different folders, under a Documents folder that OneDrive may have moved.
 * Each puts its own user modules first in PSModulePath, right next to its
 * profile. From another shell, only the machine's modules are there: the
 * answer is then the PowerShell that is always installed.
 */
function windowsPowershellProfile(): string | null {
  const userModules = (process.env.PSModulePath ?? "")
    .split(";")
    .find(
      (entry) =>
        /[\\/](?:Windows)?PowerShell[\\/]Modules[\\/]?$/i.test(entry) &&
        !/[\\/]Program Files(?: \(x86\))?[\\/]/i.test(entry),
    );
  if (userModules !== undefined) {
    return userModules.replace(/Modules[\\/]?$/i, POWERSHELL_PROFILE);
  }
  const home = folderFrom("USERPROFILE") ?? homeDirectory();
  return home === undefined ? null : `${home}/Documents/WindowsPowerShell/${POWERSHELL_PROFILE}`;
}

export function getShellConfigPath(shell: ShellType): string | null {
  if (shell === "powershell" && process.platform === "win32") {
    return windowsPowershellProfile();
  }
  const home = homeDirectory();
  if (home === undefined) {
    return null;
  }
  const configHome = folderFrom("XDG_CONFIG_HOME") ?? `${home}/.config`;
  switch (shell) {
    case "bash":
      return bashConfigPath(home);
    case "zsh":
      return `${folderFrom("ZDOTDIR") ?? home}/.zshrc`;
    case "fish":
      return `${configHome}/fish/config.fish`;
    case "powershell":
      return `${configHome}/powershell/${POWERSHELL_PROFILE}`;
    default:
      return null;
  }
}
