import { accessSync, constants, existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import type {
  CancellationToken,
  MacUpdater,
  ProgressInfo,
  UpdateDownloadedEvent,
} from "electron-updater";
import type { UpdateInstaller } from "./update-service.js";

/**
 * Installs new versions on macOS, where the system itself replaces the application.
 *
 * electron-updater reads the feed the package names (`app-update.yml`), downloads the ZIP and
 * checks the digest the feed gives. It then hands the application to Squirrel, macOS's side of
 * the work, which takes only what the same developer signed.
 */

/** electron-updater sets itself no limit, and a network that never answers would hold the page. */
const FEED_LIMIT_MS = 10_000;

/** Said twice: by electron-updater once it has the file, then by Squirrel once it accepted it. */
const DOWNLOADED = "update-downloaded";

/** What decides whether macOS can put a new version in place of this copy. */
export interface InstalledCopy {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  /** `…/Requigami.app/Contents/Resources` */
  readonly resources: string;
  /** `…/Requigami.app/Contents/MacOS/Requigami` */
  readonly executable: string;
}

/**
 * Only the signed package carries the feed (docs/desktop-platform-support.md): macOS would refuse
 * to replace an unsigned copy. Opened from its disk image, or from the read-only place macOS runs
 * a freshly downloaded application from, a copy has nowhere to put the new version.
 */
export function canInstallUpdates(copy: InstalledCopy): boolean {
  if (copy.platform !== "darwin" || !copy.packaged) return false;
  if (!existsSync(path.join(copy.resources, "app-update.yml"))) return false;
  try {
    accessSync(path.resolve(copy.executable, "../../../.."), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** What the installer drives: electron-updater, and the Electron updater it hands the file to. */
export interface UpdaterParts {
  readonly updater: MacUpdater;
  readonly squirrel: Electron.AutoUpdater;
  readonly newCancellation: () => CancellationToken;
  /** Ends the request in flight, if there is one. */
  readonly stopRequest: () => void;
  /** Leaves, and comes back as the same version. */
  readonly relaunch: () => void;
}

/** Loaded at the first check, and only in a copy that installs its updates. */
async function loadUpdater(): Promise<UpdaterParts> {
  const [{ app, autoUpdater }, { CancellationToken, MacUpdater }] = await Promise.all([
    import("electron"),
    import("electron-updater"),
  ]);
  const updater = new MacUpdater();
  // Nothing leaves without a click: the file weighs more than a hundred megabytes.
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  // Fetching only what changed asks for several ranges at once, which GitHub refuses, and keeps
  // a copy of every version downloaded.
  updater.disableDifferentialDownload = true;
  // A random number that would tell this Mac apart from the others.
  updater.requestHeaders = { "x-user-staging-id": "none" };
  updater.logger = null;
  // Failures come back from the calls; an `error` event nobody listens to would throw.
  updater.on("error", () => undefined);
  return {
    updater,
    squirrel: autoUpdater,
    newCancellation: () => new CancellationToken(),
    stopRequest: requestStopper(updater),
    relaunch: () => {
      app.relaunch();
      app.quit();
    },
  };
}

/** The part of electron-updater that talks to the network, left out of its types. */
interface RequestMaker {
  createRequest(
    options: unknown,
    answer: (response: Electron.IncomingMessage) => void,
  ): Electron.ClientRequest;
}

/**
 * electron-updater 6 never ends a request it gave up on: a cancelled file went on coming in, and a
 * feed that did not answer was waited for again at every later check. Version 7, still in alpha,
 * ends them.
 */
export function requestStopper(updater: object): () => void {
  const { httpExecutor } = updater as { httpExecutor: RequestMaker };
  const createRequest = httpExecutor.createRequest.bind(httpExecutor);
  let request: Electron.ClientRequest | undefined;
  let response: Electron.IncomingMessage | undefined;
  httpExecutor.createRequest = (options, answer) => {
    response = undefined;
    request = createRequest(options, (answered) => {
      response = answered;
      answer(answered);
    });
    return request;
  };
  return () => {
    request?.abort();
    // Aborting says nothing to whoever waits for the answer.
    request?.emit("error", new Error("The update request was given up"));
    // The cancellation is only looked at when something comes in, and until then the file stays
    // open: once erased, it would keep its megabytes until the application quits.
    response?.emit("data", Buffer.alloc(0));
  };
}

export function createMacUpdateInstaller(
  beforeRestart: (version: string) => void,
  load: () => Promise<UpdaterParts> = loadUpdater,
): UpdateInstaller {
  let loaded: Promise<UpdaterParts> | undefined;
  const parts = (): Promise<UpdaterParts> => (loaded ??= load());
  let cancellation: CancellationToken | null = null;
  /** The version macOS accepted. */
  let ready = "";

  const readFeed = async (): Promise<string | null> => {
    const { updater, stopRequest } = await parts();
    const found = await within(FEED_LIMIT_MS, updater.checkForUpdates());
    if (found === null) {
      stopRequest();
      throw new Error("The update feed did not answer in time");
    }
    return found.isUpdateAvailable ? found.updateInfo.version : null;
  };

  return {
    offered: () =>
      readFeed().catch((error: unknown) => {
        console.error("Requigami: could not read the update feed:", error);
        return null;
      }),

    install: async (onProgress) => {
      const { updater, squirrel, newCancellation, stopRequest } = await parts();
      const token = newCancellation();
      cancellation = token;
      const follow = ({ percent }: ProgressInfo): void => {
        onProgress(percent);
      };
      const arrived: string[] = [];
      // Comes at once, without any progress, for a file that an earlier try left there.
      const arrive = ({ downloadedFile }: UpdateDownloadedEvent): void => {
        arrived.push(downloadedFile);
        onProgress(100);
      };
      updater.on("download-progress", follow);
      updater.on(DOWNLOADED, arrive);
      // Listened to before the file is handed over: the answer may come at once.
      const verdict = squirrelVerdict(squirrel);
      try {
        // Read again: the latest release may have changed since the check, and its files with it.
        const version = await token.createPromise<string | null>((resolve, reject) => {
          readFeed().then(resolve, reject);
        });
        if (version === null) return { status: "interrupted" };
        await updater.downloadUpdate(token);
        await verdict.accepted;
        ready = version;
        return { status: "ready", version };
      } catch (error) {
        const { cancelled } = token;
        token.cancel();
        stopRequest();
        if (cancelled) return { status: "cancelled" };
        console.error("Requigami: the new version was not installed:", error);
        return { status: verdict.refused() || isCorrupt(error) ? "refused" : "interrupted" };
      } finally {
        verdict.stop();
        updater.off("download-progress", follow);
        updater.off(DOWNLOADED, arrive);
        // macOS made its own copy, or refused this one.
        await Promise.allSettled(arrived.map((file) => rm(file, { force: true })));
      }
    },

    cancel: () => {
      cancellation?.cancel();
    },

    restart: () => {
      void parts().then(({ updater, squirrel, relaunch }) => {
        beforeRestart(ready);
        // It gives up once the windows are gone: staying would leave a bare icon in the menu bar.
        squirrel.once("error", relaunch);
        updater.quitAndInstall();
      });
    },
  };
}

/** The file is not the one the feed describes. */
function isCorrupt(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_CHECKSUM_MISMATCH";
}

/** What Squirrel answers about the application it was handed. */
function squirrelVerdict(squirrel: Electron.AutoUpdater): {
  accepted: Promise<void>;
  refused: () => boolean;
  stop: () => void;
} {
  let refused = false;
  let stop = (): void => undefined;
  const accepted = new Promise<void>((resolve, reject) => {
    const accept = (): void => {
      resolve();
    };
    const refuse = (error: Error): void => {
      refused = true;
      reject(error);
    };
    squirrel.on(DOWNLOADED, accept);
    squirrel.on("error", refuse);
    stop = () => {
      squirrel.off(DOWNLOADED, accept);
      squirrel.off("error", refuse);
    };
  });
  // The download may fail first, with nobody waiting for this answer any more.
  accepted.catch(() => undefined);
  return { accepted, refused: () => refused, stop };
}

/** Null when it took longer. */
async function within<T>(limitMs: number, work: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, limitMs, null);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
