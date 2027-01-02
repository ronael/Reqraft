import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { answerRelaunches, createStartupGate } from "@/apps/desktop/main/startup-gate.js";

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

/**
 * Opening Requigami again while it runs. On macOS, the Finder starts no second
 * process: it tells the running one, and nothing listened.
 */
describe("Requigami opened again while it runs", () => {
  function running(): {
    app: EventEmitter;
    gate: ReturnType<typeof createStartupGate<{ revealForSecondLaunch: () => void }>>;
    reveal: ReturnType<typeof vi.fn<() => void>>;
  } {
    const app = new EventEmitter();
    const gate = createStartupGate<{ revealForSecondLaunch: () => void }>();
    answerRelaunches(app, gate);
    return { app, gate, reveal: vi.fn<() => void>() };
  }

  it.each(["activate", "second-instance"])("shows itself on `%s`", (event) => {
    const { app, gate, reveal } = running();
    gate.open({ revealForSecondLaunch: reveal });

    app.emit(event);

    expect(reveal).toHaveBeenCalledTimes(1);
  });

  it("opens nothing for the launch itself, which Electron announces the same way", () => {
    const { app, gate, reveal } = running();

    app.emit("activate");
    gate.open({ revealForSecondLaunch: reveal });

    expect(reveal).not.toHaveBeenCalled();
  });

  it("keeps a second process's request until the windows exist", () => {
    const { app, gate, reveal } = running();

    app.emit("second-instance");
    gate.open({ revealForSecondLaunch: reveal });

    expect(reveal).toHaveBeenCalledTimes(1);
  });
});
