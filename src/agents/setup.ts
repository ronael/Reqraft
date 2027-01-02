import { RequigamiError } from "@/core/errors.js";
import type { KnownShell, ShellEnvironment } from "@/shell/detector.js";
import { parseShellFile, type ShellFile } from "@/shell/startup-file.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import { AGENTS, type AgentSpec } from "./catalog.js";
import {
  AGENT_MARKS,
  commandState,
  connectingLines,
  detectShellKind,
  shellTarget,
  withAgents,
  withoutAgents,
  type ShellTarget,
  type CommandState,
  type WrappedAgent,
} from "./shell.js";

/**
 * Reading and changing which agents hand their draft to `rp edit`.
 *
 * The disk and the executable lookup come in as ports: the CLI passes
 * `node:fs` and its own `PATH`, the desktop app the login shell's `PATH`,
 * because an app started from the Finder does not inherit it.
 */
export interface AgentsPorts {
  /** The file's text, empty when it does not exist. */
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  /** Where `command` runs from, or null when it is not installed. */
  findExecutable(command: string): Promise<string | null>;
}

export interface AgentsOptions {
  /** Overrides the detected shell, for `rp agents --shell`. */
  shell?: KnownShell;
  agents?: readonly AgentSpec[];
}

/** Where the person gave an agent's command a meaning of their own. */
export interface OwnDefinition extends WrappedAgent {
  /** The start-up file, as people write it. */
  path: string;
  line: number;
}

export interface AgentState {
  spec: AgentSpec;
  /** Where the agent was found; null when it is not installed. */
  path: string | null;
  /** Whether its editor is Requigami, be it by the person's own definition. */
  enabled: boolean;
  /** Requigami leaves such a definition alone: its own would silently replace it. */
  ownDefinition: OwnDefinition | null;
}

export interface AgentsStatus {
  /** Null when the shell is not one Requigami can write for. */
  shell: ShellTarget | null;
  /** Whether the start-up file holds Requigami's block already. */
  hasBlock: boolean;
  agents: AgentState[];
}

/** An agent as the start-up file knows it, or null when it opens no editor. */
function wrappedAgent({ command, support }: AgentSpec): WrappedAgent | null {
  return support.kind === "editor" ? { command, variable: support.variable } : null;
}

async function readShellFile(ports: AgentsPorts, { file }: ShellTarget): Promise<ShellFile> {
  return parseShellFile(await ports.readText(file), AGENT_MARKS, file);
}

export async function readAgentsStatus(
  ports: AgentsPorts,
  environment: ShellEnvironment,
  options: AgentsOptions = {},
): Promise<AgentsStatus> {
  const kind = options.shell ?? detectShellKind(environment);
  const shell = kind === null ? null : shellTarget(kind, environment);
  const file = shell === null ? null : await readShellFile(ports, shell);
  const inFile = (spec: AgentSpec): Pick<AgentState, "enabled" | "ownDefinition"> => {
    const agent = wrappedAgent(spec);
    if (shell === null || file === null || agent === null) {
      return { enabled: false, ownDefinition: null };
    }
    const state = commandState(file, shell.kind, agent);
    return {
      enabled: state.kind === "own" ? state.connected : state.kind === "connected",
      ownDefinition: ownDefinition(state, shell, agent),
    };
  };
  const agents = await Promise.all(
    (options.agents ?? AGENTS).map(async (spec) => ({
      spec,
      path: await ports.findExecutable(spec.command),
      ...inFile(spec),
    })),
  );
  return { shell, hasBlock: file !== null && file.block !== null, agents };
}

/**
 * Turns `agentIds` on or off and rewrites the shell's start-up file once, or
 * not at all when nothing changes.
 */
export async function setAgentsEnabled(
  ports: AgentsPorts,
  environment: ShellEnvironment,
  agentIds: readonly string[],
  enabled: boolean,
  options: AgentsOptions = {},
): Promise<AgentsStatus> {
  const kind = options.shell ?? detectShellKind(environment);
  const shell = kind === null ? null : shellTarget(kind, environment);
  if (shell === null) {
    throw new RequigamiError("agents.shell_unknown", EXIT_CODES.INVALID_CONFIGURATION);
  }

  const agents = agentIds.map((id) => supportedAgent(id, options.agents ?? AGENTS));
  // Read last, right before writing: the file is the person's, and may change
  // while the agents are looked for.
  const file = await readShellFile(ports, shell);
  if (enabled) refuseOwnDefinitions(file, shell, agents);
  const change = enabled ? withAgents : withoutAgents;
  const content = change(file, shell.kind, agents);
  if (content !== file.lines.join("")) await ports.writeText(shell.file, file.mark + content);
  return await readAgentsStatus(ports, environment, options);
}

function supportedAgent(id: string, catalogue: readonly AgentSpec[]): WrappedAgent {
  const spec = catalogue.find((agent) => agent.id === id);
  if (spec === undefined) {
    throw new RequigamiError("agents.unknown", EXIT_CODES.INVALID_INPUT, { params: { agent: id } });
  }
  const agent = wrappedAgent(spec);
  if (agent === null) {
    throw new RequigamiError("agents.unsupported", EXIT_CODES.INVALID_INPUT, {
      params: { agent: spec.label },
    });
  }
  return agent;
}

function ownDefinition(
  state: CommandState,
  { displayFile }: ShellTarget,
  agent: WrappedAgent,
): OwnDefinition | null {
  return state.kind === "own" ? { ...agent, path: displayFile, line: state.line } : null;
}

function refuseOwnDefinitions(
  file: ShellFile,
  shell: ShellTarget,
  agents: readonly WrappedAgent[],
): void {
  for (const agent of agents) {
    const definition = ownDefinition(commandState(file, shell.kind, agent), shell, agent);
    if (definition === null) continue;
    throw new RequigamiError("agents.command_defined", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { ...definition },
    });
  }
}

/** What Enable would add for these agents, for people who paste it themselves. */
export function linesToAdd(
  shell: ShellTarget,
  status: AgentsStatus,
  agents: readonly AgentSpec[],
): string {
  return connectingLines(
    shell.kind,
    agents.map(wrappedAgent).filter((agent) => agent !== null),
    status.hasBlock,
  );
}

/** Listed to the user: installed agents, and the featured ones even when missing. */
export function listedAgents(status: AgentsStatus): AgentState[] {
  return status.agents.filter((agent) => agent.path !== null || agent.spec.featured === true);
}

/** Supported agents that are neither installed nor featured: named in one line. */
export function otherSupportedAgents(status: AgentsStatus): AgentSpec[] {
  return status.agents
    .filter(
      (agent) =>
        agent.spec.support.kind === "editor" && agent.path === null && agent.spec.featured !== true,
    )
    .map((agent) => agent.spec);
}

/** Supported, not enabled yet, and with a command the person has not defined themselves. */
export function canBeAdded({ spec, enabled, ownDefinition }: AgentState): boolean {
  return spec.support.kind === "editor" && !enabled && ownDefinition === null;
}

/** Installed as well: what `rp agents --enable` would add. */
export function enableCandidates(status: AgentsStatus): AgentState[] {
  return status.agents.filter((agent) => agent.path !== null && canBeAdded(agent));
}
