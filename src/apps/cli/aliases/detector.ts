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

/**
 * The account's home: HOME, or what the system knows of the account when HOME
 * is unset. Undefined when neither names one, rather than the root of the disk.
 */
function homeDirectory(): string | undefined {
  const fromEnvironment = process.env.HOME;
  if (fromEnvironment) {
    return fromEnvironment;
  }
  const fromSystem = os.homedir();
  return fromSystem === "" ? undefined : fromSystem;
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
  const home = process.env.USERPROFILE ?? homeDirectory();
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
  switch (shell) {
    case "bash":
      return `${home}/.bashrc`;
    case "zsh":
      return `${home}/.zshrc`;
    case "fish":
      return `${home}/.config/fish/config.fish`;
    case "powershell":
      return `${home}/.config/powershell/${POWERSHELL_PROFILE}`;
    default:
      return null;
  }
}
