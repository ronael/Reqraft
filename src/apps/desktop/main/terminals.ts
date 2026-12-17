/**
 * Terminals, by the name the system gives their process.
 *
 * Text pasted in a terminal is added at its prompt: nothing is replaced, the
 * selection may stay shown, and Ctrl+Z suspends the running program instead of
 * undoing. The terminal of an editor such as VS Code is not here: its process
 * is the editor's.
 */
const TERMINALS: ReadonlySet<string> = new Set([
  // macOS.
  "terminal",
  "iterm2",
  "ghostty",
  "rio",
  // Warp's program is called `stable`.
  "warp",
  "stable",
  // Windows: a console window belongs to the shell it was opened with.
  "windowsterminal",
  "cmd",
  "powershell",
  "pwsh",
  "wsl",
  "mintty",
  "putty",
  // Both.
  "alacritty",
  "hyper",
  "kitty",
  "tabby",
  "wezterm-gui",
]);

export function isTerminal(app: string | null): boolean {
  return app !== null && TERMINALS.has(app.toLowerCase());
}
