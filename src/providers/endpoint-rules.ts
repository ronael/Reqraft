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

/**
 * An address a request can be sent to.
 *
 * `localhost:8080` parses, with `localhost:` as its protocol, and would only
 * fail on the first request.
 */
export function isEndpointAddress(value: string): boolean {
  const protocol = URL.parse(value)?.protocol;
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
  return /^[A-Za-z_]\w*$/.test(value) && !value.split("_").some(looksRandom);
}

const SHORTEST_KEY = 20;

/** Twenty characters or more without a break, with digits or in mixed case. */
function looksRandom(part: string): boolean {
  if (part.length < SHORTEST_KEY) return false;
  return /\d/.test(part) || (/[a-z]/.test(part) && /[A-Z]/.test(part));
}
