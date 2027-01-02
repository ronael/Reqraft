import path from "node:path";
import process from "node:process";
import { writeFile } from "node:fs/promises";
import { loadDefaultProfiles } from "@/config/loader.js";
import { RequigamiError } from "@/core/errors.js";
import { loadProfileCatalog } from "@/profiles/catalog.js";
import type { CustomProfile } from "@/profiles/custom.js";
import {
  PROFILE_FILE_EXTENSION,
  createLocalProfile,
  getCustomProfilePath,
  deleteLocalProfile,
  readLocalProfile,
  refusedChange,
  updateLocalProfile,
} from "@/profiles/local-store.js";
import { exportProfile, snapshotProfile } from "@/profiles/transfer.js";
import { openInEditor } from "@/profiles/editor.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/**
 * The profile operations the TUI is allowed to perform.
 *
 * An interface rather than direct imports, for two reasons. Tests drive the
 * whole flow against a temporary directory without touching the real
 * configuration. And the desktop app will implement the same six operations in
 * its main process behind IPC, so its renderer never touches the file system —
 * the shape it has to expose is written down here rather than rediscovered.
 *
 * Every implementation delegates to `src/profiles/`: no validation and no
 * persistence rule is restated on this side.
 */
export interface ProfileServices {
  /** Republishes the shared catalogue after a mutation. */
  reload(): Promise<void>;
  /** A profile of any origin, in the shape the form starts from. */
  read(id: string): Promise<CustomProfile>;
  create(profile: CustomProfile): Promise<string>;
  update(profile: CustomProfile): Promise<string>;
  remove(id: string): Promise<void>;
  /** Writes a portable document and returns where it landed. */
  exportToFile(id: string): Promise<string>;
  /** The configured defaults, which must never be left pointing at nothing. */
  defaultProfiles(): Promise<string[]>;
  /** Hands the profile's file to the system's default application. */
  openInEditor(id: string): Promise<string>;
}

export interface CreateProfileServicesOptions {
  /** Overridden by tests; production reads the configured location. */
  profilesDir?: string;
  /** Where an export is written. Defaults to the working directory. */
  exportDir?: string;
}

export function createProfileServices(options: CreateProfileServicesOptions = {}): ProfileServices {
  const { profilesDir } = options;

  return {
    reload: async () => {
      await loadProfileCatalog({ profilesDir });
    },
    read: async (id) => (await snapshotProfile(id, id, profilesDir)).profile,
    create: (profile) => createLocalProfile(profile, { profilesDir }),
    update: (profile) => updateLocalProfile(profile, { profilesDir }),
    remove: (id) => deleteLocalProfile(id, profilesDir),
    exportToFile: async (id) => {
      const result = await exportProfile(id, { profilesDir });
      // The working directory, not the profiles directory: a file written
      // beside the stored profiles would be globbed back as a profile on the
      // next start-up, and its derived id would be reported as invalid.
      // The stored suffix, not a plain `.json`: an exported file is the one
      // most likely to be read outside Requigami, so it is the one that most
      // needs to say what it is — and it can be copied straight back in.
      const target = path.join(
        options.exportDir ?? process.cwd(),
        `${result.exportedId}${PROFILE_FILE_EXTENSION}`,
      );
      try {
        // Nobody chose this name, so it never replaces a file that has it.
        await writeFile(target, result.json, { encoding: "utf8", flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw refusedChange("profile.not_written", target, error);
        }
        throw new RequigamiError("profile.file_exists", EXIT_CODES.INVALID_INPUT, {
          params: { path: target },
          cause: error,
        });
      }
      return target;
    },
    defaultProfiles: () => loadDefaultProfiles(),
    openInEditor: async (id) => {
      // Existence is checked by reading first: opening a path that is not there
      // would silently do nothing on some platforms.
      await readLocalProfile(id, profilesDir);
      const target = getCustomProfilePath(id, profilesDir);
      await openInEditor(target);
      return target;
    },
  };
}
