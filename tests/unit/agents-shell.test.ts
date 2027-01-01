import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_MARKS,
  commandState,
  connectingLines,
  detectShellKind,
  displayPath,
  shellTarget,
  withAgents,
  withoutAgents,
  wrapperLine,
  type WrappedAgent,
} from "@/agents/shell.js";
import { KNOWN_SHELLS, type KnownShell, type ShellEnvironment } from "@/shell/detector.js";
import { parseShellFile } from "@/shell/startup-file.js";

const mac = (shell?: string): ShellEnvironment => ({
  env: { SHELL: shell },
  platform: "darwin",
  home: "/Users/ada",
});

const CODEX: WrappedAgent = { command: "codex", variable: "VISUAL" };
const CLAUDE: WrappedAgent = { command: "claude", variable: "VISUAL" };

const parse = (text: string) => parseShellFile(text, AGENT_MARKS, "/Users/ada/.zshrc");
const state = (text: string, shell: KnownShell = "zsh", agent = CODEX) =>
  commandState(parse(text), shell, agent);

describe("le shell de l'utilisateur", () => {
  it("se lit dans SHELL, et vaut PowerShell sous Windows faute de mieux", () => {
    expect(detectShellKind(mac("/bin/zsh"))).toBe("zsh");
    expect(detectShellKind(mac("/opt/homebrew/bin/bash"))).toBe("bash");
    expect(detectShellKind(mac("/usr/local/bin/fish"))).toBe("fish");
    expect(detectShellKind(mac("/usr/local/bin/pwsh"))).toBe("powershell");
    expect(detectShellKind({ env: {}, platform: "win32", home: "C:\\Users\\ada" })).toBe(
      "powershell",
    );
    expect(detectShellKind(mac("/bin/tcsh"))).toBeNull();
    expect(detectShellKind(mac())).toBeNull();
  });

  it("nomme le fichier de démarrage comme `rp alias`, et comme on l'écrit", () => {
    expect(shellTarget("zsh", mac())).toEqual({
      kind: "zsh",
      file: "/Users/ada/.zshrc",
      displayFile: "~/.zshrc",
    });
    const moved = { ...mac(), env: { ZDOTDIR: "/Users/ada/.config/zsh" } };
    expect(shellTarget("zsh", moved)?.displayFile).toBe("~/.config/zsh/.zshrc");
    // Une fenêtre de terminal sur Mac ouvre un shell de connexion.
    expect(shellTarget("bash", mac())?.displayFile).toBe("~/.bash_profile");
    expect(shellTarget("bash", { ...mac(), platform: "linux" })?.displayFile).toBe("~/.bashrc");
    expect(shellTarget("fish", mac())?.displayFile).toBe("~/.config/fish/config.fish");
    expect(
      shellTarget("powershell", {
        env: {
          PSModulePath:
            "C:\\Users\\ada\\Documents\\PowerShell\\Modules;C:\\Program Files\\PowerShell\\Modules",
        },
        platform: "win32",
        home: "C:\\Users\\ada",
      })?.displayFile,
    ).toBe("~\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1");
    expect(shellTarget("zsh", { env: {}, platform: "darwin", home: undefined })).toBeNull();
  });

  it("raccourcit le dossier personnel en ~, et laisse les autres chemins tels quels", () => {
    expect(displayPath("/Users/ada/.local/bin/claude", "/Users/ada")).toBe("~/.local/bin/claude");
    expect(displayPath("/opt/homebrew/bin/codex", "/Users/ada")).toBe("/opt/homebrew/bin/codex");
    expect(displayPath("/Users/adam/bin/codex", "/Users/ada")).toBe("/Users/adam/bin/codex");
  });
});

describe("les lignes qui branchent un agent", () => {
  it("donnent VISUAL à cet agent seulement, dans la syntaxe de chaque shell", () => {
    expect(wrapperLine("zsh", "codex")).toBe(
      'function codex { VISUAL="rp edit" command codex "$@"; }',
    );
    expect(wrapperLine("bash", "claude")).toBe(
      'function claude { VISUAL="rp edit" command claude "$@"; }',
    );
    expect(wrapperLine("fish", "codex")).toBe(
      'function codex --wraps codex; VISUAL="rp edit" command codex $argv; end',
    );
    // Crush reads only EDITOR: its line names that variable instead.
    expect(wrapperLine("zsh", "crush", "EDITOR")).toBe(
      'function crush { EDITOR="rp edit" command crush "$@"; }',
    );
    const powershell = wrapperLine("powershell", "codex");
    expect(powershell).toMatch(/^function codex \{/);
    // The session keeps its own editor afterwards.
    expect(powershell).toContain("finally { $env:VISUAL = $previous }");
  });

  it("se donnent à coller avec leurs marques, sauf quand le fichier a déjà les siennes", () => {
    const line = wrapperLine("zsh", "codex");
    expect(connectingLines("zsh", [CODEX], false)).toBe(
      `# >>> requigami agents >>>\n${line}\n# <<< requigami agents <<<`,
    );
    expect(connectingLines("zsh", [CODEX], true)).toBe(line);
  });
});

describe("ce que le fichier dit d'un agent", () => {
  it.each(KNOWN_SHELLS)("relit en %s ce que Requigami y a écrit", (shell) => {
    const text = withAgents(parse("export PATH=x\n"), shell, [CODEX]);
    expect(state(text, shell)).toEqual({ kind: "connected" });
    expect(state(text, shell, CLAUDE)).toEqual({ kind: "free" });
  });

  it("reconnaît la ligne copiée puis collée sans les marques", () => {
    expect(state(`export PATH=x\n${wrapperLine("zsh", "codex")}\n`)).toEqual({
      kind: "connected",
    });
  });

  it("ne prend pas un commentaire pour une ligne", () => {
    expect(state(`# ${wrapperLine("zsh", "codex")}\n# alias codex=autre\n`)).toEqual({
      kind: "free",
    });
  });

  it.each(['alias codex="codex --yolo"', "alias codex='TERM=xterm codex'"])(
    "laisse %s, qui lance encore codex",
    (alias) => {
      expect(state(`${alias}\n`)).toEqual({ kind: "free" });
    },
  );

  it.each([
    'alias codex="/opt/codex/bin/codex"',
    "alias codex=codium",
    "codex() { echo perso; }",
    "function codex { echo perso; }",
  ])("ne remplace pas %s, et dit où elle est", (definition) => {
    expect(state(`export PATH=x\n${definition}\n`)).toEqual({
      kind: "own",
      line: 2,
      connected: false,
    });
  });

  it.each([
    `alias codex='VISUAL="rp edit" /opt/codex/bin/codex'`,
    'codex() {\n  VISUAL="rp edit" command codex "$@"\n}',
    `alias codex='VISUAL="reprompt edit" /opt/codex/bin/codex'`,
  ])("voit que %s mène déjà à Requigami", (definition) => {
    expect(state(`${definition}\n`)).toEqual({ kind: "own", line: 1, connected: true });
    expect(state(`# codex : rp edit\n${definition.split("\n")[0] ?? ""}\n`).kind).toBe("own");
  });

  it("tient tout alias pour une définition là où il remplacerait la ligne", () => {
    // fish en fait une fonction ; PowerShell le lit avant les fonctions.
    const own = { kind: "own", line: 1, connected: false };
    expect(state('alias codex "codex --yolo"\n', "fish")).toEqual(own);
    expect(state("Set-Alias codex codium\n", "powershell")).toEqual(own);
  });
});

describe("brancher et débrancher", () => {
  it("ajoute à la fin, après une ligne vide, et se retire sans rien laisser", () => {
    for (const original of ["", "export PATH=x\n", "export PATH=x"]) {
      const added = withAgents(parse(original), "zsh", [CODEX]);
      expect(added.endsWith(`${connectingLines("zsh", [CODEX], false)}\n`)).toBe(true);
      expect(withoutAgents(parse(added), "zsh", [CODEX])).toBe(
        original === "export PATH=x" ? "export PATH=x\n" : original,
      );
    }
  });

  it("complète le bloc déjà là, sans toucher au reste ni se répéter", () => {
    const one = connectingLines("zsh", [CODEX], false);
    const both = connectingLines("zsh", [CODEX, CLAUDE], false);
    const around = (block: string): string => `alias ll="ls -l"\n\n${block}\nexport EDITOR=vim\n`;

    const completed = withAgents(parse(around(one)), "zsh", [CODEX, CLAUDE]);
    expect(completed).toBe(around(both));
    expect(withAgents(parse(completed), "zsh", [CODEX, CLAUDE])).toBe(completed);
    expect(withoutAgents(parse(completed), "zsh", [CLAUDE])).toBe(around(one));
  });

  it("garde ce que la personne a écrit dans le bloc", () => {
    const { beginMarker, endMarker } = AGENT_MARKS;
    const text = [beginMarker, "export MIEN=1", wrapperLine("zsh", "codex"), endMarker, ""].join(
      "\n",
    );
    expect(withoutAgents(parse(text), "zsh", [CODEX])).toBe(
      [beginMarker, "export MIEN=1", endMarker, ""].join("\n"),
    );
  });

  it("retire aussi la ligne collée hors du bloc", () => {
    const text = `export PATH=x\n${wrapperLine("zsh", "codex")}\nexport EDITOR=vim\n`;
    expect(withoutAgents(parse(text), "zsh", [CODEX])).toBe("export PATH=x\nexport EDITOR=vim\n");
  });

  it("ne change rien à un fichier qui n'en a pas quand on les retire", () => {
    expect(withoutAgents(parse("export PATH=x\n"), "zsh", [CODEX])).toBe("export PATH=x\n");
  });
});

/**
 * La personne lance `codex` par un alias du même nom : `alias codex="codex --yolo"`.
 *
 * Écrite `codex() { … }`, la ligne de Requigami arrêtait la lecture du fichier à
 * cet endroit, dans chaque nouveau terminal. Un vrai shell est seul à le dire.
 */
describe("à côté d'un alias du même nom, dans un vrai shell", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  it.each([
    { shell: "zsh" as const, program: "/bin/zsh", start: "" },
    // Un bash interactif développe les alias ; un script doit le demander.
    { shell: "bash" as const, program: "/bin/bash", start: "shopt -s expand_aliases\n" },
  ])("$shell lit le fichier jusqu'au bout et passe par l'alias", ({ shell, program, start }) => {
    if (process.platform === "win32" || !existsSync(program)) return;
    const folder = mkdtempSync(path.join(os.tmpdir(), "rq-alias-"));
    folders.push(folder);
    const bin = path.join(folder, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "codex"), '#!/bin/sh\necho "$VISUAL|$*"\n');
    chmodSync(path.join(bin, "codex"), 0o755);
    const file = path.join(folder, "demarrage");
    writeFileSync(file, withAgents(parse('alias codex="codex --yolo"\n'), shell, [CODEX]));
    const script = path.join(folder, "session");
    writeFileSync(script, `${start}. ${file}\necho lu\ncodex bonjour\n`);

    const printed = execFileSync(program, [script], {
      env: { HOME: folder, PATH: `${bin}:/usr/bin:/bin` },
      encoding: "utf8",
    });

    expect(printed).toBe("lu\nrp edit|--yolo bonjour\n");
  });
});
