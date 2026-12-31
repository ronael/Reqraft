import { afterEach, describe, expect, it, beforeEach } from "vitest";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { commandName } from "@/i18n/command-name.js";
import { listAliases, removeAlias, setAlias } from "@/apps/cli/aliases/manager.js";
import { runAlias } from "@/apps/cli/commands/aliases.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

function captureOutput(): {
  output: { log(message: string): void; error(message: string): void };
  logs: string[];
  errors: string[];
} {
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    output: {
      log(message: string): void {
        logs.push(message);
      },
      error(message: string): void {
        errors.push(message);
      },
    },
    logs,
    errors,
  };
}

describe("alias manager on temporary files", () => {
  let tempDir: string;
  let configPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "rp-alias-"));
    configPath = path.join(tempDir, ".bashrc");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("sets a new alias", async () => {
    const operation = await setAlias(configPath, "bash", "p", false);
    expect(operation.added).toContain("p");
    const content = readFileSync(configPath, "utf8");
    expect(content).toContain('alias p="rp"');
    expect(content).toContain("# >>> rp aliases >>>");
    expect(content).toContain("# <<< rp aliases <<<");
  });

  it("sets a second alias without overwriting the first", async () => {
    await setAlias(configPath, "bash", "p", false);
    await setAlias(configPath, "bash", "ask", false);
    const content = readFileSync(configPath, "utf8");
    expect(content).toContain('alias p="rp"');
    expect(content).toContain('alias ask="rp"');
  });

  it("lists aliases", async () => {
    await setAlias(configPath, "bash", "p", false);
    await setAlias(configPath, "bash", "ask", false);
    const aliases = await listAliases(configPath, "bash");
    expect(aliases).toContain("p");
    expect(aliases).toContain("ask");
  });

  it("removes an alias", async () => {
    await setAlias(configPath, "bash", "p", false);
    await removeAlias(configPath, "bash", "p", false);
    const aliases = await listAliases(configPath, "bash");
    expect(aliases).not.toContain("p");
  });

  it("preserves external content", async () => {
    const existing = "# existing config\nexport PATH=...\n";
    writeFileSync(configPath, existing, "utf8");
    await setAlias(configPath, "bash", "p", false);
    const content = readFileSync(configPath, "utf8");
    expect(content).toContain("# existing config");
    expect(content).toContain("export PATH=...");
    expect(content).toContain('alias p="rp"');
  });

  it("leaves alone a file that is not UTF-8, as Windows PowerShell writes it", async () => {
    const utf16 = Buffer.from("\uFEFFSet-Location 'D:\\Été'\r\n", "utf16le");
    writeFileSync(configPath, utf16);

    await expect(setAlias(configPath, "powershell", "p", false)).rejects.toMatchObject({
      errorCode: "alias.file_encoding",
      params: { path: configPath, line: 1 },
    });
    expect(readFileSync(configPath)).toEqual(utf16);
  });

  it.each([
    {
      encoding: "Windows-1252",
      bytes: Buffer.from("A=1\n# R\xe9glages\nB=2\n", "latin1"),
      line: 2,
    },
    // Without its mark, UTF-16 made of plain letters is valid UTF-8, full of zeros.
    { encoding: "UTF-16 with no mark", bytes: Buffer.from("A=1\n", "utf16le"), line: 1 },
  ])("names the line that is not UTF-8: $encoding", async ({ bytes, line }) => {
    writeFileSync(configPath, bytes);

    for (const change of [setAlias, removeAlias]) {
      await expect(change(configPath, "bash", "p", false)).rejects.toMatchObject({
        errorCode: "alias.file_encoding",
        params: { path: configPath, line },
      });
    }
    await expect(listAliases(configPath, "bash")).rejects.toMatchObject({
      errorCode: "alias.file_encoding",
    });
    expect(readFileSync(configPath)).toEqual(bytes);
  });

  it("keeps the mark Windows PowerShell needs to read accents", async () => {
    const original = "\uFEFF# Réglages\r\n";
    writeFileSync(configPath, original, "utf8");

    await setAlias(configPath, "powershell", "p", false);
    expect(readFileSync(configPath, "utf8")).toMatch(/^\uFEFF# Réglages\r\n\n# >>> rp aliases >>>/);

    await removeAlias(configPath, "powershell", "p", false);
    expect(readFileSync(configPath, "utf8")).toBe(original);
  });

  it("supports dry-run", async () => {
    const operation = await setAlias(configPath, "bash", "p", true);
    expect(operation.added).toContain("p");
    expect(() => readFileSync(configPath, "utf8")).toThrow();
  });

  it.each([
    { folder: "/home/me", reload: "source /home/me/.zshrc" },
    { folder: "/home/me/My dotfiles", reload: "source '/home/me/My dotfiles/.zshrc'" },
    { folder: "/home/o'neil", reload: String.raw`source '/home/o'\''neil/.zshrc'` },
    // Git Bash gives a program the account's folder in the way of Windows.
    { folder: String.raw`C:\Users\me`, reload: String.raw`source 'C:\Users\me/.zshrc'` },
  ])("gives a command that reads the file again: $reload", async ({ folder, reload }) => {
    for (const shell of ["bash", "zsh", "fish"] as const) {
      const { reloadCommand } = await setAlias(`${folder}/.zshrc`, shell, "p", true);
      expect(reloadCommand).toBe(reload);
    }
  });

  it("rejects invalid aliases", async () => {
    await expect(setAlias(configPath, "bash", "", false)).rejects.toMatchObject({
      errorCode: "alias.name_empty",
    });
    await expect(setAlias(configPath, "bash", "rp", false)).rejects.toMatchObject({
      errorCode: "alias.name_reserved",
      params: { name: "rp" },
    });
    // Every shell reads what begins with a dash as an option of its own command.
    for (const name of ["a b", "-p"]) {
      await expect(setAlias(configPath, "bash", name, false)).rejects.toMatchObject({
        errorCode: "alias.name_invalid",
        params: { name },
      });
    }
  });

  // The alias was announced as added, then every new window opened on an error.
  // PowerShell reads `GP` as `gp`, and `RM` as the `rm` that no shell may lose.
  it.each([
    { shell: "powershell", name: "gp" },
    { shell: "powershell", name: "GP" },
    { shell: "powershell", name: "where" },
    { shell: "powershell", name: "123" },
    { shell: "powershell", name: "RM" },
    { shell: "fish", name: "test" },
    // `test -f notes.txt` would send that file, and `do` would break every loop.
    { shell: "bash", name: "test" },
    { shell: "bash", name: "done" },
    { shell: "bash", name: "coproc" },
    { shell: "bash", name: "source" },
    { shell: "zsh", name: "do" },
    { shell: "zsh", name: "if" },
    { shell: "zsh", name: "foreach" },
    // `export OPENAI_API_KEY=…` would send the key.
    { shell: "zsh", name: "export" },
  ] as const)("refuses $name in $shell, which keeps it for itself", async ({ shell, name }) => {
    await expect(setAlias(configPath, shell, name)).rejects.toMatchObject({
      errorCode: "alias.name_reserved",
      params: { name },
    });
    expect(() => readFileSync(configPath)).toThrow();
  });

  it.each([
    { shell: "zsh", name: "gp" },
    { shell: "zsh", name: "r" },
    { shell: "bash", name: "ask" },
    { shell: "fish", name: "gp" },
    { shell: "powershell", name: "test" },
  ] as const)("accepts $name in $shell, which leaves it free", async ({ shell, name }) => {
    await expect(setAlias(configPath, shell, name, true)).resolves.toMatchObject({ added: [name] });
  });

  it("rejects duplicate aliases", async () => {
    await setAlias(configPath, "bash", "p", false);
    await expect(setAlias(configPath, "bash", "p", false)).rejects.toMatchObject({
      errorCode: "alias.exists",
      params: { name: "p", path: configPath },
    });
  });
});

describe("a shell file the person edits too", () => {
  const BEGIN = "# >>> rp aliases >>>";
  const END = "# <<< rp aliases <<<";
  let tempDir: string;
  let configPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "rp-alias-shared-"));
    configPath = path.join(tempDir, ".zshrc");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  function fileOf(...lines: string[]): string {
    return `${lines.join("\n")}\n`;
  }

  const TUNED = ['alias p="rp --level minimal --copy"', "# my own", "  export RP_LEVEL=minimal"];

  it("keeps the lines of the block it did not write", async () => {
    writeFileSync(configPath, fileOf(BEGIN, ...TUNED, 'alias ask="rp"', END));

    await setAlias(configPath, "zsh", "r");
    expect(readFileSync(configPath, "utf8")).toBe(
      fileOf(BEGIN, ...TUNED, 'alias ask="rp"', 'alias r="rp"', END),
    );

    await removeAlias(configPath, "zsh", "ask");
    await removeAlias(configPath, "zsh", "r");
    // The block is not empty: it still holds the person's own lines.
    expect(readFileSync(configPath, "utf8")).toBe(fileOf(BEGIN, ...TUNED, END));
  });

  it.each([
    { file: "blank lines at both ends", content: "\n\n  export A=1\n\n\n" },
    { file: "Windows line endings", content: "export A=1\r\nexport B=2\r\n" },
    { file: "spaces at the end of the last line", content: "export A=1\nPS1='>  \n'  \n" },
    { file: "nothing but a comment", content: "# mine\n" },
  ])("gives back the file as it was once its alias is removed: $file", async ({ content }) => {
    writeFileSync(configPath, content);

    await setAlias(configPath, "zsh", "p");
    expect(readFileSync(configPath, "utf8")).toBe(
      `${content}\n${fileOf(BEGIN, 'alias p="rp"', END)}`,
    );

    await removeAlias(configPath, "zsh", "p");
    expect(readFileSync(configPath, "utf8")).toBe(content);
  });

  it("leaves what surrounds its block as it is", async () => {
    const before = "export A=1\n\n\n";
    const after = "\n\n  export B=2\n\n";
    writeFileSync(configPath, `${before}${fileOf(BEGIN, 'alias p="rp"', END)}${after}`);

    await setAlias(configPath, "zsh", "q");

    expect(readFileSync(configPath, "utf8")).toBe(
      `${before}${fileOf(BEGIN, 'alias p="rp"', 'alias q="rp"', END)}${after}`,
    );
  });

  it("ends the last line before adding its block", async () => {
    writeFileSync(configPath, "export A=1");

    await setAlias(configPath, "zsh", "p");

    expect(readFileSync(configPath, "utf8")).toBe(
      fileOf("export A=1", "", BEGIN, 'alias p="rp"', END),
    );
  });

  it("does not take a sentence about its block for the block", async () => {
    const original = fileOf(`# remove "${BEGIN}" one day`, "export A=1", `echo "${END}"`);
    writeFileSync(configPath, original);

    await setAlias(configPath, "zsh", "p");
    await removeAlias(configPath, "zsh", "p");

    expect(readFileSync(configPath, "utf8")).toBe(original);
  });

  it.each([
    {
      damage: "its last line is gone",
      lines: ["export A=1", BEGIN, 'alias p="rp"', "export B=2", 'alias ll="ls -la"'],
      line: 2,
    },
    {
      damage: "its first line is gone",
      lines: ["export A=1", 'alias p="rp"', END, "export B=2"],
      line: 3,
    },
    {
      damage: "an earlier version added a second block after an open one",
      lines: [BEGIN, 'alias p="rp"', "export B=2", BEGIN, 'alias q="rp"', END],
      line: 1,
    },
    {
      damage: "there are two blocks",
      lines: [BEGIN, 'alias p="rp"', END, "export B=2", BEGIN, 'alias q="rp"', END],
      line: 5,
    },
    { damage: "its two marks are swapped", lines: ["", END, "export B=2", BEGIN], line: 2 },
  ])("writes nothing when $damage, and names the line", async ({ lines, line }) => {
    const original = fileOf(...lines);
    writeFileSync(configPath, original);
    const refusal = { errorCode: "alias.block_damaged", params: { path: configPath, line } };

    await expect(setAlias(configPath, "zsh", "r")).rejects.toMatchObject(refusal);
    await expect(removeAlias(configPath, "zsh", "p")).rejects.toMatchObject(refusal);
    await expect(listAliases(configPath, "zsh")).rejects.toMatchObject(refusal);

    expect(readFileSync(configPath, "utf8")).toBe(original);
  });

  it("repairs an alias written for PowerShell's own rp when it is set again", async () => {
    writeFileSync(
      configPath,
      fileOf(BEGIN, "Set-Alias -Name p -Value rp", "Set-Alias -Name q -Value rp", END),
    );

    await setAlias(configPath, "powershell", "p");

    expect(readFileSync(configPath, "utf8")).toBe(
      fileOf(BEGIN, "Set-Alias -Name p -Value reprompt", "Set-Alias -Name q -Value reprompt", END),
    );
  });

  it.skipIf(process.platform === "win32")(
    "writes behind a symbolic link, and leaves the link in place",
    async () => {
      const kept = path.join(tempDir, "dotfiles", "zshrc");
      mkdirSync(path.dirname(kept));
      writeFileSync(kept, "export A=1\n");
      symlinkSync(path.join("dotfiles", "zshrc"), configPath);

      await setAlias(configPath, "zsh", "p");

      expect(lstatSync(configPath).isSymbolicLink()).toBe(true);
      expect(readFileSync(kept, "utf8")).toContain('alias p="rp"');
      expect(readdirSync(path.dirname(kept))).toEqual(["zshrc"]);
    },
  );

  it.skipIf(process.platform === "win32").each([0o600, 0o644, 0o664])(
    "keeps the permissions of the file (%o)",
    async (mode) => {
      writeFileSync(configPath, "export A=1\n");
      chmodSync(configPath, mode);

      await setAlias(configPath, "zsh", "p");

      expect(statSync(configPath).mode & 0o777).toBe(mode);
    },
  );

  // Root may write anywhere: there is nothing to refuse.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "leaves alone a file its owner made read-only",
    async () => {
      writeFileSync(configPath, "export A=1\n");
      chmodSync(configPath, 0o444);

      await expect(setAlias(configPath, "zsh", "p")).rejects.toMatchObject({
        errorCode: "alias.file_unwritable",
        params: { path: configPath },
      });

      expect(readFileSync(configPath, "utf8")).toBe("export A=1\n");
      expect(readdirSync(tempDir)).toEqual([".zshrc"]);
    },
  );
});

describe("a name the file already gives a meaning to", () => {
  const BEGIN = "# >>> rp aliases >>>";
  const END = "# <<< rp aliases <<<";
  let tempDir: string;
  let configPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "rp-alias-taken-"));
    configPath = path.join(tempDir, "shell-file");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  function write(...lines: string[]): string {
    const content = `${lines.join("\n")}\n`;
    writeFileSync(configPath, content);
    return content;
  }

  it.each([
    { shell: "zsh", line: 'alias p="pnpm"' },
    { shell: "zsh", line: "alias -g p='pnpm'  # mine" },
    { shell: "bash", line: "command -v pnpm >/dev/null && alias p=pnpm" },
    { shell: "bash", line: "alias g='git' 'p=pnpm' # don't" },
    { shell: "fish", line: "alias p pnpm" },
    { shell: "fish", line: "alias --save p='pnpm'" },
    { shell: "powershell", line: "Set-Alias p pnpm" },
    { shell: "powershell", line: "New-Alias -Value pnpm -Name P" },
  ] as const)("names the $shell alias it takes the place of: $line", async ({ shell, line }) => {
    const original = write("# mine", `  ${line}`);

    const { replaced, content } = await setAlias(configPath, shell, "p", true);

    expect(replaced).toEqual([{ line: 2, text: line, inBlock: false }]);
    expect(content.startsWith(original)).toBe(true);
  });

  it.each([
    { shell: "zsh", line: '# alias p="pnpm"' },
    { shell: "zsh", line: 'alias pp="pnpm"' },
    { shell: "bash", line: 'alias g="git log p=1"' },
    { shell: "bash", line: "p=1 make" },
    { shell: "bash", line: "alias g=git && p" },
    { shell: "bash", line: "function pp() { ls; }" },
    { shell: "fish", line: "alias g p" },
    { shell: "powershell", line: "Set-Alias -Name g -Value p" },
  ] as const)("does not take this $shell line for the alias p: $line", async ({ shell, line }) => {
    write(line);

    await expect(setAlias(configPath, shell, "p", true)).resolves.toMatchObject({ replaced: [] });
  });

  it.each([
    { shell: "zsh", line: "p() { cd ~/code/$1 }" },
    { shell: "bash", line: "function p {" },
    { shell: "fish", line: "function p --wraps pnpm" },
    { shell: "fish", line: "abbr -a p pnpm" },
    { shell: "powershell", line: "function global:P { pnpm @args }" },
    { shell: "bash", line: "alias p='cd ~/code &&" },
  ] as const)(
    "refuses a name that an alias cannot simply take in $shell: $line",
    async ({ shell, line }) => {
      const original = write("# mine", line);

      await expect(setAlias(configPath, shell, "p")).rejects.toMatchObject({
        errorCode: "alias.name_taken",
        params: { name: "p", path: configPath, line: 2, text: line },
      });

      expect(readFileSync(configPath, "utf8")).toBe(original);
    },
  );

  it.each([
    { place: "after its block", lines: [BEGIN, 'alias q="rp"', END, 'alias p="pnpm"'] },
    { place: "after its own line", lines: [BEGIN, 'alias p="rp"', END, 'alias p="pnpm"'] },
    { place: "in its block", lines: [BEGIN, 'alias p="rp"', "alias p=pnpm", END] },
  ])("refuses a name that a line read later gives back, $place", async ({ lines }) => {
    const original = write(...lines);
    const line = lines.findIndex((text) => text.includes("pnpm")) + 1;

    await expect(setAlias(configPath, "zsh", "p")).rejects.toMatchObject({
      errorCode: "alias.name_taken",
      params: { line, text: lines[line - 1] },
    });

    expect(readFileSync(configPath, "utf8")).toBe(original);
  });

  it("puts its line in place of the one the person wrote in its block", async () => {
    write("# mine", BEGIN, 'alias q="rp"', '  alias p="rp --copy"', "export A=1", END);

    const { replaced } = await setAlias(configPath, "zsh", "p");

    expect(replaced).toEqual([{ line: 4, text: 'alias p="rp --copy"', inBlock: true }]);
    expect(readFileSync(configPath, "utf8")).toBe(
      ["# mine", BEGIN, 'alias q="rp"', '  alias p="rp"', "export A=1", END, ""].join("\n"),
    );
  });

  it("still says that its own alias is there, whatever comes before it", async () => {
    write('alias p="pnpm"', BEGIN, 'alias p="rp"', END);

    await expect(setAlias(configPath, "zsh", "p")).rejects.toMatchObject({
      errorCode: "alias.exists",
    });
  });
});

describe("alias command", () => {
  let tempDir: string;
  let configPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "rp-alias-command-"));
    configPath = path.join(tempDir, ".bashrc");
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("returns invalid input without exiting when the alias name is missing", async () => {
    const { output, errors } = captureOutput();

    await expect(runAlias("set", undefined, { output, shell: "bash", configPath })).resolves.toBe(
      EXIT_CODES.INVALID_INPUT,
    );
    expect(errors).toEqual([`Usage : ${commandName()} alias set <nom>`]);
  });

  it("returns invalid configuration when no supported shell is detected", async () => {
    const { output, errors } = captureOutput();

    await expect(runAlias("list", undefined, { output, shell: "unknown" })).resolves.toBe(
      EXIT_CODES.INVALID_CONFIGURATION,
    );
    expect(errors).toEqual(["Shell non reconnu. Shells supportés : Bash, Zsh, Fish, PowerShell."]);
  });

  it("supports dry-run without writing shell config", async () => {
    const { output, logs, errors } = captureOutput();

    await expect(
      runAlias("set", "p", { output, shell: "bash", configPath, dryRun: true }),
    ).resolves.toBe(EXIT_CODES.SUCCESS);
    expect(logs.join("\n")).toContain("Alias à ajouter : p");
    expect(logs.join("\n")).toContain("[--dry-run] Aucune modification appliquée.");
    expect(errors).toEqual([]);
    expect(() => readFileSync(configPath, "utf8")).toThrow();
  });

  it("returns success when listing aliases", async () => {
    const { output, logs } = captureOutput();
    await setAlias(configPath, "bash", "p", false);

    await expect(runAlias("list", undefined, { output, shell: "bash", configPath })).resolves.toBe(
      EXIT_CODES.SUCCESS,
    );
    expect(logs).toEqual(["p"]);
  });
});
