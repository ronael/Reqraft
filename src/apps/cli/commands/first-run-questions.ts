import type { Readable, Writable } from "node:stream";
import type { AnsiStyleOptions } from "@/apps/cli/ui/ansi.js";
import {
  formatInitChoice,
  formatInitPrompt,
  formatInitQuestion,
  formatInitStatus,
} from "@/apps/cli/ui/init-format.js";
import type { Translator } from "@/i18n/translate.js";
import { detectCapabilities } from "@/shared/terminal/capabilities.js";
import { readYesOrNo } from "./confirmation.js";
import { openQuestions } from "./questions.js";

/** How `rp init` asks: its menus, its confirmations and its free answers. */

export interface InitIo {
  visual: AnsiStyleOptions;
  t: Translator;
  /** The machine's memory, for the local model recommendation. */
  totalMemoryBytes: number;
  write(message: string): void;
  question(prompt: string): Promise<string>;
  close(): void;
}

export function createIo(
  input: Readable,
  output: Writable,
  env: NodeJS.ProcessEnv,
  t: Translator,
  totalMemoryBytes: number,
): InitIo {
  const questions = openQuestions(input, output);
  const visual = detectCapabilities(env, Boolean((output as Writable & { isTTY?: boolean }).isTTY));
  return {
    visual,
    t,
    totalMemoryBytes,
    write(message: string): void {
      output.write(message);
    },
    async question(prompt: string): Promise<string> {
      return (await questions.ask(prompt)).trim();
    },
    close(): void {
      questions.close();
    },
  };
}

export async function askMenu(
  io: InitIo,
  question: string,
  choices: string[],
  defaultIndex = 0,
): Promise<number> {
  if (question) {
    io.write(`${formatInitQuestion(question, io.visual)}\n\n`);
  }
  for (const [index, choice] of choices.entries()) {
    io.write(`${formatInitChoice(index, choice, index === defaultIndex, io.visual)}\n`);
  }
  io.write("\n");

  for (;;) {
    const answer = await io.question(
      formatInitPrompt(io.t("init.yourChoice"), String(defaultIndex + 1), io.visual, io.t),
    );
    if (!answer) {
      return defaultIndex;
    }
    const index = Number(answer) - 1;
    if (Number.isInteger(index) && index >= 0 && index < choices.length) {
      return index;
    }
    io.write(`${formatInitStatus(io.t("init.invalidChoice"), "error", io.visual)}\n`);
  }
}

export async function askConfirm(
  io: InitIo,
  question: string,
  defaultValue: boolean,
): Promise<boolean> {
  const suffix = io.t(defaultValue ? "init.yesByDefault" : "init.noByDefault");
  for (;;) {
    const answer = await io.question(formatInitPrompt(question, suffix, io.visual, io.t));
    if (!answer) {
      return defaultValue;
    }
    const decided = readYesOrNo(answer);
    if (decided !== undefined) {
      return decided;
    }
    io.write(`${formatInitStatus(io.t("init.yesNo"), "error", io.visual)}\n`);
  }
}

interface ValidTextQuestion {
  question: string;
  /** What Enter answers. */
  proposed: string;
  accepts: (answer: string) => boolean;
  refusal: string;
}

/** Asks until the answer is accepted; a refusal never repeats what was typed. */
export async function askValidText(io: InitIo, asked: ValidTextQuestion): Promise<string> {
  for (;;) {
    const answer = await askText(io, asked.question, asked.proposed);
    if (asked.accepts(answer)) return answer;
    io.write(`${formatInitStatus(asked.refusal, "error", io.visual)}\n`);
  }
}

export async function askText(io: InitIo, question: string, defaultValue: string): Promise<string> {
  const answer = await io.question(formatInitPrompt(question, defaultValue, io.visual, io.t));
  return answer ? answer : defaultValue;
}
