import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultEditDependencies } from "@/apps/cli/commands/edit.js";
import { getConfigPath } from "@/config/paths.js";
import { createTranslator } from "@/i18n/translate.js";
import { MockProvider } from "@/providers/mock.js";

const WARNING = "La page visée reste à confirmer.";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "rp-edit-"));
  for (const name of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "APPDATA"]) {
    vi.stubEnv(name, home);
  }
  vi.stubEnv("NO_COLOR", "1");
  await mkdir(path.dirname(getConfigPath()), { recursive: true });
  await writeFile(getConfigPath(), JSON.stringify({ defaultProvider: "mock" }), "utf8");
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

it("gives the text with what the command said about it, already on screen", async () => {
  vi.spyOn(MockProvider.prototype, "generate").mockResolvedValue({
    text: JSON.stringify({ rewritten: "Corrige le titre.", changes: [], warnings: [WARNING] }),
    model: "mock-model",
    finishReason: "stop",
  });
  const written: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    written.push(String(chunk));
    return true;
  });

  const { code, text, remarks } = await defaultEditDependencies(createTranslator("fr")).rewrite(
    "corige le titre",
    {},
  );

  expect({ code, text }).toEqual({ code: 0, text: "Corrige le titre." });
  expect(remarks).toContain(WARNING);
  expect(written.join("")).toContain(WARNING);
});
