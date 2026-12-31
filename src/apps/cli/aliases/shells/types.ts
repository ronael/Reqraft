export interface ShellHandler {
  readonly name: string;
  readonly beginMarker: string;
  readonly endMarker: string;
  formatAlias(alias: string): string;
  /** Whether the shell keeps a name for itself: an alias of that name would not work. */
  keepsName?(name: string): boolean;
  /** The command that applies a changed config file to the running shell. */
  reloadCommand(configPath: string): string;
}
