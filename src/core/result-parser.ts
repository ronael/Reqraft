import { z } from "zod";
import { AUTO_CANDIDATE_PROFILE_IDS, AUTO_FALLBACK_PROFILE_ID } from "@/profiles/profile-ids.js";
import { stripReasoning } from "./reasoning.js";

/**
 * `ResultSchema` as JSON Schema, for providers that can constrain decoding.
 *
 * Built per request so that every field asked for is required — a grammar
 * then cannot end the object before the profile or the changes — and
 * `rewritten` comes first, or right after the plan of a profile that develops
 * an idea, which the live preview relies on (`core/stream-preview.ts`).
 */
export function resultJsonSchema(fields: {
  profile: boolean;
  changes: boolean;
  /** A profile that develops an idea plans first, and reports no warnings. */
  develop?: boolean;
}): Record<string, unknown> {
  const strings = { type: "array", items: { type: "string" } };
  const develop = fields.develop === true;
  return {
    type: "object",
    properties: {
      ...(develop ? { plan: { type: "string" } } : {}),
      rewritten: { type: "string" },
      ...(fields.profile
        ? { profile: { type: "string", enum: [...AUTO_CANDIDATE_PROFILE_IDS] } }
        : {}),
      ...(fields.changes ? { changes: strings } : {}),
      ...(develop ? {} : { warnings: strings }),
    },
    required: [
      ...(develop ? ["plan"] : []),
      "rewritten",
      ...(fields.profile ? ["profile"] : []),
      ...(fields.changes ? ["changes"] : []),
      ...(develop ? [] : ["warnings"]),
    ],
    additionalProperties: false,
  };
}

/** The usable strings of a list; a lone string counts as a list of one. */
function textList(value: unknown): string[] {
  const items: unknown[] = Array.isArray(value) ? value : [value];
  return items.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

/**
 * Only `rewritten` decides whether the answer is usable. A side field the model
 * got wrong is dropped: refusing the envelope over it would hand the whole JSON
 * back as the rewritten prompt. An empty `rewritten` is kept for the same
 * reason: the engine reports an answer without text.
 */
const ResultSchema = z.object({
  rewritten: z
    .string()
    .nullable()
    .transform((text) => text ?? ""),
  /** Only present when the request used the `auto` profile (prompt-builder.ts#buildAutoDetectPrompt). */
  profile: z.string().optional().catch(undefined),
  changes: z.unknown().optional().transform(textList),
  warnings: z.unknown().optional().transform(textList),
});

export interface ParsedResult {
  rewritten: string;
  profile?: string;
  changes: string[];
  modelWarnings: string[];
  format: "structured" | "raw";
}

/**
 * The first line of a fence around a whole answer: nameless, or named after the
 * format asked for or after prose. Any other name is a language, and the fence
 * then belongs to a block of code that the text begins with.
 */
export const WRAPPER_FIRST_LINE = /^(`{3,})(?:json|markdown|md|text|txt)?[^\S\n]*\n/i;

/** A fence on the same line as the whole answer: what follows it is all text. */
const ONE_LINE_FENCE = /^(`{3,})(?!`)(?=[^\n]*$)/;

/**
 * Removes the markdown code fence around a whole answer, closed or cut.
 *
 * Another one inside means a text made of code: everything stays.
 *
 * Slicing rather than one regular expression for both ends: the input is
 * untrusted provider output, and a fence pattern combining a lazy `[\s\S]*?`
 * with an end anchor backtracks super-linearly on an unterminated fence. This
 * stays linear, which matters because parseResult must always return.
 */
export function stripMarkdownFences(text: string): string {
  const trimmed = text.trim();
  const opening = WRAPPER_FIRST_LINE.exec(trimmed) ?? ONE_LINE_FENCE.exec(trimmed);
  const [beginning, fence] = opening ?? [];
  if (beginning === undefined || fence === undefined) return trimmed;

  const inside = trimmed.slice(beginning.length);
  const body = inside.endsWith(fence) ? inside.slice(0, -fence.length) : inside;
  const content = body.trim();

  // An empty fence carries no payload; keep the original text unchanged.
  return content === "" || body.includes(fence) ? trimmed : content;
}

/**
 * The first complete JSON object in the text, or null.
 *
 * A model that finishes its envelope and then keeps talking produces valid
 * JSON followed by prose. `JSON.parse` is all-or-nothing on that, so the good
 * answer was thrown away and the whole degenerate transcript surfaced as the
 * result — hundreds of repeated words where a clean rewrite already sat in the
 * first two hundred characters.
 *
 * Scans for the balanced closing brace, skipping braces inside strings and
 * honouring escapes, so a `{` in the rewritten text cannot end the object
 * early.
 */
function firstJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let index = start;

  while (index < text.length) {
    if (text[index] === '"') {
      // Skip the whole literal: a brace inside it is text, not structure.
      index = endOfJsonString(text, index);
      continue;
    }
    if (text[index] === "{") depth += 1;
    if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
    index += 1;
  }
  return null;
}

/** Index just past the closing quote of the string literal opening at `open`. */
function endOfJsonString(text: string, open: number): number {
  for (let index = open + 1; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
      continue;
    }
    if (text[index] === '"') return index + 1;
  }
  return text.length;
}

export function parseResult(text: string): ParsedResult {
  // Reasoning first: a brace inside it would otherwise be taken for the start
  // of the envelope, and an answer cut short in its reasoning has none at all.
  const cleaned = stripMarkdownFences(stripReasoning(text));
  // Prefer the whole text; fall back to its first object so trailing chatter
  // does not cost the answer.
  const candidate = firstJsonObject(cleaned) ?? cleaned;

  try {
    const parsed = JSON.parse(candidate) as unknown;
    const validated = ResultSchema.parse(parsed);
    return {
      rewritten: validated.rewritten,
      profile: validated.profile,
      changes: validated.changes,
      modelWarnings: validated.warnings,
      format: "structured",
    };
  } catch {
    // Fallback: treat the whole text as rewritten if JSON parsing fails.
    return {
      rewritten: cleaned,
      changes: [],
      modelWarnings: [],
      format: "raw",
    };
  }
}

export interface DetectedProfileResolution {
  profileId: string;
  /**
   * True when `raw` was missing or not a recognised id, so `profileId` above
   * is the fixed fallback rather than something the model actually reported.
   * The caller uses this to raise `profile_detection_fallback` — see
   * `core/engine.ts` — without engine.ts having to re-check membership itself.
   */
  fellBack: boolean;
}

/**
 * Validates the `profile` the model reported for an `auto` request.
 *
 * The model is a text generator, not a trusted enum source: a missing field,
 * a malformed response, or a hallucinated id must not leak past this into a
 * string every other surface (i18n labels, capability parity, the TUI's
 * context row) assumes is one of `BUILTIN_PROFILE_IDS`. Nor may it name a
 * built-in it was not offered, hence the candidates rather than the whole
 * list. The fallback is a fixed constant, not a guess — see
 * `profiles/profile-ids.ts`.
 */
export function resolveDetectedProfileId(raw: string | undefined): DetectedProfileResolution {
  const isCandidate = (id: string): id is (typeof AUTO_CANDIDATE_PROFILE_IDS)[number] =>
    (AUTO_CANDIDATE_PROFILE_IDS as readonly string[]).includes(id);
  if (raw !== undefined && isCandidate(raw)) {
    return { profileId: raw, fellBack: false };
  }
  return { profileId: AUTO_FALLBACK_PROFILE_ID, fellBack: true };
}
