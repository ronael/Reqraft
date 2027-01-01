import { describe, expect, it, vi } from "vitest";
import type { AgentSpec } from "@/agents/catalog.js";
import { readAgentsStatus, setAgentsEnabled, type AgentsPorts } from "@/agents/setup.js";
import { RequigamiError } from "@/core/errors.js";
import type { ShellEnvironment } from "@/shell/detector.js";

const AGENTS: AgentSpec[] = [
  {
    id: "codex",
    label: "Codex",
    command: "codex",
    support: { kind: "editor", shortcut: "Ctrl+G", variable: "VISUAL" },
    featured: true,
  },
  {
    id: "claude-code",
    label: "Claude Code",
    command: "claude",
    support: { kind: "editor", shortcut: "Ctrl+G", variable: "VISUAL" },
    featured: true,
  },
  {
    id: "other",
    label: "Other CLI",
    command: "other",
    support: { kind: "none", reason: "no-editor" },
  },
];

const environment: ShellEnvironment = {
  env: { SHELL: "/bin/zsh" },
  platform: "darwin",
  home: "/Users/ada",
};

function memoryPorts(
  files: Record<string, string>,
  installed: Record<string, string>,
): AgentsPorts & { files: Record<string, string> } {
  return {
    files,
    readText: (file) => Promise.resolve(files[file] ?? ""),
    writeText: (file, content) => {
      files[file] = content;
      return Promise.resolve();
    },
    findExecutable: (command) => Promise.resolve(installed[command] ?? null),
  };
}

const ZSHRC = "/Users/ada/.zshrc";

describe("l'état des agents", () => {
  it("dit lesquels sont installés, branchés, ou impossibles à brancher", async () => {
    const ports = memoryPorts(
      {
        [ZSHRC]:
          'export PATH=x\n\n# >>> requigami agents >>>\nfunction codex { VISUAL="rp edit" command codex "$@"; }\n# <<< requigami agents <<<\n',
      },
      { codex: "/opt/homebrew/bin/codex", other: "/usr/local/bin/other" },
    );
    const status = await readAgentsStatus(ports, environment, { agents: AGENTS });
    expect(status.shell?.displayFile).toBe("~/.zshrc");
    expect(
      status.agents.map((agent) => [agent.spec.id, agent.path !== null, agent.enabled]),
    ).toEqual([
      ["codex", true, true],
      ["claude-code", false, false],
      ["other", true, false],
    ]);
  });

  it("dit où la personne a déjà défini la commande, même si l'agent est introuvable", async () => {
    const ports = memoryPorts(
      { [ZSHRC]: 'export PATH=x\nalias claude="/Users/ada/.claude/local/claude"\n' },
      {},
    );
    const status = await readAgentsStatus(ports, environment, { agents: AGENTS });
    const claude = status.agents.find((agent) => agent.spec.id === "claude-code");
    expect(claude).toMatchObject({
      enabled: false,
      ownDefinition: { command: "claude", variable: "VISUAL", path: "~/.zshrc", line: 2 },
    });
  });

  it("tient pour branché l'agent que la personne a elle-même mené à Requigami", async () => {
    const mine = `alias claude='VISUAL="rp edit" /Users/ada/.claude/local/claude'\n`;
    const ports = memoryPorts({ [ZSHRC]: mine }, {});
    const status = await readAgentsStatus(ports, environment, { agents: AGENTS });
    expect(status.agents.find((agent) => agent.spec.id === "claude-code")).toMatchObject({
      enabled: true,
      ownDefinition: { line: 1 },
    });
    // Sa ligne à elle : la désactiver ici ne la retire pas.
    await setAgentsEnabled(ports, environment, ["claude-code"], false, { agents: AGENTS });
    expect(ports.files[ZSHRC]).toBe(mine);
  });
});

describe("activer et désactiver", () => {
  it("écrit un seul bloc, et garde le reste du fichier", async () => {
    const ports = memoryPorts(
      { [ZSHRC]: "export PATH=x\n" },
      { codex: "/opt/homebrew/bin/codex", claude: "/Users/ada/.local/bin/claude" },
    );
    await setAgentsEnabled(ports, environment, ["claude-code"], true, { agents: AGENTS });
    await setAgentsEnabled(ports, environment, ["codex"], true, { agents: AGENTS });
    expect(ports.files[ZSHRC]).toBe(
      [
        "export PATH=x",
        "",
        "# >>> requigami agents >>>",
        'function claude { VISUAL="rp edit" command claude "$@"; }',
        'function codex { VISUAL="rp edit" command codex "$@"; }',
        "# <<< requigami agents <<<",
        "",
      ].join("\n"),
    );

    await setAgentsEnabled(ports, environment, ["codex", "claude-code"], false, { agents: AGENTS });
    expect(ports.files[ZSHRC]).toBe("export PATH=x\n");
  });

  it("refuse de passer devant une définition de la personne, sans rien écrire", async () => {
    const mine = "codex() { echo perso; }\n";
    const ports = memoryPorts({ [ZSHRC]: mine }, { codex: "/opt/homebrew/bin/codex" });
    await expect(
      setAgentsEnabled(ports, environment, ["claude-code", "codex"], true, { agents: AGENTS }),
    ).rejects.toMatchObject({
      errorCode: "agents.command_defined",
      params: { command: "codex", path: "~/.zshrc", line: 1 },
    });
    expect(ports.files[ZSHRC]).toBe(mine);
  });

  it("n'écrit pas quand il n'y a rien à changer", async () => {
    const ports = memoryPorts({ [ZSHRC]: "export PATH=x\n" }, {});
    const writeText = vi.spyOn(ports, "writeText");
    await setAgentsEnabled(ports, environment, ["codex"], false, { agents: AGENTS });
    expect(writeText).not.toHaveBeenCalled();
    await setAgentsEnabled(ports, environment, ["codex"], true, { agents: AGENTS });
    await setAgentsEnabled(ports, environment, ["codex"], true, { agents: AGENTS });
    expect(writeText).toHaveBeenCalledOnce();
  });

  it("rend à un profil Windows la marque que PowerShell 5.1 y lit", async () => {
    const ports = memoryPorts({ [ZSHRC]: "\uFEFFexport PATH=x\n" }, {});
    await setAgentsEnabled(ports, environment, ["codex"], true, { agents: AGENTS });
    expect(ports.files[ZSHRC]).toMatch(/^\uFEFFexport PATH=x\n\n# >>> requigami agents >>>\n/);
  });

  it("refuse un bloc abîmé plutôt que d'en deviner la fin", async () => {
    const damaged = "# >>> requigami agents >>>\nexport PATH=x\n";
    const ports = memoryPorts({ [ZSHRC]: damaged }, {});
    await expect(
      setAgentsEnabled(ports, environment, ["codex"], true, { agents: AGENTS }),
    ).rejects.toMatchObject({ errorCode: "shell.block_damaged", params: { line: 1 } });
    expect(ports.files[ZSHRC]).toBe(damaged);
  });

  it("écrit pour le shell demandé, pas seulement pour celui de SHELL", async () => {
    const ports = memoryPorts({}, { codex: "/usr/bin/codex" });
    const status = await setAgentsEnabled(ports, environment, ["codex"], true, {
      agents: AGENTS,
      shell: "fish",
    });
    expect(status.shell?.displayFile).toBe("~/.config/fish/config.fish");
    expect(ports.files["/Users/ada/.config/fish/config.fish"]).toContain(
      'function codex --wraps codex; VISUAL="rp edit" command codex $argv; end',
    );
  });

  it("refuse un agent qui n'ouvre pas d'éditeur, et un shell inconnu", async () => {
    const ports = memoryPorts({}, {});
    await expect(
      setAgentsEnabled(ports, environment, ["other"], true, { agents: AGENTS }),
    ).rejects.toMatchObject({ errorCode: "agents.unsupported" });
    await expect(
      setAgentsEnabled(ports, { ...environment, env: { SHELL: "/bin/tcsh" } }, ["codex"], true, {
        agents: AGENTS,
      }),
    ).rejects.toBeInstanceOf(RequigamiError);
  });
});
