import process from "node:process";

/**
 * The command, as the messages tell people to type it.
 *
 * PowerShell already has an `rp`, its alias of Remove-ItemProperty, and an
 * alias wins over a program: typed there, `rp init` never reached Requigami.
 * `reprompt` is the same program, and works in every Windows shell.
 */
export function commandName(platform: NodeJS.Platform = process.platform): "rp" | "reprompt" {
  return platform === "win32" ? "reprompt" : "rp";
}
