import type { BlockMarks } from "@/shell/startup-file.js";

export interface ShellHandler extends BlockMarks {
  readonly name: string;
  formatAlias(alias: string): string;
  /** Whether the shell keeps a name for itself: an alias of that name would not work. */
  keepsName?(name: string): boolean;
  /** The command that applies a changed config file to the running shell. */
  reloadCommand(configPath: string): string;
}
