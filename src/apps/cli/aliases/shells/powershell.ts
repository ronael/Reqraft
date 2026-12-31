import type { ShellHandler } from "./types.js";

/**
 * The aliases that PowerShell marks `ReadOnly`, in version 5.1 or since.
 *
 * `Set-Alias` fails on them each time a window opens, and the name goes on
 * running PowerShell's own command. `-Force` would take the name anyway, and
 * break the scripts that count on it.
 */
const READ_ONLY_ALIASES = new Set(
  (
    "ac clc clhy cli clp clv cnsn compare cpi cpp cvpa dbp diff dnsn ebp epal epcsv fc fl foreach " +
    "ft fw gal gbp gc gci gcm gcs gdr gerr ghy gi gl gm gmo gp gps gpv group gsv gu gv gwmi iex " +
    "ihy ii ipal ipcsv ipmo irm ise iwmi iwr measure mi mp nal ndr ni nmo npssc nv ogv oh rbp " +
    "rcsn rdr ri rmo rni rnp rp rv rvpa rwmi sal saps sasv sbp sc select shcm si sl sleep sort " +
    "sp spps spsv start sv swmi tee trcm where write"
  ).split(" "),
);

export const powershellHandler: ShellHandler = {
  name: "PowerShell",
  beginMarker: "# >>> rp aliases >>>",
  endMarker: "# <<< rp aliases <<<",
  formatAlias(alias: string): string {
    // Not `rp`: PowerShell has its own, which removes a registry value.
    return `Set-Alias -Name ${alias} -Value reprompt`;
  },
  keepsName(name: string): boolean {
    // A number typed there is a number, never a command.
    return READ_ONLY_ALIASES.has(name) || /^\d+$/.test(name);
  },
  reloadCommand(configPath: string): string {
    // PowerShell has no `source`: dot-sourcing runs the profile in the current
    // session. Single quotes keep the path literal, spaces included; a quote
    // inside them is doubled.
    return `. '${configPath.replaceAll("'", "''")}'`;
  },
};
