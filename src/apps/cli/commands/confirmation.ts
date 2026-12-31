const YES = ["o", "oui", "y", "yes"];
const NO = ["n", "non", "no"];

/**
 * What a question asked in the terminal was answered. Undefined: neither.
 *
 * Both languages everywhere: answering “oui” to a French question used to
 * cancel, because only `y` and `yes` counted.
 */
export function readYesOrNo(answer: string): boolean | undefined {
  const word = answer.trim().toLowerCase();
  if (YES.includes(word)) return true;
  if (NO.includes(word)) return false;
  return undefined;
}
