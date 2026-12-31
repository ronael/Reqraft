import { sourceCommand } from "./source.js";
import type { ShellHandler } from "./types.js";

/**
 * The reserved words of bash and zsh, and the commands their files are written
 * with. An alias takes the place of any of them, in the files read after it
 * too: `do` breaks every loop, `test -f notes.txt` sends that file to the
 * provider, and `export` the key that follows it.
 */
const SHELL_WORDS = new Set(
  (
    "alias autoload bindkey break builtin case command continue coproc declare do done echo elif " +
    "else emulate end esac eval exec exit export false fi float for foreach function if in " +
    "integer local nocorrect print printf pwd read readonly repeat return select set setopt shift " +
    "shopt source test then time trap true type typeset ulimit umask unalias unset unsetopt until " +
    "wait while zstyle"
  ).split(" "),
);

export const bashHandler: ShellHandler = {
  name: "Bash",
  beginMarker: "# >>> rp aliases >>>",
  endMarker: "# <<< rp aliases <<<",
  formatAlias(alias: string): string {
    return `alias ${alias}="rp"`;
  },
  keepsName(name: string): boolean {
    return SHELL_WORDS.has(name);
  },
  reloadCommand: sourceCommand,
};
