import { EventEmitter } from "node:events";
import { readdir } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { executeReprompt } from "@/application/reprompt.js";
import { configChanges } from "@/apps/desktop/main/config-changes.js";
import { holdQuitUntilFinished } from "@/apps/desktop/main/quit.js";
import { RepromptService } from "@/apps/desktop/main/reprompt-service.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import { CURRENT_WELCOME_TOUR_VERSION } from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG, loadUserConfig, saveConfig } from "@/config/loader.js";
import { getUsageDir } from "@/config/paths.js";
import type { Config } from "@/config/schema.js";
import { readUsage } from "@/usage/log.js";
import { createFakeSender } from "./desktop-ipc-harness.js";
import {
  dependancesSansTrousseau,
  isolerLeDossierPersonnel,
  joindreProcessusPrincipal,
  type CanalPrincipal,
} from "./desktop-main-process.js";

/**
 * Two changes of the settings asked at the same moment, on the real file.
 *
 * Leaving a field saves it, and the button clicked to leave it may save too,
 * like the one that puts the shortcuts back: with a tap on a trackpad, both
 * requests leave within a few milliseconds. Each change reads the file, then
 * writes it back whole: started together, the last one to finish erased the
 * other.
 */

const LOCAL = { type: "openai-compatible", baseUrl: "http://localhost:11434/v1" } as const;

async function mainProcess(config: Partial<Config> = {}): Promise<CanalPrincipal> {
  await isolerLeDossierPersonnel();
  await saveConfig({ ...DEFAULT_CONFIG, ...config });
  return joindreProcessusPrincipal({ ...dependancesSansTrousseau(), saveConfig });
}

describe("two changes of the settings at the same moment", () => {
  it("keeps the field that was left and what the clicked button changes", async () => {
    const main = await mainProcess({ desktopShortcuts: { capture: "Control+Alt+K" } });

    await Promise.all([
      main(IPC_CHANNELS.configWrite, { timeoutMs: 45_000 }),
      main(IPC_CHANNELS.configWrite, { desktopShortcuts: {} }),
    ]);

    const { timeoutMs, desktopShortcuts } = await loadUserConfig();
    expect({ timeoutMs, desktopShortcuts }).toEqual({ timeoutMs: 45_000, desktopShortcuts: {} });
  });

  it.each([
    {
      other: "a compatible provider is saved",
      channel: IPC_CHANNELS.providerSave,
      payload: { id: "studio", baseUrl: "http://localhost:1234/v1" },
      field: "providers",
      saved: { local: LOCAL, studio: { ...LOCAL, baseUrl: "http://localhost:1234/v1" } },
    },
    {
      other: "a compatible provider is removed",
      channel: IPC_CHANNELS.providerDelete,
      payload: { id: "local" },
      field: "providers",
      saved: undefined,
    },
    {
      other: "a stored key is removed",
      channel: IPC_CHANNELS.credentialDelete,
      payload: { provider: "openai" },
      field: "desktopKeychainProviders",
      saved: [],
    },
    {
      other: "the discovery has been read",
      channel: IPC_CHANNELS.onboardingTourComplete,
      payload: undefined,
      field: "desktopWelcomeTourVersion",
      saved: CURRENT_WELCOME_TOUR_VERSION,
    },
  ] as const)(
    "keeps a setting changed while $other",
    async ({ channel, payload, field, saved }) => {
      const main = await mainProcess({
        providers: { local: LOCAL },
        desktopKeychainProviders: ["openai"],
      });

      await Promise.all([
        main(channel, payload),
        main(IPC_CHANNELS.configWrite, { timeoutMs: 45_000 }),
      ]);

      const config = await loadUserConfig();
      expect(config.timeoutMs).toBe(45_000);
      expect(config[field]).toEqual(saved);
    },
  );

  it("goes on after a change that is refused", async () => {
    const main = await mainProcess();

    const [refused] = await Promise.allSettled([
      main(IPC_CHANNELS.providerDelete, { id: "unknown" }),
      main(IPC_CHANNELS.configWrite, { timeoutMs: 45_000 }),
    ]);

    expect(refused.status).toBe("rejected");
    expect(await loadUserConfig()).toMatchObject({ timeoutMs: 45_000 });
  });
});

/** Quitting, as Electron does it: whoever listens to `will-quit` may hold it. */
function application() {
  const app = Object.assign(new EventEmitter(), {
    left: false,
    quit: () => {
      let held = false;
      app.emit("will-quit", {
        preventDefault: () => {
          held = true;
        },
      });
      app.left ||= !held;
    },
  });
  holdQuitUntilFinished(app);
  return app;
}

/** A settings file on a disk that writes when the test says so. */
function slowFile() {
  const waiting: (() => void)[] = [];
  const written: Config[] = [];
  const change = configChanges({
    load: () => Promise.resolve(DEFAULT_CONFIG),
    save: (config) =>
      new Promise((resolve) => {
        waiting.push(() => {
          written.push(config);
          resolve();
        });
      }),
  });
  return {
    written,
    /** The field saves itself as the window closes: the application is already leaving. */
    leaveField: () => change((current) => ({ ...current, timeoutMs: 45_000 })),
    write: async () => {
      await vi.waitFor(() => {
        expect(waiting).toHaveLength(1);
      });
      waiting[0]?.();
    },
  };
}

describe("quitting while a setting is being saved", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for the file, then leaves", async () => {
    const app = application();
    const file = slowFile();
    const saved = file.leaveField();

    app.quit();
    expect(app.left).toBe(false);

    await file.write();
    await saved;
    await vi.waitFor(() => {
      expect(app.left).toBe(true);
    });
    expect(file.written).toMatchObject([{ timeoutMs: 45_000 }]);
  });

  it("leaves at once when everything is saved", async () => {
    const app = application();
    const file = slowFile();
    const saved = file.leaveField();
    await file.write();
    await saved;

    app.quit();

    expect(app.left).toBe(true);
  });

  it("leaves all the same when the disk does not answer", async () => {
    vi.useFakeTimers();
    const app = application();
    const file = slowFile();
    const saved = file.leaveField();

    app.quit();
    await vi.advanceTimersByTimeAsync(1_900);
    expect(app.left).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(app.left).toBe(true);

    await file.write();
    await saved;
  });
});

describe("quitting during a request", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stops it and writes what it leaves in the usage log, then leaves", async () => {
    await isolerLeDossierPersonnel();
    // A provider that has the request, and takes its time.
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("This operation was aborted", "AbortError"));
          });
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const app = application();
    const runs = new RepromptService({
      executeReprompt: (input) =>
        executeReprompt(input, { hydrateCredentials: () => Promise.resolve() }),
      loadConfig: () => Promise.resolve({ ...DEFAULT_CONFIG, defaultProvider: "anthropic" }),
      env: { ANTHROPIC_API_KEY: "test-key" },
    });
    app.once("will-quit", () => {
      runs.stopAll();
    });

    await runs.start({ input: "relance le client" }, createFakeSender().sender);
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce();
    });
    app.quit();
    expect(app.left).toBe(false);
    await vi.waitFor(() => {
      expect(app.left).toBe(true);
    });

    const [file = ""] = await readdir(getUsageDir());
    expect(await readUsage(file.slice(0, 7))).toMatchObject([{ outcome: "interrupted" }]);
  });
});
