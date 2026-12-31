import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { configPath } from "@/config/loader.js";
import {
  type Answer,
  ENTER,
  NO,
  pick,
  SAVE,
  KEEP_PREFERENCES,
  LOCAL_OLLAMA,
  runSetup,
  occurrences,
  readSavedConfig,
  writeExistingConfig,
  useTemporaryHome,
} from "./first-run-harness.js";
import { JOINED_NAMES, REFUSED_NAMES } from "./key-variable-names.js";

vi.mock("node:child_process", () => ({
  // The keychain is never read: every lookup finds nothing.
  execFile: (...args: unknown[]) => {
    const callback = args.at(-1) as (error: Error) => void;
    callback(new Error("No keychain in tests."));
  },
  spawn: () => {
    throw new Error("No child process in tests.");
  },
}));

useTemporaryHome();

describe("rp init, OpenAI-compatible endpoints", () => {
  it("configures a local server that needs no key, with its own model and headers", async () => {
    const session = await runSetup([
      pick("Serveur local compatible OpenAI"),
      ENTER, // internal id
      "Ollama",
      ENTER, // base URL
      ENTER, // no key variable
      '{"X-Team": "core", "X-Retry": 2}',
      "llama3.2",
      ...KEEP_PREFERENCES,
      SAVE,
      NO,
    ]);

    expect(session.prompts).toContain("Identifiant interne du provider (local) : ");
    expect(session.prompts).toContain("Base URL (http://localhost:11434/v1) : ");
    expect(session.transcript).toContain("+ Aucune variable de clé API nécessaire.");
    expect(session.transcript).not.toContain("Comment souhaites-tu continuer ?");
    expect(session.transcript).toMatch(/Nom provider\s+Ollama/u);
    expect(session.transcript).toMatch(/Variable clé\s+aucune/u);
    const saved = await readSavedConfig();
    expect(saved).toMatchObject({ defaultProvider: "openai-compatible", defaultModel: "llama3.2" });
    expect(saved.providers).toEqual({
      local: {
        type: "openai-compatible",
        name: "Ollama",
        baseUrl: "http://localhost:11434/v1",
        customHeaders: { "X-Team": "core", "X-Retry": "2" },
      },
    });
  });

  it("configures a hosted gateway whose key lives in a variable of its own", async () => {
    const gatewayKey = "gateway-test-key";

    const session = await runSetup(
      [
        pick("OpenAI Compatible"),
        "gateway",
        "Gateway",
        "https://gateway.example.test/v1",
        "GATEWAY_API_KEY",
        ENTER, // no custom headers
        "vendor/model-x",
        ...KEEP_PREFERENCES,
        SAVE,
        NO,
      ],
      { env: { GATEWAY_API_KEY: gatewayKey } },
    );

    expect(session.prompts).toContain("Identifiant interne du provider (custom) : ");
    expect(session.transcript).toContain("+ GATEWAY_API_KEY détectée.");
    expect(session.transcript).not.toContain("Clé API à configurer");
    const saved = await readSavedConfig();
    expect(saved.defaultModel).toBe("vendor/model-x");
    expect(saved.providers).toEqual({
      gateway: {
        type: "openai-compatible",
        name: "Gateway",
        baseUrl: "https://gateway.example.test/v1",
        apiKeyEnv: "GATEWAY_API_KEY",
      },
    });
    expect(JSON.stringify(saved)).not.toContain(gatewayKey);
  });

  it("explains how to set an unset key variable, without offering secure storage", async () => {
    const session = await runSetup([
      pick("OpenAI Compatible"),
      ENTER, // internal id
      ENTER, // name
      "https://gateway.example.test/v1",
      "GATEWAY_API_KEY",
      ENTER, // no custom headers
      "vendor/model-x",
      ...KEEP_PREFERENCES,
      SAVE,
      NO,
    ]);

    expect(session.transcript).toMatch(/Clé API\s+non détectée dans GATEWAY_API_KEY/u);
    expect(session.transcript).toContain('$ export GATEWAY_API_KEY="ta-clé"');
    // `rp auth login` only stores keys of the built-in providers.
    expect(session.transcript).not.toContain("rp auth login");
    expect((await readSavedConfig()).providers).toEqual({
      custom: {
        type: "openai-compatible",
        name: "OpenAI Compatible",
        baseUrl: "https://gateway.example.test/v1",
        apiKeyEnv: "GATEWAY_API_KEY",
      },
    });
  });

  it("proposes a local model id rather than the Anthropic default for a new local server", async () => {
    const session = await runSetup([
      pick("Serveur local compatible OpenAI"),
      ...Array<Answer>(5).fill(ENTER), // id, name, base URL, key variable, headers
      ENTER, // model, as proposed
      ...KEEP_PREFERENCES,
      SAVE,
      NO,
    ]);

    expect(session.prompts).toContain("Identifiant du modèle (local-model) : ");
    expect((await readSavedConfig()).defaultModel).toBe("local-model");
  });

  it("asks a hosted endpoint for its model rather than proposing one of another provider", async () => {
    const session = await runSetup([
      pick("OpenAI Compatible"),
      "gateway",
      ENTER, // name
      "https://gateway.example.test/v1",
      ENTER, // no key variable
      ENTER, // no custom headers
      ENTER, // no model proposed
      "vendor/model-x",
      ...KEEP_PREFERENCES,
      SAVE,
      NO,
    ]);

    expect(session.prompts).toContain("Identifiant du modèle : ");
    expect(occurrences(session.transcript, "x Indique l'identifiant du modèle à utiliser.")).toBe(
      1,
    );
    expect((await readSavedConfig()).defaultModel).toBe("vendor/model-x");
  });
});

/** What a hosted gateway is asked, up to the variable that holds its key. */
const HOSTED_GATEWAY: readonly Answer[] = [
  pick("OpenAI Compatible"),
  "gateway",
  "Gateway",
  "https://gateway.example.test/v1",
];

/** The rest of that setup, once the variable is given. */
const FINISH_GATEWAY: readonly Answer[] = [
  ENTER, // no custom headers
  "vendor/model-x",
  ...KEEP_PREFERENCES,
  SAVE,
  NO,
];

const KEY_VARIABLE_QUESTION = "Nom de la variable d'environnement qui contient la clé (optionnel)";

/** Shaped like a key, and worth nothing. */
const PASTED_KEY = `sk-proj-${"a1B2".repeat(12)}`;

describe("rp init, what an endpoint's settings may hold", () => {
  it.each([
    ["an OpenAI key", PASTED_KEY],
    ["a key made of the same characters as a name", `gsk_${"a1B2".repeat(13)}`],
  ])("asks for the variable again when %s is pasted, and never repeats it", async (_what, key) => {
    const session = await runSetup([...HOSTED_GATEWAY, key, "GATEWAY_API_KEY", ...FINISH_GATEWAY]);

    expect(occurrences(session.transcript, "x Donne le nom de la variable, pas la clé")).toBe(1);
    expect(session.transcript).not.toContain(key);
    expect(await readFile(configPath(), "utf8")).not.toContain(key);
    expect((await readSavedConfig()).providers).toMatchObject({
      gateway: { apiKeyEnv: "GATEWAY_API_KEY" },
    });
  });

  it.each(JOINED_NAMES)("saves %s, then proposes it and keeps it with Enter", async (name) => {
    const first = await runSetup([...HOSTED_GATEWAY, name, ...FINISH_GATEWAY]);
    expect(first.transcript).not.toContain("x Donne le nom de la variable");
    expect((await readSavedConfig()).providers).toMatchObject({ gateway: { apiKeyEnv: name } });

    const second = await runSetup(MODIFY_ENDPOINT);
    expect(second.prompts).toContain(`${KEY_VARIABLE_QUESTION} (${name}) : `);
    expect((await readSavedConfig()).providers).toMatchObject({ gateway: { apiKeyEnv: name } });
  });

  it.each(REFUSED_NAMES)("keeps %s with Enter, without showing it", async (_what, name) => {
    const baseUrl = "https://gateway.example.test/v1";
    await writeExistingConfig(savedEndpoint("gateway", { baseUrl, apiKeyEnv: name }));

    const session = await runSetup(MODIFY_ENDPOINT);

    expect((await readSavedConfig()).providers).toMatchObject({
      gateway: { baseUrl, apiKeyEnv: name },
    });
    expect(session.prompts).toContain(`${KEY_VARIABLE_QUESTION} (***) : `);
    expect(session.transcript).toMatch(/Variable clé\s+\*\*\*/u);
    expect(session.transcript).not.toContain(name);
    // Nothing to export: the command would name what is not shown.
    expect(session.transcript).not.toContain("export ");
  });

  it("asks for the address again when it has no http:// or https://", async () => {
    const session = await runSetup([
      pick("Serveur local compatible OpenAI"),
      ENTER, // internal id
      "Ollama",
      "localhost:11434/v1",
      "http://localhost:11434/v1",
      ENTER, // no key variable
      ENTER, // no custom headers
      "llama3.2",
      ...KEEP_PREFERENCES,
      SAVE,
      NO,
    ]);

    expect(
      occurrences(session.transcript, "x L'URL de base doit commencer par http:// ou https://."),
    ).toBe(1);
    expect((await readSavedConfig()).providers).toMatchObject({
      local: { baseUrl: "http://localhost:11434/v1" },
    });
  });

  it("asks for the identifier again when the windows could not use it", async () => {
    const session = await runSetup([
      pick("Serveur local compatible OpenAI"),
      "Mon Serveur !",
      "mon-serveur",
      "Ollama",
      ENTER, // base URL
      ENTER, // no key variable
      ENTER, // no custom headers
      "llama3.2",
      ...KEEP_PREFERENCES,
      SAVE,
      NO,
    ]);

    expect(
      occurrences(
        session.transcript,
        "x L'identifiant n'accepte que des minuscules, des chiffres et des tirets.",
      ),
    ).toBe(1);
    expect(Object.keys((await readSavedConfig()).providers ?? {})).toEqual(["mon-serveur"]);
  });

  it("keeps, with Enter, the identifier an earlier version accepted", async () => {
    await writeExistingConfig(savedEndpoint("Ollama", { baseUrl: "http://localhost:11434/v1" }));

    await runSetup(MODIFY_ENDPOINT);

    expect(Object.keys((await readSavedConfig()).providers ?? {})).toEqual(["Ollama"]);
  });

  it.each([
    ["an OpenAI key", PASTED_KEY],
    ["a key made of the same characters as a name", `gsk_${"a1B2".repeat(13)}`],
  ])("neither shows nor keeps %s, saved earlier in place of the name", async (_what, key) => {
    await writeExistingConfig(
      savedEndpoint("local", { baseUrl: "http://localhost:11434/v1", apiKeyEnv: key }),
    );

    const session = await runSetup(MODIFY_ENDPOINT);

    expect(session.transcript).not.toContain(key);
    expect(await readFile(configPath(), "utf8")).not.toContain(key);
  });

  it("shows the saved configuration without what may hold a key", async () => {
    await writeExistingConfig(
      savedEndpoint("local", {
        baseUrl: "http://localhost:11434/v1",
        apiKeyEnv: PASTED_KEY,
        customHeaders: { Authorization: `Bearer ${PASTED_KEY}`, "X-Team": "core" },
      }),
    );

    const { transcript } = await runSetup([pick("Afficher la configuration")]);

    expect(transcript).not.toContain(PASTED_KEY);
    expect(transcript).toContain('"apiKeyEnv": "***"');
    expect(transcript).toContain('"Authorization": "***"');
    expect(transcript).toContain('"baseUrl": "http://localhost:11434/v1"');
  });

  it("says that custom headers are written as they are", async () => {
    const session = await runSetup([...LOCAL_OLLAMA, ...KEEP_PREFERENCES, SAVE, NO]);

    // The setup starts by promising that no key reaches this file.
    expect(session.prompts).toContain(
      "Headers personnalisés JSON (optionnel, écrits en clair dans config.json) : ",
    );
  });
});

/** Modifying a saved endpoint, and keeping every answer. */
const MODIFY_ENDPOINT: readonly Answer[] = [
  ENTER, // modify
  ENTER, // provider, as saved
  ENTER, // internal id, as saved
  ENTER, // name, as saved
  ENTER, // base URL, as saved
  ENTER, // key variable
  ENTER, // custom headers, as saved
  ENTER, // model, as saved
  ...KEEP_PREFERENCES,
  SAVE,
  NO,
];

function savedEndpoint(id: string, endpoint: Record<string, unknown>): string {
  return JSON.stringify({
    defaultProvider: "openai-compatible",
    defaultModel: "llama3.2",
    providers: { [id]: { type: "openai-compatible", name: "Ollama", ...endpoint } },
  });
}
