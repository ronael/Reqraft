import { describe, expect, it } from "vitest";
import { createTuiServices } from "@/apps/cli/tui/app/services.js";
import type { ExecuteRepromptInput, ExecuteRepromptResult } from "@/application/reprompt.js";
import { ProviderError } from "@/providers/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const DONE: ExecuteRepromptResult = {
  result: {
    original: "",
    rewritten: "",
    profile: "auto",
    level: "standard",
    provider: "openai",
    model: "gpt-5.1",
    changes: [],
    quality: { status: "good", signals: [] },
    latencyMs: 0,
  },
  detectedProfile: false,
};

/** The interface opened with `launch`, on a computer whose secure storage reads as `stored`. */
function openInterface(launch: NodeJS.ProcessEnv, stored: { key?: string; error?: Error }) {
  const env = { ...launch };
  const seen: (string | undefined)[] = [];
  // Like the real one, it only fills the variables that are missing.
  const hydrateCredentials = (target: NodeJS.ProcessEnv): Promise<void> => {
    if (stored.error) return Promise.reject(stored.error);
    if (stored.key !== undefined) target.OPENAI_API_KEY ??= stored.key;
    return Promise.resolve();
  };
  const services = createTuiServices(env, {
    hydrateCredentials,
    execute: (input) => {
      seen.push(input.env.OPENAI_API_KEY);
      return input.env.OPENAI_API_KEY === "valid-key"
        ? Promise.resolve(DONE)
        : Promise.reject(
            new ProviderError("Incorrect API key", EXIT_CODES.AUTHENTICATION, undefined, {
              httpStatus: 401,
            }),
          );
    },
  });
  const request: ExecuteRepromptInput = {
    input: "Fix the title",
    origin: "terminal",
    profileId: "auto",
    level: "standard",
    providerId: "openai",
    defaultModel: "gpt-5.1",
    env,
  };
  return {
    stored,
    seen,
    open: () => hydrateCredentials(env),
    send: () => services.execute(request),
  };
}

describe("the key of a request sent from the interface", () => {
  it("is the one `rp auth login` saved since it opened, once the earlier one is refused", async () => {
    const app = openInterface({}, { key: "earlier-key" });
    await app.open();
    app.stored.key = "valid-key";

    await expect(app.send()).resolves.toBe(DONE);
    expect(app.seen).toEqual(["earlier-key", "valid-key"]);
  });

  it("stays the environment variable, which goes before a stored one", async () => {
    const app = openInterface({ OPENAI_API_KEY: "variable-key" }, { key: "valid-key" });
    await app.open();

    await expect(app.send()).rejects.toMatchObject({ httpStatus: 401 });
    expect(app.seen).toEqual(["variable-key"]);
  });

  it("is said to be refused when secure storage cannot be read", async () => {
    const app = openInterface({}, { key: "earlier-key" });
    await app.open();
    app.stored.error = new Error("The keychain is locked.");

    await expect(app.send()).rejects.toMatchObject({ httpStatus: 401 });
    expect(app.seen).toEqual(["earlier-key"]);
  });
});
