import { describe, expect, it } from "vitest";
import { isLocalEndpoint } from "@/providers/local-endpoint.js";

/** Only the host counts, never the protocol nor the port. */
const addressOf = (host: string): string => `https://${host}/v1`;

describe("an address on the person's own hardware", () => {
  it.each([
    "localhost:11434",
    "LOCALHOST",
    "127.0.0.1:8080",
    "[::1]:11434",
    "0.0.0.0:11434",
    "192.168.1.20:11434",
    "10.0.0.4:11434",
    "172.20.1.1:11434",
    "studio.local:1234",
  ])("%s is one", (host) => {
    expect(isLocalEndpoint(addressOf(host))).toBe(true);
  });

  it.each([
    "openrouter.ai",
    "my-company.openai.azure.com",
    "172.32.0.1:11434",
    "193.168.1.20:11434",
    "localhost.example.com",
  ])("%s is not", (host) => {
    expect(isLocalEndpoint(addressOf(host))).toBe(false);
  });

  it.each(["localhost:11434", ""])("« %s » is no address at all", (text) => {
    expect(isLocalEndpoint(text)).toBe(false);
  });
});
