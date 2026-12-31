import type { RepromptLevel } from "@/core/types.js";

/**
 * What a profile does with the text it is given.
 *
 * `rewrite` keeps it: the same request, better written. The shared rules, the
 * output budget and the fidelity checks all follow from that promise.
 *
 * `develop` starts from an idea and writes the prompt a specialist would have
 * written. The result is longer than its source and names things the user did
 * not type, on purpose, so it gets its own rules (`profiles/base.ts`), budget
 * (`core/reprompt-policy.ts`) and checks (`core/fidelity.ts`).
 */
export const PROFILE_PURPOSES = ["rewrite", "develop"] as const;
export type ProfilePurpose = (typeof PROFILE_PURPOSES)[number];

export interface PromptProfile {
  id: string;
  name: string;
  description: string;
  aliases?: string[];
  detect?: (input: string) => number;
  /** Absent means `rewrite`. */
  purpose?: ProfilePurpose;
  instructions: string;
  defaultLevel: RepromptLevel;
}

/**
 * Why a stored profile is left out.
 *
 * A closed list rather than a sentence: this layer has no language, and each
 * surface puts the reason in the person's own (`i18n/catalog-labels.ts`).
 * `detail` holds the parser's or the system's words, for a terminal and a log.
 */
export type ProfileProblemReason =
  /** The name is taken by a built-in profile, one of its other names, or `auto`. */
  | { code: "builtin"; id: string }
  /** The file name cannot be an identifier. */
  | { code: "file-name" }
  /** A real profile, in a file without the ending of profile files. */
  | { code: "ending" }
  /** The file name and the `id` inside differ. */
  | { code: "mismatch"; id: string; declared: string }
  /** These entries are missing, wrong or unknown. */
  | { code: "fields"; fields: string[] }
  /** Not a profile at all: broken JSON, or something else than an object. */
  | { code: "content"; detail?: string }
  /** Not text, or text whose accents would be lost. */
  | { code: "encoding" }
  /** The file, or the whole folder, cannot be opened. */
  | { code: "access"; detail: string }
  /** The project has a profile of the same name, and it wins there. */
  | { code: "project"; id: string };
