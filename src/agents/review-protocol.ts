import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getConfigDir } from "@/config/paths.js";
import { writeAtomicFile } from "@/utils/atomic-write.js";

/**
 * Reviewing an agent's draft in the desktop app.
 *
 * When the app is open, `rp edit` hands it the draft and waits: the capsule
 * shows before and after, and the answer comes back on the same connection.
 * One JSON line each way, over a connection only this account can open.
 */

/** A draft bigger than this is not a prompt; the terminal review handles it. */
export const MAX_REVIEW_DRAFT_LENGTH = 200_000;

export const ReviewRequestSchema = z
  .object({ version: z.literal(1), draft: z.string().min(1).max(MAX_REVIEW_DRAFT_LENGTH) })
  .strict();
export type ReviewRequest = z.infer<typeof ReviewRequestSchema>;

export const ReviewResponseSchema = z.discriminatedUnion("result", [
  /** Accepted in the capsule: the text to write back. */
  z.object({ result: z.literal("kept"), text: z.string().min(1) }).strict(),
  /** Closed without accepting: the draft stays as it was. */
  z.object({ result: z.literal("cancelled") }).strict(),
  /** The capsule could not take it: `rp edit` falls back to the terminal. */
  z.object({ result: z.literal("busy") }).strict(),
]);
export type ReviewResponse = z.infer<typeof ReviewResponseSchema>;

/** Where the app and `rp edit` meet: one system, one configuration folder. */
export interface ReviewPlace {
  platform: NodeJS.Platform;
  configDir: string;
}

export function reviewPlace(): ReviewPlace {
  return { platform: process.platform, configDir: getConfigDir() };
}

const PIPES = "\\\\.\\pipe\\";

function addressFile({ configDir }: ReviewPlace): string {
  return path.join(configDir, "agent-review.pipe");
}

/**
 * The address the app listens on, ready to be used.
 *
 * On macOS and Linux, a socket in Requigami's configuration folder. On Windows
 * the names of pipes are shared by every account of the computer: while the app
 * is closed, another one could take a name it can guess, and be handed the
 * drafts. The name is therefore drawn at each start and kept in that folder.
 */
export async function claimReviewAddress(place: ReviewPlace): Promise<string> {
  if (place.platform === "win32") {
    const address = `${PIPES}requigami-${randomUUID()}`;
    await writeAtomicFile(addressFile(place), address);
    return address;
  }
  await mkdir(place.configDir, { recursive: true, mode: 0o700 });
  const address = path.join(place.configDir, "agent-review.sock");
  // The app runs as a single instance: a socket file left here is stale.
  await unlink(address).catch(() => undefined);
  return address;
}

/** The address `rp edit` calls, or null when the app never listened here. */
export async function findReviewAddress(place: ReviewPlace): Promise<string | null> {
  if (place.platform !== "win32") return path.join(place.configDir, "agent-review.sock");
  const address = await readFile(addressFile(place), "utf8").catch(() => "");
  return address.startsWith(PIPES) ? address : null;
}

/** One message per line; anything else is not a message. */
export function readMessage<T>(line: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
