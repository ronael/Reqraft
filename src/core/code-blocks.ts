/**
 * Fenced code of the request that the rewrite did not give back as it was.
 *
 * The policy sent to the model asks it to leave code blocks alone. When it does
 * not, a changed operator or number reads like the original: nobody sees it.
 */

const FENCE = /^(?:`{3,}|~{3,})/;
/** Marks that prose does not use. Fences also frame quoted prose, which is there to be rewritten. */
const CODE_MARK = /[{}[\]=<>$|\\_]/;
const NAME_LIMIT = 60;

/** The closed blocks: after a fence left open, the prose that follows would count as code. */
function fencedCode(text: string): string[][] {
  const blocks: string[][] = [];
  let open: { fence: string; language: string; lines: string[] } | null = null;

  for (const line of splitLines(text)) {
    const content = line.trimStart();
    const [fence = ""] = FENCE.exec(content) ?? [];
    const info = content.slice(fence.length);
    if (open === null) {
      if (fence !== "" && !info.includes("`")) open = { fence, language: info.trim(), lines: [] };
    } else if (fence.startsWith(open.fence) && info === "") {
      const lines = withoutMargin(open.lines);
      if (open.language !== "" || lines.some(isCode)) blocks.push(lines);
      open = null;
    } else {
      open.lines.push(line);
    }
  }
  return blocks.filter((lines) => lines.length > 0);
}

function isCode(line: string): boolean {
  return line.endsWith(");") || CODE_MARK.test(line);
}

/** Line endings and trailing spaces change from one editor to another without changing the code. */
function splitLines(text: string): string[] {
  return text
    .normalize("NFC")
    .split("\n")
    .map((line) => line.trimEnd());
}

/** The block without the blank lines around it, nor the indentation all its lines share. */
function withoutMargin(lines: string[]): string[] {
  const written = lines.flatMap((line, index) => (line === "" ? [] : [index]));
  const block = lines.slice(written.at(0) ?? lines.length, (written.at(-1) ?? 0) + 1);
  const margin = block
    .filter((line) => line !== "")
    .reduce((least, line) => Math.min(least, line.length - line.trimStart().length), Infinity);
  return block.map((line) => line.slice(margin));
}

/** A list item indents the whole block: its first line gives the margin of the others. */
function holds(output: string[], block: string[]): boolean {
  const [first = ""] = block;
  return output.some((line, start) => {
    if (!line.endsWith(first)) return false;
    const margin = line.slice(0, line.length - first.length);
    return (
      margin.trim() === "" &&
      block.every((code, offset) => output[start + offset] === (code === "" ? "" : margin + code))
    );
  });
}

function nameOf([first = ""]: string[]): string {
  const characters = Array.from(first.trim());
  return characters.length > NAME_LIMIT
    ? `${characters.slice(0, NAME_LIMIT).join("")}…`
    : characters.join("");
}

/** The first line of each block of code that changed or disappeared, to name it. */
export function detectAlteredCodeBlocks(input: string, output: string): string[] {
  const blocks = fencedCode(input);
  if (blocks.length === 0) return [];
  const lines = splitLines(output);
  return blocks.filter((block) => !holds(lines, block)).map(nameOf);
}
