import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { version } from "@/version.js";
import { createIsolatedHome, removeIsolatedHomes } from "../e2e/desktop-launcher.js";
import { desktopTestEnvironment } from "../e2e/desktop-process.js";
import { WindowsDriver } from "./driver.js";

/**
 * What only Windows can check, without touching the keyboard or the screen:
 * unlike native.test.ts, it runs with the other tests.
 */
const TIMEOUT_MS = 60_000;

const run = promisify(execFile);

afterEach(removeIsolatedHomes);

describe.runIf(process.platform === "win32")("on Windows", () => {
  it(
    "compiles the helper of the native suite, which answers",
    async () => {
      const driver = await WindowsDriver.start(await createIsolatedHome());
      try {
        expect(await driver.ask("find", { title: randomUUID() })).toEqual([]);
        await expect(driver.ask("press", { keys: "no-such-key" })).rejects.toThrow("no-such-key");
      } finally {
        await driver.stop();
      }
    },
    TIMEOUT_MS,
  );

  it(
    "starts Requigami by an alias in PowerShell, where rp is another command",
    async () => {
      const home = await createIsolatedHome();
      const documents = path.join(home, "Documents", "WindowsPowerShell");
      // The command as npm installs it.
      const commands = path.join(home, "npm");
      await mkdir(commands);
      await writeFile(
        path.join(commands, "reprompt.cmd"),
        `@"${process.execPath}" "${path.resolve("dist/cli.js")}" %*\r\n`,
      );
      const powershell = async (script: string): Promise<string> => {
        const { stdout } = await run(
          "powershell.exe",
          [
            ...["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"],
            "-Command",
            // Its own modules first, as PowerShell puts them: Requigami finds the
            // profile next to them, here in a folder of the test.
            `$env:PSModulePath = '${path.join(documents, "Modules")};' + $env:PSModulePath
             $env:Path = '${commands};' + $env:Path
             ${script}`,
          ],
          { env: { ...desktopTestEnvironment(home, process.env), SHELL: "" }, windowsHide: true },
        );
        return stdout.trim();
      };

      expect(await powershell("(Get-Alias rp).Definition")).toBe("Remove-ItemProperty");
      await powershell("'y' | reprompt alias set rq");
      const profile = path.join(documents, "Microsoft.PowerShell_profile.ps1");
      expect(await powershell(`. '${profile}'; rq --version`)).toBe(version);
    },
    TIMEOUT_MS,
  );
});
