/** Un mot entier, ou un signe isolé. */
const UNIT = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
const ENDS_IN_A_WORD = /[\p{L}\p{N}_]$/u;
const STARTS_WITH_A_WORD = /^[\p{L}\p{N}_]/u;

/** Un signe seul entre deux mots, ou le « h » de « 18h30 ». */
const SEPARATOR = /(?<=\d)(?:h|\sh\s)(?=\d)|(?<=[\p{L}\p{N}_])[\s.,:/\\-](?=[\p{L}\p{N}_])/gu;
/** Ce qui n'ajoute rien au nom : `v2.0`, `./src`, `https://exemple.fr/docs/`. */
const ORNAMENT =
  /(?<![\p{L}\p{N}_])v(?=\d)|(?<![\p{L}\p{N}_.])\.\/|(?<=[\p{L}\p{N}_])\/(?![\p{L}\p{N}_-])/gu;

/** Le texte, sans ce qu'un correcteur ou un clavier change à sa typographie. */
export function plain(text: string): string {
  return text
    .normalize("NFC")
    .replaceAll(/[\u2010\u2011]/g, "-")
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/«\s?|\s?»|[“”]/g, '"');
}

/**
 * La forme sous laquelle deux écritures d'un même terme se comparent.
 *
 * Ce qui sépare deux mots change d'une écriture à l'autre, pas les mots :
 * « 3.5 » et « 3,5 », « 10.000 » et « 10 000 », `src\auth` et `src/auth`,
 * `package json` et `package.json`.
 */
export function canonical(term: string): string {
  return plain(term)
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replaceAll(SEPARATOR, " ")
    .replaceAll(ORNAMENT, "");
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
