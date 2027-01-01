import path from "node:path";
import { ZodError } from "zod";
import { RequigamiError } from "@/core/errors.js";
import { createTranslator } from "@/i18n/translate.js";
import { describeUiError } from "@/shared/errors.js";
import { mainLocale, t } from "./i18n.js";

/**
 * How a failure leaves the main process.
 *
 * Electron hands the renderer `error.toString()`, so whatever an IPC handler
 * throws is what a window ends up showing. Kept apart from `ipc.ts`, which
 * wires the channels: this file only decides how their failures read.
 */

/** What IPC handlers are registered on: Electron's `ipcMain`, or a test's fake. */
export interface HandlerRegistry<Event> {
  handle(channel: string, listener: (event: Event, payload: unknown) => unknown): void;
}

/**
 * `ipcMain`, with every handler's failure worded for the window.
 *
 * Done once, where channels are registered, rather than in each handler: a
 * corrupted configuration file reaches most of them through `loadConfig`, and
 * a channel added later cannot forget what it never has to remember.
 */
export function failuresAsSentences<Event>(
  ipcMain: HandlerRegistry<Event>,
): HandlerRegistry<Event> {
  return {
    handle(channel, listener) {
      ipcMain.handle(channel, async (event, payload) => {
        try {
          return await listener(event, payload);
        } catch (error) {
          throw rendererFailure(refusedFile(error) ?? error);
        }
      });
    },
  };
}

/**
 * The sentence for a file the system refused, or undefined for anything else.
 *
 * Node words it for a terminal: a code, English whatever the interface speaks,
 * and the temporary name a save goes through. The folder is what the person can
 * act on. A program that could not be started has a path too, and no folder.
 */
function refusedFile(error: unknown): Error | undefined {
  if (!(error instanceof Error)) return undefined;
  const { path: file, syscall } = error as NodeJS.ErrnoException;
  if (file === undefined || syscall === undefined || syscall.startsWith("spawn")) return undefined;
  return new Error(t("main.errorFileRefused", { folder: path.dirname(file) }), { cause: error });
}

/**
 * A failure, as the sentence the window shows.
 *
 * A configuration file that no longer parses would read "RequigamiError:
 * config.invalid", and a provider's refusal "ProviderError: Provider error 401:
 * {raw body}" — a body that can echo the key. Requigami's own errors carry a
 * code, so they become the shared catalogue's sentence, in the language of the
 * capsule's errors. A value the contract refuses would read as a page of JSON:
 * the forms name what is wrong before sending, and this is what is left to say
 * when one of them missed a rule. Any other error is already a sentence and
 * goes through unchanged.
 *
 * `provider` names the provider a channel was asked about, for the sentences
 * that mention one; without it, they use the provider the error names.
 */
export function rendererFailure(error: unknown, provider?: string): unknown {
  if (error instanceof ZodError) return new Error(t("main.errorValueRefused"), { cause: error });
  if (!(error instanceof RequigamiError)) return error;
  const { message } = describeUiError(
    error,
    provider ?? String(error.params?.provider ?? ""),
    createTranslator(mainLocale()),
  );
  return new Error(message, { cause: error });
}
