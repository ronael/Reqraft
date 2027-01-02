import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runFirstRunSetup } from "@/apps/cli/commands/first-run.js";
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

/** A disk that accepts every write and keeps none. */
vi.mock("@/utils/atomic-write.js", () => ({ writeAtomicFile: () => Promise.resolve() }));

let home = "";

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "requigami-lost-save-"));
  for (const name of ["HOME", "USERPROFILE", "APPDATA", "XDG_CONFIG_HOME"]) {
    vi.stubEnv(name, home);
  }
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

/** The terminal of someone who types `first`, then keeps every proposed answer. */
function answering(first: string): { input: PassThrough; output: Writable } {
  const input = new PassThrough();
  let next = first;
  const output = new Writable({
    write(chunk: Buffer, _encoding, done: () => void): void {
      // Every message ends its line; only a question waits on the same line.
      if (!chunk.toString("utf8").endsWith("\n")) {
        const answer = next;
        next = "";
        setImmediate(() => input.write(`${answer}\n`));
      }
      done();
    },
  });
  return { input, output };
}

it("rp init says when the file it reads back is not the one it saved", async () => {
  const openAiChoice = "2";

  await expect(
    runFirstRunSetup({ ...answering(openAiChoice), env: { OPENAI_API_KEY: "openai-test-key" } }),
  ).rejects.toMatchObject({
    errorCode: "config.not_saved",
    exitCode: EXIT_CODES.GENERAL_ERROR,
  });
});
