import { afterEach, describe, expect, it, vi } from "vitest";
import { isEndpointAddress } from "@/providers/endpoint-rules.js";
import { isLocalEndpoint } from "@/providers/local-endpoint.js";

/** Only the host counts, never the protocol nor the port. */
const addressOf = (host: string): string => `https://${host}/v1`;

afterEach(() => {
  vi.restoreAllMocks();
});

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
    "nas:11434",
    "nas.lan:11434",
    "nas.home.arpa",
    "nas.fritz.box",
  ])("%s is one", (host) => {
    expect(isLocalEndpoint(addressOf(host))).toBe(true);
  });

  it.each([
    "openrouter.ai",
    "my-company.openai.azure.com",
    "172.32.0.1:11434",
    "193.168.1.20:11434",
    "localhost.example.com",
    "lan.example.com",
    "[2606:4700::1111]",
  ])("%s is not", (host) => {
    expect(isLocalEndpoint(addressOf(host))).toBe(false);
  });

  it.each(["localhost:11434", ""])("« %s » is no address at all", (text) => {
    expect(isLocalEndpoint(text)).toBe(false);
  });

  it("is told without `URL.parse`, which Node 20 does not have", () => {
    vi.spyOn(URL, "parse").mockImplementation(() => {
      throw new TypeError("URL.parse is not a function");
    });

    expect(isLocalEndpoint(addressOf("nas.lan"))).toBe(true);
    expect(isEndpointAddress(addressOf("nas.lan"))).toBe(true);
  });
});
