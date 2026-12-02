import { describe, expect, it } from "vitest";
import { createStartupGate } from "@/apps/desktop/main/startup-gate.js";

/**
 * A second launch, or Settings… in the menu-bar icon, can come while start-up
 * still reads the configuration or waits on the keychain. Neither may be lost:
 * an application with no Dock icon gives no other sign that it heard.
 */
describe("requests made during start-up", () => {
  it("are kept until the windows exist, then served in order", () => {
    const gate = createStartupGate<string>();
    const served: string[] = [];

    gate.whenReady((surfaces) => served.push(`second launch → ${surfaces}`));
    gate.whenReady((surfaces) => served.push(`settings → ${surfaces}`));
    expect(served).toEqual([]);
    expect(gate.current()).toBeNull();

    gate.open("windows");

    expect(served).toEqual(["second launch → windows", "settings → windows"]);
    expect(gate.current()).toBe("windows");
  });

  it("are served at once afterwards, and never twice", () => {
    const gate = createStartupGate<string>();
    const served: string[] = [];
    gate.whenReady(() => served.push("early"));
    gate.open("windows");

    gate.whenReady(() => served.push("late"));

    expect(served).toEqual(["early", "late"]);
  });
});
