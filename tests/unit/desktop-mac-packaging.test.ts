import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * What the macOS package says of itself. A mistake here only shows once the signed version is
 * installed, and the copies that carry it cannot always be repaired from afar.
 */

const unsigned = load(readFileSync("electron-builder.yml", "utf8")) as Record<string, unknown>;
const signed = load(readFileSync("electron-builder.signed.yml", "utf8")) as Record<string, unknown>;

describe("the macOS package", () => {
  // macOS refuses to replace an unsigned copy: with a feed, it would offer what it cannot do.
  it("names its update feed once signed, and only then", () => {
    expect(unsigned.publish).toBeNull();
    expect(signed).toMatchObject({
      extends: "electron-builder.yml",
      forceCodeSigning: true,
      mac: { notarize: true },
      publish: {
        provider: "generic",
        url: "https://github.com/ronael/Requigami/releases/latest/download",
      },
    });
  });

  // Signed without it, the application dies as it starts.
  it("may compile JavaScript", () => {
    const rights = readFileSync("build/entitlements.mac.plist", "utf8");

    expect(rights).toMatch(/<key>com\.apple\.security\.cs\.allow-jit<\/key>\s*<true\/>/);
  });

  // Up to Electron 43 it refuses every version, and the copies would never update again.
  it("leaves out Electron's guard against older versions", () => {
    const { extendInfo } = unsigned.mac as { extendInfo: Record<string, unknown> };

    expect(extendInfo).not.toHaveProperty("ElectronSquirrelPreventDowngrades");
  });
});
