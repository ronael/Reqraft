import clipboard from "clipboardy";
import { RequigamiError } from "@/core/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

export async function readClipboard(): Promise<string> {
  try {
    const content = await clipboard.read();
    return content.trim();
  } catch (error) {
    throw new RequigamiError("clipboard.read_failed", EXIT_CODES.GENERAL_ERROR, { cause: error });
  }
}

export async function writeClipboard(text: string): Promise<void> {
  try {
    await clipboard.write(text);
    const persistedText = await clipboard.read();
    if (persistedText !== text) {
      throw new RequigamiError("clipboard.write_failed", EXIT_CODES.GENERAL_ERROR);
    }
  } catch (error) {
    if (error instanceof RequigamiError) throw error;
    throw new RequigamiError("clipboard.write_failed", EXIT_CODES.GENERAL_ERROR, { cause: error });
  }
}
