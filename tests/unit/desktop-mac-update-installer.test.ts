import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { CancellationToken, type MacUpdater } from "electron-updater";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canInstallUpdates,
  createMacUpdateInstaller,
  requestStopper,
  type InstalledCopy,
} from "@/apps/desktop/main/mac-update-installer.js";

/**
 * From the click to the restart, without macOS: electron-updater and Squirrel are
 * played by the test, which says when each answers. What they really do was tried
 * between two signed copies (docs/desktop-platform-support.md).
 */

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "requigami-update-"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An answer the test gives when it wants to. */
function pending<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

function setup() {
  const zip = path.join(folder, "Requigami-2.0.0-mac-arm64.zip");
  writeFileSync(zip, "the new version");
  const download = pending<string[]>();
  const order: string[] = [];
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn((): Promise<unknown> =>
      Promise.resolve({ isUpdateAvailable: true, updateInfo: { version: "2.0.0" } }),
    ),
    downloadUpdate: vi.fn((token: CancellationToken) =>
      token.createPromise<string[]>((resolve, reject) => {
        download.promise.then(resolve, reject);
      }),
    ),
    quitAndInstall: vi.fn(() => order.push("quit and install")),
  });
  const squirrel = new EventEmitter();
  const relaunch = vi.fn();
  const stopRequest = vi.fn();
  const installer = createMacUpdateInstaller(
    (version) => order.push(`windows close for good, for ${version}`),
    () =>
      Promise.resolve({
        updater: updater as unknown as MacUpdater,
        squirrel: squirrel as unknown as Electron.AutoUpdater,
        newCancellation: () => new CancellationToken(),
        stopRequest,
        relaunch,
      }),
  );
  /** The file is there, checked against the feed: electron-updater says so, then asks macOS. */
  const arrive = (): void => {
    updater.emit("update-downloaded", { version: "2.0.0", downloadedFile: zip });
    download.resolve([zip]);
  };
  return { zip, download, arrive, order, updater, squirrel, relaunch, stopRequest, installer };
}

type Setup = ReturnType<typeof setup>;

/** Lets what is already settled reach whoever waits for it. */
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

describe("the version on offer", () => {
  it("is the one of the feed", async () => {
    const { installer } = setup();

    await expect(installer.offered()).resolves.toBe("2.0.0");
  });

  it.each([
    { name: "has nothing newer", answer: () => Promise.resolve({ isUpdateAvailable: false }) },
    { name: "cannot be read", answer: () => Promise.reject(new Error("offline")) },
  ])("is none when the feed $name", async ({ answer }) => {
    const { installer, updater } = setup();
    updater.checkForUpdates.mockImplementation(answer);

    await expect(installer.offered()).resolves.toBeNull();
  });

  // electron-updater sets no limit of its own: the page stayed on « Checking… ».
  it("is none when the network never answers, and the request is given up", async () => {
    vi.useFakeTimers();
    const { installer, updater, stopRequest } = setup();
    updater.checkForUpdates.mockReturnValue(new Promise(() => undefined));

    const offered = installer.offered();
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(offered).resolves.toBeNull();
    expect(stopRequest).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
  });
});

describe("the installation", () => {
  it("is done once macOS accepts the new version, and leaves no file behind", async () => {
    const { installer, updater, squirrel, arrive, zip } = setup();
    const progress = vi.fn();
    const settled = vi.fn();
    const installed = installer.install(progress);
    void installed.then(settled);
    await settle();

    updater.emit("download-progress", { percent: 41.7 });
    expect(progress.mock.calls).toEqual([[41.7]]);

    // Only now is there nothing left to cancel. A file left by an earlier try gets here at once.
    arrive();
    await settle();
    expect(progress).toHaveBeenLastCalledWith(100);
    expect(settled).not.toHaveBeenCalled();
    expect(existsSync(zip)).toBe(true);

    squirrel.emit("update-downloaded");

    await expect(installed).resolves.toEqual({ status: "ready", version: "2.0.0" });
    expect(existsSync(zip)).toBe(false);
  });

  it.each([
    {
      outcome: "refused",
      when: "macOS does not accept the signature",
      fail: ({ arrive, squirrel }: Setup) => {
        arrive();
        squirrel.emit("error", new Error("Code signature did not pass validation"));
      },
    },
    {
      outcome: "refused",
      when: "the file is not the one the feed describes",
      fail: ({ download }: Setup) => {
        download.reject(
          Object.assign(new Error("sha512 checksum mismatch"), { code: "ERR_CHECKSUM_MISMATCH" }),
        );
      },
    },
    {
      outcome: "interrupted",
      when: "the connection drops",
      fail: ({ download }: Setup) => {
        download.reject(new Error("net::ERR_INTERNET_DISCONNECTED"));
      },
    },
    {
      outcome: "cancelled",
      when: "the person cancels",
      fail: ({ installer }: Setup) => {
        installer.cancel();
      },
    },
  ])("is $outcome when $when", async ({ outcome, fail }) => {
    const parts = setup();
    const installed = parts.installer.install(() => undefined);
    await settle();

    fail(parts);

    await expect(installed).resolves.toEqual({ status: outcome });
    expect(parts.stopRequest).toHaveBeenCalledOnce();
    // Nobody listens any more: the next try starts from nothing.
    expect(parts.updater.listenerCount("download-progress")).toBe(0);
    expect(parts.updater.listenerCount("update-downloaded")).toBe(0);
    expect(parts.squirrel.listenerCount("update-downloaded")).toBe(0);
    expect(parts.squirrel.listenerCount("error")).toBe(0);
  });

  it("keeps no file that macOS refused", async () => {
    const { installer, squirrel, arrive, zip } = setup();
    const installed = installer.install(() => undefined);
    await settle();

    arrive();
    squirrel.emit("error", new Error("Code signature did not pass validation"));
    await installed;

    expect(existsSync(zip)).toBe(false);
  });

  it("can be cancelled before the download starts", async () => {
    const { installer, updater } = setup();
    updater.checkForUpdates.mockReturnValue(new Promise(() => undefined));
    const installed = installer.install(() => undefined);
    await settle();

    installer.cancel();

    await expect(installed).resolves.toEqual({ status: "cancelled" });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it("stops when the feed has nothing left to install", async () => {
    const { installer, updater } = setup();
    updater.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false });

    await expect(installer.install(() => undefined)).resolves.toEqual({ status: "interrupted" });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });
});

describe("the request in flight", () => {
  /** What electron-updater does with a request: made, then answered when the test says so. */
  function network() {
    const requests: { abort: () => void; answer: (response: EventEmitter) => void }[] = [];
    const httpExecutor = {
      createRequest: (_address: string, answer: (response: EventEmitter) => void) => {
        const request = Object.assign(new EventEmitter(), { abort: vi.fn(), answer });
        requests.push(request);
        return request;
      },
    };
    return { requests, httpExecutor, stop: requestStopper({ httpExecutor }) };
  }

  // GitHub answers with a redirection: the file comes from a later request than the first.
  it("is the last one made, and whoever waits for it learns that it ended", () => {
    const { requests, httpExecutor, stop } = network();
    const waiting = vi.fn();
    stop();

    httpExecutor.createRequest("the address", vi.fn());
    httpExecutor.createRequest("the one it leads to", vi.fn()).on("error", waiting);
    stop();

    expect(requests[0]?.abort).not.toHaveBeenCalled();
    expect(requests[1]?.abort).toHaveBeenCalledOnce();
    expect(waiting).toHaveBeenCalledOnce();
  });

  // electron-updater closes the file when it next receives something: nothing more comes.
  it("wakes up whoever writes the file, so that it is closed", () => {
    const { requests, httpExecutor, stop } = network();
    const response = new EventEmitter();
    const answer = vi.fn();
    const writing = vi.fn();
    httpExecutor.createRequest("the address", answer).on("error", vi.fn());

    requests[0]?.answer(response);
    response.on("data", writing);
    stop();

    expect(answer).toHaveBeenCalledExactlyOnceWith(response);
    expect(writing).toHaveBeenCalledExactlyOnceWith(Buffer.alloc(0));
  });
});

describe("the restart", () => {
  it("lets the windows close for good first", async () => {
    const { installer, order, relaunch, arrive, squirrel } = setup();
    const installed = installer.install(() => undefined);
    await settle();
    arrive();
    squirrel.emit("update-downloaded");
    await installed;

    installer.restart();
    await settle();

    expect(order).toEqual(["windows close for good, for 2.0.0", "quit and install"]);
    expect(relaunch).not.toHaveBeenCalled();
  });

  // Its windows are gone by then: only an icon would be left in the menu bar.
  it("brings the same version back when macOS gives up", async () => {
    const { installer, squirrel, relaunch } = setup();
    installer.restart();
    await settle();

    squirrel.emit("error", new Error("the prepared version is gone"));

    expect(relaunch).toHaveBeenCalledOnce();
  });
});

describe("whether a copy can install its updates", () => {
  function installed(overrides: Partial<InstalledCopy> = {}): InstalledCopy {
    const contents = path.join(folder, "Requigami.app", "Contents");
    const resources = path.join(contents, "Resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(path.join(resources, "app-update.yml"), "provider: generic\n");
    return {
      platform: "darwin",
      packaged: true,
      resources,
      executable: path.join(contents, "MacOS", "Requigami"),
      ...overrides,
    };
  }

  it("is true for a signed package, in a folder it can write to", () => {
    expect(canInstallUpdates(installed())).toBe(true);
  });

  it.each([
    { name: "on another system", overrides: { platform: "win32" as const } },
    { name: "started from its sources", overrides: { packaged: false } },
  ])("is false $name", ({ overrides }) => {
    expect(canInstallUpdates(installed(overrides))).toBe(false);
  });

  it("is false without a feed, as in an unsigned package", () => {
    const copy = installed();
    rmSync(path.join(copy.resources, "app-update.yml"));

    expect(canInstallUpdates(copy)).toBe(false);
  });

  // Windows has no such folder, and root writes everywhere.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "is false where it cannot be replaced, as on its disk image",
    () => {
      const copy = installed();
      chmodSync(folder, 0o555);
      try {
        expect(canInstallUpdates(copy)).toBe(false);
      } finally {
        chmodSync(folder, 0o755);
      }
    },
  );
});
