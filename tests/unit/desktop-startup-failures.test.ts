import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  invalidConfigChoice,
  invalidConfigDialog,
  invalidFileBackupName,
  isInvalidConfigError,
  setInvalidFileAside,
  startupFailureBox,
} from "@/apps/desktop/main/startup-failures.js";
import { DEFAULT_CONFIG, loadUserConfig } from "@/config/loader.js";
import { getConfigPath } from "@/config/paths.js";
import { RequigamiError } from "@/core/errors.js";
import { createDesktopTranslator } from "@/i18n/desktop/index.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import { corrompreLaConfiguration, isolerLeDossierPersonnel } from "./desktop-main-process.js";

const en = createDesktopTranslator("en");
const fr = createDesktopTranslator("fr");

const CONFIG = "/Users/ada/Library/Application Support/rp/config.json";

/** The choice a click on the button labelled `label` leads to. */
function choiceBehind(label: string, buttons: readonly string[]): string {
  const index = buttons.indexOf(label);
  expect(index, `no “${label}” button`).toBeGreaterThanOrEqual(0);
  return invalidConfigChoice(index);
}

describe("an unreadable settings file at start-up", () => {
  it("says so in plain words, with the path and the likely causes", () => {
    const dialog = invalidConfigDialog(CONFIG, en);

    expect(dialog.message).toBe("Requigami cannot read its settings file.");
    expect(dialog.detail).toContain(CONFIG);
    expect(dialog.detail).toContain("edited by hand");
    expect(dialog.detail).toContain("newer version of rp");
  });

  it("speaks French too", () => {
    const dialog = invalidConfigDialog(CONFIG, fr);

    expect(dialog.message).toBe("Requigami ne peut pas lire son fichier de réglages.");
    expect(dialog.detail).toContain(CONFIG);
    expect(dialog.detail).toContain("modifié à la main");
    expect(dialog.detail).toContain("version plus récente de rp");
    expect(dialog.buttons).toEqual(["Afficher le fichier", "Quitter", "Recommencer"]);
  });

  it("gives each button its action, with Show the file as default and Escape quitting", () => {
    const { buttons, defaultId, cancelId } = invalidConfigDialog(CONFIG, en);

    expect(choiceBehind("Start over", buttons)).toBe("start-over");
    expect(choiceBehind("Show the file", buttons)).toBe("show-file");
    expect(choiceBehind("Quit", buttons)).toBe("quit");
    expect(buttons[defaultId]).toBe("Show the file");
    expect(buttons[cancelId]).toBe("Quit");
  });

  it("quits on any answer that is not one of its buttons", () => {
    expect(invalidConfigChoice(-1)).toBe("quit");
    expect(invalidConfigChoice(3)).toBe("quit");
  });

  it.each([
    ["config.json", "config.invalid-20261202-090507.json"],
    ["credentials.v1.json", "credentials.v1.invalid-20261202-090507.json"],
  ])("names %s after the local date and time when it sets it aside", (file, backup) => {
    const name = invalidFileBackupName(file, new Date(2026, 11, 2, 9, 5, 7), () => false);

    expect(name).toBe(backup);
  });

  it("never takes the name of an earlier copy", () => {
    const taken = new Set([
      "config.invalid-20261202-090507.json",
      "config.invalid-20261202-090507-2.json",
    ]);

    const name = invalidFileBackupName("config.json", new Date(2026, 11, 2, 9, 5, 7), (candidate) =>
      taken.has(candidate),
    );

    expect(name).toBe("config.invalid-20261202-090507-3.json");
  });

  it("recognises the loader's refusal of a value a newer rp wrote", async () => {
    await isolerLeDossierPersonnel();
    const file = getConfigPath();
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ defaultProvider: "a-provider-from-the-future" }));

    const failure = await loadUserConfig().catch((error: unknown) => error);

    expect(isInvalidConfigError(failure)).toBe(true);
    expect(failure).toMatchObject({ params: { path: file } });
    expect(isInvalidConfigError(new Error("config.invalid"))).toBe(false);
  });

  it("starts over from a fresh configuration, keeping the file next to it", async () => {
    const file = await corrompreLaConfiguration();
    const directory = path.dirname(file);
    const now = new Date(2026, 11, 2, 9, 5, 7);
    const earlier = path.join(directory, "config.invalid-20261202-090507.json");
    await writeFile(earlier, "an earlier copy", "utf8");

    const backup = await setInvalidFileAside(file, now);

    expect(backup).toBe(path.join(directory, "config.invalid-20261202-090507-2.json"));
    expect(await readFile(backup, "utf8")).toBe("{ pas du JSON");
    expect(await readFile(earlier, "utf8")).toBe("an earlier copy");
    expect((await readdir(directory)).sort((a, b) => a.localeCompare(b))).toEqual([
      "config.invalid-20261202-090507-2.json",
      "config.invalid-20261202-090507.json",
    ]);
    // What the first-run onboarding starts from: no file, default values.
    await expect(loadUserConfig()).resolves.toEqual(DEFAULT_CONFIG);
  });
});

describe("any other start-up failure", () => {
  it("is one sentence, with Requigami's own error code", () => {
    const failure = new RequigamiError("credential.storage_unavailable", EXIT_CODES.GENERAL_ERROR);

    expect(startupFailureBox(failure, en)).toEqual({
      title: "Requigami could not start",
      content:
        "Something unexpected stopped Requigami while it was starting, so it will quit. You can open it again.\n\nError code: credential.storage_unavailable",
    });
  });

  it("shows neither the message nor the stack of a foreign error", () => {
    const failure = new Error("EACCES: permission denied, open '/Users/ada/secret.json'");

    const box = startupFailureBox(failure, fr);

    expect(box).toEqual({
      title: "Requigami n'a pas pu démarrer",
      content:
        "Un problème inattendu a interrompu le démarrage de Requigami, qui va se fermer. Vous pouvez le relancer.",
    });
    expect(JSON.stringify(box)).not.toContain("secret.json");
  });
});
