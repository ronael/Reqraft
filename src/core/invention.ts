import { REPROMPT_POLICY } from "./reprompt-policy.js";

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

const { fileExtensions, fileLikeNames, commandBinaries, shellOnlyBinaries, commandVerbs } =
  REPROMPT_POLICY.fidelity.invention;

/** Un segment de chemin : lettres, chiffres, et ce qu'un nom de fichier tolère. */
const PATH_SEGMENT = String.raw`[\w.@~-]+`;
const EXTENSIONS = fileExtensions.join("|");

function slashedPaths(): RegExp {
  return new RegExp(String.raw`${PATH_SEGMENT}(?:/${PATH_SEGMENT})+`, "g");
}

function filenames(): RegExp {
  return new RegExp(String.raw`\b[\w.@-]+\.(?:${EXTENSIONS})\b`, "gi");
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

const TWO_LETTERS = /\p{L}{2}/u;
const KNOWN_EXTENSION = new RegExp(String.raw`\.(?:${EXTENSIONS})$`, "i");

/**
 * Ce qui distingue un chemin de deux mots séparés par un slash.
 *
 * Trois conditions, chacune posée par un faux positif rencontré : « et/ou » a
 * deux segments et aucun point ; « 12/03 » et « v1.2/1.3 » n'ont pas deux
 * lettres de suite ; « 3/4 » non plus. Ce qui reste — une extension connue,
 * une profondeur d'au moins trois, ou un segment porteur d'un point — désigne
 * bien un fichier ou un dossier.
 */
function looksLikePath(candidate: string): boolean {
  if (!TWO_LETTERS.test(candidate)) return false;
  // « Node.js » se termine comme un fichier et n'en est pas un.
  if ((fileLikeNames as readonly string[]).includes(candidate.toLowerCase())) return false;

  const segments = candidate.split("/");
  return (
    KNOWN_EXTENSION.test(candidate) ||
    segments.length >= 3 ||
    segments.some((segment) => segment.includes("."))
  );
}

function collectPaths(text: string): Set<string> {
  const found = new Set<string>();
  let rest = withoutUrls(text);

  for (const match of rest.matchAll(slashedPaths())) {
    const candidate = trimPunctuation(match[0]);
    if (!looksLikePath(candidate)) continue;
    found.add(candidate.toLowerCase());
  }

  // Ce qui a déjà été reconnu comme chemin est retiré : sans cela
  // `src/auth/session.ts` serait aussi signalé sous `session.ts`, deux fois la
  // même invention.
  for (const path of found) {
    // Échappé : un chemin est du texte, pas une expression — un `.` y est un
    // point, et une parenthèse dans un nom de dossier ferait lever le RegExp.
    rest = rest
      .split(new RegExp(path.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`), "gi"))
      .join(" ");
  }

  for (const match of rest.matchAll(filenames())) {
    const candidate = trimPunctuation(match[0]);
    if (looksLikePath(candidate)) found.add(candidate.toLowerCase());
  }
  return found;
}

/**
 * Les chemins présents dans la sortie et absents de la demande.
 *
 * Comparés en minuscules : un chemin recopié avec une casse différente reste le
 * même chemin, et la casse n'est pas ce qu'on cherche à détecter. De même pour
 * `Cart.tsx`, une fois `src/components/Cart.tsx` donné : c'est le même fichier,
 * nommé plus court.
 */
export function detectInventedPaths(input: string, output: string): string[] {
  const known = [...collectPaths(input)];
  const isKnown = (candidate: string): boolean =>
    known.some((path) => path === candidate || path.endsWith(`/${candidate}`));
  return [...collectPaths(output)]
    .filter((candidate) => !isKnown(candidate))
    .sort((a, b) => a.localeCompare(b));
}

/** Un programme connu, nommé quelque part dans un texte, et ce qui l'entoure. */
interface Mention {
  previous: string;
  binary: string;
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
  const words = text
    .toLowerCase()
    .replaceAll(/[\n!),;?]/g, " , ")
    .split(/[^\p{L}\p{N}_.@:/,-]+/u)
    .filter(Boolean);

  return words.flatMap((binary, index) => {
    if (!(commandBinaries as readonly string[]).includes(binary)) return [];
    const next = words.slice(index + 1, index + 1 + OPTION_REACH);
    const end = next.indexOf(",");
    const following = end === -1 ? next : next.slice(0, end);
    const argument = trimPunctuation(following[0] ?? "");
    return [{ previous: words[index - 1] ?? "", binary, argument, following }];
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
 */
function isCommand(mention: Mention, inCode: ReadonlySet<string>): boolean {
  const { binary, argument, following } = mention;
  if (following.some((word) => OPTION.test(word))) return true;
  if (argument === "") return false;
  if ((shellOnlyBinaries as readonly string[]).includes(binary)) return !CONNECTORS.has(argument);
  return (
    /\w[:@]\w/.test(argument) ||
    looksLikePath(argument) ||
    (commandVerbs as readonly string[]).includes(argument) ||
    inCode.has(nameOf(mention))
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
  const { previous, binary, argument } = mention;
  if (inCode.has(nameOf(mention))) return true;
  // « Utilise Go 1.23 » nomme un langage, quel que soit le verbe qui précède.
  if (binary === "go") return GO_SUBCOMMANDS.has(argument);
  return COMMAND_INTRODUCERS.has(previous) && !CONNECTORS.has(argument);
}

export function detectInventedCommands(input: string, output: string): string[] {
  const known = collectCommands(input);
  return [...collectCommands(output)]
    .filter((candidate) => !known.has(candidate))
    .sort((a, b) => a.localeCompare(b));
}
