import { describe, expect, it } from "vitest";
import {
  createCaptureClipboard,
  type ElectronClipboard,
} from "@/apps/desktop/main/capture-clipboard.js";

interface FakeImage {
  isEmpty: () => boolean;
}

/** Electron's clipboard, reduced to what the capture touches. */
function fakeElectronClipboard(initial: {
  text?: string;
  html?: string;
  rtf?: string;
  image?: FakeImage;
  /** What a page copied under a name of its own, by the format that holds it. */
  custom?: Record<string, Buffer>;
}) {
  const state = { ...initial };
  const calls: string[] = [];
  const clipboard = {
    readText: () => state.text ?? "",
    writeText: (text: string) => {
      calls.push("writeText");
      Object.assign(state, { text, html: undefined, rtf: undefined, image: undefined });
    },
    availableFormats: () => [],
    readHTML: () => state.html ?? "",
    readRTF: () => state.rtf ?? "",
    readImage: () => state.image ?? { isEmpty: () => true },
    readBuffer: (format: string) => state.custom?.[format] ?? Buffer.alloc(0),
    write: (data: { text?: string; html?: string; rtf?: string; image?: FakeImage }) => {
      calls.push("write");
      Object.assign(state, { text: undefined, html: undefined, rtf: undefined, image: undefined });
      Object.assign(state, data);
    },
    clear: () => {
      calls.push("clear");
      Object.assign(state, { text: undefined, html: undefined, rtf: undefined, image: undefined });
    },
  };
  return { clipboard: clipboard as unknown as ElectronClipboard, state, calls };
}

describe("presse-papiers de capture sur Electron", () => {
  it("rend le texte, le HTML et le texte riche d'un seul coup", () => {
    const { clipboard, state } = fakeElectronClipboard({
      text: "titre",
      html: "<b>titre</b>",
      rtf: "{\\rtf1 titre}",
    });
    const capture = createCaptureClipboard(clipboard);

    const saved = capture.snapshot();
    capture.writeText("sentinelle");
    saved.restore();

    expect(saved.text).toBe("titre");
    expect(state).toEqual({ text: "titre", html: "<b>titre</b>", rtf: "{\\rtf1 titre}" });
  });

  it("garde aussi une image posée à côté du texte", () => {
    const image = { isEmpty: () => false };
    const { clipboard, state } = fakeElectronClipboard({ text: "légende", image });
    const capture = createCaptureClipboard(clipboard);

    const saved = capture.snapshot();
    capture.writeText("sentinelle");
    saved.restore();

    expect(state.image).toBe(image);
    expect(state.text).toBe("légende");
  });

  it("vide le presse-papiers qui l'était, au lieu d'y laisser une chaîne vide", () => {
    const { clipboard, calls } = fakeElectronClipboard({});
    const capture = createCaptureClipboard(clipboard);

    const saved = capture.snapshot();
    capture.writeText("sentinelle");
    saved.restore();

    expect(saved.text).toBe("");
    expect(calls).toEqual(["writeText", "clear"]);
  });

  it("écrit les retours à la ligne que Windows attend, et les relit avec \\n", () => {
    const { clipboard, state } = fakeElectronClipboard({});
    const capture = createCaptureClipboard(clipboard, "win32");

    capture.writeText("un\ndeux\r\ntrois");

    expect(state.text).toBe("un\r\ndeux\r\ntrois");
    expect(capture.readText()).toBe("un\ndeux\ntrois");
  });

  it("garde \\n ailleurs", () => {
    const { clipboard, state } = fakeElectronClipboard({});

    createCaptureClipboard(clipboard, "darwin").writeText("un\ndeux");

    expect(state.text).toBe("un\ndeux");
  });

  it("propose le texte copié avec \\n, et le rend tel qu'il était", () => {
    const { clipboard, state } = fakeElectronClipboard({ text: "un\r\ndeux" });
    const capture = createCaptureClipboard(clipboard, "win32");

    const saved = capture.snapshot();
    capture.writeText("sentinelle");
    saved.restore();

    expect(saved.text).toBe("un\ndeux");
    expect(state.text).toBe("un\r\ndeux");
  });

  it.each([
    { platform: "darwin", format: "org.chromium.web-custom-data" },
    { platform: "win32", format: "Chromium Web Custom MIME Data Format" },
  ] as const)("reconnaît sur $platform la ligne que VS Code copie sans sélection", (place) => {
    const { platform, format } = place;
    // Ce que VS Code écrit à côté du texte, tel que Chromium le range.
    const copied = (fromEmptySelection: boolean) => {
      const metadata = { version: 1, isFromEmptySelection: fromEmptySelection, mode: "typescript" };
      const custom = Buffer.from(`vscode-editor-data${JSON.stringify(metadata)}`, "utf16le");
      const { clipboard } = fakeElectronClipboard({ text: "ligne", custom: { [format]: custom } });
      return createCaptureClipboard(clipboard, platform).copiedWithoutSelection();
    };

    expect(copied(true)).toBe(true);
    expect(copied(false)).toBe(false);
  });
});
