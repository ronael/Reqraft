import type { PathLike } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWindowsCredentialStore } from "@/apps/desktop/main/windows-credential-store.js";

// The real disk, with two levers: `held` makes the next such call fail with the
// code it gives, as when another program holds the file, and `steps` lists the
// writes and the renames in order.
const disk = vi.hoisted(() => {
  const held: { readFile?: string; rename?: string } = {};
  const steps: string[] = [];
  return { held, steps };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<{
    readFile: (file: PathLike, encoding: string) => Promise<string>;
    rename: (from: PathLike, to: PathLike) => Promise<void>;
    writeFile: (file: PathLike, data: string, options: { flush?: boolean }) => Promise<void>;
  }>();
  const failIfHeld = (call: keyof typeof disk.held): void => {
    const code = disk.held[call];
    Reflect.deleteProperty(disk.held, call);
    if (code !== undefined) throw Object.assign(new Error(`${code}: ${call}`), { code });
  };
  return {
    ...actual,
    readFile: async (file: PathLike, encoding: string) => {
      failIfHeld("readFile");
      return await actual.readFile(file, encoding);
    },
    writeFile: async (file: PathLike, data: string, options: { flush?: boolean }) => {
      disk.steps.push(options.flush === true ? "write, flushed to the disk" : "write");
      await actual.writeFile(file, data, options);
    },
    rename: async (from: PathLike, to: PathLike) => {
      disk.steps.push("rename");
      failIfHeld("rename");
      await actual.rename(from, to);
    },
  };
});

const directories: string[] = [];

async function fixture(available = true) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "requigami-windows-credentials-"));
  directories.push(directory);
  const filePath = path.join(directory, "credentials.json");
  const safeStorage = {
    isEncryptionAvailable: () => {
      return available;
    },
    encryptString: (value: string) => Buffer.from(`encrypted:${value}`, "utf8"),
    decryptString: (value: Buffer) => {
      return value.toString("utf8").replace(/^encrypted:/, "");
    },
  };
  return { directory, filePath, store: createWindowsCredentialStore({ filePath, safeStorage }) };
}

afterEach(async () => {
  vi.restoreAllMocks();
  disk.steps.length = 0;
  await Promise.all(
    directories.splice(0).map(async (directory) => {
      await rm(directory, { recursive: true });
    }),
  );
});

describe("Windows desktop credential store", () => {
  it("persists only an encrypted representation and hydrates it", async () => {
    const { filePath, store } = await fixture();
    await store.set("anthropic", "secret-value");

    const contents = await readFile(filePath, "utf8");
    expect(contents).not.toContain("secret-value");

    const env: NodeJS.ProcessEnv = {};
    await store.hydrate(env);
    expect(env.ANTHROPIC_API_KEY).toBe("secret-value");
  });

  it("keeps an explicit environment variable ahead of secure storage", async () => {
    const { store } = await fixture();
    await store.set("openai", "stored-value");
    const env = { OPENAI_API_KEY: "environment-value" };

    await store.hydrate(env);

    expect(env.OPENAI_API_KEY).toBe("environment-value");
  });

  it("says which keys it has, and nothing of a file it cannot open", async () => {
    const { filePath, store } = await fixture();
    expect(await store.has("anthropic")).toBe(false);
    await store.set("anthropic", "anthropic-value");

    expect(await store.has("anthropic")).toBe(true);
    expect(await store.has("openai")).toBe(false);
    disk.held = { readFile: "EBUSY" };
    expect(await store.has("anthropic")).toBeUndefined();

    // Encrypted for another Windows account: Requigami cannot use that key.
    const foreign = createWindowsCredentialStore({
      filePath,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: () => Buffer.from(""),
        decryptString: () => {
          throw new Error("The data is invalid.");
        },
      },
    });
    expect(await foreign.has("anthropic")).toBe(false);
    expect(await (await fixture(false)).store.has("anthropic")).toBeUndefined();
  });

  it("removes a credential without affecting the others", async () => {
    const { store } = await fixture();
    await store.set("anthropic", "anthropic-value");
    await store.set("openai", "openai-value");
    await store.delete("anthropic");
    const env: NodeJS.ProcessEnv = {};

    await store.hydrate(env);

    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBe("openai-value");
  });

  it.each([
    { damage: "cut short", contents: '{ "version": 1, "credentials": { "anthropic": "ZW5j' },
    { damage: "emptied", contents: "" },
    { damage: "of another format", contents: '{ "version": 2, "keys": [] }' },
  ])("sets a key file $damage aside, and saves a key at once", async ({ contents }) => {
    const { directory, filePath, store } = await fixture();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await writeFile(filePath, contents, "utf8");

    const env: NodeJS.ProcessEnv = {};
    await store.hydrate(env);
    expect(env).toEqual({});
    await store.set("anthropic", "new-key");
    await store.hydrate(env);

    expect(env.ANTHROPIC_API_KEY).toBe("new-key");
    const others = (await readdir(directory)).filter((name) => name !== "credentials.json");
    expect(others).toEqual([expect.stringMatching(/^credentials\.invalid-\d{8}-\d{6}\.json$/)]);
    const backup = path.join(directory, others[0] ?? "");
    expect(await readFile(backup, "utf8")).toBe(contents);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(backup));
  });

  it.each(["EACCES", "EBUSY", "EPERM"])("leaves a key file it cannot open (%s)", async (code) => {
    const { directory, filePath, store } = await fixture();
    await store.set("anthropic", "stored-key");
    const contents = await readFile(filePath, "utf8");

    const env: NodeJS.ProcessEnv = {};
    disk.held = { readFile: code };
    await store.hydrate(env);
    expect(env).toEqual({});
    disk.held = { readFile: code };
    await expect(store.set("openai", "new-key")).rejects.toMatchObject({ code });

    expect(await readdir(directory)).toEqual(["credentials.json"]);
    expect(await readFile(filePath, "utf8")).toBe(contents);
  });

  // Renamed first, a file a power cut catches is empty: every key is lost.
  it("has the new file on the disk before it replaces the old one", async () => {
    const { store } = await fixture();

    await store.set("anthropic", "stored-key");

    expect(disk.steps).toEqual(["write, flushed to the disk", "rename"]);
  });

  it("keeps the saved keys, and no temporary file, when the new file cannot take over", async () => {
    const { directory, store } = await fixture();
    await store.set("anthropic", "stored-key");

    disk.held = { rename: "EPERM" };
    await expect(store.set("openai", "new-key")).rejects.toMatchObject({ code: "EPERM" });

    expect(await readdir(directory)).toEqual(["credentials.json"]);
    const env: NodeJS.ProcessEnv = {};
    await store.hydrate(env);
    expect(env).toEqual({ ANTHROPIC_API_KEY: "stored-key" });
  });

  it("stays unavailable when DPAPI encryption cannot initialize", async () => {
    const { store } = await fixture(false);

    expect(store.available).toBe(false);
    await expect(store.set("anthropic", "secret-value")).rejects.toThrow(/unavailable/);
  });
});
