import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import type { Config } from "@/config/schema.js";
import {
  registerIpcHandlers,
  type IpcEventLike,
  type IpcMainLike,
} from "@/apps/desktop/main/ipc.js";
import { resolveMainLocale, setMainLocale } from "@/apps/desktop/main/i18n.js";
import { announceProfileChanges } from "@/apps/desktop/main/profile-changes.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  ProfileCatalogResponse,
  ProfileDetail,
  ProfileExportResponse,
  ProfileMutationResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import { createDesktopTranslator } from "@/i18n/desktop/index.js";
import { createTranslator } from "@/i18n/translate.js";
import { BUILTIN_PROFILES } from "@/profiles/builtins.js";
import { resetProfileCatalog } from "@/profiles/catalog.js";
import {
  createLocalProfile,
  PROFILE_FILE_EXTENSION,
  readLocalProfile,
} from "@/profiles/local-store.js";
import { parseCustomProfile, type CustomProfile } from "@/profiles/custom.js";

/**
 * Profile management over IPC.
 *
 * The handlers run against a real temporary profiles directory: the schema,
 * the atomic write and the shared catalogue all execute. Stubbing them would
 * prove the channels are wired to *something*, not that a profile created from
 * the desktop is on disk and usable afterwards.
 */

class FakeIpcMain implements IpcMainLike {
  private readonly handlers = new Map<string, (event: IpcEventLike, payload: unknown) => unknown>();

  handle(channel: string, listener: (event: IpcEventLike, payload: unknown) => unknown): void {
    this.handlers.set(channel, listener);
  }

  invoke(channel: string, payload: unknown): Promise<unknown> {
    const handler = this.handlers.get(channel);
    if (!handler) return Promise.reject(new Error(`Aucun handler pour ${channel}`));
    try {
      return Promise.resolve(
        handler({ sender: { send: () => undefined, isDestroyed: () => false } }, payload),
      );
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

const LOCAL: CustomProfile = {
  schemaVersion: 1,
  id: "support-client",
  name: "Support client",
  description: "Reformule pour le support.",
  extends: "clean",
  defaultLevel: "standard",
  instructions: "Réponds avec empathie, cite le numéro de ticket.",
};

function surface(isGone: boolean) {
  return { isDestroyed: () => isGone, webContents: { send: vi.fn() } };
}

let profilesDir: string;
let exportDir: string;
let ipcMain: FakeIpcMain;
let savedConfig: Config;
/** The windows of the application: two that exist, hidden or not, and one that is gone. */
let surfaces: ReturnType<typeof surface>[];

function harness(
  options: {
    config?: Config;
    loadConfig?: () => Promise<Config>;
    saveDialog?: () => Promise<string | undefined>;
  } = {},
) {
  savedConfig = options.config ?? { ...DEFAULT_CONFIG, defaultProvider: "mock" };
  ipcMain = new FakeIpcMain();
  surfaces = [surface(false), surface(false), surface(true)];
  registerIpcHandlers({
    ipcMain: announceProfileChanges(ipcMain, () => surfaces),
    clipboard: { writeText: vi.fn(), readText: () => "" },
    loadConfig: options.loadConfig ?? (() => Promise.resolve(savedConfig)),
    saveConfig: (config) => {
      savedConfig = config;
      return Promise.resolve();
    },
    configFileExists: () => true,
    hydrateCredentials: () => Promise.resolve(),
    isCredentialStored: () => Promise.resolve(false),
    env: {},
    profilesDir,
    showSaveDialog: options.saveDialog ?? (() => Promise.resolve(undefined)),
    // As the app does it, less its windows: see `showChosenLocale`.
    onUiLocaleChosen: (uiLocale) => {
      setMainLocale(resolveMainLocale(uiLocale, {}));
    },
  });
  return ipcMain;
}

async function catalog(): Promise<ProfileCatalogResponse> {
  return (await ipcMain.invoke(IPC_CHANNELS.profilesCatalog, undefined)) as ProfileCatalogResponse;
}

beforeEach(async () => {
  profilesDir = await mkdtemp(path.join(os.tmpdir(), "rp-desktop-profiles-"));
  exportDir = await mkdtemp(path.join(os.tmpdir(), "rp-desktop-export-"));
});

afterEach(async () => {
  setMainLocale("en");
  resetProfileCatalog();
  await rm(profilesDir, { recursive: true, force: true }).catch(() => undefined);
  await rm(exportDir, { recursive: true, force: true }).catch(() => undefined);
});

describe("profiles:catalog", () => {
  it("keeps the virtual auto profile visible in settings", async () => {
    harness();

    const response = await catalog();
    expect(response.entries[0]).toMatchObject({
      id: "auto",
      origin: "auto",
    });
  });

  it("names the profile a rewrite uses when nobody chose one", async () => {
    harness({ config: { ...DEFAULT_CONFIG, defaultProfile: "writing" } });
    expect((await catalog()).defaultProfile).toBe("writing");
  });

  it("still lists the profiles when the configuration cannot be read", async () => {
    harness({ loadConfig: () => Promise.reject(new Error("unreadable")) });

    const response = await catalog();

    expect(response.entries.length).toBeGreaterThan(1);
    expect(response.defaultProfile).toBe("auto");
  });

  it("lists built-in and local profiles with their origin", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    const response = await catalog();
    const local = response.entries.filter((entry) => entry.origin === "local");
    const builtin = response.entries.filter((entry) => entry.origin === "builtin");

    expect(builtin.length).toBeGreaterThan(0);
    expect(local.map((entry) => entry.id)).toEqual(["support-client"]);
  });

  it.each([IPC_CHANNELS.profilesCatalog, IPC_CHANNELS.profilesList])(
    "describes the built-ins in the language of the interface (%s)",
    async (channel) => {
      harness();
      const read = async (): Promise<string> =>
        JSON.stringify(await ipcMain.invoke(channel, undefined));

      const english = await read();
      expect(english).toContain(createTranslator("en")("profile.expert.description"));
      // The profiles themselves are described in French, for the model.
      for (const profile of BUILTIN_PROFILES) expect(english).not.toContain(profile.description);

      setMainLocale("fr");
      expect(await read()).toContain(createTranslator("fr")("profile.expert.description"));
    },
  );

  it("never sends instructions in a listing", async () => {
    // The renderer lists far more often than it edits; a list is not a reason
    // to push every prompt across the bridge.
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    const response = await catalog();
    expect(JSON.stringify(response)).not.toContain("cite le numéro de ticket");
    expect(JSON.stringify(response)).not.toContain("instructions");
  });

  it.each([
    {
      locale: "en" as const,
      said: "The name “expert” is taken by one of Requigami's own profiles",
    },
    { locale: "fr" as const, said: "Le nom « expert » est déjà pris par un profil de Requigami" },
  ])(
    "says why a local file is not used, in the interface's language ($locale)",
    async (example) => {
      const file = path.join(profilesDir, `expert${PROFILE_FILE_EXTENSION}`);
      await writeFile(file, JSON.stringify({ ...LOCAL, id: "expert" }));
      setMainLocale(example.locale);
      harness();

      const { problems } = await catalog();

      expect(problems).toEqual([
        {
          id: "expert",
          path: file,
          kind: "invalid",
          detail: expect.stringContaining(example.said) as string,
        },
      ]);
    },
  );
});

describe("profiles:read", () => {
  it("returns the whole profile for an explicit edit", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    const detail = (await ipcMain.invoke(IPC_CHANNELS.profileRead, {
      id: "support-client",
    })) as ProfileDetail;

    expect(detail.instructions).toBe(LOCAL.instructions);
    expect(detail.extends).toBe("clean");
  });

  it("refuses a built-in, which has no file", async () => {
    harness();
    await expect(ipcMain.invoke(IPC_CHANNELS.profileRead, { id: "clean" })).rejects.toThrow(
      /built-in/,
    );
  });

  it("rejects a malformed payload before touching the disk", async () => {
    harness();
    await expect(ipcMain.invoke(IPC_CHANNELS.profileRead, { id: "" })).rejects.toThrow();
    await expect(ipcMain.invoke(IPC_CHANNELS.profileRead, { nope: 1 })).rejects.toThrow();
  });
});

describe("profiles:save", () => {
  it("creates a profile and returns the refreshed catalogue", async () => {
    harness();

    const response = (await ipcMain.invoke(IPC_CHANNELS.profileSave, {
      mode: "create",
      profile: {
        id: "sav",
        name: "SAV",
        description: "Support après-vente.",
        defaultLevel: "standard",
        instructions: "Sois factuel.",
      },
    })) as ProfileMutationResponse;

    expect((await readLocalProfile("sav", profilesDir)).name).toBe("SAV");
    // The caller never has to ask again: the mutation answers with the state.
    expect(response.catalog.entries.some((entry) => entry.id === "sav")).toBe(true);
  });

  it("refuses to create an id already taken", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileSave, {
        mode: "create",
        profile: {
          id: "support-client",
          name: "Autre",
          description: "Autre.",
          defaultLevel: "standard",
          instructions: "Autre.",
        },
      }),
    ).rejects.toThrow();

    expect((await readLocalProfile("support-client", profilesDir)).name).toBe("Support client");
  });

  it("refuses to update a profile that does not exist", async () => {
    // The mirror of create: `update` must not quietly invent a profile.
    harness();
    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileSave, {
        mode: "update",
        profile: {
          id: "jamais-cree",
          name: "X",
          description: "X.",
          defaultLevel: "standard",
          instructions: "X.",
        },
      }),
    ).rejects.toThrow();
  });

  it("updates an existing profile in place", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    await ipcMain.invoke(IPC_CHANNELS.profileSave, {
      mode: "update",
      profile: {
        id: "support-client",
        name: "Support niveau 2",
        description: LOCAL.description,
        extends: "clean",
        defaultLevel: "complete",
        instructions: "Escalade avec le contexte complet.",
      },
    });

    const stored = await readLocalProfile("support-client", profilesDir);
    expect(stored.name).toBe("Support niveau 2");
    expect(stored.defaultLevel).toBe("complete");
  });

  it("refuses to write over a built-in", async () => {
    harness();
    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileSave, {
        mode: "update",
        profile: {
          id: "clean",
          name: "Détourné",
          description: "Détourné.",
          defaultLevel: "standard",
          instructions: "Détourné.",
        },
      }),
    ).rejects.toThrow("Requigami did not accept this value.");
  });

  it("rejects an unknown field rather than ignoring it", async () => {
    harness();
    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileSave, {
        mode: "create",
        profile: {
          id: "sav",
          name: "SAV",
          description: "d",
          defaultLevel: "standard",
          instructions: "i",
          surprise: true,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects an invalid local id at the IPC boundary", async () => {
    harness();
    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileSave, {
        mode: "create",
        profile: {
          id: "S A V",
          name: "SAV",
          description: "d",
          defaultLevel: "standard",
          instructions: "i",
        },
      }),
    ).rejects.toThrow();
  });
});

describe("profiles:duplicate", () => {
  it("turns a built-in into a standalone local profile", async () => {
    harness();

    const response = (await ipcMain.invoke(IPC_CHANNELS.profileDuplicate, {
      sourceId: "clean",
      targetId: "mon-clean",
      name: "Mon clean",
    })) as ProfileMutationResponse;

    const stored = await readLocalProfile("mon-clean", profilesDir);
    expect(stored.name).toBe("Mon clean");
    // Flattened, not linked: the copy survives the built-in changing wording.
    expect(stored.extends).toBeUndefined();
    expect(response.catalog.entries.some((entry) => entry.id === "mon-clean")).toBe(true);
  });

  it("copies a local profile and keeps its base", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    await ipcMain.invoke(IPC_CHANNELS.profileDuplicate, {
      sourceId: "support-client",
      targetId: "support-bis",
    });

    expect((await readLocalProfile("support-bis", profilesDir)).extends).toBe("clean");
  });

  it("never overwrites an existing target", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileDuplicate, {
        sourceId: "clean",
        targetId: "support-client",
      }),
    ).rejects.toThrow();

    expect((await readLocalProfile("support-client", profilesDir)).name).toBe("Support client");
  });

  it("refuses the virtual auto profile as a source", async () => {
    harness();
    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileDuplicate, {
        sourceId: "auto",
        targetId: "auto-copy",
      }),
    ).rejects.toThrow();
  });
});

describe("every other surface", () => {
  it("receives the new catalogue after a creation, a change, a copy and a deletion", async () => {
    harness();
    const { id, name, description, instructions } = LOCAL;
    const profile = {
      id,
      name,
      description,
      extends: "clean",
      defaultLevel: "standard",
      instructions,
    };
    const requests = [
      [IPC_CHANNELS.profileSave, { mode: "create", profile }],
      [IPC_CHANNELS.profileSave, { mode: "update", profile: { ...profile, name: "Support" } }],
      [IPC_CHANNELS.profileDuplicate, { sourceId: profile.id, targetId: "support-copy" }],
      [IPC_CHANNELS.profileDelete, { id: "support-copy" }],
    ] as const;

    for (const [channel, request] of requests) {
      const response = (await ipcMain.invoke(channel, request)) as ProfileMutationResponse;
      for (const { webContents } of surfaces.slice(0, 2)) {
        expect(webContents.send).toHaveBeenLastCalledWith(
          IPC_CHANNELS.profilesChanged,
          response.catalog,
        );
      }
    }
    expect(surfaces.map(({ webContents }) => webContents.send.mock.calls.length)).toEqual([
      requests.length,
      requests.length,
      0,
    ]);
  });

  it.each([
    ["the settings", IPC_CHANNELS.configWrite, { defaultProfile: "writing" }],
    [
      "the setup",
      IPC_CHANNELS.onboardingComplete,
      { provider: "mistral", model: "mistral-small", profile: "writing", level: "standard" },
    ],
  ])("receives the default profile chosen in %s", async (_name, channel, request) => {
    harness();

    await ipcMain.invoke(channel, request);

    for (const { webContents } of surfaces.slice(0, 2)) {
      await vi.waitFor(() => {
        expect(webContents.send).toHaveBeenCalledTimes(1);
      });
      const [sentOn, sent] = webContents.send.mock.calls[0] as [string, ProfileCatalogResponse];
      expect(sentOn).toBe(IPC_CHANNELS.profilesChanged);
      expect(sent).toEqual(await catalog());
      expect(sent.defaultProfile).toBe("writing");
    }
    expect(surfaces[2]?.webContents.send).not.toHaveBeenCalled();
  });

  it("describes the profiles in the language chosen in the setup", async () => {
    harness();
    const before = (await catalog()).entries.map(({ description }) => description);

    await ipcMain.invoke(IPC_CHANNELS.onboardingComplete, {
      provider: "mistral",
      model: "mistral-small",
      profile: "auto",
      level: "standard",
      uiLocale: "fr",
    });

    await vi.waitFor(() => {
      expect(surfaces[0]?.webContents.send).toHaveBeenCalledTimes(1);
    });
    const [, sent] = surfaces[0]?.webContents.send.mock.calls[0] as [
      string,
      ProfileCatalogResponse,
    ];
    expect(sent.entries[0]?.description).toBe(
      createDesktopTranslator("fr")("main.autoProfileDescription"),
    );
    expect(sent.entries).toHaveLength(before.length);
    for (const { description } of sent.entries) expect(before).not.toContain(description);
  });

  it("receives nothing when the change was refused, only read, or about something else", async () => {
    harness();
    await expect(ipcMain.invoke(IPC_CHANNELS.profileDelete, { id: "clean" })).rejects.toThrow();
    await expect(ipcMain.invoke(IPC_CHANNELS.configWrite, { defaultProfile: 1 })).rejects.toThrow();
    await ipcMain.invoke(IPC_CHANNELS.configWrite, { fidelityMode: "strict" });
    await catalog();
    await catalog();
    expect(surfaces[0]?.webContents.send).not.toHaveBeenCalled();
  });
});

describe("profiles:delete", () => {
  it("deletes a local profile and refreshes the catalogue", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness();

    const response = (await ipcMain.invoke(IPC_CHANNELS.profileDelete, {
      id: "support-client",
    })) as ProfileMutationResponse;

    expect(response.catalog.entries.some((entry) => entry.id === "support-client")).toBe(false);
    await expect(readLocalProfile("support-client", profilesDir)).rejects.toThrow();
  });

  it("refuses a built-in", async () => {
    harness();
    await expect(ipcMain.invoke(IPC_CHANNELS.profileDelete, { id: "clean" })).rejects.toThrow(
      /built-in/,
    );
  });

  it("refuses to leave the default profile pointing at nothing", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    harness({ config: { ...DEFAULT_CONFIG, defaultProfile: "support-client" } });

    await expect(
      ipcMain.invoke(IPC_CHANNELS.profileDelete, { id: "support-client" }),
    ).rejects.toThrow(/default profile/);

    expect(await readLocalProfile("support-client", profilesDir)).toBeDefined();
  });
});

describe("profiles:export", () => {
  it("writes the document the user chose, with the profile suffix offered", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    const target = path.join(exportDir, "chosen.requigami-profile.json");
    const offered: string[] = [];

    harness({
      saveDialog: (defaultName?: string) => {
        if (defaultName !== undefined) offered.push(defaultName);
        return Promise.resolve(target);
      },
    });

    const response = (await ipcMain.invoke(IPC_CHANNELS.profileExport, {
      id: "support-client",
    })) as ProfileExportResponse;

    expect(response.path).toBe(target);
    expect(offered[0]).toBe("support-client.requigami-profile.json");
    expect(parseCustomProfile(await readFile(target, "utf8"))).toEqual(LOCAL);
  });

  it("writes nothing when the dialog is dismissed", async () => {
    await createLocalProfile(LOCAL, { profilesDir });
    const writeExport = vi.fn(() => Promise.resolve());

    ipcMain = new FakeIpcMain();
    registerIpcHandlers({
      ipcMain,
      clipboard: { writeText: vi.fn(), readText: () => "" },
      loadConfig: () => Promise.resolve({ ...DEFAULT_CONFIG }),
      profilesDir,
      showSaveDialog: () => Promise.resolve(undefined),
      writeExport,
    });

    const response = (await ipcMain.invoke(IPC_CHANNELS.profileExport, {
      id: "support-client",
    })) as ProfileExportResponse;

    // Dismissing is not an error, and nothing is written.
    expect(response.path).toBeUndefined();
    expect(writeExport).not.toHaveBeenCalled();
  });

  it("renames a built-in so the document stays importable", async () => {
    const offered: string[] = [];
    harness({
      saveDialog: (defaultName?: string) => {
        if (defaultName !== undefined) offered.push(defaultName);
        return Promise.resolve(undefined);
      },
    });

    await ipcMain.invoke(IPC_CHANNELS.profileExport, { id: "clean" });

    // The schema refuses built-in ids, so `clean.json` would export cleanly
    // and fail on import.
    expect(offered[0]).toBe("clean-copy.requigami-profile.json");
  });

  it("refuses the virtual auto profile", async () => {
    harness();
    await expect(ipcMain.invoke(IPC_CHANNELS.profileExport, { id: "auto" })).rejects.toThrow();
  });
});
