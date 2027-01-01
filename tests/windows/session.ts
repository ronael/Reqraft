import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, vi } from "vitest";
import { removeIsolatedHomes } from "../e2e/desktop-launcher.js";
import { WindowsDriver, type ClipboardContent, type NativeWindow } from "./driver.js";
import { Requigami } from "./requigami.js";

/** Git-ignored: the screenshots and the durations of the last run. */
export const REPORT = path.resolve("release/desktop/windows-report");

/** For `expect.poll`: every answer takes a moment, through real windows. */
export const SOON = { timeout: 10_000, interval: 25 };

/** Read in the capsule or the panel, which show a result the same way. */
export const RESULT = `document.querySelector("textarea.result-editor-input")?.value`;

/** What the mock provider makes of a text. */
export function rewritten(text: string): string {
  return `[mock] ${text}`;
}

/** The line breaks Windows applications write. */
export function windowsLines(text: string): string {
  return text.replaceAll("\n", "\r\n");
}

/** Requigami, started, and the hands that use it. */
export class WindowsSession {
  private readonly openWindows: number[] = [];
  private readonly durations: { step: string; milliseconds: number }[] = [];

  private constructor(
    readonly driver: WindowsDriver,
    readonly requigami: Requigami,
  ) {}

  static async start(): Promise<WindowsSession> {
    await mkdir(REPORT, { recursive: true });
    const driver = await WindowsDriver.start(REPORT);
    await driver.ask("keepClipboard");
    try {
      return new WindowsSession(driver, await Requigami.start(driver));
    } catch (cause) {
      await driver.stop();
      await removeIsolatedHomes();
      throw cause;
    }
  }

  async stop(): Promise<void> {
    await this.requigami.stop();
    await this.driver.ask("giveClipboardBack");
    await this.driver.stop();
    await removeIsolatedHomes();
    await writeFile(path.join(REPORT, "durations.json"), JSON.stringify(this.durations, null, 2));
    console.table(this.durations);
  }

  /** Nothing left on screen for the next test, even after a failure. */
  async clear(): Promise<void> {
    await this.requigami.hide();
    for (const window of this.openWindows.splice(0)) await this.driver.ask("close", { window });
  }

  /** A window of the suite with this text in it, which has the keyboard. */
  async openField(
    text: string,
    options: {
      kind?: "classic" | "slow";
      selection?: "all" | "nothing";
      left?: number;
      /** As in a web page or a received message: Ctrl+V does nothing there. */
      readOnly?: boolean;
    } = {},
  ): Promise<number> {
    const window = await this.driver.ask("open", {
      kind: options.kind ?? "classic",
      title: "Requigami test",
      text: windowsLines(text),
      left: options.left ?? 120,
      top: 120,
      copyDelay: 250,
      pasteDelay: 250,
      readOnly: options.readOnly ?? false,
    });
    this.openWindows.push(window);
    await this.driver.ask("activate", { window });
    await this.driver.ask("select", { window, what: options.selection ?? "all" });
    return window;
  }

  /**
   * The window that shows this title, once it is there. The test clicks in it,
   * then closes it: the title must be one nobody else's window can have, or the
   * process must be given.
   */
  async windowTitled(title: string, process?: number): Promise<number> {
    const { window } = await vi.waitFor(
      async () => {
        const titled = await this.driver.ask("find", { title });
        const found = titled.find((one) => process === undefined || one.process === process);
        if (found === undefined) throw new Error(`No window is titled ${title}.`);
        return found;
      },
      { timeout: 30_000, interval: 100 },
    );
    this.openWindows.push(window);
    return window;
  }

  /** The window that has the keyboard, once it is one of Requigami's. */
  async requigamiInFront(): Promise<NativeWindow> {
    return await vi.waitFor(async () => {
      const front = await this.driver.ask("foreground");
      if (front?.process !== this.requigami.processId) {
        throw new Error(`The keyboard is in "${front?.title ?? ""}", not in Requigami.`);
      }
      return front;
    }, SOON);
  }

  async expectKeyboardIn(window: number): Promise<void> {
    await expect.poll(async () => (await this.driver.ask("foreground"))?.window, SOON).toBe(window);
  }

  /** Puts something on the clipboard, as if it had been copied before the test. */
  async copy(content: {
    text?: string;
    richText?: string;
    image?: number;
  }): Promise<ClipboardContent> {
    await this.driver.ask("writeClipboard", content);
    return await this.driver.ask("readClipboard");
  }

  async expectClipboard(content: Partial<ClipboardContent>): Promise<void> {
    await expect.poll(() => this.driver.ask("readClipboard"), SOON).toMatchObject(content);
  }

  /** Requigami used the clipboard, then put back what was there: it has finished. */
  async expectGivenBack({ changes, ...content }: ClipboardContent): Promise<void> {
    await this.expectClipboard({
      ...content,
      changes: expect.toSatisfy((now: number) => now > changes) as number,
    });
  }

  expectOnScreen({ bounds, workArea }: NativeWindow): void {
    expect(bounds.left).toBeGreaterThanOrEqual(workArea.left);
    expect(bounds.top).toBeGreaterThanOrEqual(workArea.top);
    expect(bounds.right).toBeLessThanOrEqual(workArea.right);
    expect(bounds.bottom).toBeLessThanOrEqual(workArea.bottom);
  }

  /** The capture shortcut, until the capsule shows `text` rewritten. */
  async capture(where: string, text: string): Promise<NativeWindow> {
    await this.requigami.press("capture");
    const capsule = await this.timed(`${where}: shortcut to capsule`, () =>
      this.requigamiInFront(),
    );
    await expect.poll(() => this.requigami.capsule.evaluate(RESULT), SOON).toBe(rewritten(text));
    return capsule;
  }

  /** Enter in the capsule, until the application holds `expected`. */
  async replace(where: string, read: () => Promise<string>, expected: string): Promise<void> {
    await this.timed(`${where}: Enter to pasted text`, async () => {
      await this.driver.ask("press", { keys: "enter" });
      await expect.poll(read, SOON).toBe(expected);
    });
  }

  /** The capsule is back with a message, and the result is on the clipboard. */
  async expectCopiedInstead(text: string, screenshot: string): Promise<void> {
    const announced = `document.querySelector(".toast") !== null`;
    await expect.poll(() => this.requigami.capsule.evaluate(announced), SOON).toBe(true);
    const capsule = await this.requigamiInFront();
    await this.screenshot(capsule.window, screenshot);
    await this.expectClipboard({ text: rewritten(text) });
  }

  async timed<T>(step: string, action: () => Promise<T>): Promise<T> {
    const start = performance.now();
    const result = await action();
    this.durations.push({ step, milliseconds: Math.round(performance.now() - start) });
    return result;
  }

  async screenshot(window: number, name: string): Promise<void> {
    await this.driver.ask("screenshot", { window, path: path.join(REPORT, `${name}.png`) });
  }
}
