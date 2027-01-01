import { readFile, unlink } from "node:fs/promises";
import { z } from "zod";
import {
  getProviderEnvName,
  listCredentialProviders,
  type CredentialProvider,
} from "@/providers/catalog.js";
import { writeAtomicFile } from "@/utils/atomic-write.js";
import { setInvalidFileAside } from "./startup-failures.js";

const STORE_VERSION = 1;
const StoreSchema = z
  .object({
    version: z.literal(STORE_VERSION),
    credentials: z.record(z.string(), z.string().min(1)),
  })
  .strict();

function emptyStore(): z.infer<typeof StoreSchema> {
  return { version: STORE_VERSION, credentials: {} };
}

interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export interface WindowsCredentialStore {
  readonly available: boolean;
  readonly hydrate: (env: NodeJS.ProcessEnv) => Promise<void>;
  /** Whether it has a provider's key; `undefined` when its file cannot be read. */
  readonly has: (provider: CredentialProvider) => Promise<boolean | undefined>;
  readonly set: (provider: CredentialProvider, secret: string) => Promise<void>;
  readonly delete: (provider: CredentialProvider) => Promise<void>;
}

/**
 * Desktop-only credential storage backed by Electron safeStorage.
 *
 * On Windows Electron delegates encryption to DPAPI. The persisted JSON only
 * contains encrypted base64 blobs tied to the current Windows account; the
 * clear text exists solely while validating or hydrating the process env.
 */
export function createWindowsCredentialStore(options: {
  filePath: string;
  safeStorage: SafeStorageLike;
}): WindowsCredentialStore {
  const available = options.safeStorage.isEncryptionAvailable();

  const read = async (): Promise<z.infer<typeof StoreSchema>> => {
    let contents: string;
    try {
      contents = await readFile(options.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyStore();
      // Access denied, or held by another program: the keys may well be fine.
      throw error;
    }
    try {
      return StoreSchema.parse(JSON.parse(contents));
    } catch {
      // Left there, it would hide every key and make each new save fail.
      const backup = await setInvalidFileAside(options.filePath);
      console.error(`Requigami: the unreadable key file was set aside as ${backup}`);
      return emptyStore();
    }
  };

  const write = async (store: z.infer<typeof StoreSchema>): Promise<void> => {
    await writeAtomicFile(options.filePath, `${JSON.stringify(store, null, 2)}\n`, {
      flush: true,
    });
  };

  /** One damaged or foreign DPAPI blob must not stop the application. */
  const decrypt = (encrypted: string): string | undefined => {
    try {
      return options.safeStorage.decryptString(Buffer.from(encrypted, "base64"));
    } catch {
      return undefined;
    }
  };

  return {
    available,
    async hydrate(env) {
      if (!available) return;
      let store: z.infer<typeof StoreSchema>;
      try {
        store = await read();
      } catch {
        return;
      }
      for (const { id: provider } of listCredentialProviders()) {
        const envName = getProviderEnvName(provider);
        const encrypted = store.credentials[provider];
        if (env[envName] || !encrypted) continue;
        const secret = decrypt(encrypted);
        if (secret !== undefined) env[envName] = secret;
      }
    },
    async has(provider) {
      if (!available) return undefined;
      let store: z.infer<typeof StoreSchema>;
      try {
        store = await read();
      } catch {
        return undefined;
      }
      const encrypted = store.credentials[provider];
      return encrypted !== undefined && decrypt(encrypted) !== undefined;
    },
    async set(provider, secret) {
      if (!available) throw new Error("Windows secure storage is unavailable.");
      const store = await read();
      store.credentials[provider] = options.safeStorage.encryptString(secret).toString("base64");
      await write(store);
    },
    async delete(provider) {
      if (!available) throw new Error("Windows secure storage is unavailable.");
      const store = await read();
      Reflect.deleteProperty(store.credentials, provider);
      if (Object.keys(store.credentials).length === 0) {
        await unlink(options.filePath).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        });
        return;
      }
      await write(store);
    },
  };
}
