import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { profileProblemText } from "@/i18n/catalog-labels.js";
import { createTranslator } from "@/i18n/translate.js";
import { runProfilesList } from "@/apps/cli/commands/list.js";
import { reportProfileCatalogProblems } from "@/apps/cli/commands/profiles.js";
import {
  getProfileCatalog,
  loadProfileCatalog,
  resetProfileCatalog,
  type ProfileCatalogProblem,
} from "@/profiles/catalog.js";
import { getProfile } from "@/profiles/registry.js";
import type { ProfileProblemReason } from "@/profiles/types.js";

/**
 * Why a stored profile is left out, and how it is said.
 *
 * Each reason comes from a real file, read as `rp` and the application read
 * it. The sentences used to be written in English where the file is read, and
 * reached a French interface as they were.
 */

const PROFILE = {
  schemaVersion: 1,
  id: "support-client",
  name: "Support client",
  description: "Reformule pour le support.",
  defaultLevel: "standard",
  instructions: "Réponds avec empathie.",
};

const fr = createTranslator("fr");
const en = createTranslator("en");

let folder: string;
let profilesDir: string;

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), "rp-problems-"));
  profilesDir = path.join(folder, "profiles");
  await mkdir(profilesDir);
});

afterEach(async () => {
  resetProfileCatalog();
  await rm(folder, { recursive: true, force: true });
});

async function put(name: string, content: unknown, directory = profilesDir): Promise<string> {
  const file = path.join(directory, name);
  const raw = typeof content === "string" || Buffer.isBuffer(content);
  await writeFile(file, raw ? content : JSON.stringify(content));
  return file;
}

async function onlyProblem(): Promise<ProfileCatalogProblem> {
  const { problems } = await loadProfileCatalog({ profilesDir, projectProfilesDir: null });
  const [problem, ...others] = problems;
  if (problem === undefined || others.length > 0) {
    throw new Error(`one problem expected, ${String(problems.length)} found`);
  }
  return problem;
}

interface Case {
  title: string;
  file: string;
  content: unknown;
  reason: ProfileProblemReason;
  fr: string;
  en: string;
}

const CASES: Case[] = [
  {
    title: "the name of a built-in profile",
    file: "expert.requigami-profile.json",
    content: { ...PROFILE, id: "expert" },
    reason: { code: "builtin", id: "expert" },
    fr: "Le nom « expert » est déjà pris par un profil de Requigami",
    en: "The name “expert” is taken by one of Requigami's own profiles",
  },
  {
    title: "another name of a built-in profile",
    file: "web-designer.requigami-profile.json",
    content: { ...PROFILE, id: "web-designer" },
    reason: { code: "builtin", id: "web-designer" },
    fr: "Le nom « web-designer » est déjà pris",
    en: "The name “web-designer” is taken",
  },
  {
    title: "the name of the automatic choice",
    file: "auto.requigami-profile.json",
    content: { ...PROFILE, id: "auto" },
    reason: { code: "builtin", id: "auto" },
    fr: "Le nom « auto » est déjà pris",
    en: "The name “auto” is taken",
  },
  {
    title: "a file name that cannot be an identifier",
    file: "Mon Profil.requigami-profile.json",
    content: { ...PROFILE, id: "Mon Profil" },
    reason: { code: "file-name" },
    fr: "Requigami n'accepte pas le nom de ce fichier",
    en: "Requigami does not accept this file name",
  },
  {
    title: "a profile without the ending of profile files",
    file: "support-client.json",
    content: PROFILE,
    reason: { code: "ending" },
    fr: "son nom doit se terminer par « .requigami-profile.json »",
    en: "its name has to end with “.requigami-profile.json”",
  },
  {
    title: "a file name and an identifier that differ",
    file: "sav.requigami-profile.json",
    content: PROFILE,
    reason: { code: "mismatch", id: "sav", declared: "support-client" },
    fr: "Ce fichier s'appelle « sav », mais l'« id » écrit dedans est « support-client »",
    en: "This file is named “sav”, but the “id” written inside is “support-client”",
  },
  {
    title: "entries that are missing, wrong or unknown",
    file: "support-client.requigami-profile.json",
    content: { ...PROFILE, name: undefined, defaultLevel: "medium", surprise: true },
    reason: { code: "fields", fields: ["name", "defaultLevel", "surprise"] },
    fr: "À corriger ou à compléter dedans : name, defaultLevel, surprise.",
    en: "To correct or complete inside it: name, defaultLevel, surprise.",
  },
  {
    title: "an identifier that breaks the rule",
    file: "support-client.requigami-profile.json",
    content: { ...PROFILE, id: "Support Client" },
    reason: { code: "fields", fields: ["id"] },
    fr: fr("profiles.add.idInvalid"),
    en: en("profiles.add.idInvalid"),
  },
  {
    title: "a list where a profile is expected",
    file: "support-client.requigami-profile.json",
    content: [],
    reason: { code: "content" },
    fr: "Requigami n'arrive pas à lire ce fichier",
    en: "Requigami cannot read this file",
  },
  {
    title: "accents saved in an older encoding",
    file: "support-client.requigami-profile.json",
    content: Buffer.from(JSON.stringify(PROFILE), "latin1"),
    reason: { code: "encoding" },
    fr: "n'est pas enregistré en UTF-8",
    en: "is not saved as UTF-8",
  },
];

describe("why a profile file is left out", () => {
  it.each(CASES)("$title", async ({ file, content, reason, ...sentences }) => {
    const filePath = await put(file, content);

    const problem = await onlyProblem();

    expect(problem).toMatchObject({ path: filePath, kind: "invalid" });
    expect(problem.reason).toEqual(reason);
    expect(profileProblemText(problem.reason, fr)).toContain(sentences.fr);
    expect(profileProblemText(problem.reason, en)).toContain(sentences.en);
  });

  it("keeps the parser's own words for a terminal", async () => {
    await put("support-client.requigami-profile.json", '{ "id": nope }');

    const { reason } = await onlyProblem();

    expect(reason).toEqual({ code: "content", detail: expect.stringContaining("JSON") as string });
    expect(profileProblemText(reason, fr)).not.toContain("JSON");
  });

  it("names a folder it cannot open", async () => {
    const notAFolder = await put("profiles.txt", "", folder);

    const { problems } = await loadProfileCatalog({
      profilesDir: notAFolder,
      projectProfilesDir: null,
    });

    expect(problems).toEqual([
      {
        id: "",
        path: notAFolder,
        reason: { code: "access", detail: expect.stringContaining("ENOTDIR") as string },
        kind: "invalid",
      },
    ]);
  });
});

// Windows asks for a special right to create a symbolic link.
describe.skipIf(process.platform === "win32")("a profile file that is a link", () => {
  const LINK = "support-client.requigami-profile.json";

  it("is read like any other", async () => {
    const target = await put("synced.json", PROFILE, folder);
    await symlink(target, path.join(profilesDir, LINK));

    const catalog = await loadProfileCatalog({ profilesDir, projectProfilesDir: null });

    expect(catalog.problems).toEqual([]);
    expect(getProfile("support-client")?.name).toBe("Support client");
  });

  it("is named when it leads nowhere", async () => {
    await symlink(path.join(folder, "gone.json"), path.join(profilesDir, LINK));

    const { reason } = await onlyProblem();

    expect(reason).toEqual({ code: "access", detail: expect.stringContaining("ENOENT") as string });
    expect(profileProblemText(reason, fr)).toContain("Requigami n'a pas pu ouvrir");
  });
});

describe("in a terminal", () => {
  function output(): { lines: string[]; log(line: string): void; error(line: string): void } {
    const lines: string[] = [];
    const write = (line: string): void => {
      lines.push(line);
    };
    return { lines, log: write, error: write };
  }

  it("says at start-up why a file is left out, with the parser's words", async () => {
    await put("support-client.requigami-profile.json", '{ "id": nope }');
    await loadProfileCatalog({ profilesDir, projectProfilesDir: null });
    const started = output();

    reportProfileCatalogProblems(getProfileCatalog(), started, fr);

    expect(started.lines).toHaveLength(1);
    expect(started.lines[0]).toContain("Requigami n'arrive pas à lire ce fichier.");
    expect(started.lines[0]).toContain("JSON");
  });

  it("keeps a profile the project covers for the list, where it works as it should", async () => {
    const project = path.join(folder, "project");
    await mkdir(project);
    await put("support-client.requigami-profile.json", { ...PROFILE, name: "Project" }, project);
    await put("support-client.requigami-profile.json", PROFILE);
    const catalog = await loadProfileCatalog({ profilesDir, projectProfilesDir: project });
    const started = output();
    const listed = output();

    reportProfileCatalogProblems(catalog, started, fr);
    runProfilesList(listed, fr);

    expect(catalog.problems).toMatchObject([
      { kind: "shadowed", reason: { code: "project", id: "support-client" } },
    ]);
    expect(started.lines).toEqual([]);
    expect(listed.lines.join("\n")).toContain(
      "Le projet a son propre profil « support-client » : c'est lui qui est utilisé ici.",
    );
  });
});
