/**
 * What the settings of a compatible endpoint may hold, wherever they are typed.
 *
 * `rp init`, the Settings form, the setup window and the adapter all read these
 * rules. Each surface had its own, and the terminal had none: it saved an
 * address that every later request refused, and a key typed where the name of a
 * variable was asked.
 */

/** Lowercase letters, digits and hyphens: it is a key of the configuration file. */
export function isEndpointId(value: string): boolean {
  return /^[a-z\d-]+$/.test(value);
}

/** An address in parts, or nothing. Node 20 has no `URL.parse`, which does the same. */
export function parseAddress(value: string): URL | undefined {
  return URL.canParse(value) ? new URL(value) : undefined;
}

/**
 * An address a request can be sent to.
 *
 * `localhost:8080` parses, with `localhost:` as its protocol, and would only
 * fail on the first request.
 */
export function isEndpointAddress(value: string): boolean {
  const protocol = parseAddress(value)?.protocol;
  return protocol === "http:" || protocol === "https:";
}

/**
 * The name of an environment variable, and not the key that it holds.
 *
 * A key pasted here would be saved in plain text and shown wherever the
 * variable is named. Several providers give out keys made of the characters of
 * a name (`gsk_…`, `hf_…`, or no prefix at all), so the shape is not enough.
 */
export function isKeyVariableName(value: string): boolean {
  return isVariableName(value) && !readsAsKey(value);
}

/** Stands for a saved value that is kept without being shown. */
export const HIDDEN_VALUE = "***";

/**
 * The variable saved earlier, unless it is a key typed in its place.
 *
 * Any text was accepted once. What only might be a key is kept: dropping it
 * would cut an endpoint that works from its key.
 */
export function keptKeyVariable(saved: string | undefined): string | undefined {
  if (saved === undefined || isKeyVariableName(saved)) return saved;
  const isKey = KEY_PREFIX.test(saved) || (!isVariableName(saved) && readsAsKey(saved));
  return isKey ? undefined : saved;
}

/** That variable as a window or a terminal may show it. */
export function shownKeyVariable(saved: string | undefined): string | undefined {
  const kept = keptKeyVariable(saved);
  return kept === undefined || isKeyVariableName(kept) ? kept : HIDDEN_VALUE;
}

/** Letters, digits and underscores, which every shell reads. */
function isVariableName(value: string): boolean {
  return /^[A-Za-z_]\w*$/.test(value);
}

/**
 * What a key starts with, at the providers that sign theirs. The identifiers of
 * AWS have a fixed length, which spares `ASIASOUTHEAST1GATEWAY`.
 */
const KEY_PREFIX =
  /^(?:sk-|gsk_|hf_|api_org_|fw_|r8_|[sr]k_|gh[oprsu]_|github_pat_|AIza|A[KS]IA[\dA-Z]{16}$)/;

/** `AZOAIWEUPRDGPT4OMINIKEY` reads as no word, but says what it holds. Hardly any key does. */
const NAMES_A_KEY = /(?:key|token|secret)s?[_v\d]*$/i;

/** Whether a run of characters without a break looks drawn at random. */
function readsAsKey(value: string): boolean {
  const unbroken = value.split(/[^A-Za-z\d]+/).filter(isLongAndMixed);
  if (unbroken.length === 0) return false;
  if (KEY_PREFIX.test(value)) return true;
  return !NAMES_A_KEY.test(value) && !unbroken.every(readsAsWords);
}

const SHORTEST_KEY = 20;

/** Twenty characters or more, with digits or in mixed case. */
function isLongAndMixed(part: string): boolean {
  if (part.length < SHORTEST_KEY) return false;
  return /\d/.test(part) || (/[a-z]/.test(part) && /[A-Z]/.test(part));
}

/**
 * The 240 pairs of letters most used in English, French, German, Spanish,
 * Italian and Portuguese: what follows each letter. They make up 97 % of the
 * pairs of a text in these languages, and a third of those drawn at random.
 * Counted in the messages TypeScript ships in each of them.
 */
const FOLLOWED_BY: Readonly<Record<string, string>> = {
  a: "bcdfgilmnoprstuvz",
  b: "aeijlorsu",
  c: "acehiklortu",
  d: "adeioru",
  e: "abcdefgiklmnpqrstuvxz",
  f: "aeioru",
  g: "aeilnru",
  h: "aeiot",
  i: "abcdefglmnopqrstvz",
  j: "es",
  k: "aelot",
  l: "adeilostuvy",
  m: "abeimopu",
  n: "acdefgilnostuvyz",
  o: "bcdegijlmnprstuvw",
  p: "aceiloprtu",
  q: "u",
  r: "acdefgimnoqrstuwy",
  s: "acdeiopstuxy",
  t: "aehiorstuy",
  u: "abcefgilmnoprst",
  v: "aeio",
  w: "aei",
  x: "pt",
  y: "np",
  z: "aeiu",
};

/**
 * The share of usual pairs from which a run of characters reads as words, and
 * one pair more, since a short run proves less.
 *
 * Measured on random keys and on names of twenty characters or more: a name
 * in a thousand stays below, a key in 350 goes above at twenty characters, and
 * a key in 2,000 at thirty-two.
 */
const USUAL_PAIRS = 0.55;

/** `AzureOpenAiGpt4oMini`: words, whatever their case, with digits here and there. */
function readsAsWords(part: string): boolean {
  const end = lengthWithoutNumber(part);
  let pairs = 0;
  let usual = 0;
  for (let index = 1; index < end; index += 1) {
    const pair = part.slice(index - 1, index + 1);
    // A capital after a small letter opens another word.
    if (/[a-z][A-Z]/.test(pair)) continue;
    const [first = "", second = ""] = pair.toLowerCase();
    pairs += 1;
    if (FOLLOWED_BY[first]?.includes(second)) usual += 1;
  }
  return usual >= pairs * USUAL_PAIRS + 1;
}

/** A name often ends with a number, a year or a version: it tells nothing. */
function lengthWithoutNumber(part: string): number {
  let end = part.length;
  while (/\d/.test(part.charAt(end - 1))) end -= 1;
  return end;
}
