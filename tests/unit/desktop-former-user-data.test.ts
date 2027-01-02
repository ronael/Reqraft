import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formerUserData } from "@/apps/desktop/main/former-user-data.js";

/**
 * Up to 0.6.5 the application was called Reqraft, and Electron names its data
 * folder after it. On Windows that folder holds the API keys, which nothing
 * else can decrypt.
 */
describe("the data folder of the application under its former name", () => {
  let appData: string;
  let current: string;
  let former: string;

  beforeEach(async () => {
    appData = await mkdtemp(path.join(tmpdir(), "requigami-appdata-"));
    current = path.join(appData, "Requigami");
    former = path.join(appData, "Reqraft");
  });

  afterEach(async () => {
    await rm(appData, { recursive: true, force: true });
  });

  async function saveKeysIn(folder: string): Promise<void> {
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "credentials.v1.json"), "{}", "utf8");
  }

  it("is kept on Windows as long as the keys are there", async () => {
    await saveKeysIn(former);

    expect(formerUserData(current, "win32")).toBe(former);
  });

  it("gives way to keys saved since", async () => {
    await saveKeysIn(former);
    await saveKeysIn(current);

    expect(formerUserData(current, "win32")).toBeUndefined();
  });

  it("is left alone without a key in it, and on a new computer", async () => {
    expect(formerUserData(current, "win32")).toBeUndefined();

    await mkdir(former);
    expect(formerUserData(current, "win32")).toBeUndefined();
  });

  it.each(["darwin", "linux"] as const)(
    "is not needed on %s, whose keychain keeps the keys",
    async (platform) => {
      await saveKeysIn(former);

      expect(formerUserData(current, platform)).toBeUndefined();
    },
  );
});
