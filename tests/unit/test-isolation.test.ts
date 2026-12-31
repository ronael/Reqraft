import { execFileSync } from "node:child_process";
import os from "node:os";
import process from "node:process";
import { describe, expect, it } from "vitest";
import { getConfigDir } from "@/config/paths.js";

/** Where a command finds a tool, without running it. */
function toolPath(name: string): string {
  return execFileSync("/bin/sh", ["-c", `command -v ${name}`], { encoding: "utf8" });
}

describe("a test file (tests/setup.ts)", () => {
  it("has a home folder of its own", () => {
    expect(os.homedir()).not.toBe(os.userInfo().homedir);
    expect(getConfigDir().startsWith(os.homedir())).toBe(true);
  });

  it("has no key of a provider", () => {
    const keys = Object.keys(process.env).filter((name) => name.endsWith("_API_KEY"));
    expect(keys).toEqual([]);
  });

  it("is not sent to the real folders by a variable", () => {
    for (const name of ["XDG_CONFIG_HOME", "ZDOTDIR", "PSModulePath"]) {
      expect(process.env[name], name).toBeUndefined();
    }
  });

  it
    .skipIf(process.platform === "win32")
    .each([
      "security",
      "secret-tool",
      "pbcopy",
      "pbpaste",
      "xsel",
      "open",
      "xdg-open",
      "osascript",
    ])("does not reach the computer's own %s", (tool) => {
    expect(toolPath(tool).startsWith(os.homedir())).toBe(true);
  });
});
