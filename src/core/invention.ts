import { REPROMPT_POLICY } from "./reprompt-policy.js";
import { indexTerms, plain } from "./term-index.js";

/**
 * Ce que la reformulation a fait apparaître et qui n'était pas dans la demande.
 *
 * Les chemins de fichiers et les commandes sont les inventions les plus
 * coûteuses d'un outil de reformulation : `src/auth/session.ts` ou
 * `pnpm run migrate` ont l'air d'un fait vérifié, et quelqu'un les exécutera.
 * À l'inverse d'une tournure ajoutée, elles se vérifient localement et sans
 * ambiguïté — le chemin est là, ou il n'y est pas.
 *
 * Le repérage est volontairement conservateur : mieux vaut manquer une
 * invention que crier au loup sur une demande honnête, sans quoi on apprend à
 * ignorer l'avertissement — et on perd aussi les vrais.
 */

const {
  fileExtensions,
  fileLikeNames,
  filesCalledByStem,
  rootFolders,
  commandBinaries,
  shellOnlyBinaries,
  commandVerbs,
} = REPROMPT_POLICY.fidelity.invention;

const WORD = String.raw`\p{L}\p{N}_`;
/** Un caractère de chemin : lettres, chiffres, et ce qu'un nom de fichier tolère. */
const IN_PATH = String.raw`[${WORD}.@~-]`;
const EXTENSIONS = fileExtensions.join("|");

// Une seule tentative par mot, à son début. Reprise à chaque caractère, la
// recherche relisait un long jeton jusqu'au bout autant de fois qu'il en compte.
function slashedPaths(): RegExp {
  return new RegExp(String.raw`(?<!${IN_PATH})${IN_PATH}+(?:/${IN_PATH}+)+`, "gu");
}

function filenames(): RegExp {
  return new RegExp(
    String.raw`(?<!${IN_PATH})[.@~-]*([${WORD}]${IN_PATH}*\.(?:${EXTENSIONS}))(?![${WORD}])`,
    "giu",
  );
}

/** Les URL sont des références, pas des fichiers du projet : on les retire d'abord. */
function withoutUrls(text: string): string {
  return text.replaceAll(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, " ");
}

/**
 * La ponctuation de fin ne fait pas partie du chemin.
 *
 * Un segment tolère le point — c'est ainsi qu'on reconnaît une extension — donc
 * « … dans src/auth/session.ts. » capturait le point final de la phrase et
 * signalait un chemin que personne n'a écrit.
 */
const TRAILING_PUNCTUATION = new Set(["!", ")", ",", ".", ":", ";", "?", "]", "}"]);

function trimPunctuation(candidate: string): string {
  // Une boucle plutôt qu'un `[...]+$` : la classe répétée en fin de motif
  // rétro-suit sur une longue série et coûte plus que ce qu'elle rend.
  let end = candidate.length;
  while (end > 0 && TRAILING_PUNCTUATION.has(candidate[end - 1] ?? "")) end -= 1;
  return candidate.slice(0, end);
}

/** Deux minuscules différentes : `JJ/MM/AAAA` et `yyyy/mm/dd` sont des formats. */
const TWO_LETTERS = /(\p{Ll})(?!\1)\p{Ll}/u;
/** Ni « M./Mme », ni « HTTP/1.1 », ni « Java/.NET », ni « fini.Merci ». */
const DOTTED_NAME = /[^./]\.\p{Ll}/u;
/** `./gradlew`, `~/.zshrc`, `.github/workflows`, mais pas « .jpg/.png ». */
const PATH_START = /^(?:\.{1,2}|~)\/|^\.\p{Ll}[^/]*\/[^.]/u;
/** La barre ouvre le mot dans « /api/users/login », pas dans « et/ou ». */
const LEADING_SLASH = /(?:^|[\s"'(=:])\/$/;

/**
 * Ce qui distingue un chemin de quelques mots séparés par des slashs.
 *
 * Un nom de fichier, un début qui ne trompe pas, ou une profondeur d'au moins
 * trois, sous une racine de projet, après une barre ou dans du code. « et/ou »
 * n'a rien de cela ; « dev/staging/prod » n'a que la profondeur.
 */
function looksLikePath(candidate: string, isLiteral = false): boolean {
  const written = candidate.split("/");
  const root = written[0]?.toLowerCase() ?? "";
  const isInFolder =
    isLiteral ||
    /^(?:\.{1,2}|~|@.+)$/.test(root) ||
    (rootFolders as readonly string[]).includes(root);
  // « React/Next.js » nomme deux technologies ; `src/lib/chart.js`, un fichier.
  const segments = isInFolder
    ? written
    : written.filter(
        (segment) => !(fileLikeNames as readonly string[]).includes(segment.toLowerCase()),
      );
  const path = segments.join("/");
  if (!TWO_LETTERS.test(path)) return false;

  return DOTTED_NAME.test(path) || PATH_START.test(path) || (segments.length >= 3 && isInFolder);
}

function collectPaths(text: string): Set<string> {
  const found = new Set<string>();
  const content = plain(text);
  const inCode = new Set(
    [...codeLines(content).join("\n").matchAll(slashedPaths())].map(([path]) => path),
  );

  // Ce qui est reconnu comme chemin est retiré au passage : sans cela
  // `src/auth/session.ts` serait aussi signalé sous `session.ts`, deux fois la
  // même invention.
  const rest = withoutUrls(content).replaceAll(
    slashedPaths(),
    (match, offset: number, whole: string) => {
      const candidate = trimPunctuation(match);
      const before = whole.slice(Math.max(0, offset - 2), offset);
      const isLiteral = inCode.has(match) || LEADING_SLASH.test(before);
      if (!looksLikePath(candidate, isLiteral)) return match;
      found.add(candidate.toLowerCase());
      return " ";
    },
  );

  for (const [, candidate = ""] of rest.matchAll(filenames())) {
    if (looksLikePath(candidate)) found.add(candidate.toLowerCase());
  }
  return found;
}

/**
 * Ce qu'un texte nomme, d'un seul tenant ou en morceaux : « le fichier
 * session.ts de src/auth » donne `src/auth/session.ts`, « lance les tests avec
 * pnpm » donne `pnpm test`. Rien n'y est inventé, ni perdu.
 */
export function namedIn(text: string): (term: string) => boolean {
  const occurrences = indexTerms(text);
  const isThere = (part: string): boolean => occurrences(part) > 0;
  // « Installe », « les tests » : le verbe d'une commande, dans une phrase.
  const beginsAWord = (part: string): boolean =>
    (commandVerbs as readonly string[]).includes(part) &&
    new RegExp(String.raw`(?<![${WORD}])${part}`, "iu").test(text);

  return (written) => {
    const term = written.toLowerCase();
    if (isThere(term)) return true;
    if ((filesCalledByStem as readonly string[]).includes(term)) {
      return isThere(term.slice(0, term.lastIndexOf(".")));
    }
    const [binary = "", ...words] = term.split(" ");
    if ((commandBinaries as readonly string[]).includes(binary)) {
      return isThere(binary) && words.every((word) => isThere(word) || beginsAWord(word));
    }
    const cut = term.includes("://") ? -1 : term.lastIndexOf("/");
    return cut > 0 && isThere(term.slice(0, cut)) && isThere(term.slice(cut + 1));
  };
}

/**
 * Les chemins présents dans la sortie et absents de la demande.
 *
 * Ni la casse, ni la ponctuation, ni un nom plus court ne font un autre chemin :
 * `Cart.tsx` est connu une fois `src/components/Cart.tsx` donné.
 */
export function detectInventedPaths(input: string, output: string): string[] {
  const isNamed = namedIn(input);
  return [...collectPaths(output)]
    .filter((candidate) => !isNamed(candidate))
    .sort((a, b) => a.localeCompare(b));
}

/** Un programme connu, nommé quelque part dans un texte, et ce qui l'entoure. */
interface Mention {
  previous: string;
  binary: string;
  /** En minuscules, comme on le tape : « Docker » nomme le produit. */
  isTyped: boolean;
  /** Le mot qui suit dans la même phrase, ou rien. */
  argument: string;
  /** Les quelques mots qui suivent, argument compris. */
  following: readonly string[];
}

/** `docker compose down -v` porte son option en troisième place. */
const OPTION_REACH = 3;

function mentionsOf(text: string): Mention[] {
  // La ponctuation reste un mot : dans « npm ou pnpm, rebuild des modules »,
  // elle sépare un outil de la suite de la phrase.
  const written = plain(text)
    .replaceAll(/[\n!),;?]/g, " , ")
    .split(/[^\p{L}\p{N}_.@:/,-]+/u)
    .filter(Boolean);
  const words = written.map((word) => word.toLowerCase());

  return words.flatMap((binary, index) => {
    if (!(commandBinaries as readonly string[]).includes(binary)) return [];
    const next = words.slice(index + 1, index + 1 + OPTION_REACH);
    const end = next.indexOf(",");
    const following = end === -1 ? next : next.slice(0, end);
    const argument = trimPunctuation(following[0] ?? "");
    const isTyped = written[index] === binary;
    return [{ previous: words[index - 1] ?? "", binary, isTyped, argument, following }];
  });
}

function nameOf({ binary, argument }: Mention): string {
  return argument === "" ? binary : `${binary} ${argument}`;
}

/** Les lignes écrites comme du code : entre accents graves, ou derrière un `$`. */
function codeLines(text: string): string[] {
  // Sans la dernière part : rien ne la referme.
  const spans = text
    .split(/`+/)
    .slice(0, -1)
    .filter((_, index) => index % 2 === 1);
  const prompts = text.split("\n").filter((line) => line.trimStart().startsWith("$ "));
  return [...spans.flatMap((span) => span.split("\n")), ...prompts];
}

/**
 * Une commande : un programme connu suivi de son premier argument.
 *
 * `npm` seul ne dit rien — `npm run build` et `npm publish` ne se ressemblent
 * pas. La sous-commande fait donc partie de ce qu'on compare, sans quoi une
 * demande qui mentionne `git` autoriserait n'importe quel `git push --force`.
 */
function collectCommands(text: string): Set<string> {
  // Relevé une fois pour tout le texte : un journal collé nomme `npm` à chaque
  // ligne.
  const inCode = new Set(codeLines(text).flatMap(mentionsOf).map(nameOf));
  return new Set(
    mentionsOf(text)
      .filter((mention) =>
        AMBIGUOUS_PROSE_BINARIES.has(mention.binary)
          ? hasExplicitCommandContext(mention, inCode)
          : isCommand(mention, inCode),
      )
      .map(nameOf),
  );
}

const CONNECTORS = new Set(["and", "avec", "et", "for", "or", "ou", "pour", "to", "with"]);
const OPTION = /^--?\w/;

/**
 * Ce qui distingue une commande d'un outil nommé dans une phrase.
 *
 * « Les scripts npm existants », « un script python pour trier mes photos »,
 * « curl ou Postman » : le programme est connu, le mot qui suit n'est pas son
 * argument. Une adresse, un chemin ou un verbe courant en est un, comme tout
 * mot écrit dans du code. `rm` et ses semblables ne se nomment guère autrement
 * qu'en commande : tout mot leur en est un, sauf ceux qui relient deux noms.
 * Derrière une majuscule, le verbe est un nom : « le Docker build est lent ».
 */
function isCommand(mention: Mention, inCode: ReadonlySet<string>): boolean {
  const { binary, isTyped, argument, following } = mention;
  if (following.some((word) => OPTION.test(word))) return true;
  if (argument === "") return false;
  const isVerb = (shellOnlyBinaries as readonly string[]).includes(binary)
    ? !CONNECTORS.has(argument)
    : (commandVerbs as readonly string[]).includes(argument);
  if (isTyped && isVerb) return true;
  return (
    /\w[:@](?:\w|\/\/)/.test(argument) || looksLikePath(argument) || inCode.has(nameOf(mention))
  );
}

const AMBIGUOUS_PROSE_BINARIES = new Set(["go", "make"]);
const COMMAND_INTRODUCERS = new Set([
  "commande",
  "command",
  "execute",
  "exécute",
  "executer",
  "exécuter",
  "lance",
  "lancer",
  "run",
  "utilise",
  "use",
]);
const GO_SUBCOMMANDS = new Set([
  "build",
  "clean",
  "env",
  "fmt",
  "generate",
  "get",
  "install",
  "list",
  "mod",
  "run",
  "test",
  "tool",
  "version",
  "vet",
  "work",
]);

/** « Make sure », « go to » : les mêmes mots, dans une phrase ordinaire. */
function hasExplicitCommandContext(mention: Mention, inCode: ReadonlySet<string>): boolean {
  const { previous, binary, isTyped, argument } = mention;
  if (inCode.has(nameOf(mention))) return true;
  if (!isTyped) return false;
  // « Utilise Go 1.23 » nomme un langage, quel que soit le verbe qui précède.
  if (binary === "go") return GO_SUBCOMMANDS.has(argument);
  return COMMAND_INTRODUCERS.has(previous) && !CONNECTORS.has(argument);
}

export function detectInventedCommands(input: string, output: string): string[] {
  const isNamed = namedIn(input);
  return [...collectCommands(output)]
    .filter((candidate) => !isNamed(candidate))
    .sort((a, b) => a.localeCompare(b));
}
