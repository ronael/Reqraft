import { spawn } from "node:child_process";
import { desktopExecutable } from "../tests/e2e/desktop-process.js";

/**
 * Starts the desktop bundle in the repository's Electron.
 *
 * An editor's terminal may set ELECTRON_RUN_AS_NODE, and Electron would then
 * run the bundle as a plain Node script. `env -u` removed it on macOS and
 * Linux, but Windows has no `env`.
 */
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "ELECTRON_RUN_AS_NODE"),
);
const child = spawn(desktopExecutable(), ["release/desktop/bundle/main/index.mjs"], {
  env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => child.kill(signal));
}
child.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
