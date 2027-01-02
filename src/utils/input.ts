import { readFile } from "node:fs/promises";
import process from "node:process";
import { RequigamiError } from "@/core/errors.js";
import { EXIT_CODES } from "./exit-codes.js";

/** The encoding a file announces with its first two bytes, UTF-8 otherwise. */
function announcedEncoding([first, second]: Uint8Array): string {
  if (first === 0xff && second === 0xfe) return "utf-16le";
  if (first === 0xfe && second === 0xff) return "utf-16be";
  return "utf-8";
}

/**
 * The text some bytes hold, or undefined when they are not text we can read.
 *
 * `>` in Windows PowerShell writes UTF-16, and announces it. Nothing announces
 * an older encoding: reading it as UTF-8 loses every accent, so it is refused
 * rather than guessed. So is a zero, which no text holds: it comes from an
 * image, an archive, or UTF-16 that does not say its name.
 */
export function decodeText(bytes: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder(announcedEncoding(bytes), { fatal: true }).decode(bytes);
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];

  const bytes = await new Promise<Buffer>((resolve, reject) => {
    process.stdin.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    process.stdin.on("end", () => {
      resolve(Buffer.concat(chunks));
    });
    process.stdin.on("error", reject);
  });

  const text = decodeText(bytes);
  if (text === undefined) {
    throw new RequigamiError("input.not_text", EXIT_CODES.INVALID_INPUT);
  }
  return text.trim();
}

export async function readFileContent(path: string): Promise<string> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw new RequigamiError("input.file_unreadable", EXIT_CODES.INVALID_INPUT, {
      params: { path },
      cause: error,
    });
  }

  const text = decodeText(bytes);
  if (text === undefined) {
    throw new RequigamiError("input.not_text", EXIT_CODES.INVALID_INPUT, { params: { path } });
  }
  return text.trim();
}
