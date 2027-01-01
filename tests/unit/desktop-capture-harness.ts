import type {
  CaptureClipboard,
  CaptureDependencies,
  ClipboardSnapshot,
} from "@/apps/desktop/main/capture.js";
import type { DesktopNativeBridge } from "@/apps/desktop/main/native-bridge.js";

/** Le presse-papiers et l'application source que partagent les essais de la capture. */

export const PLAIN_TEXT = "public.utf8-plain-text";

/** Clipboard fake: `appCopy(text)` simulates the target app answering ⌘C. */
export class FakeClipboard implements CaptureClipboard {
  private content = "";
  private formats: string[] = [];
  readonly writes: string[] = [];
  /** Writes that will be ignored: another program holds the clipboard. */
  heldFor = 0;
  /** Windows gives back what comes before the first NUL: nothing, for the sentinel. */
  stopsAtNul = false;
  /** What VS Code says of a line it copied with nothing selected. */
  copiedWholeLine = false;

  readText(): string {
    return this.stopsAtNul ? (this.content.split("\u0000")[0] ?? "") : this.content;
  }

  writeText(text: string): void {
    if (this.isHeld()) return;
    this.writes.push(text);
    this.content = text;
    this.formats = [PLAIN_TEXT];
  }

  private isHeld(): boolean {
    if (this.heldFor === 0) return false;
    this.heldFor -= 1;
    return true;
  }

  availableFormats(): string[] {
    return this.formats;
  }

  snapshot(): ClipboardSnapshot {
    const content = this.content;
    const formats = [...this.formats];
    return {
      text: content,
      restore: () => {
        if (this.isHeld()) return;
        this.content = content;
        this.formats = formats;
      },
    };
  }

  seedImage(): void {
    this.content = "";
    this.formats = ["public.png"];
  }

  /** Rich text, as Word or a web page copies it: plain text plus HTML. */
  seedRichText(text: string): void {
    this.content = text;
    this.formats = [PLAIN_TEXT, "public.html"];
  }

  appCopy(text: string): void {
    this.content = text;
  }

  copiedWithoutSelection(): boolean {
    return this.copiedWholeLine;
  }

  get currentText(): string {
    return this.content;
  }
}

/** L'application source : ⌘C y copie la sélection, ⌘V met le presse-papiers à sa place. */
export class SourceApp {
  readonly typed: string[] = [];
  /** Ce que chaque ⌘V a remplacé, et par quoi. */
  readonly pasted: { over: string | null; text: string }[] = [];
  /** Occupée, elle ne lit le presse-papiers que bien après ⌘V. */
  pastesAfterMs = 0;
  /** Ce que la personne choisit aussitôt le collage fait. */
  selectedNext: string | null = null;

  constructor(
    private readonly clipboard: FakeClipboard,
    public selected: string | null = null,
  ) {}

  readonly type = (letter: "c" | "v"): Promise<void> => {
    this.typed.push(letter);
    if (letter === "c") {
      if (this.selected !== null) this.clipboard.appCopy(this.selected);
    } else if (this.pastesAfterMs === 0) {
      this.paste();
    } else {
      setTimeout(this.paste, this.pastesAfterMs);
    }
    return Promise.resolve();
  };

  private readonly paste = (): void => {
    this.pasted.push({ over: this.selected, text: this.clipboard.currentText });
    this.selected = this.selectedNext;
  };
}

export function createDeps(
  clipboard: FakeClipboard,
  source = new SourceApp(clipboard),
): CaptureDependencies & { sentKeystrokes: string[] } {
  return {
    clipboard,
    sentKeystrokes: source.typed,
    sendKeystroke: source.type,
    activateApp: () => Promise.resolve(true),
    copiesToCheck: true,
    wait: () => Promise.resolve(),
    copyTimeoutMs: 50,
    pollIntervalMs: 1,
    pasteSettleMs: 1,
  };
}

/** Le pont natif devant `source`, ou devant une application où « sélection » est toujours choisi. */
export function createBridge(clipboard: FakeClipboard, source?: SourceApp): DesktopNativeBridge {
  return {
    frontmostApp: () => Promise.resolve("TextEdit"),
    activateApp: () => Promise.resolve(true),
    readSelection: () => Promise.resolve(null),
    sendKeystroke:
      source?.type ??
      ((letter) => {
        if (letter === "c") clipboard.appCopy("sélection");
        return Promise.resolve();
      }),
    copiesToCheck: true,
    probe: () => Promise.resolve(),
  };
}
