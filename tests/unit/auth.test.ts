import { afterEach, describe, expect, it, vi } from "vitest";
import { commandName } from "@/i18n/command-name.js";
import {
  assertCredentialIsNotPlaceholder,
  assertEnvironmentCredentials,
  credentialStatus,
  login,
  logout,
  supportsSecureCredentialStorage,
} from "@/auth/credentials.js";
import { ProviderError } from "@/providers/errors.js";
import { formatUiError } from "@/shared/errors.js";
import type { CredentialProvider } from "@/providers/catalog.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("secure credentials", () => {
  it("keeps the existing native credential backends on macOS and Linux", () => {
    expect(supportsSecureCredentialStorage("darwin")).toBe(true);
    expect(supportsSecureCredentialStorage("linux")).toBe(true);
    expect(supportsSecureCredentialStorage("win32")).toBe(false);
  });

  it.each(["ta-clé", "votre-clé", "your-api-key"])(
    "rejects placeholder credential %s",
    (secret) => {
      expect(() => {
        assertCredentialIsNotPlaceholder(secret);
      }).toThrow("credential.placeholder");
    },
  );

  it("accepts a non-placeholder credential without exposing it", () => {
    expect(() => {
      assertCredentialIsNotPlaceholder("sk-live-redacted-value");
    }).not.toThrow();
  });

  it("rejects a placeholder from the environment before a provider request", () => {
    expect(() => {
      assertEnvironmentCredentials({ OPENAI_API_KEY: "ta-clé" });
    }).toThrow("credential.placeholder");
  });

  it("reports credential source from injected environment and secure storage", async () => {
    const logs: string[] = [];
    const storedProviders = new Set<CredentialProvider>(["anthropic"]);

    await credentialStatus({
      env: { OPENAI_API_KEY: "redacted" },
      output: {
        log(message: string): void {
          logs.push(message);
        },
      },
      readCredential: (provider) =>
        Promise.resolve(storedProviders.has(provider) ? "redacted" : undefined),
    });

    const report = logs.join("\n");
    expect(report).toContain("openai     variable d'environnement");
    expect(report).toContain("anthropic  stockage sécurisé");
    expect(report).toContain("mistral    non configurée");
  });

  it("validates a credential before storing it and reports env precedence", async () => {
    const logs: string[] = [];
    const writes: string[] = [];
    const validateCredential = vi.fn().mockResolvedValue(undefined);
    const setCredential = vi.fn().mockResolvedValue(undefined);

    await login("openai", {
      env: { OPENAI_API_KEY: "redacted-env-key" },
      output: {
        log(message: string): void {
          logs.push(message);
        },
        write(message: string): void {
          writes.push(message);
        },
      },
      readSecret: () => Promise.resolve("sk-live-redacted-value"),
      validateCredential,
      setCredential,
    });

    expect(validateCredential).toHaveBeenCalledWith("openai", "sk-live-redacted-value");
    expect(setCredential).toHaveBeenCalledWith("openai", "sk-live-redacted-value");
    expect(writes).toEqual(["Vérification de la clé… "]);
    expect(logs.join("\n")).toContain("OPENAI_API_KEY est déjà définie");
  });

  // The check asks for the list of models. A key restricted to writing cannot
  // read it, and rewrites all the same.
  const RESTRICTED = "You have insufficient permissions for this operation.";
  it.each([
    { status: 401, error: { message: RESTRICTED, code: "missing_scope" }, stored: true },
    { status: 403, error: { message: RESTRICTED, code: "missing_scope" }, stored: true },
    { status: 401, error: { message: RESTRICTED, code: null }, stored: true },
    { status: 403, error: RESTRICTED, stored: true },
    {
      status: 401,
      error: { message: "Incorrect API key.", code: "invalid_api_key" },
      stored: false,
    },
    {
      status: 403,
      error: {
        message: "Country, region, or territory not supported",
        code: "unsupported_country_region_territory",
      },
      stored: false,
    },
  ])("stores a key only when OpenAI knows it: $status, $error", async (answer) => {
    const { status, error, stored } = answer;
    const refusal = JSON.stringify({ error });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(refusal, { status }))),
    );
    const setCredential = vi.fn().mockResolvedValue(undefined);

    const attempt = login("openai", {
      env: {},
      output: { log: vi.fn(), write: vi.fn() },
      readSecret: () => Promise.resolve("sk-redacted-value"),
      setCredential,
    });

    if (stored) await attempt;
    else await expect(attempt).rejects.toBeInstanceOf(ProviderError);
    expect(setCredential).toHaveBeenCalledTimes(stored ? 1 : 0);
  });

  it("does not store a placeholder credential", async () => {
    const validateCredential = vi.fn().mockResolvedValue(undefined);
    const setCredential = vi.fn().mockResolvedValue(undefined);

    await expect(
      login("openai", {
        output: {
          log: vi.fn(),
          write: vi.fn(),
        },
        readSecret: () => Promise.resolve("ta-clé"),
        validateCredential,
        setCredential,
      }),
    ).rejects.toMatchObject({
      errorCode: "credential.placeholder",
    });

    expect(validateCredential).not.toHaveBeenCalled();
    expect(setCredential).not.toHaveBeenCalled();
  });

  it("says that no key was typed", async () => {
    await expect(
      login("openai", {
        output: { log: vi.fn(), write: vi.fn() },
        readSecret: () => Promise.resolve("  "),
        setCredential: vi.fn(),
      }),
    ).rejects.toMatchObject({
      errorCode: "credential.empty",
      exitCode: EXIT_CODES.GENERAL_ERROR,
    });
  });

  it("says that Windows has no secure storage before asking for the key", async () => {
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    const readSecret = vi.fn<() => Promise<string>>();

    await expect(
      login("openai", { output: { log: vi.fn(), write: vi.fn() }, readSecret }),
    ).rejects.toMatchObject({ errorCode: "credential.storage_unavailable" });
    expect(readSecret).not.toHaveBeenCalled();
  });

  it("deletes credentials through an injectable secure storage boundary", async () => {
    const logs: string[] = [];
    const deleteCredential = vi.fn().mockResolvedValue(true);

    await logout("openai", {
      output: {
        log(message: string): void {
          logs.push(message);
        },
      },
      deleteCredential,
    });

    expect(deleteCredential).toHaveBeenCalledWith("openai");
    expect(logs).toEqual(["Clé OpenAI supprimée du stockage sécurisé."]);
  });
});

describe("TUI provider errors", () => {
  const WHERE_TO_PUT_A_KEY = supportsSecureCredentialStorage()
    ? "rp auth login openai"
    : "OPENAI_API_KEY";

  it("names the variable on Windows, where the terminal version stores no key", () => {
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    const error = new ProviderError("Provider error 401: redacted", 3, undefined, {
      httpStatus: 401,
    });

    expect(formatUiError(error, "openai")).toBe(
      "La clé API OpenAI a été refusée. Mets une clé valide dans la variable d’environnement OPENAI_API_KEY, puis réessaie.",
    );
  });

  it("turns provider authentication errors into an actionable message", () => {
    const error = new ProviderError("Provider error 401: redacted", 3, undefined, {
      httpStatus: 401,
    });
    const message = formatUiError(error, "openai");

    expect(message).toContain(WHERE_TO_PUT_A_KEY);
    expect(message).not.toContain("Incorrect API key");
  });

  it("does not expose raw provider response bodies for structured HTTP errors", () => {
    const error = new ProviderError("Provider error 400: secret-detail", 4, undefined, {
      httpStatus: 400,
    });
    const message = formatUiError(error, "openai");

    expect(message).toContain("HTTP 400");
    expect(message).toContain(`${commandName()} doctor`);
    expect(message).not.toContain("secret-detail");
  });

  it("keeps compatibility with legacy provider error messages", () => {
    const error = new Error('Provider error 401: {"error":{"message":"Incorrect API key"}}');
    const message = formatUiError(error, "openai");

    expect(message).toContain(WHERE_TO_PUT_A_KEY);
    expect(message).not.toContain("Incorrect API key");
  });
});
