import { checkDesktopUpdate, type UpdateFetcher } from "@/updates/check.js";
import type { DesktopUpdateState } from "@/apps/desktop/shared/ipc-contract.js";
import { MICROSOFT_STORE_PRODUCT_URL } from "./microsoft-store.js";

/** Where this copy of the app gets its new versions from. */
export type DesktopUpdateChannel = "github" | "microsoft-store";

export class DesktopUpdateService {
  private current: DesktopUpdateState;
  private pending: Promise<DesktopUpdateState> | null = null;
  private releaseUrl: string | null = null;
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
  ) {
    this.fromStore = channel === "microsoft-store";
    this.current = { status: this.fromStore ? "store" : "idle", currentVersion };
  }

  state(): DesktopUpdateState {
    return { ...this.current };
  }

  downloadUrl(): string | null {
    if (this.fromStore) return MICROSOFT_STORE_PRODUCT_URL;
    return this.releaseUrl;
  }

  check(): Promise<DesktopUpdateState> {
    if (this.fromStore) return Promise.resolve(this.state());
    if (this.pending !== null) return this.pending;
    this.current = { status: "checking", currentVersion: this.currentVersion };
    this.pending = this.performCheck().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async performCheck(): Promise<DesktopUpdateState> {
    try {
      const update = await checkDesktopUpdate(this.currentVersion, { fetcher: this.fetcher });
      this.releaseUrl = update.url;
      this.current = {
        status: update.available ? "available" : "up-to-date",
        currentVersion: update.currentVersion,
        latestVersion: update.latestVersion,
        checkedAt: new Date().toISOString(),
        ...(update.publishedAt === undefined ? {} : { publishedAt: update.publishedAt }),
      };
    } catch {
      this.current = {
        status: "error",
        currentVersion: this.currentVersion,
        checkedAt: new Date().toISOString(),
      };
    }
    return this.state();
  }
}
