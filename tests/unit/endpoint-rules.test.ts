import { describe, expect, it } from "vitest";
import {
  isEndpointAddress,
  isEndpointId,
  isKeyVariableName,
  keptKeyVariable,
  shownKeyVariable,
} from "@/providers/endpoint-rules.js";
import { JOINED_NAMES, REFUSED_NAMES } from "./key-variable-names.js";

/** Shaped like the keys providers give out, and worth nothing. */
const PASTED_KEYS = [
  ["OpenAI", `sk-proj-${"a1B2".repeat(12)}`],
  ["OpenRouter", `sk-or-v1-${"a1b2".repeat(16)}`],
  ["Groq", `gsk_${"a1B2".repeat(13)}`],
  ["Hugging Face, which has letters only", `hf_${"aBcD".repeat(8)}xY`],
  ["Mistral, which has no prefix", "a1B2".repeat(8)],
  ["Together, in hexadecimal", "ab12".repeat(16)],
  ["AWS, in capitals", `AKIA${"A1B2".repeat(4)}`],
] as const;

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE62 = `${LETTERS}0123456789`;
const HEXADECIMAL = "0123456789abcdef";

interface KeyShape {
  provider: string;
  prefix: string;
  alphabet: string;
  length: number;
  /** Out of 2,000. None when the provider signs its keys, and one in 200 at most otherwise. */
  mayPass: number;
}

const KEY_SHAPES: readonly KeyShape[] = [
  { provider: "Groq", prefix: "gsk_", alphabet: BASE62, length: 52, mayPass: 0 },
  { provider: "Hugging Face", prefix: "hf_", alphabet: LETTERS, length: 34, mayPass: 0 },
  { provider: "Fireworks", prefix: "fw_", alphabet: BASE62, length: 24, mayPass: 0 },
  { provider: "Replicate", prefix: "r8_", alphabet: BASE62, length: 37, mayPass: 0 },
  { provider: "ElevenLabs", prefix: "sk_", alphabet: HEXADECIMAL, length: 48, mayPass: 0 },
  { provider: "GitHub", prefix: "ghp_", alphabet: BASE62, length: 36, mayPass: 0 },
  { provider: "Google", prefix: "AIza", alphabet: BASE62, length: 35, mayPass: 0 },
  { provider: "Mistral", prefix: "", alphabet: BASE62, length: 32, mayPass: 10 },
  { provider: "Cohere", prefix: "", alphabet: BASE62, length: 40, mayPass: 10 },
  { provider: "Azure", prefix: "", alphabet: BASE62, length: 84, mayPass: 10 },
  { provider: "Azure, earlier", prefix: "", alphabet: HEXADECIMAL, length: 32, mayPass: 10 },
  { provider: "Together", prefix: "", alphabet: HEXADECIMAL, length: 64, mayPass: 10 },
];

/** Keys in the shape a provider gives out, the same ones at every run. */
function randomKeys({ prefix, alphabet, length }: KeyShape, count: number): string[] {
  let state = 20_261_231;
  const next = (): string => {
    // Park and Miller's generator: enough to draw characters, and nothing else.
    state = (state * 48_271) % 2_147_483_647;
    return alphabet.charAt(state % alphabet.length);
  };
  return Array.from({ length: count }, () => prefix + Array.from({ length }, next).join(""));
}

describe("the name of the variable that holds an endpoint's key", () => {
  it.each([
    "OPENAI_API_KEY",
    "RP_OPENAI_COMPATIBLE_API_KEY",
    "MY_COMPANY_PRODUCTION_GATEWAY_API_KEY_2",
    "gateway_key",
    "GatewayApiKey",
    "_KEY",
    "K",
  ])("accepts %s", (name) => {
    expect(isKeyVariableName(name)).toBe(true);
  });

  // Twenty characters or more without a break: the length alone says nothing.
  it.each([
    ...JOINED_NAMES,
    "AZUREOPENAIWESTEUROPE2",
    "openaicompatiblegateway2",
    "AzureOpenAiGpt4oMiniWestEurope",
    "SemanticKernel__OpenAICompatibleEndpoint",
    "CompanyGatewayProduction2026",
    "ASIASOUTHEAST1GATEWAY",
    "ClePasserelleProductionEurope",
    "SchluesselFuerGateway2",
    // Next to no vowel, and digits all along: the end says what it holds.
    "AZOAIWEUPRDGPT4OMINIKEY2",
    "MYK8SCLUSTRLLMGWPRD1_TOKEN",
  ])("accepts %s, whose words run together", (name) => {
    expect(isKeyVariableName(name)).toBe(true);
  });

  it.each(PASTED_KEYS)("does not take a key for a name: %s", (_provider, key) => {
    expect(isKeyVariableName(key)).toBe(false);
  });

  it.each(KEY_SHAPES)("does not take a key drawn at random for a name: $provider", (shape) => {
    const taken = randomKeys(shape, 2000).filter(isKeyVariableName);

    // The count alone: a key has no place in a report, even one worth nothing.
    expect(taken.length).toBeLessThanOrEqual(shape.mayPass);
  });

  it.each(["", "2KEYS", "GATEWAY KEY", "GATEWAY-KEY", "$GATEWAY_KEY", "GATEWAY_KEY=abc", "CLÉ"])(
    "refuses what no shell would read: %j",
    (name) => {
      expect(isKeyVariableName(name)).toBe(false);
    },
  );
});

describe("the address of an endpoint", () => {
  it.each(["http://localhost:11434/v1", "https://gateway.example.test/v1", "HTTPS://example.test"])(
    "accepts %s",
    (address) => {
      expect(isEndpointAddress(address)).toBe(true);
    },
  );

  // The first one parses, with `localhost:` as its protocol.
  it.each(["localhost:11434/v1", "127.0.0.1:11434", "example.test/v1", "ftp://example.test", ""])(
    "refuses %j",
    (address) => {
      expect(isEndpointAddress(address)).toBe(false);
    },
  );
});

describe("the identifier of an endpoint", () => {
  it.each(["local", "my-gateway-2", "42"])("accepts %s", (id) => {
    expect(isEndpointId(id)).toBe(true);
  });

  it.each(["Mon Serveur !", "Ollama", "my_gateway", ""])("refuses %j", (id) => {
    expect(isEndpointId(id)).toBe(false);
  });
});

describe("the variable saved earlier, when any text was accepted", () => {
  // `hf_token` starts like a key of Hugging Face, and is a name all the same.
  it.each([...JOINED_NAMES, "GATEWAY_API_KEY", "hf_token"])("keeps and shows %s", (name) => {
    expect(keptKeyVariable(name)).toBe(name);
    expect(shownKeyVariable(name)).toBe(name);
  });

  it.each([
    ...REFUSED_NAMES,
    ["a name with dots", "azure.openai.key.westeurope2"] as const,
    ["words around a hyphen", "OpenAICompatibleApiKey-2"] as const,
  ])("keeps %s, and hides it", (_what, name) => {
    expect(keptKeyVariable(name)).toBe(name);
    expect(shownKeyVariable(name)).toBe("***");
  });

  it.each([
    ["OpenAI", `sk-proj-${"a1B2".repeat(12)}`],
    ["Groq", `gsk_${"a1B2".repeat(13)}`],
    ["xAI", `xai-${"a1B2".repeat(20)}`],
    ["a gateway, in base64", `${"a1B2+/".repeat(3)}${"a1B2".repeat(8)}==`],
  ])("drops a key of %s", (_provider, key) => {
    expect(keptKeyVariable(key)).toBeUndefined();
    expect(shownKeyVariable(key)).toBeUndefined();
  });
});
