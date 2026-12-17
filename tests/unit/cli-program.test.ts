import { afterEach, describe, expect, it, vi } from "vitest";
import { createCliProgram } from "@/apps/cli/cli-program.js";
import { createTranslator } from "@/i18n/translate.js";

describe("the help of a sub-command", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["darwin", "Usage: rp profiles "],
    // In PowerShell, `rp` removes a registry value.
    ["win32", "Usage: reprompt profiles "],
  ] as const)("starts with the command to type on %s", (platform, usage) => {
    vi.spyOn(process, "platform", "get").mockReturnValue(platform);

    const program = createCliProgram(createTranslator("en"), "en");
    const profiles = program.commands.find((command) => command.name() === "profiles");

    expect(profiles?.helpInformation()).toContain(usage);
  });
});
