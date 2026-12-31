import type { KnownShell } from "./detector.js";

/** A line of a shell's file that already gives a name a meaning. */
export interface NameDefinition {
  /** Its place among the lines of the file. */
  index: number;
  /** False for a function, an abbreviation, or an alias that goes on over other lines. */
  isAlias: boolean;
  /** What an alias of bash or zsh starts: `codex` for `alias codex="TERM=xterm codex --yolo"`. */
  runs?: string;
}

/** Text between quotes, or a character after a backslash: neither ends a word. */
const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'|\\./.source;

/** A word, or a comment and all that follows it. */
const WORD = new RegExp(String.raw`#.*|(?:${QUOTED}|[^\s"'\\;&|])+`, "g");

/** `p() {` in bash and zsh, `function p` in every shell, `function global:p` in PowerShell. */
const FUNCTION = /^\s*(?:function\s+(?:\w+:)?([\w.:-]+)|([\w.:-]+)\s*\(\s*\))/i;

function wordsOf(line: string): string[] {
  return [...line.matchAll(WORD)]
    .map(([word]) => word)
    .filter((word) => !word.startsWith("#"))
    .map((word) => word.replace(/["'\\]/g, ""));
}

/** What follows a command in a line, if the line calls it. */
function argumentsOf(words: string[], command: RegExp): string[] {
  const place = words.findIndex((word) => command.test(word));
  return place === -1 ? [] : words.slice(place + 1);
}

function firstArgument(args: string[]): string | undefined {
  return args.find((arg) => !arg.startsWith("-"));
}

interface AliasedName {
  name: string | undefined;
  runs?: string;
}

/** The names a line makes aliases of, in the way of each shell. */
function aliasesOf(words: string[], shell: KnownShell): AliasedName[] {
  switch (shell) {
    case "bash":
    case "zsh":
      // One command may define several: `alias a=b c=d`.
      return argumentsOf(words, /^alias$/)
        .filter((word) => word.includes("="))
        .map((word) => {
          const place = word.indexOf("=");
          const started = word.slice(place + 1).split(/\s+/);
          return {
            name: word.slice(0, place),
            // The variables set for the command come before it.
            runs: started.find((part) => part !== "" && !/^\w+=/.test(part)),
          };
        });
    case "fish":
      // `alias a b` as well as `alias a=b`.
      return [{ name: firstArgument(argumentsOf(words, /^alias$/))?.split("=")[0] }];
    case "powershell": {
      const args = argumentsOf(words, /^(?:set-alias|new-alias|sal|nal)$/i);
      const label = args.findIndex((arg) => /^-name$/i.test(arg));
      return [{ name: label === -1 ? firstArgument(args) : args[label + 1] }];
    }
  }
}

/** The lines that give a name a meaning, in their order. A comment gives none. */
export function findDefinitions(
  lines: readonly string[],
  name: string,
  shell: KnownShell,
): NameDefinition[] {
  // PowerShell alone takes `P` and `p` for one name.
  const isName = (word: string | undefined): boolean =>
    shell === "powershell" ? word?.toLowerCase() === name.toLowerCase() : word === name;

  return lines.flatMap((line, index): NameDefinition[] => {
    const words = wordsOf(line);
    // Given twice in a line, a name keeps its last meaning.
    const alias = aliasesOf(words, shell)
      .filter(({ name: word }) => isName(word))
      .at(-1);
    if (alias !== undefined) {
      const goesOn = /["'\\]/.test(line.replace(WORD, ""));
      return [{ index, isAlias: !goesOn, runs: alias.runs }];
    }
    const [, afterKeyword, beforeParentheses] = FUNCTION.exec(line) ?? [];
    const isAbbreviation = shell === "fish" && isName(firstArgument(argumentsOf(words, /^abbr$/)));
    return isAbbreviation || isName(afterKeyword ?? beforeParentheses)
      ? [{ index, isAlias: false }]
      : [];
  });
}
