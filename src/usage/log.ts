import { appendFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { loadUserConfig } from "@/config/loader.js";
import { getUsageDir } from "@/config/paths.js";
import { estimateCost } from "@/models/pricing.js";
import { monthOf, USAGE_MONTH, UsageRecordSchema, type UsageRecord } from "./record.js";

/**
 * The requests Requigami sent, one file a month, one line each.
 *
 * Plain lines added at the end: the app and `rp` write here side by side, and
 * neither has to read nor lock anything.
 */
const FILE_EXTENSION = ".jsonl";

function fileOf(month: string): string {
  return path.join(getUsageDir(), `${month}${FILE_EXTENSION}`);
}

/**
 * Adds a request, unless the person turned the log off. Their setting is read
 * again each time: the terminal interface can have been open since before.
 *
 * It never fails: the answer is there, and a full disk must not take it away
 * for a line of accounts.
 */
export async function recordUsage(record: UsageRecord): Promise<void> {
  try {
    const { usageLog } = await loadUserConfig();
    if (!usageLog) return;
    await mkdir(getUsageDir(), { recursive: true, mode: 0o700 });
    // The line break first: after a line cut short, this one still has its own.
    await appendFile(fileOf(monthOf(record.at)), `\n${JSON.stringify(record)}`, { mode: 0o600 });
  } catch {
    // Nothing to tell the person: what they asked for is done.
  }
}

/** The requests of a month, oldest first; none when nothing was kept. */
export async function readUsage(month: string): Promise<UsageRecord[]> {
  const content = await readFile(fileOf(month), "utf8").catch(emptyWhenMissing(""));
  return content.split("\n").flatMap(readLine);
}

/** The months with something in them, oldest first. */
export async function listUsageMonths(): Promise<string[]> {
  const files = await readdir(getUsageDir()).catch(emptyWhenMissing<string[]>([]));
  return files
    .filter((file) => file.endsWith(FILE_EXTENSION))
    .map((file) => file.slice(0, -FILE_EXTENSION.length))
    .filter((month) => USAGE_MONTH.test(month))
    .sort((a, b) => a.localeCompare(b));
}

/** Erases every month. Anything else in the folder is not ours, and stays. */
export async function clearUsage(): Promise<void> {
  const months = await listUsageMonths();
  await Promise.all(months.map((month) => rm(fileOf(month), { force: true })));
}

/** A line cut by a power failure, or edited by hand, is left out alone. */
function readLine(line: string): UsageRecord[] {
  if (line.trim() === "") return [];
  try {
    const { success, data } = UsageRecordSchema.safeParse(JSON.parse(line));
    return success ? [withCost(data)] : [];
  } catch {
    return [];
  }
}

/** A model can come out before its price is known here: a later version fills it in. */
function withCost(record: UsageRecord): UsageRecord {
  if (record.costUsd !== undefined) return record;
  const { provider, model, at } = record;
  const costUsd = estimateCost({ provider, model, usage: record, at: new Date(at) });
  return costUsd === undefined ? record : { ...record, costUsd };
}

function emptyWhenMissing<T>(empty: T): (error: NodeJS.ErrnoException) => T {
  return (error) => {
    if (error.code === "ENOENT") return empty;
    throw error;
  };
}
