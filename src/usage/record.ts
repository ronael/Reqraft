import { z } from "zod";

/** Which of the two applications sent the request. */
export const USAGE_ORIGINS = ["app", "terminal"] as const;
export type UsageOrigin = (typeof USAGE_ORIGINS)[number];

/**
 * How it ended. `interrupted` covers the person's own stop, the time limit and
 * an answer whose connection was lost: each time the provider may charge what it
 * had written, and never says how much.
 */
export const USAGE_OUTCOMES = ["done", "failed", "interrupted"] as const;
export type UsageOutcome = (typeof USAGE_OUTCOMES)[number];

const CountSchema = z.number().nonnegative();

/**
 * One request sent to a provider, as Reqraft remembers it: what it used, never
 * what it said.
 *
 * No field holds the text, the result, an error message or an address, and none
 * may ever do. A later version can add fields: the ones this version does not
 * know are left out when a line is read.
 */
export const UsageRecordSchema = z.object({
  /** When it was sent, on the clock of the computer: `2027-01-01T14:03:22+01:00`. */
  at: z.iso.datetime({ offset: true }),
  origin: z.enum(USAGE_ORIGINS),
  provider: z.string().min(1),
  model: z.string(),
  /** The profile asked for: `auto` when the model chose it. */
  profile: z.string().min(1),
  level: z.string().min(1),
  outcome: z.enum(USAGE_OUTCOMES),
  durationMs: CountSchema,
  inputTokens: CountSchema.optional(),
  cachedInputTokens: CountSchema.optional(),
  cacheWriteTokens: CountSchema.optional(),
  outputTokens: CountSchema.optional(),
  /** Estimated with the prices of that day; absent when it cannot be known. */
  costUsd: CountSchema.optional(),
});

export type UsageRecord = z.infer<typeof UsageRecordSchema>;

/** `2027-01`, the name of the file a month is kept in. */
export const USAGE_MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

/**
 * An instant as the computer's clock shows it, with its offset.
 *
 * A day of spending is the person's own: in UTC, an evening in New York would
 * count for the next day.
 */
export function localTimestamp(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const local = new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 19);
  const hours = Math.floor(Math.abs(offset) / 60);
  const minutes = Math.abs(offset) % 60;
  return `${local}${offset < 0 ? "-" : "+"}${twoDigits(hours)}:${twoDigits(minutes)}`;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/** The month a record belongs to, and today's. */
export function monthOf(timestamp: string): string {
  return timestamp.slice(0, 7);
}

export function dayOf(timestamp: string): string {
  return timestamp.slice(0, 10);
}
