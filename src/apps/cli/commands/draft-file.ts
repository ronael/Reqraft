import { readFile, writeFile } from "node:fs/promises";
import { RequigamiError } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/**
 * The file a terminal agent keeps its draft in while an editor has it.
 *
 * Shared by `rp edit` and by the interface it opens: whichever sends the text
 * back, a file that cannot be read or written is named the same way.
 */
export async function readDraft(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    throw new RequigamiError("input.file_unreadable", EXIT_CODES.INVALID_INPUT, {
      params: { path: file },
      cause: error,
    });
  }
}

export async function writeDraft(file: string, text: string): Promise<void> {
  try {
    await writeFile(file, text, "utf8");
  } catch (error) {
    throw new RequigamiError("input.file_unwritable", EXIT_CODES.INVALID_INPUT, {
      params: { path: file },
      cause: error,
    });
  }
}
