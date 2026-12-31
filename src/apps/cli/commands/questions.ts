import process from "node:process";
import readline from "node:readline";
import type { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

/** How long the rest of a paste may take to arrive. Nobody types a line that fast. */
const PASTE_PAUSE_MS = 50;

/** The input closed before an answer: Ctrl+C, Ctrl+D, or a pipe that ends. */
export class InputClosedError extends Error {
  constructor() {
    super("The input closed before an answer.");
    this.name = "InputClosedError";
  }
}

export interface Questions {
  /** One line. Rejects with `InputClosedError` once no answer can come. */
  ask: (question: string) => Promise<string>;
  /** Every line up to an empty one, for a text long enough to be pasted. */
  askText: (question: string) => Promise<string>;
  close: () => void;
}

/**
 * Asks questions on a terminal.
 *
 * `readline`'s own `question` never settles when the input closes, which Node
 * reports as an “unsettled top-level await”. It also drops the lines that
 * arrive before the next question, such as the end of a paste.
 */
export function openQuestions(
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Questions {
  const rl = readline.createInterface({ input, output });
  const received: string[] = [];
  let closed = false;
  let wake = (): void => undefined;
  rl.on("line", (line) => {
    received.push(line);
    wake();
  });
  rl.on("close", () => {
    closed = true;
    wake();
  });

  async function nextLine(): Promise<string> {
    if (received.length === 0 && !closed) {
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    const line = received.shift();
    if (line !== undefined) return line;
    // The cursor is still at the end of the question.
    output.write("\n");
    throw new InputClosedError();
  }

  async function ask(question: string): Promise<string> {
    if (closed) {
      // The answers of a pipe can all be there before the questions.
      output.write(question);
    } else {
      rl.setPrompt(question);
      rl.prompt();
    }
    return await nextLine();
  }

  async function askText(question: string): Promise<string> {
    const lines = [await ask(question)];
    // Correcting one of the next lines must not write the question again.
    rl.setPrompt("");
    for (;;) {
      if (lines.at(-1) === "") {
        await delay(PASTE_PAUSE_MS);
        // An empty line with more behind it belongs to the pasted text.
        if (received.length === 0 && rl.line === "") return lines.join("\n");
      }
      lines.push(await nextLine());
    }
  }

  return {
    ask,
    askText,
    close: () => {
      rl.close();
    },
  };
}

/** Asks a single question. An input that closes gives an empty answer, which declines. */
export async function askOnTerminal(question: string): Promise<string> {
  const questions = openQuestions();
  try {
    return await questions.ask(question);
  } catch (error) {
    if (error instanceof InputClosedError) return "";
    throw error;
  } finally {
    questions.close();
  }
}
