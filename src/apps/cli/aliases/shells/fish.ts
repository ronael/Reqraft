import { sourceCommand } from "./source.js";
import type { ShellHandler } from "./types.js";

/** What fish refuses as the name of a function, which its aliases are. */
const RESERVED_WORDS = new Set(
  (
    "_ and argparse begin break builtin case command continue else end eval exec for function if " +
    "not or read return set status string switch test time while"
  ).split(" "),
);

export const fishHandler: ShellHandler = {
  name: "Fish",
  beginMarker: "# >>> rp aliases >>>",
  endMarker: "# <<< rp aliases <<<",
  formatAlias(alias: string): string {
    return `alias ${alias} rp`;
  },
  keepsName(name: string): boolean {
    return RESERVED_WORDS.has(name);
  },
  reloadCommand: sourceCommand,
};
