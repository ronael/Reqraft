import { describe, expect, it } from "vitest";
import { platformWords } from "@/apps/desktop/renderer/shared/platform-words.js";
import { DESKTOP_MESSAGES } from "@/i18n/desktop/index.js";
import { DESKTOP_EN } from "@/i18n/desktop/en.js";
import { DESKTOP_FR } from "@/i18n/desktop/fr.js";

/**
 * Les mots et les touches qui changent d'un système à l'autre.
 *
 * Les catalogues écrivaient « ⌘V » en dur : sous Windows, la capsule demandait
 * une touche qu'aucun clavier PC ne porte. Un libellé dit désormais `{paste}`,
 * et chaque système y met la sienne.
 */

describe("platformWords", () => {
  it("donne les touches et les mots de macOS", () => {
    expect(platformWords("darwin", DESKTOP_EN)).toEqual({
      paste: "⌘V",
      undo: "⌘Z",
      compare: "⌘D",
      hold: "⌥",
      trayArea: "menu bar",
      textEditor: "TextEdit",
    });
  });

  it("donne ceux de Windows, en français comme en anglais", () => {
    expect(platformWords("win32", DESKTOP_EN)).toMatchObject({
      paste: "Ctrl+V",
      undo: "Ctrl+Z",
      compare: "Ctrl+D",
      hold: "Alt",
      trayArea: "notification area",
    });
    expect(platformWords("win32", DESKTOP_FR).trayArea).toBe("zone de notification");
  });
});

describe("les catalogues desktop", () => {
  it.each(Object.entries(DESKTOP_MESSAGES))(
    "n'écrivent plus ⌘ ni ⌥ en dur (%s)",
    (_locale, messages) => {
      const enDur = Object.entries(messages).filter(([, value]) => /[⌘⌥]/.test(value));
      expect(enDur.map(([key]) => key)).toEqual([]);
    },
  );
});
