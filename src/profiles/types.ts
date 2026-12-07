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
