/** Un mot entier, ou un signe isolé. */
const UNIT = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
const ENDS_IN_A_WORD = /[\p{L}\p{N}_]$/u;
const STARTS_WITH_A_WORD = /^[\p{L}\p{N}_]/u;

/** La forme sous laquelle deux écritures d'un même terme se comparent. */
export function canonical(term: string): string {
  return term.normalize("NFKC").toLocaleLowerCase("en-US");
}

/**
 * Lit un texte une fois, puis dit combien de fois un terme y figure, entier :
 * `art.tsx` n'est pas dans `Cart.tsx`.
 *
 * Une trace d'erreurs collée porte des milliers de termes, et relire tout le
 * texte pour chacun figeait l'application. Un terme n'est comparé ici qu'aux
 * endroits où se trouve le plus rare de ses mots.
 */
export function indexTerms(text: string): (term: string) => number {
  const content = canonical(text);
  const positions = new Map<string, number[]>();
  for (const { 0: unit, index } of content.matchAll(UNIT)) {
    const known = positions.get(unit);
    if (known === undefined) positions.set(unit, [index]);
    else known.push(index);
  }

  const isWhole = (start: number, end: number): boolean =>
    !ENDS_IN_A_WORD.test(content.slice(Math.max(0, start - 2), start)) &&
    !STARTS_WITH_A_WORD.test(content.slice(end, end + 2));

  return (term) => {
    const wanted = canonical(term);
    const [rarest] = [...wanted.matchAll(UNIT)]
      .map(({ 0: unit, index }) => ({ offset: index, found: positions.get(unit) ?? [] }))
      .sort((a, b) => a.found.length - b.found.length);
    if (rarest === undefined) return 0;

    return rarest.found
      .map((position) => position - rarest.offset)
      .filter((start) => content.startsWith(wanted, start) && isWhole(start, start + wanted.length))
      .length;
  };
}
