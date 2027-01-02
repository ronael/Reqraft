import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackLaunchKeys } from "@/auth/launch-keys.js";
import { ConfigSchema } from "@/config/schema.js";
import { createDesktopCredentialEnvironment } from "@/apps/desktop/main/credential-environment.js";

// The default hydration reads the macOS keychain through `security`: the
// process boundary is faked, so no test ever reaches a real keychain.
const system = vi.hoisted(() => ({
  execFile:
    vi.fn<
      (
        file: string,
        args: readonly string[],
        options?: { timeout?: number },
      ) => Promise<{ stdout: string; stderr: string }>
    >(),
}));

vi.mock("node:child_process", async (importOriginal) => {
  const { promisify } = await import("node:util");
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    execFile: Object.assign(vi.fn(), { [promisify.custom]: system.execFile }),
  };
});

/**
 * A macOS keychain holding `stored`, in which reading `waitingOn` never
 * answers: execFile stops that `security` command at its timeout.
 */
function keychain(stored: Readonly<Record<string, string>>, waitingOn?: string): void {
  vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
  system.execFile.mockImplementation((_file, args) => {
    const provider = args.find((arg) => arg.startsWith("requigami:"))?.slice("requigami:".length);
    if (provider !== undefined && provider === waitingOn) {
      return Promise.reject(
        Object.assign(new Error("Command failed: security"), {
          code: null,
          killed: true,
          signal: "SIGTERM",
        }),
      );
    }
    const secret = provider === undefined ? undefined : stored[provider];
    return secret === undefined
      ? Promise.reject(Object.assign(new Error("Command failed: security"), { code: 44 }))
      : Promise.resolve({ stdout: `${secret}\n`, stderr: "" });
  });
}

beforeEach(() => {
  system.execFile.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a storage that cannot be read", () => {
  it("leaves the variable it was to replace", async () => {
    const launchKeys = trackLaunchKeys({ ANTHROPIC_API_KEY: "environment-key" });
    const failure = new Error("The storage cannot be read.");

    await expect(
      launchKeys.replaceWithStored(["anthropic"], () => Promise.reject(failure)),
    ).rejects.toBe(failure);

    expect(launchKeys.env.ANTHROPIC_API_KEY).toBe("environment-key");
    expect(launchKeys.inUse("anthropic")).toBe(true);
  });
});

describe("desktop credential environment", () => {
  it("uses the keychain for an explicitly selected provider without mutating the source", async () => {
    const source = {
      ANTHROPIC_API_KEY: "environment-key",
      OPENAI_API_KEY: "openai-environment-key",
    };
    const hydrate = vi.fn((env: NodeJS.ProcessEnv) => {
      env.ANTHROPIC_API_KEY = "keychain-key";
      return Promise.resolve();
    });

    const { env: result } = await createDesktopCredentialEnvironment(
      source,
      ConfigSchema.parse({ desktopKeychainProviders: ["anthropic"] }),
      hydrate,
    );

    expect(result.ANTHROPIC_API_KEY).toBe("keychain-key");
    expect(result.OPENAI_API_KEY).toBe("openai-environment-key");
    expect(source.ANTHROPIC_API_KEY).toBe("environment-key");
  });

  it.each([
    { when: "is no longer stored", waitingOn: undefined },
    { when: "cannot be read", waitingOn: "anthropic" },
  ])("keeps the variable when the key saved to replace it $when", async ({ waitingOn }) => {
    keychain({}, waitingOn);

    const { env: result } = await createDesktopCredentialEnvironment(
      { ANTHROPIC_API_KEY: "environment-key" },
      ConfigSchema.parse({ desktopKeychainProviders: ["anthropic"] }),
    );

    expect(result.ANTHROPIC_API_KEY).toBe("environment-key");
  });

  it("reads a placeholder key variable as absent instead of refusing to start", async () => {
    // The CLI stops on `your-api-key` (credential.placeholder). Launched from
    // a shell that exports one, the desktop used to stop the same way, before
    // its menu-bar icon existed.
    keychain({});
    const source = { OPENAI_API_KEY: "  Your-API-Key ", MISTRAL_API_KEY: "ms-environment-key" };

    const { env: result } = await createDesktopCredentialEnvironment(
      source,
      ConfigSchema.parse({}),
    );

    expect(result).not.toHaveProperty("OPENAI_API_KEY");
    expect(result.MISTRAL_API_KEY).toBe("ms-environment-key");
    expect(source.OPENAI_API_KEY).toBe("  Your-API-Key ");
  });

  it("lets a stored key take the place of the placeholder", async () => {
    keychain({ openai: "sk-proj-stored" });

    const { env: result } = await createDesktopCredentialEnvironment(
      { OPENAI_API_KEY: "ta-clé" },
      ConfigSchema.parse({}),
    );

    expect(result.OPENAI_API_KEY).toBe("sk-proj-stored");
  });

  it("leaves a provider not configured when the keychain does not answer for it", async () => {
    keychain({ anthropic: "sk-ant-stored", deepseek: "sk-ds-stored" }, "openai");

    const { env: result } = await createDesktopCredentialEnvironment({}, ConfigSchema.parse({}));

    expect(result).toEqual({
      ANTHROPIC_API_KEY: "sk-ant-stored",
      DEEPSEEK_API_KEY: "sk-ds-stored",
    });
    expect(system.execFile).toHaveBeenCalledWith(
      "security",
      ["find-generic-password", "-s", "requigami:openai", "-w"],
      { timeout: 10_000 },
    );
  });
});
