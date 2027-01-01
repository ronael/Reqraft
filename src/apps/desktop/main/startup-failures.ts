import { existsSync } from "node:fs";
import { rename } from "node:fs/promises";
import path from "node:path";
import { RequigamiError } from "@/core/errors.js";
import type { Translate } from "@/i18n/desktop/index.js";

/**
 * What start-up says, and does, when something stops it.
 *
 * Requigami has no Dock icon. A start-up that stopped before its menu-bar icon
 * existed left nothing on screen, and the process kept the single-instance
 * lock, so every relaunch quit in silence. Each failure now gets a native
 * dialog and a way out.
 *
 * Electron-free, like the rest of `main/`: the dialogs stay with the caller.
 * What is decided here — the buttons, what each one does, the name an
 * unreadable file is set aside under — is testable without a runtime.
 */

/** What the person chose for a settings file Requigami cannot read. */
export type InvalidConfigChoice = "show-file" | "quit" | "start-over";

/**
 * The buttons, in the order the dialog lists them.
 *
 * macOS shows the first one on the right, and the Human Interface Guidelines
 * put Cancel — Quit, here — next to it, with the action that changes
 * something furthest away.
 */
const INVALID_CONFIG_CHOICES: readonly InvalidConfigChoice[] = ["show-file", "quit", "start-over"];

const INVALID_CONFIG_LABELS: Record<InvalidConfigChoice, string> = {
  "show-file": "main.invalidConfigShowFile",
  quit: "main.invalidConfigQuit",
  "start-over": "main.invalidConfigStartOver",
};

/** The options `dialog.showMessageBox` takes for an unreadable settings file. */
export interface InvalidConfigDialog {
  type: "warning";
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  noLink: boolean;
}

/** Whether a failure is the configuration file the schema refused. */
export function isInvalidConfigError(error: unknown): error is RequigamiError {
  return error instanceof RequigamiError && error.errorCode === "config.invalid";
}

export function invalidConfigDialog(configPath: string, t: Translate): InvalidConfigDialog {
  return {
    type: "warning",
    message: t("main.invalidConfigMessage"),
    detail: t("main.invalidConfigDetail", { path: configPath }),
    buttons: INVALID_CONFIG_CHOICES.map((choice) => t(INVALID_CONFIG_LABELS[choice])),
    // Showing the file changes nothing, and lets the person look before
    // choosing anything else.
    defaultId: INVALID_CONFIG_CHOICES.indexOf("show-file"),
    // Escape quits: nothing is touched without a choice.
    cancelId: INVALID_CONFIG_CHOICES.indexOf("quit"),
    // Windows would otherwise turn the buttons it does not recognise into
    // command links.
    noLink: true,
  };
}

/** The choice behind the button the dialog returned; anything else quits. */
export function invalidConfigChoice(response: number): InvalidConfigChoice {
  return INVALID_CONFIG_CHOICES[response] ?? "quit";
}

/**
 * The name an unreadable file is set aside under, in its folder.
 *
 * `config.json` becomes `config.invalid-<YYYYMMDD-HHMMSS>.json`, in local time
 * since the person reads it in Finder or Explorer, then `-2`, `-3`… while the
 * name is `taken`: an earlier copy is never written over.
 */
export function invalidFileBackupName(
  file: string,
  now: Date,
  taken: (name: string) => boolean,
): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const day = `${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const { name: original, ext } = path.parse(file);
  const stem = `${original}.invalid-${day}-${time}`;
  let name = `${stem}${ext}`;
  let copy = 1;
  while (taken(name)) {
    copy += 1;
    name = `${stem}-${String(copy)}${ext}`;
  }
  return name;
}

/**
 * Renames the unreadable file in place, and returns its new path.
 *
 * The name is one no file holds yet. Nothing else writes `*.invalid-*` names,
 * and this instance holds the single-instance lock, so none appears between
 * the check and the rename.
 */
export async function setInvalidFileAside(file: string, now = new Date()): Promise<string> {
  const { dir, base } = path.parse(file);
  const backup = path.join(
    dir,
    invalidFileBackupName(base, now, (name) => existsSync(path.join(dir, name))),
  );
  await rename(file, backup);
  return backup;
}

/**
 * The title and text of `dialog.showErrorBox`, for any other failure.
 *
 * One plain sentence. Requigami's own errors add their code, which is worth
 * quoting in an issue; nothing else is shown, since a message or a stack
 * trace can carry a path or a key.
 */
export function startupFailureBox(
  error: unknown,
  t: Translate,
): { title: string; content: string } {
  const sentence = t("main.startupFailed");
  return {
    title: t("main.startupFailedTitle"),
    content:
      error instanceof RequigamiError
        ? `${sentence}\n\n${t("main.startupFailedCode", { code: error.errorCode })}`
        : sentence,
  };
}
