/**
 * Reads the text of a JSON file that someone may have saved by hand.
 *
 * Notepad and Windows PowerShell put a mark before the first brace, and
 * `JSON.parse` refuses a file that looks right in every editor.
 */
export function parseJsonFile(content: string): unknown {
  return JSON.parse(content.replace(/^\uFEFF/, "")) as unknown;
}
