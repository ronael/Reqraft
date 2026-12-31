import type { Level } from "./levels.js";

/**
 * What someone was writing in the capsule, kept until it has served.
 *
 * One window serves every opening, and a selection can take it over at any
 * time. The text being written survives that, with the profile and the level
 * chosen for it, until its rewrite is copied or pasted. It only ever holds what
 * was typed: neither the text of a selection nor the copied text offered in its
 * place is a draft.
 */
export interface CapsuleDraft {
  readonly text: string;
  /** `null` leaves the profile the configuration names. */
  readonly profileId: string | null;
  readonly level: Level;
}

export const EMPTY_DRAFT: CapsuleDraft = { text: "", profileId: null, level: "standard" };
