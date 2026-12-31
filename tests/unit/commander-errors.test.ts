import { CommanderError } from "commander";
import { describe, expect, it, vi } from "vitest";

/** The refusals tested here come before any rewrite. */
vi.mock("@/apps/cli/commands/reprompt.js", () => ({ runReprompt: vi.fn() }));

import { createCliProgram } from "@/apps/cli/cli-program.js";
import { describeCommanderError } from "@/apps/cli/commander-errors.js";
import { commandName } from "@/i18n/command-name.js";
import { createTranslator } from "@/i18n/translate.js";

/** What `cli.tsx` prints when Commander refuses a command line. */
async function refusalOf(locale: "en" | "fr", args: readonly string[]): Promise<string> {
  const t = createTranslator(locale);
  try {
    await createCliProgram(t, locale).parseAsync(["node", "rp", ...args]);
  } catch (error) {
    if (error instanceof CommanderError) return describeCommanderError(error, t);
    throw error;
  }
  throw new Error("The command was expected to be refused.");
}

describe("a command line Commander refuses", () => {
  it.each([
    [["--levl", "complete", "fix it"], "Unknown option: --levl. Did you mean --level?"],
    [["profiles", "add", "--fil", "a.json"], "Unknown option: --fil. Did you mean --file?"],
    [
      ["fix it", "--zzz=1 2"],
      "Unknown option: --zzz. Add --help to the same command to see its options.",
    ],
    [["fix it", "--timeout"], "--timeout needs a value."],
    [["fix it", "-p"], "--profile needs a value."],
    [
      ["profiles", "duplicate", "clean"],
      "<target> is missing. Add --help to the same command to see what it takes.",
    ],
  ])("is explained: %j", async (args, expected) => {
    expect(await refusalOf("en", args)).toBe(expected);
  });

  it.each(["- fix this", "- fix this\n- and that = done"])(
    "says how to rewrite a text that starts with a dash: %j",
    async (text) => {
      expect(await refusalOf("en", [text])).toBe(
        `A text that starts with a dash reads as an option. Put a space before it: ${commandName()} " - fix this".`,
      );
    },
  );

  it("points to the help when nothing more precise is known", () => {
    const unknown = new CommanderError(1, "commander.help", "(outputHelp)");

    expect(describeCommanderError(unknown, createTranslator("en"))).toBe(
      `Invalid command or option. Use ${commandName()} --help for usage.`,
    );
  });

  it("is explained in French too", async () => {
    expect(await refusalOf("fr", ["--levl", "complete", "corrige"])).toBe(
      "Option inconnue : --levl. Voulais-tu dire --level ?",
    );
  });
});
