/** A quote cannot appear between quotes: it closes them, stands alone, and opens them again. */
const ESCAPED_QUOTE = String.raw`'\''`;

/**
 * The command that reads a file again in bash, zsh and fish.
 *
 * Quoted when it has to be: a space would cut the path in two, and in Git Bash
 * the backslashes of a Windows folder would be lost.
 */
export function sourceCommand(filePath: string): string {
  if (/^[\w@%+=:,./-]+$/.test(filePath)) return `source ${filePath}`;
  return `source '${filePath.replaceAll("'", ESCAPED_QUOTE)}'`;
}
