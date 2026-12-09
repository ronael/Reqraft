import { afterEach, describe, expect, it, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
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
      params: { path: configPath },
    });
    expect(readFileSync(configPath)).toEqual(utf16);
  });

  it("keeps the mark Windows PowerShell needs to read accents", async () => {
    writeFileSync(configPath, "\uFEFF# Réglages\r\n", "utf8");

    await setAlias(configPath, "powershell", "p", false);
    expect(readFileSync(configPath, "utf8")).toMatch(/^\uFEFF# Réglages\n\n# >>> rp aliases >>>/);

    await removeAlias(configPath, "powershell", "p", false);
    expect(readFileSync(configPath, "utf8")).toMatch(/^\uFEFF# Réglages\n/);
  });

  it("supports dry-run", async () => {
    const operation = await setAlias(configPath, "bash", "p", true);
    expect(operation.added).toContain("p");
    expect(() => readFileSync(configPath, "utf8")).toThrow();
  });

  it("rejects invalid aliases", async () => {
    await expect(setAlias(configPath, "bash", "", false)).rejects.toMatchObject({
      errorCode: "alias.name_empty",
    });
    await expect(setAlias(configPath, "bash", "rp", false)).rejects.toMatchObject({
      errorCode: "alias.name_reserved",
      params: { name: "rp" },
    });
    await expect(setAlias(configPath, "bash", "a b", false)).rejects.toMatchObject({
      errorCode: "alias.name_invalid",
      params: { name: "a b" },
    });
  });

  it("rejects duplicate aliases", async () => {
    await setAlias(configPath, "bash", "p", false);
    await expect(setAlias(configPath, "bash", "p", false)).rejects.toMatchObject({
      errorCode: "alias.exists",
      params: { name: "p", path: configPath },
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
