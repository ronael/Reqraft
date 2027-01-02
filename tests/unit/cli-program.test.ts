import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RepromptCliOptions } from "@/apps/cli/commands/reprompt.js";

/** Stands for the rewrite itself: these tests stop at what the program hands it. */
const runReprompt = vi.hoisted(() => vi.fn<(options: RepromptCliOptions) => Promise<number>>());
vi.mock("@/apps/cli/commands/reprompt.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runReprompt,
}));

/** Reads no configuration and no keychain here: only its verdict matters. */
const runDoctor = vi.hoisted(() => vi.fn<() => Promise<number>>());
vi.mock("@/apps/cli/commands/doctor.js", () => ({ runDoctor }));

/** Asks its questions on the terminal: only what the program asks of it matters. */
const runFirstRunSetup = vi.hoisted(() =>
  vi.fn<(options: { reset?: boolean }) => Promise<number>>(),
);
vi.mock("@/apps/cli/commands/first-run.js", () => ({ runFirstRunSetup }));

import { createCliProgram } from "@/apps/cli/cli-program.js";
import { normalizeRequigamiError } from "@/core/errors.js";
import { commandName } from "@/i18n/command-name.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { formatUiError } from "@/shared/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/** The sentence `cli.tsx` prints for a command that fails, and its exit code. */
async function failureOf(
  t: Translator,
  args: readonly string[],
): Promise<{ message: string; exitCode: number }> {
  try {
    await createCliProgram(t, "en").parseAsync(["node", "rp", ...args]);
  } catch (error) {
    return {
      message: formatUiError(error, "provider", t),
      exitCode: normalizeRequigamiError(error).exitCode,
    };
  }
  throw new Error("The command was expected to fail.");
}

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

describe("rp without a text, on a machine without Bun", () => {
  beforeEach(() => {
    // Windows has no usual folder to look in, so no Bun of this machine is found.
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    vi.stubEnv("PATH", "");
    vi.stubEnv("BUN_INSTALL", undefined);
    vi.stubEnv("HOME", path.join(os.tmpdir(), "rq-no-bun"));
    vi.stubEnv("USERPROFILE", path.join(os.tmpdir(), "rq-no-bun"));
    vi.spyOn(process, "stdin", "get").mockReturnValue(
      Object.assign(new PassThrough(), { isTTY: true }) as unknown as typeof process.stdin,
    );
  });

  afterEach(() => {
    runReprompt.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([
    ["en", /needs Bun.+https:\/\/bun\.sh.+"your request" works without it/],
    ["fr", /besoin de Bun.+https:\/\/bun\.sh.+"ta demande" fonctionne sans lui/],
  ] as const)("says so, how to get it and what works without it (%s)", async (locale, expected) => {
    const { message, exitCode } = await failureOf(createTranslator(locale), []);

    expect(message).toMatch(expected);
    expect(exitCode).toBe(EXIT_CODES.GENERAL_ERROR);
  });

  // Its address is in the configuration, which only the interface reads.
  it("does not refuse a compatible endpoint before opening the interface", async () => {
    const { message } = await failureOf(createTranslator("en"), [
      "--provider",
      "openai-compatible",
    ]);

    expect(message).toContain("needs Bun");
  });

  // The interface takes the whole screen: a refusal has to come before it opens.
  it.each([
    [["--level", "complet"], /complet\. Choose minimal/, EXIT_CODES.INVALID_INPUT],
    [["--timeout", "soon"], /timeout/, EXIT_CODES.INVALID_INPUT],
    [["--fidelity", "strct"], /strct/, EXIT_CODES.INVALID_INPUT],
    [["--profile", "nobody"], /nobody/, EXIT_CODES.INVALID_INPUT],
    [["--provider", "openia"], /openia/, EXIT_CODES.INVALID_CONFIGURATION],
  ] as const)("refuses %j before opening the interface", async (args, expected, code) => {
    const { message, exitCode } = await failureOf(createTranslator("en"), args);

    expect(message).toMatch(expected);
    expect(exitCode).toBe(code);
  });

  // A script gets an answer it can read, not an interface that waits for a key.
  it.each([[["--json"]], [[""]], [["--file", ""]]])("never opens it for %j", async (args) => {
    runReprompt.mockResolvedValue(0);

    await createCliProgram(createTranslator("en"), "en").parseAsync(["node", "rp", ...args]);

    expect(runReprompt).toHaveBeenCalledOnce();
  });
});

describe("rp doctor", () => {
  it("ends with the exit code of its verdict", async () => {
    // The test runner has its own exit code in there.
    const runnerExitCode = process.exitCode;
    runDoctor.mockResolvedValue(EXIT_CODES.AUTHENTICATION);

    await createCliProgram(createTranslator("en"), "en").parseAsync(["node", "rp", "doctor"]);
    const { exitCode } = process;
    process.exitCode = runnerExitCode;

    expect(exitCode).toBe(EXIT_CODES.AUTHENTICATION);
  });
});

describe("--reset", () => {
  afterEach(() => {
    runFirstRunSetup.mockReset();
  });

  it.each([[["init"]], [["config", "setup"]], [["config"]]])(
    "starts the setup over from its defaults after %j",
    async (args) => {
      const runnerExitCode = process.exitCode;
      runFirstRunSetup.mockResolvedValue(EXIT_CODES.SUCCESS);

      const program = createCliProgram(createTranslator("en"), "en");
      await program.parseAsync(["node", "rp", ...args, "--reset"]);
      process.exitCode = runnerExitCode;

      expect(runFirstRunSetup.mock.calls.map(([options]) => options)).toEqual([{ reset: true }]);
    },
  );

  // They would show or change the settings, and leave the rest as it was.
  it.each([
    ["get", ["config", "get", "stream", "--reset"]],
    ["set", ["config", "set", "stream", "true", "--reset"]],
    ["path", ["config", "path", "--reset"]],
  ])("is refused by config %s, which would ignore it", async (action, args) => {
    const { message, exitCode } = await failureOf(createTranslator("en"), args);

    expect(message).toContain(`“${commandName()} config ${action}” does not take “--reset”.`);
    expect(exitCode).toBe(EXIT_CODES.INVALID_INPUT);
  });
});

describe("a request typed without quotes", () => {
  afterEach(() => {
    runReprompt.mockReset();
  });

  it.each([
    ["every word of it", ["fix", "the", "page", "title"], "fix the page title"],
    ["the words around an option", ["fix", "the", "--json", "page"], "fix the page"],
    ["a word that starts with a dash after --", ["fix", "--", "- this"], "fix - this"],
    ["a quoted text as it is", ["fix  the\ntitle"], "fix  the\ntitle"],
  ])("sends %s", async (_what, args, text) => {
    runReprompt.mockResolvedValue(0);

    await createCliProgram(createTranslator("en"), "en").parseAsync(["node", "rp", ...args]);

    expect(runReprompt.mock.calls.map(([options]) => options.text)).toEqual([text]);
  });
});

describe("--no-stream", () => {
  afterEach(() => {
    runReprompt.mockReset();
  });

  // Undefined leaves the answer to the configuration.
  it.each([
    [[], undefined],
    [["--no-stream"], false],
  ])("with %j, asks for stream: %s", async (args, stream) => {
    runReprompt.mockResolvedValue(0);

    const program = createCliProgram(createTranslator("en"), "en");
    await program.parseAsync(["node", "rp", "fix the title", ...args]);

    expect(runReprompt.mock.calls.map(([options]) => options.stream)).toEqual([stream]);
  });
});

describe("arguments a command does not take", () => {
  const command = commandName();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [
      ["profiles", "delete", "mine"],
      `“${command} profiles” does not take “delete mine”. Available here: add, edit, duplicate, export, remove.`,
    ],
    [
      ["profiles", "remove", "mine", "yours"],
      `“${command} profiles remove” does not take “yours”.`,
    ],
    [["profiles", "list", "mine"], `“${command} profiles list” does not take “mine”.`],
    [["providers", "openai"], `“${command} providers” does not take “openai”.`],
    [["models", "openai"], `“${command} models” does not take “openai”.`],
    [["doctor", "the", "patient"], `“${command} doctor” does not take “the patient”.`],
    [["init", "openai"], `“${command} init” does not take “openai”.`],
    [["version", "2"], `“${command} version” does not take “2”.`],
    [["auth", "status", "openai"], `“${command} auth status” does not take “openai”.`],
    [["auth", "logout", "openai", "now"], `“${command} auth logout” does not take “now”.`],
    [["config", "get", "stream", "true"], `“${command} config get” does not take “true”.`],
    [["config", "path", "stream"], `“${command} config path” does not take “stream”.`],
    [["config", "setup", "openai"], `“${command} config setup” does not take “openai”.`],
    [["config", "set", "defaultModel", "gpt", "5"], `“${command} config set” does not take “5”.`],
    [["alias", "list", "rq"], `“${command} alias list” does not take “rq”.`],
  ])("are refused, and named: %j", async (args, expected) => {
    const { message, exitCode } = await failureOf(createTranslator("en"), args);

    expect(message).toBe(
      `${expected} To rewrite a text that starts with “${args[0] ?? ""}”, put it all in quotes.`,
    );
    expect(exitCode).toBe(EXIT_CODES.INVALID_INPUT);
  });

  // The word asks for what the command does on its own.
  it.each([["profiles"], ["providers"], ["models"]])("do not include “list”: %s", async (name) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const printed = async (...args: string[]): Promise<unknown[][]> => {
      log.mockClear();
      await createCliProgram(createTranslator("en"), "en").parseAsync(["node", "rp", ...args]);
      return [...log.mock.calls];
    };

    const alone = await printed(name);

    expect(alone).not.toEqual([]);
    expect(await printed(name, "list")).toEqual(alone);
  });

  it.each([
    ["en", "takes the provider alone: it asks for the key next, without showing it."],
    ["fr", "ne prend que le provider : la clé est demandée ensuite, sans s’afficher."],
  ] as const)("are not repeated when one may be a key (%s)", async (locale, expected) => {
    const { message, exitCode } = await failureOf(createTranslator(locale), [
      "auth",
      "login",
      "openai",
      "sk-fake-typed-on-the-command-line",
    ]);

    expect(message).toContain(`${command} auth login`);
    expect(message).toContain(expected);
    expect(message).not.toContain("sk-fake");
    expect(exitCode).toBe(EXIT_CODES.INVALID_INPUT);
  });

  it("are named in French too", async () => {
    const { message } = await failureOf(createTranslator("fr"), ["profiles", "supprimer", "mien"]);

    expect(message).toBe(
      `« ${command} profiles » n’accepte pas « supprimer mien ». Possible ici : add, edit, duplicate, export, remove. Pour reformuler un texte qui commence par « profiles », mets-le entier entre guillemets.`,
    );
  });
});
