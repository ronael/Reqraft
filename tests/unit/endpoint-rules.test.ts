import { describe, expect, it } from "vitest";
import { isEndpointAddress, isEndpointId, isKeyVariableName } from "@/providers/endpoint-rules.js";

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

  it.each(PASTED_KEYS)("does not take a key for a name: %s", (_provider, key) => {
    expect(isKeyVariableName(key)).toBe(false);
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
