export const AUTO_PROFILE_ID = "auto";

/**
 * Where automatic detection lands when the model's response omits a usable
 * `profile` field (malformed JSON, an unrecognised id) — a fixed default, not
 * a guess: see `core/result-parser.ts#resolveDetectedProfileId`.
 */
export const AUTO_FALLBACK_PROFILE_ID = "clean";

/**
 * The built-ins `auto` may pick: the ones that keep the request what it is.
 *
 * `expert` is not one of them. Turning a sentence into a full brief is a choice
 * the user makes, never a guess the model makes for them.
 */
export const AUTO_CANDIDATE_PROFILE_IDS = [
  "clean",
  "code",
  "frontend",
  "web-design",
  "debug",
  "review",
  "writing",
] as const;

export const BUILTIN_PROFILE_IDS = [...AUTO_CANDIDATE_PROFILE_IDS, "expert"] as const;

export type BuiltinProfileId = (typeof BUILTIN_PROFILE_IDS)[number];
