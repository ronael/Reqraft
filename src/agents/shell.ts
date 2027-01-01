import { findDefinitions } from "@/shell/definitions.js";
import {
  detectShell,
  getShellConfigPath,
  KNOWN_SHELLS,
  type KnownShell,
  type ShellEnvironment,
} from "@/shell/detector.js";
import {
  appendBlock,
  linesInBlock,
  withoutBlock,
  type BlockMarks,
  type ShellFile,
} from "@/shell/startup-file.js";

/**
 * The shell side of "Requigami in the terminal agents": the lines that make an
 * agent hand its draft to `rp edit`, and what a start-up file already says of
 * that agent's command.
 *
 * Nothing here writes: `setup.ts` does, through its ports.
 */

/** The editor command the agents receive in `VISUAL`. */
export const EDIT_COMMAND = "rp edit";

/**
 * The first version that has it. An older `rp` takes "edit" for a text to
 * rewrite, then gives the draft back as it was, without a word.
 */
export const EDIT_COMMAND_SINCE = "0.7.0";

/** Whether a command, or a line that sets one, names Requigami as the editor, by either of its names. */
export function namesRequigamiEditor(text: string): boolean {
  return /\b(?:rp|reprompt)\s+edit\b/.test(text);
}

/** Requigami writes between these two lines, and nowhere else. */
export const AGENT_MARKS: BlockMarks = {
  beginMarker: "# >>> requigami agents >>>",
  endMarker: "# <<< requigami agents <<<",
};

export interface ShellTarget {
  kind: KnownShell;
  /** Absolute path of the start-up file the shell reads. */
  file: string;
  /** The same path as people write it, `~/.zshrc` rather than `/Users/…`. */
  displayFile: string;
}

const SHELL_LABELS: Record<KnownShell, string> = {
  zsh: "zsh",
  bash: "bash",
  fish: "fish",
  powershell: "PowerShell",
};

export function shellLabel(kind: KnownShell): string {
  return SHELL_LABELS[kind];
}

/** The shell Requigami writes for: every Windows has PowerShell, whatever started Requigami. */
export function detectShellKind(environment: ShellEnvironment): KnownShell | null {
  const shell = detectShell(environment);
  if (shell !== "unknown") return shell;
  return environment.platform === "win32" ? "powershell" : null;
}

export function isShellKind(value: string): value is KnownShell {
  return (KNOWN_SHELLS as readonly string[]).includes(value);
}

/** The start-up file each shell reads for interactive sessions. */
export function shellTarget(kind: KnownShell, environment: ShellEnvironment): ShellTarget | null {
  const file = getShellConfigPath(kind, environment);
  if (file === null) return null;
  return { kind, file, displayFile: displayPath(file, environment.home) };
}

/** A path as people write it: the home directory shown as `~`. */
export function displayPath(file: string, home: string | undefined): string {
  if (home === undefined || home === "" || !file.startsWith(home)) return file;
  const rest = file.slice(home.length);
  // `/Users/adam` is not in the home of `/Users/ada`.
  return /^[\\/]/.test(rest) ? `~${rest}` : file;
}

/** An agent as the start-up file knows it: its command and the variable it reads. */
export interface WrappedAgent {
  command: string;
  variable: "VISUAL" | "EDITOR";
}

/**
 * One line that starts `command` with its editor variable set to `rp edit`,
 * for that command only: `git commit` and every other tool keep the user's
 * editor.
 *
 * With the word `function` in bash and zsh too. Without it, the shell replaces
 * the name by the person's alias, `alias codex="codex --yolo"`, then stops
 * reading the file there. With it, that alias still works, and leads here.
 */
export function wrapperLine(
  kind: KnownShell,
  command: string,
  variable: WrappedAgent["variable"] = "VISUAL",
): string {
  switch (kind) {
    case "zsh":
    case "bash":
      return `function ${command} { ${variable}="${EDIT_COMMAND}" command ${command} "$@"; }`;
    case "fish":
      return `function ${command} --wraps ${command}; ${variable}="${EDIT_COMMAND}" command ${command} $argv; end`;
    case "powershell":
      // The variable is restored afterwards: PowerShell has no per-command
      // environment, and the session must not keep `rp edit` as its editor.
      return (
        `function ${command} { $previous = $env:${variable}; $env:${variable} = '${EDIT_COMMAND}'; ` +
        `try { & (Get-Command ${command} -CommandType Application | Select-Object -First 1) @args } ` +
        `finally { $env:${variable} = $previous } }`
      );
  }
}

/** What a start-up file makes of an agent's command. */
export type CommandState =
  | { kind: "free" }
  | { kind: "connected" }
  /**
   * The person gave it a meaning of their own, which Requigami's line would
   * replace, or would never be reached by. Theirs may lead to Requigami too.
   */
  | { kind: "own"; line: number; connected: boolean };

export function commandState(
  file: ShellFile,
  shell: KnownShell,
  agent: WrappedAgent,
): CommandState {
  if (file.lines.some((_, index) => connects(file, index, shell, agent))) {
    return { kind: "connected" };
  }
  const own = findDefinitions(file.lines, agent.command, shell).find(
    // `alias codex="codex --yolo"` runs Requigami's `codex` like any other.
    ({ isAlias, runs }) => !isAlias || runs !== agent.command,
  );
  if (own === undefined) return { kind: "free" };
  // On the line of the definition, or further down in a longer function.
  const connected = file.lines.some(
    (line) =>
      !line.trimStart().startsWith("#") &&
      namesRequigamiEditor(line) &&
      line.includes(agent.command),
  );
  return { kind: "own", line: own.index + 1, connected };
}

/**
 * Whether a line is the one that connects an agent.
 *
 * In Requigami's block, whatever the person added to it. Elsewhere, the very line
 * Requigami gives to paste: it is copied without the marks.
 */
function connects(
  { lines, block }: ShellFile,
  index: number,
  shell: KnownShell,
  { command, variable }: WrappedAgent,
): boolean {
  const line = lines[index] ?? "";
  if (line.trim() === wrapperLine(shell, command, variable)) return true;
  const inBlock = block !== null && index > block.begin && index < block.end;
  return inBlock && findDefinitions([line], command, shell).length > 0;
}

/** What connecting these agents adds to a file, as the person would paste it. */
export function connectingLines(
  shell: KnownShell,
  agents: readonly WrappedAgent[],
  hasBlock: boolean,
): string {
  const lines = agents.map(({ command, variable }) => wrapperLine(shell, command, variable));
  // Two blocks would leave no way to tell which lines are Requigami's.
  const { beginMarker, endMarker } = AGENT_MARKS;
  return (hasBlock ? lines : [beginMarker, ...lines, endMarker]).join("\n");
}

/** The file with these agents connected, everything else left byte for byte. */
export function withAgents(
  file: ShellFile,
  shell: KnownShell,
  agents: readonly WrappedAgent[],
): string {
  const added = agents
    .filter((agent) => commandState(file, shell, agent).kind !== "connected")
    .map(({ command, variable }) => wrapperLine(shell, command, variable));
  const { lines, block } = file;
  if (added.length === 0) return lines.join("");
  if (block === null) return appendBlock(file, AGENT_MARKS, added);
  return [
    ...lines.slice(0, block.end),
    ...added.map((line) => `${line}\n`),
    ...lines.slice(block.end),
  ].join("");
}

/** The file without these agents, nor the block once nothing is left in it. */
export function withoutAgents(
  file: ShellFile,
  shell: KnownShell,
  agents: readonly WrappedAgent[],
): string {
  const lines = file.lines.map((line, index) =>
    agents.some((agent) => connects(file, index, shell, agent)) ? "" : line,
  );
  const kept = { ...file, lines };
  const isEmpty = linesInBlock(kept).every((line) => line.trim() === "");
  return isEmpty ? withoutBlock(kept) : lines.join("");
}
