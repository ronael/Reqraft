import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { WINDOWS_APP_ID } from "@/apps/desktop/main/windows-app-id.js";
import {
  createIsolatedHome,
  MOCK_CONFIG,
  packagedApp,
  writeConfig,
} from "../e2e/desktop-launcher.js";
import { desktopTestEnvironment } from "../e2e/desktop-process.js";
import { DebuggedPage, debuggingAddress } from "./devtools.js";
import { REPORT, RESULT, rewritten, SOON, windowsLines, WindowsSession } from "./session.js";

/**
 * Requigami used on Windows as a person uses it: real keys, real windows, the
 * real clipboard.
 *
 * It takes the keyboard, the mouse and the clipboard of the computer for a few
 * minutes: only `pnpm test:windows` runs it. The clipboard is given back at the
 * end. The rewriting is the mock provider's, which puts `[mock]` in front of
 * the text, without any key or network.
 */
const describeWindows = describe.runIf(
  process.platform === "win32" && process.env.npm_lifecycle_event === "test:windows",
);

const TEST_TIMEOUT_MS = 60_000;

/** Another text in each place: an earlier result still on screen cannot pass for this one. */
function letterFrom(place: string): string {
  return `Bonjour Léa,\n\nvoici la liste depuis ${place} 🍵 :\n- thé\n- café`;
}

const WEB_PAGES = [
  {
    name: "a field",
    text: letterFrom("Edge"),
    field: `<textarea class="field" style="width: 100%; height: 90vh">${letterFrom("Edge")}</textarea>`,
  },
  {
    // As in WhatsApp, Discord or Slack. Only a copy gives the character back.
    name: "a message whose emoji is an image",
    text: "à demain 🍵 !",
    field:
      `<div class="field" contenteditable>à demain <img alt="🍵" width="20" height="20" ` +
      `src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"> !</div>`,
  },
];

const FREE_INPUT = `document.querySelector("textarea.capsule-input")?.value`;
const CHOSEN_LEVEL = `document.querySelector(".level-option[aria-pressed=true]")?.textContent`;

const run = promisify(execFile);

/**
 * The first of these programs this computer has. `existsSync` would not do:
 * Windows Terminal comes from the Store as a link that Node cannot follow.
 */
function installed(...places: [folder: string | undefined, file: string][]): string | undefined {
  return places
    .map(([folder, file]) => path.join(folder ?? "", file))
    .find((candidate) => lstatSync(candidate, { throwIfNoEntry: false }) !== undefined);
}

const EDGE = installed(
  [process.env["ProgramFiles(x86)"], "Microsoft/Edge/Application/msedge.exe"],
  [process.env.ProgramFiles, "Microsoft/Edge/Application/msedge.exe"],
);
const VSCODE = installed(
  [process.env.LOCALAPPDATA, "Programs/Microsoft VS Code/Code.exe"],
  [process.env.ProgramFiles, "Microsoft VS Code/Code.exe"],
);

let session: WindowsSession;

beforeAll(async () => {
  session = await WindowsSession.start();
  return () => session.stop();
}, 120_000);

afterEach(() => session.clear());

describeWindows("a selection, rewritten and put back", () => {
  it.each([
    { kind: "classic", name: "a standard text box" },
    { kind: "slow", name: "an application that only answers Ctrl+C and Ctrl+V, and late" },
  ] as const)(
    "in $name",
    async ({ kind }) => {
      const text = letterFrom(kind);
      const copied = await session.copy({ text: "copié avant" });
      const window = await session.openField(text, { kind });

      const capsule = await session.capture(kind, text);
      session.expectOnScreen(capsule);
      await session.screenshot(capsule.window, `capsule-${kind}`);
      // Windows gives the text of a standard field: nothing has to be copied.
      const { changes } = await session.driver.ask("readClipboard");
      expect(changes === copied.changes).toBe(kind === "classic");

      const read = (): Promise<string> => session.driver.ask("field", { window });
      await session.replace(kind, read, windowsLines(rewritten(text)));
      await session.expectKeyboardIn(window);
      await session.expectGivenBack(copied);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "by the direct shortcut alone, held down, over a text that was already copied",
    async () => {
      const text = "remplacer sans relire";
      const copied = await session.copy({ text });
      const window = await session.openField(text, { kind: "slow" });

      // Still down, Ctrl and Alt would turn the Ctrl+C of the capture into
      // another shortcut of the application.
      await session.requigami.press("replace", 600);
      const read = (): Promise<string> => session.driver.ask("field", { window });
      await session.timed("direct shortcut to pasted text", () =>
        expect.poll(read, SOON).toBe(rewritten(text)),
      );
      await session.expectKeyboardIn(window);
      await session.expectGivenBack(copied);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "once the profile and the level asked for first are chosen",
    async () => {
      const { driver, requigami } = session;
      const text = "choisir, puis envoyer";
      const window = await session.openField(text);

      await requigami.press("choose");
      const capsule = await session.requigamiInFront();
      await expect.poll(() => requigami.capsule.evaluate(CHOSEN_LEVEL), SOON).toBe("standard");
      await session.screenshot(capsule.window, "capsule-choice");
      await driver.ask("press", { keys: "tab" });
      await expect.poll(() => requigami.capsule.evaluate(CHOSEN_LEVEL), SOON).toBe("complete");
      await driver.ask("press", { keys: "enter" });
      await expect.poll(() => requigami.capsule.evaluate(RESULT), SOON).toBe(rewritten(text));

      const read = (): Promise<string> => driver.ask("field", { window });
      await session.replace("chosen profile", read, rewritten(text));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "with the panel left open behind the capsule",
    async () => {
      const text = "panneau resté ouvert";
      await session.requigami.press("popover");
      await session.requigamiInFront();
      const window = await session.openField(text);

      await session.capture("panel open", text);
      const read = (): Promise<string> => session.driver.ask("field", { window });
      await session.replace("panel open", read, rewritten(text));
      await session.expectKeyboardIn(window);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "in the window it came from, when the application has two",
    async () => {
      const text = "celle de gauche";
      const other = await session.openField("celle de droite", { left: 1100 });
      const window = await session.openField(text);

      await session.capture("two windows", text);
      const read = (): Promise<string> => session.driver.ask("field", { window });
      await session.replace("two windows", read, rewritten(text));

      expect(await session.driver.ask("field", { window: other })).toBe("celle de droite");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "in a window minimized in the meantime",
    async () => {
      const text = "réduite entre-temps";
      const window = await session.openField(text);

      await session.capture("minimized window", text);
      await session.driver.ask("minimize", { window });
      const read = (): Promise<string> => session.driver.ask("field", { window });
      await session.replace("minimized window", read, rewritten(text));
      await session.expectKeyboardIn(window);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "or copied, and the capsule says so, when that window was closed",
    async () => {
      const text = "fermée entre-temps";
      const other = await session.openField("une autre conversation", { left: 1100 });
      const window = await session.openField(text);

      await session.capture("closed window", text);
      await session.driver.ask("close", { window });
      await session.driver.ask("press", { keys: "enter" });

      await session.expectCopiedInstead(text, "capsule-closed-window");
      expect(await session.driver.ask("field", { window: other })).toBe("une autre conversation");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "or copied, and the capsule says so, when the text cannot be changed",
    async () => {
      const text = "en lecture seule";
      const window = await session.openField(text, { readOnly: true });

      await session.capture("read-only text", text);
      await session.driver.ask("press", { keys: "enter" });

      await session.expectCopiedInstead(text, "capsule-read-only");
      expect(await session.driver.ask("field", { window })).toBe(text);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "while Alt, held for the comparison, is still down",
    async () => {
      const text = "comparer, puis remplacer";
      const window = await session.openField(text);

      await session.capture("Alt still down", text);
      // It would turn the Ctrl+V of the replacement into another shortcut.
      await session.driver.ask("press", { keys: "alt+enter", hold: 300 });

      const read = (): Promise<string> => session.driver.ask("field", { window });
      await expect.poll(read, SOON).toBe(rewritten(text));
    },
    TEST_TIMEOUT_MS,
  );
});

describeWindows("the clipboard", () => {
  it(
    "keeps its rich text when the capture has to copy",
    async () => {
      const text = "copie simulée";
      const copied = await session.copy({
        text: "en gras",
        richText: String.raw`{\rtf1\ansi {\b en gras}}`,
      });
      const window = await session.openField(text, { kind: "slow" });

      await session.capture("rich clipboard", text);
      await session.driver.ask("press", { keys: "escape" });
      await session.expectKeyboardIn(window);
      await session.expectGivenBack(copied);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "keeps its image when the result is pasted",
    async () => {
      const text = "une image attend";
      const copied = await session.copy({ image: 32 });
      const window = await session.openField(text);

      await session.capture("image in the clipboard", text);
      const read = (): Promise<string> => session.driver.ask("field", { window });
      await session.replace("image in the clipboard", read, rewritten(text));
      await session.expectGivenBack(copied);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "is offered when nothing is selected, and its rewrite goes where the cursor was",
    async () => {
      const { driver, requigami } = session;
      const text = "copié plus tôt\nsur deux lignes";
      const copied = await session.copy({ text: windowsLines(text) });
      const window = await session.openField("avant : ", { kind: "slow", selection: "nothing" });

      await requigami.press("capture");
      await session.requigamiInFront();
      await expect.poll(() => requigami.capsule.evaluate(FREE_INPUT), SOON).toBe(text);

      await driver.ask("press", { keys: "ctrl+enter" });
      await expect.poll(() => requigami.capsule.evaluate(RESULT), SOON).toBe(rewritten(text));
      const read = (): Promise<string> => driver.ask("field", { window });
      await session.replace("copied text", read, windowsLines(`avant : ${rewritten(text)}`));
      await session.expectKeyboardIn(window);
      await session.expectGivenBack(copied);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "gets the text of the command line, accents and line breaks included",
    async () => {
      const source = letterFrom("le terminal");
      const home = await createIsolatedHome();
      await writeConfig(home, MOCK_CONFIG);
      await run(process.execPath, [path.resolve("dist/cli.js"), source, "--copy"], {
        env: desktopTestEnvironment(home, process.env),
      });
      const { text } = await session.driver.ask("readClipboard");
      expect(text?.replaceAll("\r\n", "\n")).toBe(rewritten(source));
    },
    TEST_TIMEOUT_MS,
  );
});

describeWindows("the capsule and the panel", () => {
  it("have their shortcut, five in all", () => {
    expect(new Set(session.requigami.shortcuts.map(({ intent }) => intent))).toEqual(
      new Set(["capture", "input", "popover", "replace", "choose"]),
    );
  });

  it(
    "take what is typed, compare while Alt is held, and copy",
    async () => {
      const { driver, requigami } = session;
      const text = "écrire à l'équipe";
      await session.openField("derrière la capsule");
      await requigami.press("input");
      const capsule = await session.requigamiInFront();
      session.expectOnScreen(capsule);

      // Over the draft of an earlier test, if any: the capsule keeps drafts.
      await driver.ask("press", { keys: "ctrl+a" });
      await driver.ask("type", { text });
      await expect.poll(() => requigami.capsule.evaluate(FREE_INPUT), SOON).toBe(text);
      await session.screenshot(capsule.window, "capsule-free-input");
      await driver.ask("press", { keys: "ctrl+enter" });
      await expect.poll(() => requigami.capsule.evaluate(RESULT), SOON).toBe(rewritten(text));

      // Alt alone opens the menu of most Windows applications: here it must
      // compare, then leave the keyboard to the capsule.
      const comparing = `document.querySelector(".capsule-diff") !== null`;
      const held = driver.ask("press", { keys: "alt", hold: 1500 });
      await expect.poll(() => requigami.capsule.evaluate(comparing), SOON).toBe(true);
      await held;
      await expect.poll(() => requigami.capsule.evaluate(comparing), SOON).toBe(false);

      await driver.ask("press", { keys: "ctrl+c" });
      await session.expectClipboard({ text: rewritten(text) });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "open near the clock, and close, with the same shortcut",
    async () => {
      const { driver, requigami } = session;
      const text = "deux mots depuis le panneau";
      const behind = await session.openField("derrière le panneau");
      await requigami.press("popover");
      const panel = await session.requigamiInFront();
      session.expectOnScreen(panel);

      await driver.ask("type", { text });
      await driver.ask("press", { keys: "ctrl+enter" });
      await expect.poll(() => requigami.popover.evaluate(RESULT), SOON).toBe(rewritten(text));
      await session.screenshot(panel.window, "popover");

      const copy = await requigami.popover.evaluate<{ x: number; y: number }>(`(() => {
        const button = document.querySelector(".popover-copy").getBoundingClientRect();
        return {
          x: Math.round((button.left + button.width / 2) * devicePixelRatio),
          y: Math.round((button.top + button.height / 2) * devicePixelRatio),
        };
      })()`);
      await driver.ask("click", { window: panel.window, ...copy });
      await session.expectClipboard({ text: rewritten(text) });

      await requigami.press("popover");
      await session.expectKeyboardIn(behind);
    },
    TEST_TIMEOUT_MS,
  );
});

describeWindows("a command running in a terminal, which Ctrl+C would stop", () => {
  /** Says it is alive ten times a second, and notes a Ctrl+C instead of stopping. */
  const COMMAND = `
    const { appendFileSync } = require("node:fs");
    const [log, title] = process.argv.slice(2);
    process.title = title;
    process.on("SIGINT", () => appendFileSync(log, "interrupted\\n"));
    setInterval(() => {
      console.log("still working");
      appendFileSync(log, "beat\\n");
    }, 100);
    setTimeout(() => process.exit(), 60_000);
  `;
  const terminals = [
    { name: "the classic console", file: "conhost.exe", options: "" },
    {
      name: "Windows Terminal",
      file: installed([process.env.LOCALAPPDATA, "Microsoft/WindowsApps/wt.exe"]),
      options: "--window new ",
    },
  ];

  for (const { name, file, options } of terminals) {
    it.skipIf(file === undefined)(
      `goes on in ${name}`,
      async () => {
        const { driver, requigami } = session;
        const folder = await createIsolatedHome();
        const script = path.join(folder, "command.cjs");
        const log = path.join(folder, "log.txt");
        const title = `requigami-${randomUUID()}`;
        await writeFile(script, COMMAND);
        await driver.ask("launch", {
          file: file ?? "",
          arguments: `${options}"${process.execPath}" "${script}" "${log}" ${title}`,
        });
        // On the title bar: a click on the text of the classic console pauses it.
        const titleBar = { window: await session.windowTitled(title), y: 14 };
        const count = async (entry: string): Promise<number> =>
          (await readFile(log, "utf8")).split("\n").filter((line) => line === entry).length;

        await driver.ask("activate", titleBar);
        await requigami.press("capture");
        await session.requigamiInFront();
        const beats = await count("beat");
        await expect.poll(() => count("beat"), SOON).toBeGreaterThan(beats + 5);
        expect(await count("interrupted")).toBe(0);
        await driver.ask("press", { keys: "escape" });

        // The same command does hear a real Ctrl+C: the zero above means something.
        await driver.ask("activate", titleBar);
        await driver.ask("press", { keys: "ctrl+c" });
        await expect.poll(() => count("interrupted"), SOON).toBe(1);
      },
      TEST_TIMEOUT_MS,
    );
  }
});

describeWindows("the applications people use", () => {
  it.skipIf(EDGE === undefined).each(WEB_PAGES)(
    "get $name rewritten in a web page, in Edge",
    async ({ name, text, field }) => {
      const folder = await createIsolatedHome();
      const title = `requigami-${randomUUID()}`;
      const page = path.join(folder, "page.html");
      await writeFile(page, `<!doctype html><meta charset="utf-8"><title>${title}</title>${field}`);
      const edge = spawn(
        EDGE ?? "",
        [
          `--app=${pathToFileURL(page).href}`,
          `--user-data-dir=${path.join(folder, "profile")}`,
          "--remote-debugging-port=0",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-sync",
          // Edge may start itself again, and its debugging address would be lost.
          "--edge-skip-compat-layer-relaunch",
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      try {
        const address = await debuggingAddress(edge.stderr);
        const tab = await DebuggedPage.open(address, (url) => url.protocol === "file:");
        await session.driver.ask("activate", { window: await session.windowTitled(title) });
        await tab.evaluate(
          `document.querySelector(".field").focus(); document.execCommand("selectAll")`,
        );

        await session.capture(`Edge, ${name}`, text);
        const read = (): Promise<string> =>
          tab.evaluate(
            `(({ value, innerText }) => value ?? innerText)(document.querySelector(".field"))`,
          );
        await session.replace(`Edge, ${name}`, read, rewritten(text));
        tab.close();
      } finally {
        edge.kill();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "get a document rewritten, then undone, in Notepad",
    async ({ skip }) => {
      // Someone's notes may be open in it, saved or not.
      const { stdout } = await run("tasklist", ["/FI", "IMAGENAME eq notepad.exe", "/NH"]);
      skip(/notepad\.exe/i.test(stdout), "Notepad is already open");

      const { driver } = session;
      const text = letterFrom("Notepad");
      const folder = await createIsolatedHome();
      const name = `requigami-${randomUUID()}`;
      const file = path.join(folder, `${name}.txt`);
      await writeFile(file, windowsLines(text));
      await driver.ask("launch", { file: "notepad.exe", arguments: `"${file}"` });
      const window = await session.windowTitled(name);
      /** Notepad reopens earlier notes: no key goes to it unless our file is in front. */
      const press = async (keys: string): Promise<void> => {
        expect((await driver.ask("foreground"))?.title).toContain(name);
        await driver.ask("press", { keys });
      };
      const save = async (expected: string): Promise<void> => {
        await press("ctrl+s");
        await expect.poll(() => readFile(file, "utf8"), SOON).toBe(windowsLines(expected));
      };

      const copied = await session.copy({ text: "copié avant" });
      await driver.ask("activate", { window });
      await press("ctrl+a");
      await session.capture("Notepad", text);
      await driver.ask("press", { keys: "enter" });
      await session.expectKeyboardIn(window);
      // Requigami has finished with the keyboard: its keys and ours would mix.
      await session.expectGivenBack(copied);
      await save(rewritten(text));
      await press("ctrl+z");
      await save(text);
      await press("ctrl+w");
    },
    TEST_TIMEOUT_MS,
  );

  it.skipIf(VSCODE === undefined)(
    "get sixty lines rewritten, in VS Code",
    async () => {
      const { driver } = session;
      const lines = Array.from({ length: 60 }, (_, index) => `ligne ${String(index + 1)} : é`);
      const text = lines.join("\n");
      const folder = await createIsolatedHome();
      const name = `requigami-${randomUUID()}.txt`;
      const file = path.join(folder, name);
      await writeFile(file, windowsLines(text));
      const settings = path.join(folder, "data", "User", "settings.json");
      await mkdir(path.dirname(settings), { recursive: true });
      await writeFile(
        settings,
        JSON.stringify({
          "files.autoSave": "afterDelay",
          "files.autoSaveDelay": 100,
          "chat.disableAIFeatures": true,
          "security.workspace.trust.enabled": false,
          "telemetry.telemetryLevel": "off",
          "update.mode": "none",
          "workbench.startupEditor": "none",
        }),
      );
      await driver.ask("launch", {
        file: VSCODE ?? "",
        arguments: [
          `--user-data-dir "${path.join(folder, "data")}"`,
          `--extensions-dir "${path.join(folder, "extensions")}"`,
          "--new-window --skip-welcome --skip-release-notes",
          `"${file}"`,
        ].join(" "),
      });
      const window = await session.windowTitled(name);
      // The title comes before the editor.
      await delay(3000);

      const selectAll = async (): Promise<void> => {
        await driver.ask("activate", { window });
        await driver.ask("press", { keys: "ctrl+a" });
      };
      try {
        await selectAll();
        await session.capture("VS Code", text);
        const read = (): Promise<string> => readFile(file, "utf8");
        await session.replace("VS Code", read, windowsLines(rewritten(text)));
        await session.screenshot(window, "vscode-after");
      } finally {
        // Only now: VS Code answers differently once it has been asked.
        await selectAll();
        await writeFile(
          path.join(REPORT, "vscode-focused-element.json"),
          JSON.stringify(await driver.ask("focusedElement"), null, 2),
        );
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describeWindows("the settings", () => {
  it(
    "show no menu when Alt is pressed",
    async () => {
      const { driver, requigami } = session;
      const settings = await requigami.openSettings();
      const title = await settings.evaluate<string>("document.title");
      const window = await session.windowTitled(title, requigami.processId);
      await driver.ask("activate", { window });
      await session.screenshot(window, "settings");

      const height = await settings.evaluate("window.innerHeight");
      await driver.ask("press", { keys: "alt" });
      await session.screenshot(window, "settings-after-alt");
      expect(await settings.evaluate("window.innerHeight")).toBe(height);
      settings.close();
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "open Requigami at login, and leave nothing behind once told not to",
    async ({ skip }) => {
      const key = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`;
      const entry = (): Promise<string | null> =>
        run("reg", ["query", key, "/v", WINDOWS_APP_ID]).then(
          ({ stdout }) => stdout,
          () => null,
        );
      skip((await entry()) !== null, "Requigami already opens at login here");

      const turn = (on: boolean): Promise<unknown> =>
        session.requigami.capsule.evaluate(`window.requigami.setLoginItem(${String(on)})`);
      try {
        expect(await turn(true)).toMatchObject({ enabled: true });
        expect(await entry()).toContain(packagedApp());
      } finally {
        await turn(false);
      }
      expect(await entry()).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );
});
