import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDesktopAgents,
  loginShellVariables,
  unseenAnnouncements,
  withAnnouncementSeen,
  type TerminalVariables,
} from "@/apps/desktop/main/agents.js";
import type { Config } from "@/config/schema.js";
import { commandName } from "@/i18n/command-name.js";

/**
 * Réglages › Agents IA côté processus principal, sur un vrai disque : un
 * dossier personnel temporaire et un PATH qui ne contient que de faux agents.
 *
 * Le système décrit est celui qui exécute l'essai. Sur un disque Windows, un
 * chemin contient « : », qui sépare les dossiers du PATH partout ailleurs : un
 * macOS simulé n'y trouvait aucun agent.
 */
const platform = process.platform === "win32" ? "win32" : "darwin";

/** Avant la 0.7.0, `rp` venait de Reqraft : npm refuse les deux paquets à la fois. */
const REPLACE = "npm uninstall -g @reqraft/cli; npm install -g requigami";

/** Un chemin du dossier personnel, tel que l'application le montre. */
const shown = (...parts: string[]): string => ["~", ...parts].join(path.sep);

let home: string;

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function fakeExecutable(directory: string, name: string): Promise<void> {
  const file = path.join(directory, name);
  await writeFile(file, "#!/bin/sh\necho 0.7.0\n", "utf8");
  await chmod(file, 0o755);
}

async function setup(
  installed: string[],
  found: TerminalVariables = {},
  version: string | null = "0.7.0",
) {
  home = await mkdtemp(path.join(os.tmpdir(), "rq-agents-"));
  const bin = path.join(home, "bin");
  await mkdir(bin);
  for (const name of installed) await fakeExecutable(bin, name);
  await writeFile(path.join(home, ".zshrc"), "export PATH=x\n", "utf8");
  const copied: string[] = [];
  const remembered: string[] = [];
  // Tenu par une autre application, le presse-papiers garde son texte sans rien dire.
  const clipboard = {
    accepts: true,
    writeText: (text: string) => {
      if (clipboard.accepts) copied.push(text);
    },
    readText: () => copied.at(-1) ?? "",
  };
  const agents = createDesktopAgents({
    env: { SHELL: "/bin/zsh" },
    platform,
    home,
    locale: () => "fr",
    clipboard,
    captureService: { rememberCopy: (text) => remembered.push(text) },
    terminalVariables: () => Promise.resolve({ PATH: bin, ...found }),
    cliVersion: () => Promise.resolve(version),
  });
  return { agents, clipboard, copied, remembered, zshrc: path.join(home, ".zshrc") };
}

describe("les agents vus de l'application", () => {
  it("trouve rp et les agents par le PATH du shell, et les présente avec ~", async () => {
    const { agents } = await setup(["rp", "codex"]);
    const state = await agents.state();
    expect(state.cli).toEqual({
      installed: true,
      version: "0.7.0",
      path: shown("bin", "rp"),
      updateCommand: null,
    });
    expect(state.shell).toEqual({ name: "zsh", file: "~/.zshrc" });
    const codex = state.agents.find((agent) => agent.id === "codex");
    expect(codex).toMatchObject({
      path: shown("bin", "codex"),
      enabled: false,
      supported: true,
    });
    expect(codex?.line).toBe('function codex { VISUAL="rp edit" command codex "$@"; }');
    expect(state.agentPrompt).toContain(`${commandName()} agents --enable --yes`);
  });

  it("sans rp, donne la commande d'installation", async () => {
    const { agents } = await setup(["codex"]);
    expect((await agents.state()).cli).toEqual({
      installed: false,
      installCommand: "npm install -g requigami",
    });
  });

  it("active puis désactive dans le vrai fichier, sans toucher au reste", async () => {
    const { agents, zshrc } = await setup(["rp", "codex"]);
    const enabled = await agents.setEnabled("codex", true);
    expect(enabled.agents.find((agent) => agent.id === "codex")?.enabled).toBe(true);
    expect(await readFile(zshrc, "utf8")).toContain("# >>> requigami agents >>>");
    await agents.setEnabled("codex", false);
    expect(await readFile(zshrc, "utf8")).toBe("export PATH=x\n");
  });

  // La 0.6.5 prend « edit » pour un texte à réécrire et rend le brouillon tel quel.
  it.each([
    { version: "0.6.5", updateCommand: REPLACE },
    { version: "0.7.0", updateCommand: null },
    { version: "1.0.0", updateCommand: null },
    { version: null, updateCommand: null },
    { version: "rp, un autre programme", updateCommand: null },
  ])("rp en version $version : mise à jour $updateCommand", async ({ version, updateCommand }) => {
    const { agents } = await setup(["rp", "codex"], {}, version);
    expect((await agents.state()).cli).toMatchObject({ installed: true, version, updateCommand });
  });

  it("active deux agents à la fois sans perdre l'un des deux", async () => {
    const { agents, zshrc } = await setup(["rp", "codex", "claude"]);
    await Promise.all([agents.setEnabled("codex", true), agents.setEnabled("claude-code", true)]);
    const text = await readFile(zshrc, "utf8");
    expect(text).toContain("function codex {");
    expect(text).toContain("function claude {");
  });

  it("reste utilisable après une activation refusée", async () => {
    const { agents, zshrc } = await setup(["rp", "codex", "claude"]);
    await writeFile(zshrc, "codex() { echo perso; }\n", "utf8");
    await expect(agents.setEnabled("codex", true)).rejects.toMatchObject({
      errorCode: "agents.command_defined",
    });
    await agents.setEnabled("claude-code", true);
    expect(await readFile(zshrc, "utf8")).toContain("function claude {");
  });

  it("écrit là où le terminal lit, quand la personne a déplacé ses fichiers", async () => {
    const moved = await mkdtemp(path.join(os.tmpdir(), "rq-agents-zsh-"));
    try {
      const { agents, zshrc } = await setup(["rp", "codex"], { ZDOTDIR: moved });
      const { shell } = await agents.setEnabled("codex", true);
      expect(shell?.file).toBe(`${moved}/.zshrc`);
      expect(await readFile(`${moved}/.zshrc`, "utf8")).toContain("function codex {");
      expect(await readFile(zshrc, "utf8")).toBe("export PATH=x\n");
    } finally {
      await rm(moved, { recursive: true, force: true });
    }
  });

  it("dit pourquoi une commande définie par la personne ne s'active pas ici", async () => {
    const { agents, zshrc } = await setup(["rp", "codex"]);
    const codex = async () => (await agents.state()).agents.find((agent) => agent.id === "codex");

    await writeFile(zshrc, "codex() { echo perso; }\n", "utf8");
    expect(await codex()).toMatchObject({ enabled: false, supported: true });
    expect((await codex())?.reason).toContain("déjà défini ligne 1 de ~");

    await writeFile(zshrc, `alias codex='VISUAL="rp edit" /opt/codex'\n`, "utf8");
    expect(await codex()).toMatchObject({ enabled: true });
    expect((await codex())?.reason).toContain("passe déjà par Requigami");
  });

  it("dit ce qui manque à un agent, sans répéter qu'il n'est pas pris en charge", async () => {
    const { agents } = await setup(["rp", "qwen", "cursor-agent", "goose"]);
    const { agents: found } = await agents.state();
    const said = found.filter((agent) => !agent.supported && agent.path !== null);
    expect(said.map((agent) => [agent.label, agent.reason])).toEqual([
      ["Qwen Code", "N'accepte qu'un éditeur sans argument."],
      ["Cursor CLI", "Pas encore vérifié avec Requigami."],
      ["goose", "Son éditeur envoie le prompt sans le rendre."],
    ]);
  });

  it("copie ce qu'on lui nomme, et rien d'autre", async () => {
    const { agents, copied, remembered } = await setup(["rp", "codex"]);
    await agents.copy({ what: "install" });
    await agents.copy({ what: "prompt" });
    await agents.copy({ what: "line", id: "codex" });
    expect(copied[0]).toBe("npm install -g requigami");
    expect(copied[1]).toContain(`${commandName()} agents --enable --yes`);
    expect(copied[2]).toBe('function codex { VISUAL="rp edit" command codex "$@"; }');
    // La capture suivante ne doit pas les prendre pour une sélection.
    expect(remembered).toEqual(copied);
    await expect(agents.copy({ what: "line", id: "inconnu" })).rejects.toMatchObject({
      errorCode: "agents.unknown",
    });
  });

  it("copie, pour un rp de Reqraft, la commande qui le retire d'abord", async () => {
    const { agents, copied } = await setup(["rp", "codex"], {}, "0.6.5");
    await agents.copy({ what: "install" });
    expect(copied).toEqual([REPLACE]);
  });

  it("dit qu'une copie n'a pas abouti", async () => {
    const { agents, clipboard, remembered } = await setup(["rp", "codex"]);
    clipboard.accepts = false;
    await expect(agents.copy({ what: "install" })).rejects.toMatchObject({
      errorCode: "clipboard.write_failed",
    });
    expect(remembered).toEqual([]);
  });
});

describe("ce que le terminal sait et que l'application ignore", () => {
  /** Un shell de connexion bavard, dont les fichiers règlent `variables`. */
  async function fakeShell(variables: string): Promise<string> {
    home = await mkdtemp(path.join(os.tmpdir(), "rq-shell-"));
    const file = path.join(home, "zsh");
    await writeFile(
      file,
      `#!/bin/sh\necho "Bienvenue"\n${variables}\neval "$2"\necho "Au revoir"\n`,
      "utf8",
    );
    await chmod(file, 0o755);
    return file;
  }

  it.skipIf(process.platform === "win32")("se demande à son shell, en une fois", async () => {
    const SHELL = await fakeShell("PATH=/opt/agents:/usr/bin ZDOTDIR=/ailleurs/zsh");
    expect(await loginShellVariables({ SHELL, PATH: "/usr/bin:/bin" }, "darwin", home)).toEqual({
      PATH: "/opt/agents:/usr/bin",
      ZDOTDIR: "/ailleurs/zsh",
      XDG_CONFIG_HOME: "",
    });
  });

  it("vaut le PATH de l'application et les dossiers usuels quand ce shell ne répond pas", async () => {
    home = path.join(os.tmpdir(), "rq-shell-absent");
    const SHELL = path.join(home, "zsh");
    expect(await loginShellVariables({ SHELL, PATH: "/usr/bin" }, "darwin", home)).toEqual({
      PATH: `/usr/bin:/opt/homebrew/bin:/usr/local/bin:${home}/.local/bin`,
    });
  });
});

describe("les annonces", () => {
  it("ne montrent chaque nouveauté qu'une fois", () => {
    const fresh = {} as Config;
    expect(unseenAnnouncements(fresh)).toEqual(["agents"]);
    const seen = withAnnouncementSeen(fresh, "agents");
    expect(unseenAnnouncements(seen)).toEqual([]);
    expect(withAnnouncementSeen(seen, "agents").desktopAnnouncementsSeen).toEqual(["agents"]);
  });
});
