import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterAll } from "vitest";

// Only modules of Node and of the test tools here: `vi.mock` cannot reach what
// a setup file has already loaded.

/**
 * What answers in place of the tools that reach the computer's keychain,
 * clipboard and applications. `security` exits with 44 when it has no such key;
 * `xsel` succeeds, or `clipboardy` would run the one it brings along.
 */
const STAND_INS = {
  security: 44,
  "secret-tool": 1,
  pbcopy: 1,
  pbpaste: 1,
  xsel: 0,
  open: 1,
  "xdg-open": 1,
  osascript: 1,
} as const;

/**
 * Gives a test file a home folder of its own, without keys nor settings.
 *
 * A test that expects a refusal runs the command for real the day the refusal
 * is gone. `rp auth logout` and `rp config set` then changed the keychain and
 * the settings of whoever ran the suite.
 */
function isolate(): string {
  const home = mkdtempSync(path.join(os.tmpdir(), "requigami-tests-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = path.join(home, "AppData", "Roaming");
  // Each names a folder outside the one above.
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.ZDOTDIR;
  delete process.env.PSModulePath;
  for (const name of Object.keys(process.env)) {
    if (name.endsWith("_API_KEY")) Reflect.deleteProperty(process.env, name);
  }
  if (process.platform !== "win32") {
    const tools = path.join(home, "stand-ins");
    mkdirSync(tools);
    for (const [name, exitCode] of Object.entries(STAND_INS)) {
      writeFileSync(path.join(tools, name), `#!/bin/sh\nexit ${String(exitCode)}\n`, {
        mode: 0o755,
      });
    }
    process.env.PATH = `${tools}${path.delimiter}${process.env.PATH ?? ""}`;
  }
  return home;
}

const home = isolate();
afterAll(() => {
  // On Windows, a process that is still closing holds its files for a moment.
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

// `waitFor` and `findBy…` give up after one second by default: a busy computer
// can take longer to draw a window.
//
// They also hand back at once what React has just drawn, while it listens to
// the keyboard and the window one task later. A slow computer pressed the key
// in between, and nothing heard it: they wait for that task as well.
if (typeof document !== "undefined") {
  const { configure, getConfig } = await import("@testing-library/react");
  const before = getConfig();
  // The real one, which the tests that hold the clock replace.
  const nextTask = globalThis.setImmediate;
  configure({
    asyncUtilTimeout: 10_000,
    asyncWrapper: async (callback) => {
      const result: unknown = await before.asyncWrapper(callback);
      await new Promise((done) => nextTask(done));
      return result;
    },
  });
}
