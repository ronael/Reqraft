import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCliProgram } from "@/apps/cli/cli-program.js";
import { bunCandidates, resolveBunBinary } from "@/apps/cli/opentui/launcher.js";
import { createTranslator } from "@/i18n/translate.js";

/**
 * Where `rp` looks for Bun before opening its interface. It used to look only
 * in Homebrew and system folders, so a Bun installed with its own script, in
 * `~/.bun/bin`, read as missing.
 */

const BUN = process.platform === "win32" ? "bun.exe" : "bun";
let directory: string | undefined;

afterEach(async () => {
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

async function fakeBun(folder: string, mode = 0o755, script = ""): Promise<string> {
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, BUN);
  await writeFile(file, `#!/bin/sh\n${script}`, "utf8");
  await chmod(file, mode);
  return file;
}

describe("where rp looks for Bun", () => {
  it("tries the PATH first, then Bun's own installer, then the usual folders", () => {
    expect(bunCandidates({ PATH: "/usr/bin:/Users/ada/bin" }, "darwin", "/Users/ada")).toEqual([
      "/usr/bin/bun",
      "/Users/ada/bin/bun",
      "/Users/ada/.bun/bin/bun",
      "/opt/homebrew/bin/bun",
      "/usr/local/bin/bun",
      "/bin/bun",
    ]);
  });

  it("follows BUN_INSTALL, and never a relative PATH entry", () => {
    const env = { PATH: ".:bin::/srv/tools", BUN_INSTALL: "/opt/bun" };
    expect(bunCandidates(env, "linux", "/home/ada").slice(0, 3)).toEqual([
      "/srv/tools/bun",
      "/opt/bun/bin/bun",
      "/home/ada/.bun/bin/bun",
    ]);
  });

  it("looks for bun.exe under Windows, where Bun's installer also uses .bun\\bin", () => {
    const env = { PATH: "C:\\Users\\ada\\scoop\\shims;C:\\Users\\ada\\AppData\\Roaming\\npm" };
    expect(bunCandidates(env, "win32", "C:\\Users\\ada")).toEqual([
      "C:\\Users\\ada\\scoop\\shims\\bun.exe",
      "C:\\Users\\ada\\scoop\\shims\\node_modules\\bun\\bin\\bun.exe",
      "C:\\Users\\ada\\AppData\\Roaming\\npm\\bun.exe",
      // Installed by npm, Bun is a bun.cmd on the PATH and a program beside it.
      "C:\\Users\\ada\\AppData\\Roaming\\npm\\node_modules\\bun\\bin\\bun.exe",
      "C:\\Users\\ada\\.bun\\bin\\bun.exe",
    ]);
  });

  it("finds a Bun installed in ~/.bun/bin even off the PATH", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "rq-bun-"));
    const bun = await fakeBun(path.join(directory, ".bun", "bin"));
    expect(resolveBunBinary({ PATH: "" }, process.platform, directory)).toBe(bun);
  });

  it.skipIf(process.platform === "win32")("skips a bun that cannot be run", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "rq-bun-"));
    await fakeBun(path.join(directory, "a"), 0o644);
    const runnable = await fakeBun(path.join(directory, "b"));
    const env = { PATH: [path.join(directory, "a"), path.join(directory, "b")].join(":") };
    expect(resolveBunBinary(env, process.platform, directory)).toBe(runnable);
  });
});

describe.skipIf(process.platform === "win32")("what the interface is opened with", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  function onATerminal(...streams: readonly ("stdin" | "stdout" | "stderr")[]): void {
    for (const name of streams) {
      vi.spyOn(process, name, "get").mockReturnValue(
        Object.assign(new PassThrough(), { isTTY: true }) as never,
      );
    }
  }

  it("is the options of `rp --level complete`, without a text", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "rq-bun-"));
    const received = path.join(directory, "received");
    await fakeBun(directory, 0o755, `printf '%s' "$2" > "${received}"\n`);
    vi.stubEnv("PATH", directory);
    onATerminal("stdin");

    const args = ["--level", "complete", "--model", 'a "quoted" model', "--no-stream"];
    await createCliProgram(createTranslator("en"), "en").parseAsync(["node", "rp", ...args]);

    expect(JSON.parse(await readFile(received, "utf8"))).toEqual({
      level: "complete",
      model: 'a "quoted" model',
      stream: false,
    });
  });

  it("is the agent's draft for `rp edit`, and nothing goes to the clipboard", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "rq-bun-"));
    const received = path.join(directory, "received");
    const draft = path.join(directory, "my draft.md");
    await writeFile(draft, "corrige le bouton", "utf8");
    await fakeBun(
      directory,
      0o755,
      `printf '%s' "$2" > "${received}"\nprintf 'REWRITTEN' > "$3"\n`,
    );
    vi.stubEnv("PATH", directory);
    onATerminal("stdin", "stdout", "stderr");

    const args = ["edit", "--level", "complete", draft];
    await createCliProgram(createTranslator("en"), "en").parseAsync(["node", "rp", ...args]);

    expect(JSON.parse(await readFile(received, "utf8"))).toEqual({
      level: "complete",
      copy: false,
    });
    expect(await readFile(draft, "utf8")).toBe("REWRITTEN");
  });
});
