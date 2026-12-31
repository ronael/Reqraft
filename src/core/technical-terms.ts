import { detectInventedCommands, detectInventedPaths, namedIn } from "./invention.js";
import { canonical, indexTerms, plain } from "./term-index.js";

/**
 * Littéraux techniques qu'une reformulation doit recopier, pas interpréter.
 *
 * La sélection reste volontairement étroite : chaque forme est syntaxique et
 * vérifiable localement. Les noms métier ordinaires ne sont pas inclus, car
 * décider qu'un synonyme les a préservés demanderait un juge sémantique.
 */

const TECHNICAL_PATTERNS = [
  /\bhttps?:\/\/[^\s<>"'`]+/giu,
  // « Je ne sais pas--peut-être » n'est pas une option.
  /(?<![\p{L}\p{N}_-])--\p{Ll}[\p{L}\p{N}_-]*/gu,
] as const;

const HTTP_ENDPOINT = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[\p{L}\p{N}_./:@%+~-]+)/giu;
/** Derrière une lettre, l'accent grave est une apostrophe : « l`écran ». */
const INLINE_CODE = /(?<!\p{L})`([^`\n]+)`/gu;
const INLINE_CODE_LIMIT = 120;
/** Entre deux chiffres, un tiret sépare : « 1.5-2 jours ». */
const TOKEN = /[\p{L}\p{N}_](?:[\p{L}\p{N}_.]|(?<!\d)-|-(?!\d))*/gu;
const VERSION = /^v?\d+(?:\.\d+)+(?:-[a-z][\da-z.]*)?$/i;
const DATE = /^\d{1,2}\.\d{1,2}\.\d{4}$/;
const TRAILING_PUNCTUATION = new Set(["!", "(", ")", ",", ".", ";", ":", "?", "]", "}"]);

function trimTerm(value: string): string {
  const trimmed = value.trim();
  let end = trimmed.length;
  while (end > 0 && TRAILING_PUNCTUATION.has(trimmed[end - 1] ?? "")) end -= 1;
  return trimmed.slice(0, end);
}

function add(found: Map<string, string>, value: string): void {
  const term = trimTerm(value);
  if (term !== "") found.set(canonical(term), term);
}

function isIdentifier(token: string): boolean {
  // Nom par nom : « fini.Merci » n'a de majuscule qu'après son point.
  return token.split(".").some((name) =>
    name.includes("_")
      ? name.split("_").every((part) => /^\p{L}[\p{L}\p{N}]*$/u.test(part))
      : // Une lettre d'abord : « 20kW » est une mesure.
        /^(?=\p{L})\P{Ll}*\p{Ll}.*\p{Lu}/u.test(name),
  );
}

function addPatternMatches(found: Map<string, string>, text: string): void {
  for (const pattern of TECHNICAL_PATTERNS) {
    for (const match of text.matchAll(pattern)) add(found, match[0]);
  }
}

function addTokenMatches(found: Map<string, string>, text: string): void {
  for (const match of text.matchAll(TOKEN)) {
    const token = trimTerm(match[0]);
    const isVersion = VERSION.test(token) && !DATE.test(token);
    if (isVersion || isIdentifier(token)) add(found, token);
  }
}

function addHttpMatches(found: Map<string, string>, text: string): void {
  for (const [, method = "", route = ""] of text.matchAll(HTTP_ENDPOINT)) {
    // « Delete /tmp/cache » : un verbe, pas une méthode.
    if (method === method.toUpperCase()) add(found, method);
    add(found, route);
  }
}

function addInlineCode(found: Map<string, string>, text: string): void {
  for (const [, code = ""] of text.matchAll(INLINE_CODE)) {
    // Trop long, c'est un passage et non un littéral. Il est lu quand même, sans
    // quoi l'accent qui le ferme ouvrirait le suivant.
    if (code.length <= INLINE_CODE_LIMIT) add(found, code);
  }
}

function removeContainedTerms(terms: string[]): string[] {
  // Deux sauts de ligne, car un seul ne ferait que séparer deux mots d'un terme.
  // Chacun y figure une fois pour lui-même ; une de plus, et un autre le contient.
  const occurrences = indexTerms(terms.join("\n\n"));
  return terms.filter((term) => occurrences(term) === 1);
}

/** Extrait uniquement des formes dont la conservation peut être vérifiée. */
export function extractTechnicalTerms(text: string): string[] {
  const content = plain(text);
  const found = new Map<string, string>();

  const knownSyntax = [...detectInventedPaths("", content), ...detectInventedCommands("", content)];
  for (const value of knownSyntax) {
    add(found, value);
  }
  addPatternMatches(found, content);
  addTokenMatches(found, content);
  addHttpMatches(found, content);
  addInlineCode(found, content);

  const terms = removeContainedTerms([...found.values()]);
  terms.sort((a, b) => a.localeCompare(b));
  return terms;
}

/** Les façons d'écrire un terme que la comparaison ne ramène pas à une seule. */
function writings(term: string): string[] {
  // 12.5 € s'écrit 12,50 €. Mais Python 3.10 n'est pas 3.1.
  if (/^\d+\.\d+$/.test(term)) return [term, `${term}0`];
  // Sans son tiret, « 13.3-inch » se met au pluriel : 13.3 inches.
  if (VERSION.test(term)) return [term, `${term}s`, `${term}es`];
  if (!isIdentifier(term)) return [term];
  // `WiFi`, `Wi-Fi` et `wifi`, `NodeJS` et `Node.js`, `ReactJS` et `React`.
  const words = term.split(/(?<=\p{Ll})(?=\p{Lu})|-/u);
  return [term, words.join(" "), words.join(""), term.replace(/JS$/, "")];
}

/** Termes techniques fournis dans la demande puis absents de la sortie. */
export function detectMissingTechnicalTerms(input: string, output: string): string[] {
  const isNamed = namedIn(output);
  // `user.getName` peut devenir « la méthode getName », si ce qui reste est encore
  // un identifiant (pas le `tsx` de `CartItem.tsx`) et n'a pas changé d'objet
  // (`account.getName`).
  const alone = new Set(output.match(/(?<![\p{L}\p{N}_.])[\p{L}\p{N}_]+/gu));
  const isShortened = (term: string): boolean => {
    const last = term.slice(term.lastIndexOf(".") + 1);
    return isIdentifier(last) && alone.has(last);
  };

  return extractTechnicalTerms(input).filter(
    (term) => !writings(term).some(isNamed) && !isShortened(term),
  );
}
