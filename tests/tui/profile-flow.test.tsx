/* @jsxImportSource @opentui/react */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import React, { act, useCallback } from "react";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { testRender } from "@opentui/react/test-utils";
import { KeyCodes } from "@opentui/core/testing";
import { registerRendererTeardown, trackRenderer } from "./harness.js";
import { OpenTuiApp } from "@/apps/cli/tui/app/OpenTuiApp.js";
import type { TuiServices } from "@/apps/cli/tui/app/services.js";
import { createProfileServices } from "@/apps/cli/tui/app/profile-services.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { loadProfileCatalog, resetProfileCatalog } from "@/profiles/catalog.js";
import { createLocalProfile, readLocalProfile } from "@/profiles/local-store.js";
import type { CustomProfile } from "@/profiles/custom.js";
import type { RepromptResult } from "@/core/types.js";
import type { ExecuteRepromptInput } from "@/application/reprompt.js";
import { createTranslator } from "@/i18n/translate.js";
import { describeUiError } from "@/shared/errors.js";
import { RequigamiError } from "@/core/errors.js";

registerRendererTeardown();

/**
 * End-to-end profile management, driven through real key events.
 *
 * The services are the production ones, pointed at a temporary directory: the
 * schema, the atomic write and the shared catalogue all run for real. A test
 * that stubbed them would prove the overlays call *something*, not that a
 * profile created here is on disk and selectable afterwards.
 */

const t = createTranslator("fr");

const EXISTING: CustomProfile = {
  schemaVersion: 1,
  id: "support-client",
  name: "Support client",
  description: "Reformule pour le support.",
  extends: "clean",
  defaultLevel: "standard",
  instructions: "Réponds avec empathie.",
};

let profilesDir: string;
let exportDir: string;
let executed: ExecuteRepromptInput[];
/** Files handed to the system opener, captured instead of really opened. */
let opened: string[];
/** What a test puts in place of the production services. */
let replaced: Partial<TuiServices["profiles"]>;

function makeResult(input: string): RepromptResult {
  return {
    original: input,
    rewritten: `REWRITTEN: ${input}`,
    profile: "auto",
    level: "standard",
    provider: "mock",
    model: "mock-model",
    changes: [],
    quality: { status: "good", signals: [] },
    latencyMs: 1,
  };
}

function services(): TuiServices {
  return {
    bootstrap: () => Promise.resolve({ config: { ...DEFAULT_CONFIG } }),
    profiles: {
      ...createProfileServices({ profilesDir, exportDir }),
      // Host-owned boundaries are intercepted: opening would put windows on
      // the screen, and the real user config must not decide whether this
      // isolated fixture profile is considered the default.
      defaultProfiles: () => Promise.resolve(["auto"]),
      openInEditor: (id) => {
        opened.push(id);
        return Promise.resolve(`${profilesDir}/${id}.requigami-profile.json`);
      },
      ...replaced,
    },
    execute: (input) => {
      executed.push(input);
      return Promise.resolve({ result: makeResult(input.input), detectedProfile: false });
    },
    readClipboard: () => Promise.resolve("Pour les\r\nclients\n"),
    writeClipboard: () => Promise.resolve(),
    describeError: describeUiError,
  };
}

async function mountApp() {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let mounted!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    mounted = await testRender(<Host />, { width: 110, height: 40, exitOnCtrlC: false });
  });
  const setup = trackRenderer(mounted);

  const settle = async (): Promise<void> => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await setup.flush();
    });
  };
  await settle();

  return {
    frame: () => setup.captureCharFrame(),
    settle,
    chord: async (name: string): Promise<void> => {
      await act(async () => {
        setup.mockInput.pressKey(name, { ctrl: true });
        await setup.flush();
      });
      await settle();
    },
    /** A real terminal sequence, for keys that are not a letter. */
    sequence: async (seq: string): Promise<void> => {
      await act(async () => {
        await setup.mockInput.pressKeys([seq], 30);
        await setup.flush();
      });
      // A lone Escape is only decided once its timeout has passed.
      await new Promise((resolve) => setTimeout(resolve, 70));
      await settle();
    },
    type: async (text: string): Promise<void> => {
      await act(async () => {
        await setup.mockInput.typeText(text);
      });
      await settle();
    },
    horizontal: async (seq: string): Promise<void> => {
      await act(async () => {
        await setup.mockInput.pressKeys([seq], 30);
        await setup.flush();
      });
      await settle();
    },
    arrow: async (direction: "up" | "down"): Promise<void> => {
      await act(async () => {
        setup.mockInput.pressArrow(direction);
        await setup.flush();
      });
      await settle();
    },
    paste: async (text: string): Promise<void> => {
      await act(async () => {
        await setup.mockInput.pasteBracketedText(text);
        await setup.flush();
      });
      await settle();
    },
    enter: async (): Promise<void> => {
      await act(async () => {
        setup.mockInput.pressEnter();
        await setup.flush();
      });
      await settle();
    },
    /**
     * Settles until a condition holds.
     *
     * A save is several real file-system round trips — write, then reload the
     * catalogue — so the wait has to pass real time, not just drain the
     * microtask queue: forty `setTimeout(0)` turns can all elapse before a
     * single write lands, which made this flaky rather than slow.
     */
    waitUntil: async (predicate: () => boolean, label: string): Promise<void> => {
      for (let attempt = 0; attempt < 60; attempt++) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
        await settle();
      }
      throw new Error(`condition jamais atteinte : ${label}`);
    },
  };
}

function Host(): React.ReactNode {
  const onExit = useCallback(() => undefined, []);
  return <OpenTuiApp t={t} services={services()} onExit={onExit} />;
}

/**
 * Asserts a profile is not on disk.
 *
 * Written out rather than through `.rejects`, which bun does not return as a
 * thenable — awaiting it would assert nothing at all.
 */
async function expectNoProfile(id: string): Promise<void> {
  let missing = false;
  try {
    await readLocalProfile(id, profilesDir);
  } catch {
    missing = true;
  }
  expect(missing).toBe(true);
}

/**
 * Walks the highlight down to a row by its label.
 *
 * By label rather than by counting keystrokes: adding one action shifted every
 * index and broke six tests that were really asserting "the fifth row", not
 * "the row that creates a profile".
 */
async function highlightRow(
  app: Awaited<ReturnType<typeof mountApp>>,
  label: string,
): Promise<void> {
  for (let step = 0; step < 20; step++) {
    const row = app
      .frame()
      .split("\n")
      .find((line) => line.includes(label));
    if (row?.includes("›")) return;
    await app.arrow("down");
  }
  throw new Error(`"${label}" jamais surligné`);
}

/** A text without its line breaks and borders, however the terminal cut it. */
function textOf(frame: string): string {
  return frame.replaceAll(/[\s│▍]/gu, "");
}

/** Opens the picker and walks the highlight down to a named profile. */
async function openPickerOn(
  app: Awaited<ReturnType<typeof mountApp>>,
  label: string,
): Promise<void> {
  await app.chord("p");
  for (let step = 0; step < 20; step++) {
    const row = app
      .frame()
      .split("\n")
      .find((line) => line.includes(label));
    if (row?.includes("›")) return;
    await app.arrow("down");
  }
  throw new Error(`"${label}" jamais atteint dans le sélecteur`);
}

/**
 * Waits for the form of an existing profile.
 *
 * It opens once the profile is read from the disk. On a busy machine, what a
 * test typed before that was lost.
 */
async function waitForForm(app: Awaited<ReturnType<typeof mountApp>>): Promise<void> {
  await app.waitUntil(() => !app.frame().includes("Exporter en JSON"), "le formulaire s'ouvre");
}

beforeEach(async () => {
  profilesDir = await mkdtemp(path.join(os.tmpdir(), "rp-flow-profiles-"));
  exportDir = await mkdtemp(path.join(os.tmpdir(), "rp-flow-export-"));
  executed = [];
  opened = [];
  replaced = {};
  await loadProfileCatalog({ profilesDir });
});

afterEach(async () => {
  resetProfileCatalog();
  await rm(profilesDir, { recursive: true, force: true }).catch(() => undefined);
  await rm(exportDir, { recursive: true, force: true }).catch(() => undefined);
});

describe("profile picker and actions", () => {
  test("opens the picker and reaches the actions of a built-in", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");

    const frame = app.frame();
    expect(frame).toContain("Dupliquer");
    // Editing and deleting a built-in are shown with their reason, not hidden.
    expect(frame).toContain("profil intégré");
  }, 120_000);

  test("refuses to edit or delete a built-in", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");

    // "Modifier" is the first row: confirming it must do nothing at all.
    await app.enter();
    expect(app.frame()).toContain("Dupliquer");

    // And the fourth row, "Supprimer", is just as inert.
    await highlightRow(app, "Supprimer");
    await app.enter();
    expect(app.frame()).not.toContain("Supprimer « clean »");
  }, 120_000);

  test("escape leaves the actions overlay", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");
    expect(app.frame()).toContain("Dupliquer");

    await app.sequence(KeyCodes.ESCAPE);
    expect(app.frame()).not.toContain("Dupliquer");
  }, 120_000);
});

describe("expert", () => {
  test("is picked by hand, and sends the language of the interface with the idea", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Expert");
    await app.enter();
    await app.type("portfolio");
    await app.chord("g");

    expect(executed).toHaveLength(1);
    expect(executed[0]).toMatchObject({
      input: "portfolio",
      profileId: "expert",
      level: "standard",
      fallbackLanguage: "français",
    });
  }, 120_000);

  test("gives its copy what it does, which no field shows", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Expert");
    await app.chord("a");
    await highlightRow(app, "Dupliquer");
    await app.enter();
    await waitForForm(app);
    // Its instructions are long: the fields and the keys stay on screen.
    expect(app.frame()).toContain("Identifiant");
    expect(app.frame()).toContain("^S");
    await app.type(" bis");
    await app.chord("s");
    await app.waitUntil(
      () => app.frame().includes("« expert-bis » enregistré"),
      "la sauvegarde se termine",
    );

    expect((await readLocalProfile("expert-bis", profilesDir)).purpose).toBe("develop");
  }, 180_000);
});

describe("creating a profile", () => {
  test("the picker offers creation directly, without the actions chord", async () => {
    const app = await mountApp();
    await app.chord("p");

    // The row sits last, after the profiles: the list reads as what you can
    // pick, then what you can do.
    await highlightRow(app, "Nouveau profil local");
    await app.enter();

    // The form, not a selected profile named after the row.
    const frame = app.frame();
    expect(frame).toContain("Identifiant");
    expect(frame).toContain("Instructions");
  }, 120_000);

  test("creates it, refreshes the catalogue and selects it", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");

    await highlightRow(app, "Nouveau profil local");
    await app.enter();
    expect(app.frame()).toContain("Nouveau profil local");

    await app.type("Support");
    // Tab walks: name -> id -> description.
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.type("Pour le support");
    // description -> base -> level -> instructions
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.type("Reste factuel.");
    // Enter saved the profile here, with the first line alone.
    await app.enter();
    await app.type("Cite tes sources.");
    await app.chord("s");
    await app.waitUntil(() => !app.frame().includes("Enregistrement"), "la sauvegarde se termine");

    const stored = await readLocalProfile("support", profilesDir);
    expect(stored.name).toBe("Support");
    expect(stored.description).toBe("Pour le support");
    expect(stored.instructions).toBe("Reste factuel.\nCite tes sources.");

    // The overlay is gone and the new profile is the selected one.
    const frame = app.frame();
    expect(frame).not.toContain("Nouveau profil local");
    expect(frame).toContain("support");
  }, 180_000);

  test("shows a validation message instead of writing an incomplete profile", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");
    await highlightRow(app, "Nouveau profil local");
    await app.enter();

    // Nothing typed at all: the save has to be refused, visibly.
    await app.chord("s");

    expect(app.frame()).toContain("obligatoire");
  }, 120_000);

  test("escape abandons the form without writing anything", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");
    await highlightRow(app, "Nouveau profil local");
    await app.enter();
    await app.type("Jetable");

    await app.sequence(KeyCodes.ESCAPE);

    expect(app.frame()).not.toContain("Nouveau profil local");
    await expectNoProfile("jetable");
  }, 120_000);
});

describe("editing and deleting a local profile", () => {
  beforeEach(async () => {
    await createLocalProfile(EXISTING, { profilesDir });
    await loadProfileCatalog({ profilesDir });
  });

  test("edits it and keeps the change on disk", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    // "Modifier" is the first row and available on a local profile.
    await app.enter();
    await waitForForm(app);
    expect(app.frame()).toContain("Modifier");

    await app.type(" niveau 2");
    await app.chord("s");
    await app.waitUntil(() => !app.frame().includes("Enregistrement"), "la sauvegarde se termine");

    const stored = await readLocalProfile("support-client", profilesDir);
    expect(stored.name).toBe("Support client niveau 2");
    // The id is never renamed by an edit.
    expect(stored.id).toBe("support-client");
  }, 180_000);

  test("the identifier of an existing profile takes nothing", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    await highlightRow(app, "Modifier");
    await app.enter();
    await app.waitUntil(() => app.frame().includes("non modifiable"), "le formulaire s'ouvre");

    await app.sequence(KeyCodes.TAB);
    await app.type("x");
    await app.paste("yz");

    expect(app.frame()).toContain("support-client  non modifiable");
  }, 180_000);

  test("asks before deleting, and deletes on confirmation", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    await highlightRow(app, "Supprimer");
    await app.enter();

    expect(app.frame()).toContain("Supprimer");
    // Still on disk while the question stands.
    expect(await readLocalProfile("support-client", profilesDir)).toBeDefined();

    await app.enter();
    await app.waitUntil(() => !app.frame().includes("Supprimer «"), "la suppression se termine");
    await expectNoProfile("support-client");
  }, 180_000);

  test("escape cancels the deletion and keeps the file", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    await highlightRow(app, "Supprimer");
    await app.enter();

    await app.sequence(KeyCodes.ESCAPE);

    expect(await readLocalProfile("support-client", profilesDir)).toBeDefined();
  }, 180_000);

  test("opens the file with the system's default application", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    await highlightRow(app, "Ouvrir dans l'éditeur");
    await app.enter();

    await app.waitUntil(() => opened.length > 0, "le fichier est ouvert");
    expect(opened).toEqual(["support-client"]);
    // The overlay closes: nothing can know when a detached editor saves.
    expect(app.frame()).not.toContain("Dupliquer");
  }, 120_000);

  test("does not offer to open a built-in, which has no file", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");
    await highlightRow(app, "Ouvrir dans l'éditeur");
    await app.enter();

    expect(opened).toEqual([]);
    // Still on the actions list: the row is inert, with its reason beside it.
    expect(app.frame()).toContain("profil intégré");
  }, 120_000);

  test("exports it to a real file", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    await highlightRow(app, "Exporter en JSON");
    await app.enter();
    await app.waitUntil(() => !app.frame().includes("Exporter en JSON"), "l'export se termine");

    // The exported file carries the same suffix as a stored one: it is the file
    // most likely to be read outside Requigami, and it can be copied straight back
    // into the profiles directory.
    const written = await readFile(
      path.join(exportDir, "support-client.requigami-profile.json"),
      "utf8",
    );
    expect(JSON.parse(written)).toEqual(EXISTING);
  }, 180_000);

  test("never writes over a file that already has the name of the export", async () => {
    const target = path.join(exportDir, "support-client.requigami-profile.json");
    await writeFile(target, "à moi", "utf8");
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    await highlightRow(app, "Exporter en JSON");
    await app.enter();
    await app.waitUntil(() => app.frame().includes("rien n'a été écrit"), "le refus s'affiche");

    // The whole sentence, on as many lines as it takes: it holds the path.
    expect(textOf(app.frame())).toContain(textOf(t("error.profile.fileExists", { path: target })));
    expect(await readFile(target, "utf8")).toBe("à moi");
  }, 180_000);

  test.each([
    ["Supprimer", "profile.not_deleted", "error.profile.notDeleted"],
    ["Ouvrir dans l'éditeur", "profile.not_opened", "error.profile.notOpened"],
    ["Exporter en JSON", "profile.not_written", "profiles.export.unwritable"],
  ] as const)(
    "« %s » qui échoue dit pourquoi",
    async (row, code, message) => {
      const file = "/fichier/refusé.json";
      const fail = () => Promise.reject(new RequigamiError(code, 1, { params: { path: file } }));
      replaced = { remove: fail, openInEditor: fail, exportToFile: fail };
      const app = await mountApp();
      await openPickerOn(app, "Support client");
      await app.chord("a");
      await highlightRow(app, row);
      await app.enter();
      if (row === "Supprimer") await app.enter();

      const said = textOf(t(message, { path: file }));
      await app.waitUntil(() => textOf(app.frame()).includes(said), "l'échec s'affiche");
    },
    180_000,
  );

  test("duplicates it into a second, independent profile", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Support client");
    await app.chord("a");
    await highlightRow(app, "Dupliquer");
    await app.enter();
    await waitForForm(app);

    // The form opens on the source's name with an empty id, so typing extends
    // the name and the id follows it — a duplicate cannot silently reuse the
    // id it was copied from.
    await app.type(" bis");
    await app.chord("s");
    await app.waitUntil(() => !app.frame().includes("Enregistrement"), "la sauvegarde se termine");

    const copy = await readLocalProfile("support-client-bis", profilesDir);
    expect(copy.name).toBe("Support client bis");
    expect(copy.instructions).toBe(EXISTING.instructions);
    expect(copy.extends).toBe("clean");
    // The source is untouched.
    expect((await readLocalProfile("support-client", profilesDir)).name).toBe("Support client");
  }, 180_000);
});

describe("a profile of the project", () => {
  test("is copied into a local one, and changed only in its repository", async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), "rp-flow-project-"));
    try {
      const team = { ...EXISTING, id: "equipe", name: "Équipe" };
      await createLocalProfile(team, { profilesDir: projectDir });
      await loadProfileCatalog({ profilesDir, projectProfilesDir: projectDir });

      const app = await mountApp();
      await openPickerOn(app, "Équipe");
      await app.chord("a");
      expect(app.frame()).toContain("profil du projet");
      expect(app.frame()).not.toContain("profil intégré");

      await highlightRow(app, "Dupliquer");
      await app.enter();
      await waitForForm(app);
      await app.type(" bis");
      await app.chord("s");
      await app.waitUntil(
        () => !app.frame().includes("Enregistrement"),
        "la sauvegarde se termine",
      );

      expect(await readLocalProfile("equipe-bis", profilesDir)).toEqual({
        ...team,
        id: "equipe-bis",
        name: "Équipe bis",
      });
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  }, 180_000);
});

describe("form text fields", () => {
  test("un enregistrement refusé se dit une fois, dans le formulaire resté ouvert", async () => {
    const file = "/refusé/support.json";
    replaced = {
      create: () =>
        Promise.reject(new RequigamiError("profile.not_written", 1, { params: { path: file } })),
    };
    const app = await mountApp();
    await app.chord("p");
    await highlightRow(app, "Nouveau profil local");
    await app.enter();
    await app.type("Support");
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.type("Pour le support");
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.type("Reste factuel.");
    await app.chord("s");
    await app.waitUntil(() => app.frame().includes("Impossible d'écrire"), "le refus s'affiche");

    expect(app.frame().split("Impossible d'écrire")).toHaveLength(2);
    expect(app.frame()).toContain("Reste factuel.");
  }, 180_000);

  test("take what is pasted, by the terminal or with Ctrl+V", async () => {
    const app = await mountApp();
    await app.chord("p");
    await highlightRow(app, "Nouveau profil local");
    await app.enter();

    await app.paste("Support client bis\n");
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.chord("v");
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.paste("Reste factuel.\nVouvoie.");
    await app.chord("v");
    await app.chord("s");
    await app.waitUntil(() => !app.frame().includes("Enregistrement"), "la sauvegarde se termine");

    expect(await readLocalProfile("support-client-bis", profilesDir)).toMatchObject({
      name: "Support client bis",
      description: "Pour les clients",
      instructions: "Reste factuel.\nVouvoie.Pour les\nclients",
    });
  }, 180_000);
});

describe("form choice fields", () => {
  test("left and right change the value, as the hint says", async () => {
    const app = await mountApp();
    await app.chord("p");
    await highlightRow(app, "Nouveau profil local");
    await app.enter();

    // name -> id -> description -> Base
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    // The row under the "Base" label — the other empty fields say "(vide)" too,
    // so the assertion has to name which one it means.
    const baseValue = (): string | undefined => {
      const rows = app.frame().split("\n");
      const label = rows.findIndex((row) => row.includes("Base"));
      return rows[label + 1];
    };

    expect(baseValue()).toContain("(vide)");

    await app.horizontal(KeyCodes.ARROW_RIGHT);
    // The advertised key does what it advertises.
    expect(baseValue()).toContain("clean");

    await app.horizontal(KeyCodes.ARROW_LEFT);
    expect(baseValue()).toContain("(vide)");
  }, 120_000);
});

describe("level and profile", () => {
  test("selecting a profile adopts the level it declares", async () => {
    const app = await mountApp();
    // The header shows the level, so the change is visible rather than silent.
    expect(app.frame()).toContain("standard");

    await openPickerOn(app, "Clean");
    await app.enter();

    // `clean` declares "minimal"; before this the field was read by nothing.
    await app.waitUntil(() => app.frame().includes("minimal"), "le niveau suit le profil");
    expect(app.frame()).toContain("minimal");
  }, 120_000);

  test("« auto » revient au niveau de la configuration", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.enter();
    await app.waitUntil(() => app.frame().includes("minimal"), "le niveau suit le profil");

    // « clean » l'avait baissé, et personne n'a choisi de niveau.
    await app.chord("p");
    await app.enter();
    await app.type("un prompt");
    await app.chord("g");

    expect(executed[0]).toMatchObject({ profileId: "auto", level: DEFAULT_CONFIG.defaultLevel });
  }, 120_000);

  test("a level chosen by hand survives a later profile change", async () => {
    const app = await mountApp();

    await app.chord("l");
    // The level list is minimal | standard | complete: two steps down reaches
    // "complete".
    await app.arrow("down");
    await app.arrow("down");
    await app.enter();
    await app.waitUntil(() => app.frame().includes("complete"), "le niveau est choisi");

    await openPickerOn(app, "Clean");
    await app.enter();

    // `clean` would have suggested "minimal"; the deliberate choice wins.
    expect(app.frame()).toContain("complete");
  }, 120_000);
});

describe("using a local profile", () => {
  test("generates with the profile created in this session", async () => {
    const app = await mountApp();
    await openPickerOn(app, "Clean");
    await app.chord("a");
    await highlightRow(app, "Nouveau profil local");
    await app.enter();

    await app.type("Support");
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.type("Pour le support");
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.sequence(KeyCodes.TAB);
    await app.type("Reste factuel.");
    await app.chord("s");
    await app.waitUntil(() => !app.frame().includes("Enregistrement"), "la sauvegarde se termine");

    // Straight into a generation: the profile has to be usable, not just listed.
    await app.type("un prompt");
    await app.chord("g");

    expect(executed).toHaveLength(1);
    expect(executed[0]?.profileId).toBe("support");
  }, 240_000);
});
