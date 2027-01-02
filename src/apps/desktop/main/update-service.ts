import { checkDesktopUpdate, type UpdateFetcher } from "@/updates/check.js";
import type { DesktopUpdateState } from "@/apps/desktop/shared/ipc-contract.js";
import { MICROSOFT_STORE_PRODUCT_URL } from "./microsoft-store.js";

/** Where this copy of the app gets its new versions from. */
export type DesktopUpdateChannel = "github" | "microsoft-store";

export type UpdateOutcome =
  | { readonly status: "ready"; readonly version: string }
  | { readonly status: "cancelled" | "interrupted" | "refused" };

/** Puts a new version in place of this copy, where the system lets an application do it. */
export interface UpdateInstaller {
  /** The version it can install now, or null when it finds none. */
  offered(): Promise<string | null>;
  /** Downloads it, and has the system accept it. */
  install(onProgress: (percent: number) => void): Promise<UpdateOutcome>;
  cancel(): void;
  /** Leaves, and comes back as the version that is ready. */
  restart(): void;
}

export class DesktopUpdateService {
  private current: DesktopUpdateState;
  private pending: Promise<DesktopUpdateState> | null = null;
  private releaseUrl: string | null = null;
  private tell: (state: DesktopUpdateState) => void = () => undefined;
  /**
   * The Store updates its own package: asking GitHub would announce versions
   * the Store has not certified yet, and point at an installer this copy must
   * not use.
   */
  private readonly fromStore: boolean;

  constructor(
    private readonly currentVersion: string,
    private readonly fetcher?: UpdateFetcher,
    channel: DesktopUpdateChannel = "github",
    /** Null in a copy that cannot replace itself: its new versions come from the download page. */
    private readonly installer: UpdateInstaller | null = null,
    /** The version this copy restarted for. Still on offer, macOS did not put it in place. */
    private expected: string | null = null,
  ) {
    this.fromStore = channel === "microsoft-store";
    this.current = this.stateWithoutVersion(this.fromStore ? "store" : "idle");
  }

  state(): DesktopUpdateState {
    return { ...this.current };
  }

  /** Called with every new state, a check's or an installation's. */
  onChange(listener: (state: DesktopUpdateState) => void): void {
    this.tell = listener;
  }

  downloadUrl(): string | null {
    if (this.fromStore) return MICROSOFT_STORE_PRODUCT_URL;
    return this.releaseUrl;
  }

  check(): Promise<DesktopUpdateState> {
    // A version on its way, or that only waits for the restart, is the answer.
    const settled = ["store", "downloading", "ready"].includes(this.current.status);
    if (settled) return Promise.resolve(this.state());
    if (this.pending !== null) return this.pending;
    this.show(this.stateWithoutVersion("checking"));
    this.pending = this.performCheck().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /** Installs the version on offer. Settles once it is ready, or once nothing more will happen. */
  async install(): Promise<void> {
    const offer = this.state();
    if (this.installer === null || offer.status !== "available" || offer.installable !== true) {
      return;
    }
    delete offer.failure;

    const showProgress = (percent: number): void => {
      // Rounded down: 100 says that everything arrived.
      const progress = Math.floor(percent);
      if (progress !== this.current.progress) {
        this.show({ ...offer, status: "downloading", progress });
      }
    };
    showProgress(0);
    const outcome = await this.installer.install(showProgress);
    this.show(afterInstallation(offer, outcome));
  }

  cancel(): void {
    this.installer?.cancel();
  }

  restart(): void {
    if (this.current.status === "ready") this.installer?.restart();
  }

  private async performCheck(): Promise<DesktopUpdateState> {
    try {
      const update = await checkDesktopUpdate(this.currentVersion, { fetcher: this.fetcher });
      this.releaseUrl = update.url;
      const missed = update.available && update.latestVersion === this.expected;
      // Told once: checking again is asking for another try.
      this.expected = null;
      // A release can come out without its files for this system, or before them.
      const installable =
        this.installer !== null &&
        !missed &&
        (!update.available || (await this.installer.offered()) === update.latestVersion);
      this.show({
        status: update.available ? "available" : "up-to-date",
        currentVersion: update.currentVersion,
        latestVersion: update.latestVersion,
        checkedAt: new Date().toISOString(),
        ...(update.publishedAt === undefined ? {} : { publishedAt: update.publishedAt }),
        ...(installable ? { installable } : {}),
        ...(missed ? { failure: "refused" } : {}),
      });
    } catch {
      this.show({ ...this.stateWithoutVersion("error"), checkedAt: new Date().toISOString() });
    }
    return this.state();
  }

  private stateWithoutVersion(status: DesktopUpdateState["status"]): DesktopUpdateState {
    return {
      status,
      currentVersion: this.currentVersion,
      ...(this.installer === null ? {} : { installable: true }),
    };
  }

  private show(state: DesktopUpdateState): void {
    this.current = state;
    this.tell(this.state());
  }
}

function afterInstallation(offer: DesktopUpdateState, outcome: UpdateOutcome): DesktopUpdateState {
  switch (outcome.status) {
    case "ready":
      return { ...offer, status: "ready", latestVersion: outcome.version };
    case "cancelled":
      return offer;
    case "interrupted":
      return { ...offer, failure: "interrupted" };
    case "refused":
      // Asked for again, it would be refused again.
      return { ...offer, installable: false, failure: "refused" };
  }
}
