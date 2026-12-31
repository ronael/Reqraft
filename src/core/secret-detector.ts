export interface SecretMatch {
  type: string;
  pattern: string;
  position: number;
  value: string;
}

interface Span {
  start: number;
  end: number;
}

/**
 * One way to recognise a secret.
 *
 * `secretIn` picks the secret out of a match that also holds what names it,
 * the `DB_PASSWORD=` of an assignment, and turns down a match that only looks
 * like one. Without it, the whole match is the secret.
 */
interface SecretPattern {
  type: string;
  regex: RegExp;
  secretIn?: (match: RegExpExecArray) => Span | undefined;
}

/**
 * A private key in its armour, from the BEGIN line to the END line that
 * closes it: RSA, EC, DSA, OPENSSH, ENCRYPTED, or a PGP `PRIVATE KEY BLOCK`.
 * The body is the secret, so the whole block goes. A block whose END line is
 * missing runs to the end of the text rather than sending its body.
 */
const PRIVATE_KEY_BLOCK =
  /-----BEGIN (?<label>[A-Z\d ]*)PRIVATE KEY(?<block> BLOCK)?-----.*?(?:-----END \k<label>PRIVATE KEY\k<block>-----|$)/gs;

/**
 * A JSON Web Token: three base64url segments, the header and the claims both
 * opening on `eyJ` (`{"` encoded). The look-behind only starts a token where a
 * segment starts, which keeps a long run of `eyJ` linear.
 */
const JWT = /(?<![\w-])eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g;

/**
 * An AWS secret access key after the label it is published under:
 * `aws_secret_access_key = …`, `AWS_SECRET_ACCESS_KEY=…`,
 * `"SecretAccessKey": "…"`, `secretAccessKey: '…'`. The label is enough
 * proof, so the 40 characters may be anything a key holds. The quotes and
 * spaces around the separator are bounded, which keeps the look-behind linear.
 */
const LABELLED_AWS_SECRET_KEY =
  /(?<=secret_?access_?key["' \t]{0,4}[:=]["' \t]{0,4})[a-z\d/+]{40}(?![a-z\d/+])/gi;

/**
 * An AWS secret access key on its own: exactly 40 base64 characters, with
 * upper case, lower case and a digit, as a random key has.
 *
 * The run must stand alone, which rules out any 40 characters taken from a
 * longer path, URL or base64 blob. The mix rules out a git SHA (lower-case
 * hex) and the paths and identifiers that hold no digit. A key with no digit
 * (about one in nine hundred) is still caught under its label, above.
 */
const BARE_AWS_SECRET_KEY =
  /(?<![A-Za-z0-9/+])(?=[A-Za-z0-9/+]{0,39}[A-Z])(?=[A-Za-z0-9/+]{0,39}[a-z])(?=[A-Za-z0-9/+]{0,39}\d)[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])/g;

/**
 * A name and the sign that gives it a value: `DB_PASSWORD=`,
 * `export GITHUB_TOKEN = `, `api_key: `.
 *
 * The name is a whole identifier — letters, digits, `_`, `.`, `-` — which
 * the look-behind keeps from starting mid-word. `==`, `=>` and `::` compare,
 * point or qualify, and assign nothing. Only the name and the sign are
 * consumed, so a name inside another one's value is still read: the
 * `?token=` of a URL that follows `https:`.
 */
const ASSIGNMENT = /(?<![\w.-])(?<name>[\w.-]+)[ \t]*(?<separator>=(?![=>])|:(?!:))[ \t]*/g;

/**
 * The words that make a name a secret's when they end it, in lower case. The
 * `_` inside a two-word one is optional, so `apiKey` and `secretKey` count.
 */
const SECRET_WORDS: ReadonlySet<string> = new Set([
  "secret",
  "token",
  "password",
  "passwd",
  "pwd",
  "api_key",
  "apikey",
  "access_key",
  "accesskey",
  "secret_key",
  "secretkey",
  "private_key",
  "privatekey",
  "client_secret",
  "clientsecret",
]);

/** The longest of those words: one that ends a name starts this close to its end. */
const LONGEST_SECRET_WORD = Math.max(...[...SECRET_WORDS].map((word) => word.length));

/**
 * Secret words that name a secret only after another word: `PWD` on its own
 * is the working directory the shell sets, `DB_PWD` a password.
 */
const NEEDS_ANOTHER_WORD: ReadonlySet<string> = new Set(["pwd"]);

function isUpperCase(character: string): boolean {
  return character >= "A" && character <= "Z";
}

function isLowerCase(character: string): boolean {
  return character >= "a" && character <= "z";
}

/**
 * Whether a word of `name` starts at `index`: at the start, after `_`, `.`
 * or `-`, or where camelCase starts one — after a lower-case letter or a
 * digit (`accessToken`, `oauth2Token`), or after an acronym (`JWTSecret`).
 */
function startsAWord(name: string, index: number): boolean {
  if (index === 0) {
    return true;
  }
  const previous = name.charAt(index - 1);
  if (previous === "_" || previous === "." || previous === "-") {
    return true;
  }
  if (!isUpperCase(name.charAt(index))) {
    return false;
  }
  return !isUpperCase(previous) || isLowerCase(name.charAt(index + 1));
}

/**
 * Whether a name says it holds a secret: it ends with one of the secret
 * words, and that word is a word of its own. `DB_PASSWORD`,
 * `AWS_SECRET_ACCESS_KEY`, `refresh_token`, `accessToken` and `MYSQL_PWD` do;
 * `max_tokens`, `TOKEN_TTL`, `password_hint`, `secretary`, `PWD` and
 * `OLDPWD` do not.
 */
function namesASecret(name: string): boolean {
  for (let start = Math.max(0, name.length - LONGEST_SECRET_WORD); start < name.length; start++) {
    if (startsAWord(name, start)) {
      const word = name.slice(start).toLowerCase();
      if (SECRET_WORDS.has(word) && (start > 0 || !NEEDS_ANOTHER_WORD.has(word))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The value that starts right after the sign: a quoted string, spaces
 * allowed, or a run that stops at a space, a quote or a backtick, so the
 * quotes and the code span around the value survive its redaction. Sticky:
 * `assignedValue` places it.
 */
const ASSIGNED_VALUE =
  /"(?<doubleQuoted>[^"\n]+)"|'(?<singleQuoted>[^'\n]+)'|(?<bare>["']?[^\s"'`]+)/y;

/** Values that hold nothing, in any case. */
const EMPTY_VALUES: ReadonlySet<string> = new Set([
  "none",
  "null",
  "nil",
  "undefined",
  "true",
  "false",
]);

/** How a value that only says where the secret is kept begins. */
const REFERENCE_PREFIXES = ["$", "%", "process.env.", "os.environ", "env(", "ENV["];

/** Empty, a null or a boolean. */
function holdsNothing(value: string): boolean {
  return value === "" || EMPTY_VALUES.has(value.toLowerCase());
}

/** `$TOKEN`, `${TOKEN}`, `%API_KEY%`, `process.env.API_KEY`, `os.environ[…]`, `env(…)`, `ENV[…]`. */
function isReference(value: string): boolean {
  return REFERENCE_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/** `<token>`, `{token}`, `{{ token }}`, `****`, `xxxx`, or a value already redacted. */
function isPlaceholder(value: string): boolean {
  if (value === "[REDACTED]" || /^[*xX]+$/.test(value)) {
    return true;
  }
  return (
    (value.startsWith("<") && value.endsWith(">")) || (value.startsWith("{") && value.endsWith("}"))
  );
}

/**
 * Whether a value, without its quotes, stands for a secret instead of being
 * one. A number is still a secret: `PASSWORD=1234` is one.
 */
function standsForASecret(value: string): boolean {
  return holdsNothing(value) || isReference(value) || isPlaceholder(value);
}

/**
 * Punctuation that may close a sentence or a statement right after an
 * unquoted value: `password = None.`, `token = null;`.
 */
const CLOSING_PUNCTUATION = ".,;!?)";

/**
 * The value without the punctuation that closes its sentence. Walked from
 * the end rather than matched with `[…]+$`, which backtracks on a long run of
 * punctuation followed by a letter.
 */
function withoutClosingPunctuation(value: string): string {
  let end = value.length;
  while (end > 0 && CLOSING_PUNCTUATION.includes(value.charAt(end - 1))) {
    end -= 1;
  }
  return value.slice(0, end);
}

/**
 * Whether an unquoted value after `name:` is a secret rather than the rest of
 * a sentence. `Password: please reset it` and `Password: incorrect.` are
 * prose; `password: hunter2!x` and `api_key: abcd1234efgh` are not. A word is
 * short and made of letters, so a value holding a digit or a symbol from
 * eight characters on, or any value from sixteen on, counts, once the
 * sentence's closing punctuation is set aside.
 */
function readsAsSecret(value: string): boolean {
  const word = withoutClosingPunctuation(value);
  return word.length >= 16 || (word.length >= 8 && /[^\p{L}]/u.test(word));
}

/**
 * The value given to a name that says it is secret, without the name or the
 * quotes, so the redacted text still reads `DB_PASSWORD="[REDACTED]"`.
 *
 * `name = value` always assigns; `name: value` also opens sentences, so an
 * unquoted value there has to read as a secret. Whatever the form, a value
 * that only stands for a secret is none, the punctuation after an unquoted
 * one set aside. A value that is a secret is redacted whole, that
 * punctuation included: it may belong to the secret.
 */
function assignedValue(assignment: RegExpExecArray): Span | undefined {
  if (!namesASecret(assignment.groups?.name ?? "")) {
    return undefined;
  }
  ASSIGNED_VALUE.lastIndex = assignment.index + assignment[0].length;
  const value = ASSIGNED_VALUE.exec(assignment.input);
  if (!value?.groups) {
    return undefined;
  }
  const { doubleQuoted, singleQuoted, bare } = value.groups;
  const quoted = doubleQuoted ?? singleQuoted;
  if (quoted !== undefined) {
    // Inside the quotes, which stay.
    const start = value.index + 1;
    return standsForASecret(quoted) ? undefined : { start, end: start + quoted.length };
  }
  if (
    bare === undefined ||
    standsForASecret(withoutClosingPunctuation(bare.replace(/^["']/, "")))
  ) {
    return undefined;
  }
  if (assignment.groups?.separator === ":" && !readsAsSecret(bare)) {
    return undefined;
  }
  return { start: value.index, end: value.index + bare.length };
}

/**
 * What follows `Authorization: Bearer`. A token is long and holds a digit,
 * which the words of a sentence about bearer tokens do not.
 */
const BEARER_TOKEN = /\bBearer[ \t]{1,8}(?<token>(?=[\w.~+/-]*\d)[\w.~+/-]{16,}=*)/gi;

function bearerToken(match: RegExpExecArray): Span | undefined {
  const { token = "" } = match.groups ?? {};
  const end = match.index + match[0].length;
  return { start: end - token.length, end };
}

/** The account in an address: `postgres://admin:…@host`. Bounded, to stay linear. */
const ADDRESS_ACCOUNT =
  /\b[a-z][a-z\d+.-]{1,20}:\/\/(?<user>[^\s:/@]{0,128}):(?<password>[^\s/@]{1,256})@/gi;

/** `postgres:postgres` and `user:password` are what every example shows. */
function addressPassword(match: RegExpExecArray): Span | undefined {
  const { user = "", password = "" } = match.groups ?? {};
  if (standsForASecret(password) || password === user || password === "password") return undefined;
  const end = match.index + match[0].length - 1;
  return { start: end - password.length, end };
}

/** From the most precise pattern to the most generic: `detectSecrets` relies on this order. */
const SECRET_PATTERNS: readonly SecretPattern[] = [
  { type: "private key", regex: PRIVATE_KEY_BLOCK },
  { type: "GitHub token", regex: /gh[pousr]_\w{36,}/g },
  { type: "GitHub token", regex: /github_pat_\w{60,}/g },
  // Before OpenAI's, so an Anthropic key is never named after another provider.
  { type: "Anthropic API key", regex: /sk-ant-[a-zA-Z0-9_-]{32,}/g },
  { type: "OpenAI API key", regex: /sk-(?:proj|svcacct|admin)-[\w-]{20,}/g },
  { type: "OpenAI API key", regex: /sk-[a-zA-Z0-9]{48}/g },
  { type: "DeepSeek API key", regex: /(?<![\w-])sk-[a-f\d]{32}(?![\w-])/g },
  { type: "Slack token", regex: /xox[abprs]-[A-Za-z0-9-]{10,}/g },
  { type: "Stripe API key", regex: /(?:sk|rk)_live_[A-Za-z0-9]{20,}/g },
  { type: "Google API key", regex: /AIza[\w-]{35}/g },
  { type: "JWT", regex: JWT },
  { type: "AWS access key", regex: /AKIA[0-9A-Z]{16}/g },
  { type: "AWS access key", regex: /ASIA[0-9A-Z]{16}/g },
  { type: "AWS secret key", regex: LABELLED_AWS_SECRET_KEY },
  { type: "AWS secret key", regex: BARE_AWS_SECRET_KEY },
  { type: "access token", regex: BEARER_TOKEN, secretIn: bearerToken },
  { type: "password in an address", regex: ADDRESS_ACCOUNT, secretIn: addressPassword },
  { type: "generic secret", regex: ASSIGNMENT, secretIn: assignedValue },
];

/**
 * The secrets the input holds, in pattern order.
 *
 * A match that lies entirely inside the match of an earlier, more precise
 * pattern is the same secret seen less precisely, and is left out: the
 * AWS-shaped run inside an Anthropic key, a line of a private key's body, or
 * the value of `API_KEY=sk-ant-…`, which is an Anthropic key and nothing more.
 * Partial overlaps stay, and so does a generic value that holds a precise key
 * and more: `API_KEY="sk-ant-… backup"` names both.
 */
export function detectSecrets(input: string): SecretMatch[] {
  const matches: SecretMatch[] = [];

  for (const { type, regex, secretIn } of SECRET_PATTERNS) {
    // Only an earlier pattern's match is looked at: the matches of one
    // pattern do not overlap. The one exception is harmless: in a chained
    // `TOKEN=PASSWORD=x`, both values stay and the redaction merges them.
    const earlier = indexSpans(matches);
    for (const match of input.matchAll(regex)) {
      const span = secretIn
        ? secretIn(match)
        : { start: match.index, end: match.index + match[0].length };
      if (span && !earlier.holds(span)) {
        matches.push({
          type,
          pattern: regex.source,
          position: span.start,
          value: input.slice(span.start, span.end),
        });
      }
    }
  }

  return matches;
}

/**
 * Answers "does one of these matches hold this span?" in logarithmic time.
 *
 * Sorted by start, a match holds the span when it starts no later and ends no
 * earlier; the furthest end among the matches that start no later decides.
 * A text full of secrets would otherwise compare every match with every
 * other one.
 */
function indexSpans(matches: readonly SecretMatch[]): { holds(span: Span): boolean } {
  const sorted = matches
    .map((match) => ({ start: match.position, end: match.position + match.value.length }))
    .sort((a, b) => a.start - b.start);
  const furthestEnd: number[] = [];
  for (const span of sorted) {
    furthestEnd.push(Math.max(span.end, furthestEnd.at(-1) ?? 0));
  }

  return {
    holds(span) {
      // The number of matches that start no later than the span.
      let low = 0;
      let high = sorted.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if ((sorted[middle]?.start ?? Infinity) <= span.start) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      return low > 0 && (furthestEnd[low - 1] ?? 0) >= span.end;
    },
  };
}

export function hasSecrets(input: string): boolean {
  return detectSecrets(input).length > 0;
}

/** Each kind of secret the input holds, once, however many share it. */
export function detectSecretKinds(input: string): string[] {
  return [...new Set(detectSecrets(input).map((secret) => secret.type))];
}
