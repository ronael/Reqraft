import { appendFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, saveConfig } from "@/config/loader.js";
import { getConfigPath, getUsageDir } from "@/config/paths.js";
import { clearUsage, listUsageMonths, readUsage, recordUsage } from "@/usage/log.js";
import { localTimestamp, type UsageRecord } from "@/usage/record.js";

const RECORD: UsageRecord = {
  at: "2027-01-14T09:30:00+01:00",
  origin: "app",
  provider: "anthropic",
  model: "claude-haiku-4-5",
  profile: "auto",
  level: "standard",
  outcome: "done",
  durationMs: 1_840,
  inputTokens: 1_700,
  outputTokens: 300,
  costUsd: 0.0032,
};

afterEach(async () => {
  await rm(getUsageDir(), { recursive: true, force: true });
  await rm(getConfigPath(), { force: true });
});

describe("the usage log", () => {
  it("keeps the requests of each month in a file of its own, in order", async () => {
    const later = { ...RECORD, at: "2027-01-31T23:59:59+01:00", origin: "terminal" as const };
    const nextMonth = { ...RECORD, at: "2027-02-01T00:00:00+01:00" };
    for (const record of [RECORD, later, nextMonth]) await recordUsage(record);

    expect(await readUsage("2027-01")).toEqual([RECORD, later]);
    expect(await readUsage("2027-02")).toEqual([nextMonth]);
    expect(await listUsageMonths()).toEqual(["2027-01", "2027-02"]);
  });

  it("has nothing to say before the first request", async () => {
    expect(await listUsageMonths()).toEqual([]);
    expect(await readUsage("2027-01")).toEqual([]);
    await expect(clearUsage()).resolves.toBeUndefined();
  });

  it.skipIf(process.platform === "win32")("is readable by its owner alone", async () => {
    await recordUsage(RECORD);
    const permissions = async (target: string): Promise<number> =>
      (await stat(target)).mode & 0o777;

    expect(await permissions(getUsageDir())).toBe(0o700);
    expect(await permissions(path.join(getUsageDir(), "2027-01.jsonl"))).toBe(0o600);
  });

  it("leaves out a broken line, and only that one", async () => {
    await recordUsage(RECORD);
    const file = path.join(getUsageDir(), "2027-01.jsonl");
    // Edited by hand, then cut by a power failure: the last one has no line break.
    await appendFile(file, '\n{"at":"hier"}\n\n{"at":"2027-01-14T10:');
    await recordUsage(RECORD);

    expect(await readUsage("2027-01")).toEqual([RECORD, RECORD]);
  });

  it("stops as soon as the person turns it off, whatever the run was started with", async () => {
    await recordUsage(RECORD);
    await saveConfig({ ...DEFAULT_CONFIG, usageLog: false });
    await recordUsage(RECORD);
    expect(await readUsage("2027-01")).toEqual([RECORD]);

    await saveConfig({ ...DEFAULT_CONFIG, usageLog: true });
    await recordUsage(RECORD);
    expect(await readUsage("2027-01")).toEqual([RECORD, RECORD]);
  });

  it("reads what a later version added, without what it does not know", async () => {
    await mkdir(getUsageDir(), { recursive: true });
    await writeFile(
      path.join(getUsageDir(), "2027-01.jsonl"),
      `${JSON.stringify({ ...RECORD, carbon: 12 })}\n`,
    );

    expect(await readUsage("2027-01")).toEqual([RECORD]);
  });

  it("gives a cost to a request whose price was not known when it was sent", async () => {
    const { costUsd, ...unpriced } = RECORD;
    await recordUsage(unpriced);
    await recordUsage({ ...unpriced, model: "claude-haiku-9" });

    const costs = (await readUsage("2027-01")).map((record) => record.costUsd);
    expect(costs).toEqual([costUsd, undefined]);
  });

  it("erases its months, and nothing else in the folder", async () => {
    await recordUsage(RECORD);
    await writeFile(path.join(getUsageDir(), "notes.txt"), "à garder");
    await clearUsage();

    expect(await listUsageMonths()).toEqual([]);
    expect(await readdir(getUsageDir())).toEqual(["notes.txt"]);
  });

  it("never fails the request it is about", async () => {
    await mkdir(path.dirname(getUsageDir()), { recursive: true });
    // A file where the folder should be: nothing can be written there.
    await writeFile(getUsageDir(), "");

    await expect(recordUsage(RECORD)).resolves.toBeUndefined();
  });
});

describe("the clock of the log", () => {
  it("writes the day the person lives, with its offset", () => {
    const sent = new Date(2027, 0, 14, 23, 30, 5);
    const written = localTimestamp(sent);

    expect(written).toMatch(/^2027-01-14T23:30:05[+-]\d{2}:\d{2}$/);
    expect(new Date(written).getTime()).toBe(sent.getTime());
  });
});
