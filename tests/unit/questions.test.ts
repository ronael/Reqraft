import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runFirstRunSetup } from "@/apps/cli/commands/first-run.js";
import {
  runProfilesAdd,
  runProfilesEdit,
  runProfilesRemove,
} from "@/apps/cli/commands/profiles.js";
import { configPath } from "@/config/loader.js";
import { resetProfileCatalog } from "@/profiles/catalog.js";
import type { CustomProfile } from "@/profiles/custom.js";
import { createLocalProfile, readLocalProfile } from "@/profiles/local-store.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

vi.mock("node:child_process", () => ({
  // The keychain is never read: every lookup finds nothing.
  execFile: (...args: unknown[]) => {
    const callback = args.at(-1) as (error: Error) => void;
    callback(new Error("No keychain in tests."));
  },
  spawn: () => {
    throw new Error("No child process in tests.");
  },
}));

/** A terminal where `typed` was typed or pasted, then Ctrl+C or Ctrl+D: the input closes. */
function terminal(typed: string): { input: PassThrough; output: Writable; screen: () => string } {
  let screen = "";
  const input = new PassThrough();
  const output = new Writable({
    write(chunk: Buffer, _encoding, done: () => void): void {
      screen += chunk.toString("utf8");
      done();
    },
  });
  input.end(typed);
  return { input, output, screen: () => screen };
}

let home = "";

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "requigami-closed-input-"));
  for (const name of ["HOME", "USERPROFILE", "APPDATA", "XDG_CONFIG_HOME"]) {
    vi.stubEnv(name, home);
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetProfileCatalog();
  await rm(home, { recursive: true, force: true });
});

describe("rp init, when the input closes before the last answer", () => {
  async function setUp(typed: string): Promise<{ screen: string; code: number }> {
    const { input, output, screen } = terminal(typed);
    const env = { ANTHROPIC_API_KEY: "anthropic-test-key" };
    const code = await runFirstRunSetup({ input, output, env });
    return { screen: screen(), code };
  }

  it.each([
    ["the first question", ""],
    ["one of the next", "1\n1\n"],
  ])("says so and saves nothing, at %s", async (_when, typed) => {
    const { screen, code } = await setUp(typed);

    expect(screen).toMatch(/ : \n! Initialisation annulée\.\n$/u);
    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(existsSync(configPath())).toBe(false);
  });

  it("keeps the configuration it has just saved, at the connection test", async () => {
    // Enter ten times: provider, model, the seven preferences, then the save.
    const { screen, code } = await setUp("\n".repeat(10));

    expect(screen).toContain("+ Configuration enregistrée avec succès.");
    expect(screen).not.toContain("Initialisation annulée.");
    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(JSON.parse(await readFile(configPath(), "utf8"))).toMatchObject({
      defaultProvider: "anthropic",
    });
  });
});

describe("rp profiles, typed on a terminal", () => {
  const SAVED: CustomProfile = {
    schemaVersion: 1,
    id: "tech-lead",
    name: "Tech lead",
    description: "Reformule pour les revues d'architecture.",
    defaultLevel: "standard",
    instructions: "Sois rigoureux sur les contraintes.",
  };

  let profilesDir: string;
  let messages: string[];
  const say = (message: string): void => {
    messages.push(message);
  };
  const output = { log: say, error: say };

  beforeEach(() => {
    profilesDir = path.join(home, "profiles");
    messages = [];
  });

  function type(typed: string): void {
    const { input, output: screen } = terminal(typed);
    vi.spyOn(process, "stdin", "get").mockReturnValue(input as unknown as typeof process.stdin);
    vi.spyOn(process, "stdout", "get").mockReturnValue(screen as unknown as typeof process.stdout);
  }

  /** The name, then the proposed id, the description, no base and the level. */
  const FIRST_ANSWERS = "Support client\n\nReformule pour le support.\n\nstandard\n";
  const PASTED = "Vouvoie le client.\n\n- Reste bref.\n  Sans jargon.\n";

  it("add keeps every pasted line of the instructions, up to an empty one", async () => {
    type(`${FIRST_ANSWERS}${PASTED}\n`);

    const code = await runProfilesAdd({ interactive: true, output, profilesDir });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    const saved = await readLocalProfile("support-client", profilesDir);
    expect(saved.instructions).toBe(PASTED.trim());
  });

  it.each([
    ["replaces the instructions with every pasted line", `${PASTED}\n`, PASTED.trim()],
    ["keeps them on Enter", "\n", SAVED.instructions],
  ])("edit %s", async (_what, typed, instructions) => {
    await createLocalProfile(SAVED, { profilesDir });
    type(`\n\n\n\n${typed}`);

    const code = await runProfilesEdit(SAVED.id, { interactive: true, output, profilesDir });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(await readLocalProfile(SAVED.id, profilesDir)).toEqual({ ...SAVED, instructions });
  });

  it.each([
    ["the first question", ""],
    ["the last one", FIRST_ANSWERS],
    ["the middle of the instructions", `${FIRST_ANSWERS}Vouvoie le client.\n`],
  ])("add creates nothing and says so when the input closes at %s", async (_when, typed) => {
    await createLocalProfile(SAVED, { profilesDir });
    type(typed);

    const code = await runProfilesAdd({ interactive: true, output, profilesDir });

    expect(messages.at(-1)).toBe("Création annulée.");
    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(await readdir(profilesDir)).toEqual(["tech-lead.requigami-profile.json"]);
  });

  it("edit leaves the profile as it was when the input closes before the last answer", async () => {
    await createLocalProfile(SAVED, { profilesDir });
    type("Un autre nom\n");

    const code = await runProfilesEdit(SAVED.id, { interactive: true, output, profilesDir });

    expect(messages.at(-1)).toBe("Modification abandonnée : aucun fichier n'a été touché.");
    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(await readLocalProfile(SAVED.id, profilesDir)).toEqual(SAVED);
  });

  it("remove takes an input that closes for a no", async () => {
    await createLocalProfile(SAVED, { profilesDir });
    type("");

    const readDefaultProfiles = (): Promise<string[]> => Promise.resolve(["auto"]);
    const code = await runProfilesRemove(SAVED.id, { output, profilesDir, readDefaultProfiles });

    expect(messages).toEqual(["Suppression annulée."]);
    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(await readLocalProfile(SAVED.id, profilesDir)).toEqual(SAVED);
  });
});
