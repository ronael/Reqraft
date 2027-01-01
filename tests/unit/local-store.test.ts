import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createLocalProfile,
  loadLocalProfileEntries,
  deleteLocalProfile,
  getCustomProfilePath,
  listLocalProfiles,
  readLocalProfile,
  updateLocalProfile,
  validateCustomProfileId,
} from "@/profiles/local-store.js";
import type { CustomProfile } from "@/profiles/custom.js";
import { AUTO_PROFILE_ID, BUILTIN_PROFILE_IDS } from "@/profiles/profile-ids.js";
import { RequigamiError } from "@/core/errors.js";
import { createTranslator } from "@/i18n/translate.js";
import { describeUiError } from "@/shared/errors.js";

const SAMPLE_PROFILE: CustomProfile = {
  schemaVersion: 1,
  id: "support-client",
  name: "Support client",
  description: "Reformule pour le support client.",
  extends: "clean",
  defaultLevel: "standard",
  instructions: "Réponds avec empathie et précision.",
};

const SAMPLE_PROFILE_2: CustomProfile = {
  schemaVersion: 1,
  id: "tech-lead",
  name: "Tech lead",
  description: "Reformule pour les revues d architecture.",
  defaultLevel: "complete",
  instructions: "Sois rigoureux sur les contraintes et la clarté.",
};

describe("local profile store - id validation and path safety", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "rp-test-profiles-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("accepts valid kebab-case ids", () => {
    expect(() => {
      validateCustomProfileId("support-client");
    }).not.toThrow();
    expect(() => {
      validateCustomProfileId("my-custom-profile-1");
    }).not.toThrow();
    expect(() => {
      validateCustomProfileId("code-review");
    }).not.toThrow();
  });

  it("rejects empty or non-string ids", () => {
    expect(() => {
      validateCustomProfileId("");
    }).toThrow(RequigamiError);
    expect(() => {
      validateCustomProfileId("   ");
    }).toThrow(RequigamiError);
    expect(() => {
      validateCustomProfileId(null as unknown as string);
    }).toThrow(RequigamiError);
  });

  it("rejects invalid id formats", () => {
    expect(() => {
      validateCustomProfileId("SupportClient");
    }).toThrow(RequigamiError);
    expect(() => {
      validateCustomProfileId("support_client");
    }).toThrow(RequigamiError);
    expect(() => {
      validateCustomProfileId("-support");
    }).toThrow(RequigamiError);
    expect(() => {
      validateCustomProfileId("support-");
    }).toThrow(RequigamiError);
    expect(() => {
      validateCustomProfileId("support--client");
    }).toThrow(RequigamiError);
  });

  it("rejects auto sentinel id", () => {
    expect(() => {
      validateCustomProfileId(AUTO_PROFILE_ID);
    }).toThrow(RequigamiError);
  });

  it("rejects all built-in profile ids", () => {
    for (const builtinId of BUILTIN_PROFILE_IDS) {
      expect(() => {
        validateCustomProfileId(builtinId);
      }).toThrow(RequigamiError);
    }
  });

  it("derives file path strictly from validated id inside profiles dir", () => {
    const filePath = getCustomProfilePath("support-client", tempDir);
    expect(filePath).toBe(path.join(tempDir, "support-client.requigami-profile.json"));
  });

  it("blocks directory traversal attempts", () => {
    expect(() => {
      getCustomProfilePath("../traversal", tempDir);
    }).toThrow(RequigamiError);
    expect(() => {
      getCustomProfilePath("../../etc/passwd", tempDir);
    }).toThrow(RequigamiError);
    expect(() => {
      getCustomProfilePath("/absolute/path", tempDir);
    }).toThrow(RequigamiError);
    expect(() => {
      getCustomProfilePath("sub/dir", tempDir);
    }).toThrow(RequigamiError);
    expect(() => {
      getCustomProfilePath("..\\windows\\path", tempDir);
    }).toThrow(RequigamiError);
  });
});

describe("local profile store - atomic creation, permissions, and collision prevention", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "rp-test-profiles-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("creates a profile file atomically with 0600 permissions", async () => {
    const targetDir = path.join(tempDir, "sub", "profiles");
    const filePath = await createLocalProfile(SAMPLE_PROFILE, { profilesDir: targetDir });

    expect(filePath).toBe(path.join(targetDir, "support-client.requigami-profile.json"));

    const content = await readFile(filePath, "utf8");
    expect(JSON.parse(content)).toEqual(SAMPLE_PROFILE);

    if (process.platform !== "win32") {
      const stats = await stat(filePath);
      expect(stats.mode & 0o777).toBe(0o600);
    }
  });

  it("rejects collisions when creating an existing profile without overwrite", async () => {
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });

    // Not `config.invalid`: the file in place is a good one, and nobody should
    // be led to delete it.
    const taken = { errorCode: "profile.id_taken", params: { profile: SAMPLE_PROFILE.id } };
    await expect(
      createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir }),
    ).rejects.toMatchObject(taken);

    await expect(
      createLocalProfile({ ...SAMPLE_PROFILE, name: "Another name" }, { profilesDir: tempDir }),
    ).rejects.toMatchObject(taken);
  });

  it("keeps the first write when concurrent creations race for the same id", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        createLocalProfile(
          { ...SAMPLE_PROFILE, name: `Support ${String(index)}` },
          { profilesDir: tempDir },
        ),
      ),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    for (const result of results) {
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(RequigamiError);
        expect((result.reason as RequigamiError).errorCode).toBe("profile.id_taken");
      }
    }

    const stored = await listLocalProfiles(tempDir);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.id).toBe("support-client");
    expect(await readdir(tempDir)).toEqual(["support-client.requigami-profile.json"]);
  });

  it("leaves no temporary file behind after a rejected collision", async () => {
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });
    await expect(createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir })).rejects.toThrow(
      RequigamiError,
    );

    expect(await readdir(tempDir)).toEqual(["support-client.requigami-profile.json"]);
  });

  it("refuses to create a profile whose id is reserved or built-in", async () => {
    await expect(
      createLocalProfile({ ...SAMPLE_PROFILE, id: AUTO_PROFILE_ID }, { profilesDir: tempDir }),
    ).rejects.toThrow();
    await expect(
      createLocalProfile({ ...SAMPLE_PROFILE, id: "clean" }, { profilesDir: tempDir }),
    ).rejects.toThrow();

    expect(await listLocalProfiles(tempDir)).toEqual([]);
  });
});

describe("local profile store - reading, listing, and persistence", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "rp-test-profiles-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("reads a persisted profile", async () => {
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });
    const loaded = await readLocalProfile("support-client", tempDir);
    expect(loaded).toEqual(SAMPLE_PROFILE);
  });

  it("throws RequigamiError(profile.unknown) when reading non-existent profile", async () => {
    await expect(readLocalProfile("non-existent", tempDir)).rejects.toThrow("profile.unknown");
  });

  it("throws RequigamiError(config.invalid) when reading corrupted JSON file", async () => {
    const filePath = path.join(tempDir, "broken-profile.requigami-profile.json");
    await writeFile(filePath, "invalid json {", "utf8");

    await expect(readLocalProfile("broken-profile", tempDir)).rejects.toThrow("config.invalid");
  });

  it("throws RequigamiError(config.invalid) when profile id inside file does not match filename", async () => {
    const mismatched: CustomProfile = {
      ...SAMPLE_PROFILE,
      id: "different-id",
    };
    const filePath = path.join(tempDir, "support-client.requigami-profile.json");
    await writeFile(filePath, JSON.stringify(mismatched), "utf8");

    await expect(readLocalProfile("support-client", tempDir)).rejects.toThrow("config.invalid");
  });

  it("returns empty array when directory does not exist", async () => {
    const nonExistentDir = path.join(tempDir, "not-here");
    const list = await listLocalProfiles(nonExistentDir);
    expect(list).toEqual([]);
  });

  it("returns empty array when directory is empty", async () => {
    const list = await listLocalProfiles(tempDir);
    expect(list).toEqual([]);
  });

  it("lists stored profiles sorted by filename", async () => {
    await createLocalProfile(SAMPLE_PROFILE_2, { profilesDir: tempDir });
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });

    const list = await listLocalProfiles(tempDir);
    expect(list).toHaveLength(2);
    expect(list[0]?.id).toBe("support-client");
    expect(list[1]?.id).toBe("tech-lead");
  });

  it("ignores non-json files and hidden files", async () => {
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });
    await writeFile(path.join(tempDir, "README.md"), "# Profiles", "utf8");
    await writeFile(path.join(tempDir, ".DS_Store"), "ignore", "utf8");
    await writeFile(path.join(tempDir, ".tmp.1234"), "temp", "utf8");

    const list = await listLocalProfiles(tempDir);
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe("support-client");
  });

  it("throws RequigamiError(config.invalid) when a stored profile declares an unsupported schemaVersion", async () => {
    await writeFile(
      path.join(tempDir, "support-client.requigami-profile.json"),
      JSON.stringify({ ...SAMPLE_PROFILE, schemaVersion: 2 }),
      "utf8",
    );

    await expect(readLocalProfile("support-client", tempDir)).rejects.toThrow("config.invalid");
    await expect(listLocalProfiles(tempDir)).rejects.toThrow("config.invalid");
  });

  it("throws RequigamiError(config.invalid) for a json file whose name is not a valid profile id", async () => {
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });
    await writeFile(path.join(tempDir, "Not A Profile.requigami-profile.json"), "{}", "utf8");

    const error = await listLocalProfiles(tempDir).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RequigamiError);
    expect((error as RequigamiError).errorCode).toBe("config.invalid");
    expect((error as RequigamiError).params?.path).toBe(
      path.join(tempDir, "Not A Profile.requigami-profile.json"),
    );
  });

  it("fails with config.invalid if any profile file in directory is corrupted", async () => {
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });
    await writeFile(path.join(tempDir, "corrupted.requigami-profile.json"), "invalid json", "utf8");

    await expect(listLocalProfiles(tempDir)).rejects.toThrow("config.invalid");
  });
});

describe("a profile saved when Requigami was called Reqraft", () => {
  const FORMER_FILE = "support-client.reqraft-profile.json";
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "rp-test-profiles-"));
    await writeFile(path.join(tempDir, FORMER_FILE), JSON.stringify(SAMPLE_PROFILE), "utf8");
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("is listed and read", async () => {
    expect(await listLocalProfiles(tempDir)).toEqual([SAMPLE_PROFILE]);
    expect(await readLocalProfile("support-client", tempDir)).toEqual(SAMPLE_PROFILE);
  });

  it("keeps its identifier and its file when it changes", async () => {
    await expect(
      createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir }),
    ).rejects.toMatchObject({ errorCode: "profile.id_taken" });

    await updateLocalProfile({ ...SAMPLE_PROFILE, name: "Support" }, { profilesDir: tempDir });

    expect(await readdir(tempDir)).toEqual([FORMER_FILE]);
    expect((await readLocalProfile("support-client", tempDir)).name).toBe("Support");
  });

  it("can be deleted", async () => {
    await deleteLocalProfile("support-client", tempDir);

    expect(await readdir(tempDir)).toEqual([]);
  });

  it("leaves its place to a file of the same identifier under the new name", async () => {
    const newer = { ...SAMPLE_PROFILE, name: "Support, newer" };
    await writeFile(
      path.join(tempDir, "support-client.requigami-profile.json"),
      JSON.stringify(newer),
      "utf8",
    );

    expect(await listLocalProfiles(tempDir)).toEqual([newer]);
    expect(await readLocalProfile("support-client", tempDir)).toEqual(newer);
  });
});

describe("local profile store - deletion", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "rp-test-profiles-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("deletes an existing local profile", async () => {
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });
    expect(await listLocalProfiles(tempDir)).toHaveLength(1);

    await deleteLocalProfile("support-client", tempDir);

    expect(await listLocalProfiles(tempDir)).toHaveLength(0);
    await expect(readLocalProfile("support-client", tempDir)).rejects.toThrow("profile.unknown");
  });

  it("throws RequigamiError(profile.unknown) when deleting non-existent profile", async () => {
    await expect(deleteLocalProfile("non-existent", tempDir)).rejects.toThrow("profile.unknown");
  });

  it("refuses to delete auto or built-in profile ids", async () => {
    await expect(deleteLocalProfile(AUTO_PROFILE_ID, tempDir)).rejects.toThrow(RequigamiError);
    for (const builtinId of BUILTIN_PROFILE_IDS) {
      await expect(deleteLocalProfile(builtinId, tempDir)).rejects.toThrow(RequigamiError);
    }
  });
});

// Windows has no folder closed to its owner through these rights.
describe.skipIf(process.platform === "win32")("a folder the system keeps closed", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "rp-test-closed-"));
    await createLocalProfile(SAMPLE_PROFILE, { profilesDir: tempDir });
    await chmod(tempDir, 0o500);
  });

  afterEach(async () => {
    await chmod(tempDir, 0o700);
    await rm(tempDir, { recursive: true, force: true });
  });

  it.each([
    [
      "a creation",
      () => createLocalProfile(SAMPLE_PROFILE_2, { profilesDir: tempDir }),
      SAMPLE_PROFILE_2.id,
      "profiles.export.unwritable",
    ],
    [
      "a change",
      () => updateLocalProfile({ ...SAMPLE_PROFILE, name: "Other" }, { profilesDir: tempDir }),
      SAMPLE_PROFILE.id,
      "profiles.export.unwritable",
    ],
    [
      "a deletion",
      () => deleteLocalProfile(SAMPLE_PROFILE.id, tempDir),
      SAMPLE_PROFILE.id,
      "error.profile.notDeleted",
    ],
  ] as const)(
    "says which file %s left alone, in both languages",
    async (_what, change, id, key) => {
      const error: unknown = await change().then(
        () => undefined,
        (caught: unknown) => caught,
      );

      for (const locale of ["fr", "en"] as const) {
        const t = createTranslator(locale);
        expect(describeUiError(error, "openai", t).message).toBe(
          t(key, { path: getCustomProfilePath(id, tempDir) }),
        );
      }
      await expect(readLocalProfile(SAMPLE_PROFILE.id, tempDir)).resolves.toEqual(SAMPLE_PROFILE);
    },
  );
});

describe("files that are not profiles", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "rp-test-ignored-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("reports a real profile that only lacks the suffix", async () => {
    // A valid profile under the wrong name would otherwise vanish without a
    // word, which is the failure this module exists to prevent.
    await writeFile(
      path.join(tempDir, "sans-suffixe.json"),
      JSON.stringify(SAMPLE_PROFILE),
      "utf8",
    );

    const entries = await loadLocalProfileEntries(tempDir);
    const reported = entries.find((entry) => entry.path.endsWith("sans-suffixe.json"));

    expect(reported).toBeDefined();
    expect(reported?.profile).toBeUndefined();
    expect(reported?.error?.reason).toEqual({ code: "ending" });
  });

  it("stays quiet about files that were never meant to be profiles", async () => {
    // Notes, an archive or a half-written file are not mistyped profiles, and
    // warning about them on every start-up would train the user to ignore the
    // warnings that do matter.
    await writeFile(path.join(tempDir, "notes.txt"), "rien", "utf8");
    await writeFile(path.join(tempDir, "sauvegarde.bak"), "rien", "utf8");
    await writeFile(path.join(tempDir, "brouillon.json"), "{ pas du json", "utf8");
    await writeFile(path.join(tempDir, "autre.json"), '{"quelque":"chose"}', "utf8");

    expect(await loadLocalProfileEntries(tempDir)).toEqual([]);
  });

  it("still ignores hidden files without reporting them", async () => {
    await writeFile(path.join(tempDir, ".DS_Store"), "rien", "utf8");
    expect(await loadLocalProfileEntries(tempDir)).toEqual([]);
  });
});
