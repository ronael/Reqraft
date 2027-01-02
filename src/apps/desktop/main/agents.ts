import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { nodeAgentsPorts } from "@/agents/node-ports.js";
import type { UnsupportedReason } from "@/agents/catalog.js";
import {
  otherSupportedAgents,
  readAgentsStatus,
  setAgentsEnabled,
  type AgentState,
  type AgentsStatus,
} from "@/agents/setup.js";
import { displayPath, EDIT_COMMAND_SINCE, shellLabel, wrapperLine } from "@/agents/shell.js";
import {
  AgentCopyRequestSchema,
  AgentSetRequestSchema,
  AnnouncementDismissRequestSchema,
  EmptyRequestSchema,
  type AgentCopyRequest,
  type AnnouncementId,
  type DesktopAgentsState,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { Config } from "@/config/schema.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import { RequigamiError } from "@/core/errors.js";
import { createDesktopTranslator, type DesktopMessageKey } from "@/i18n/desktop/index.js";
import type { UiLocale } from "@/i18n/locale.js";
import { createTranslator } from "@/i18n/translate.js";
import { accountHome, type ShellEnvironment } from "@/shell/detector.js";
import { isVersionNewer } from "@/updates/check.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import type { CaptureService } from "./capture-service.js";
import { writeClipboard, type WritableClipboard } from "./clipboard-write.js";
import type { ChangeConfig } from "./config-changes.js";
import { mainLocale } from "./i18n.js";
import type { IpcMainLike } from "./ipc.js";

/**
 * Réglages › Agents IA, côté processus principal.
 *
 * Le module partagé `@/agents` fait le travail ; ce fichier lui donne ce qu'une
 * application de bureau a de particulier. Ouverte depuis le Finder, elle n'a
 * pas le PATH du terminal : `rp`, `codex` ou `claude` y seraient introuvables.
 * Elle ne sait pas non plus où le shell range ses fichiers quand la personne
 * les a déplacés : la ligne irait dans un `.zshrc` que rien ne lit. Tout cela
 * vient donc du shell de connexion, demandé une fois.
 */

const run = promisify(execFile);

const INSTALL_COMMAND = "npm install -g requigami";
/**
 * For an `rp` from before `rp edit`: it is Reqraft's, Requigami's former name,
 * and npm refuses to install a second package that provides the same command.
 */
const REPLACE_COMMAND = `npm uninstall -g @reqraft/cli; ${INSTALL_COMMAND}`;

/** What a terminal knows, and an application opened from the Finder does not. */
export interface TerminalVariables {
  PATH?: string;
  /** Where zsh looks for `.zshrc`, when the person moved it. */
  ZDOTDIR?: string;
  /** Where fish and PowerShell look for theirs. */
  XDG_CONFIG_HOME?: string;
}

export interface DesktopAgentsDependencies {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  home: string | undefined;
  locale(): UiLocale;
  clipboard: WritableClipboard;
  captureService: Pick<CaptureService, "rememberCopy">;
  terminalVariables(): Promise<TerminalVariables>;
  /** The version `rp --version` prints, or null when it cannot say. */
  cliVersion(rpPath: string, searchPath: string | undefined): Promise<string | null>;
}

export interface DesktopAgents {
  state(): Promise<DesktopAgentsState>;
  setEnabled(id: string, enabled: boolean): Promise<DesktopAgentsState>;
  copy(request: AgentCopyRequest): Promise<void>;
}

export function createDesktopAgents(deps: DesktopAgentsDependencies): DesktopAgents {
  let lastChange: Promise<unknown> = Promise.resolve();

  async function context() {
    const found = await deps.terminalVariables();
    const environment: ShellEnvironment = {
      env: { ...deps.env, ...found },
      platform: deps.platform,
      home: deps.home,
    };
    const searchPath = found.PATH;
    return {
      environment,
      searchPath,
      ports: nodeAgentsPorts(searchPath, deps.platform, deps.env.PATHEXT),
    };
  }

  async function present(
    status: AgentsStatus,
    { searchPath, ports }: Awaited<ReturnType<typeof context>>,
  ): Promise<DesktopAgentsState> {
    const locale = deps.locale();
    const rp = await ports.findExecutable("rp");
    const version = rp === null ? null : await deps.cliVersion(rp, searchPath);
    return {
      cli:
        rp === null
          ? { installed: false, installCommand: INSTALL_COMMAND }
          : {
              installed: true,
              path: displayPath(rp, deps.home),
              version,
              updateCommand: lacksEdit(version) ? REPLACE_COMMAND : null,
            },
      shell:
        status.shell === null
          ? null
          : { name: shellLabel(status.shell.kind), file: status.shell.displayFile },
      agentPrompt: createTranslator(locale)("agents.setupPrompt", { version: EDIT_COMMAND_SINCE }),
      agents: status.agents.map(({ spec, path, enabled, ownDefinition }) => ({
        id: spec.id,
        label: spec.label,
        command: spec.command,
        path: path === null ? null : displayPath(path, deps.home),
        enabled,
        supported: spec.support.kind === "editor",
        reason: whyNot({ spec, enabled, ownDefinition }, locale),
        featured: spec.featured === true,
        shortcut: spec.support.kind === "editor" ? spec.support.shortcut : null,
        line:
          spec.support.kind === "editor" && status.shell !== null
            ? wrapperLine(status.shell.kind, spec.command, spec.support.variable)
            : null,
      })),
      alsoSupported: otherSupportedAgents(status).map((spec) => spec.label),
    };
  }

  return {
    async state() {
      const current = await context();
      return present(await readAgentsStatus(current.ports, current.environment), current);
    },
    setEnabled(id, enabled) {
      // One at a time: two agents turned on together would each read the file
      // without the other's line, and the last one written would win.
      const change = lastChange.then(async () => {
        const current = await context();
        const { ports, environment } = current;
        return present(await setAgentsEnabled(ports, environment, [id], enabled), current);
      });
      lastChange = change.catch(() => undefined);
      return change;
    },
    async copy(request) {
      const text = textToCopy(request, await this.state());
      if (text === null) {
        throw new RequigamiError("agents.unknown", EXIT_CODES.INVALID_INPUT, {
          params: { agent: request.what === "line" ? request.id : request.what },
        });
      }
      if (!(await writeClipboard(deps.clipboard, text))) {
        throw new RequigamiError("clipboard.write_failed", EXIT_CODES.GENERAL_ERROR);
      }
      // Requigami put it there: the next capture must not take it for a selection.
      deps.captureService.rememberCopy(text);
    },
  };
}

/** Whether that `rp` comes from before `rp edit`. One that does not say is given the benefit of the doubt. */
function lacksEdit(version: string | null): boolean {
  try {
    return version !== null && isVersionNewer(EDIT_COMMAND_SINCE, version);
  } catch {
    return false;
  }
}

/** Beside a badge that already says “Not supported”, only what is in the way. */
const UNSUPPORTED_DETAILS: Record<UnsupportedReason, DesktopMessageKey> = {
  "no-editor": "settings.agents.noEditor",
  "sends-directly": "settings.agents.sendsDirectly",
  "no-arguments": "settings.agents.noArguments",
  unverified: "settings.agents.unverified",
};

/** Why an agent is not turned on or off from here, or null when it is. */
function whyNot(
  { spec, enabled, ownDefinition }: Pick<AgentState, "spec" | "enabled" | "ownDefinition">,
  locale: UiLocale,
): string | null {
  if (spec.support.kind !== "editor") {
    return createDesktopTranslator(locale)(UNSUPPORTED_DETAILS[spec.support.reason]);
  }
  if (ownDefinition === null) return null;
  return createTranslator(locale)(
    enabled ? "agents.connectedByOwn" : "error.agents.commandDefined",
    ownDefinition,
  );
}

function textToCopy(request: AgentCopyRequest, state: DesktopAgentsState): string | null {
  if (request.what === "install") {
    return (state.cli.installed ? state.cli.updateCommand : null) ?? INSTALL_COMMAND;
  }
  if (request.what === "prompt") return state.agentPrompt;
  return state.agents.find((agent) => agent.id === request.id)?.line ?? null;
}

const MARKER = "__REQUIGAMI__";
const ASKED = ["PATH", "ZDOTDIR", "XDG_CONFIG_HOME"] as const;

/**
 * The variables of the person's login shell. Interactive and login, so that
 * `.zshrc` (nvm, Homebrew, ~/.local/bin) is read as in a terminal; the markers
 * keep whatever the start-up files print out of the answer. Falls back to the
 * app's own PATH plus the usual install directories.
 */
export async function loginShellVariables(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string | undefined,
): Promise<TerminalVariables> {
  if (platform === "win32") return { PATH: env.PATH ?? env.Path };
  const shell = env.SHELL ?? "/bin/zsh";
  // fish keeps PATH as a list, which only its newest versions join by themselves.
  const values = ASKED.map((name) =>
    name === "PATH" && shell.endsWith("fish") ? "(string join : $PATH)" : `"$${name}"`,
  );
  const script = `printf '${MARKER}%s\\n%s\\n%s${MARKER}' ${values.join(" ")}`;
  try {
    const { stdout } = await run(shell, ["-ilc", script], {
      env: { ...env, DISABLE_AUTO_UPDATE: "true" },
      timeout: 5000,
    });
    const [PATH, ZDOTDIR, XDG_CONFIG_HOME] =
      new RegExp(`${MARKER}(.*?)${MARKER}`, "s").exec(stdout)?.[1]?.split("\n") ?? [];
    if (PATH) return { PATH, ZDOTDIR, XDG_CONFIG_HOME };
  } catch {
    // A shell that fails to start or takes too long: fall back below.
  }
  const usual = ["/opt/homebrew/bin", "/usr/local/bin"];
  if (home !== undefined) usual.push(`${home}/.local/bin`);
  return { PATH: [env.PATH, ...usual].filter(Boolean).join(":") };
}

/**
 * The agents, for one session of the application.
 *
 * The login shell is asked when the tab first opens, and its answer kept. `env`
 * is the environment of the launch, without the keys read from the keychain:
 * that shell runs the person's start-up files.
 */
export function createSessionAgents(
  env: NodeJS.ProcessEnv,
  clipboard: WritableClipboard,
  captureService: Pick<CaptureService, "rememberCopy">,
): DesktopAgents {
  const home = accountHome();
  let variables: Promise<TerminalVariables> | undefined;
  return createDesktopAgents({
    env,
    platform: process.platform,
    home,
    locale: mainLocale,
    clipboard,
    captureService,
    terminalVariables: () => (variables ??= loginShellVariables(env, process.platform, home)),
    cliVersion,
  });
}

export async function cliVersion(
  rpPath: string,
  searchPath: string | undefined,
): Promise<string | null> {
  try {
    const { stdout } = await run(rpPath, ["--version"], {
      env: { ...process.env, PATH: searchPath ?? process.env.PATH },
      timeout: 5000,
    });
    const first = stdout.trim().split("\n")[0] ?? "";
    return first === "" ? null : first;
  } catch {
    return null;
  }
}

/** Announcements this version can make, newest first. */
export const ANNOUNCEMENTS: readonly AnnouncementId[] = ["agents"];

export function unseenAnnouncements(config: Config): AnnouncementId[] {
  const seen = new Set(config.desktopAnnouncementsSeen ?? []);
  return ANNOUNCEMENTS.filter((id) => !seen.has(id));
}

export function withAnnouncementSeen<T extends Pick<Config, "desktopAnnouncementsSeen">>(
  config: T,
  id: AnnouncementId,
): T {
  const seen = config.desktopAnnouncementsSeen ?? [];
  return seen.includes(id) ? config : { ...config, desktopAnnouncementsSeen: [...seen, id] };
}

/** Réglages › Agents IA and the one-time announcements, as IPC handlers. */
export function registerAgentsHandlers(
  ipcMain: IpcMainLike,
  agents: DesktopAgents | undefined,
  settings: { configExists: () => boolean; load: () => Promise<Config>; change: ChangeConfig },
): void {
  const available = (): DesktopAgents => {
    if (agents === undefined) throw new Error("agents are not available");
    return agents;
  };
  ipcMain.handle(IPC_CHANNELS.agentsState, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    return await available().state();
  });
  ipcMain.handle(IPC_CHANNELS.agentsSet, async (_event, payload) => {
    const { id, enabled } = AgentSetRequestSchema.parse(payload);
    return await available().setEnabled(id, enabled);
  });
  ipcMain.handle(IPC_CHANNELS.agentsCopy, async (_event, payload) => {
    await available().copy(AgentCopyRequestSchema.parse(payload));
  });
  ipcMain.handle(IPC_CHANNELS.announcementsRead, async (_event, payload) => {
    EmptyRequestSchema.parse(payload);
    // Not before the setup is over: what was seen is remembered in the settings
    // file, and that file is what says the setup is done.
    return settings.configExists() ? unseenAnnouncements(await settings.load()) : [];
  });
  ipcMain.handle(IPC_CHANNELS.announcementsDismiss, async (_event, payload) => {
    const { id } = AnnouncementDismissRequestSchema.parse(payload);
    if (settings.configExists()) {
      await settings.change((current) => withAnnouncementSeen(current, id));
    }
  });
}
