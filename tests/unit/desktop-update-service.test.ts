import { describe, expect, it, vi } from "vitest";
import {
  DesktopUpdateService,
  type UpdateInstaller,
  type UpdateOutcome,
} from "@/apps/desktop/main/update-service.js";
import type { DesktopUpdateState } from "@/apps/desktop/shared/ipc-contract.js";
import type { UpdateFetcher } from "@/updates/check.js";
import {
  isMicrosoftStorePackage,
  MICROSOFT_STORE_PRODUCT_URL,
} from "@/apps/desktop/main/microsoft-store.js";

describe("desktop update service", () => {
  it("keeps the available release and its trusted download URL", async () => {
    const fetcher = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            tag_name: "v2.0.0",
            html_url: "https://github.com/ronael/Requigami/releases/tag/v2.0.0",
            published_at: "2026-08-31T10:00:00Z",
          }),
      }),
    );
    const service = new DesktopUpdateService("1.0.0", fetcher);

    await expect(service.check()).resolves.toMatchObject({
      status: "available",
      currentVersion: "1.0.0",
      latestVersion: "2.0.0",
    });
    expect(service.downloadUrl()).toBe("https://github.com/ronael/Requigami/releases/tag/v2.0.0");
  });

  it("coalesces simultaneous checks", async () => {
    const fetcher = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            tag_name: "v1.0.0",
            html_url: "https://github.com/ronael/Requigami/releases/tag/v1.0.0",
          }),
      }),
    );
    const service = new DesktopUpdateService("1.0.0", fetcher);

    await Promise.all([service.check(), service.check()]);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(service.state().status).toBe("up-to-date");
  });

  it("turns a network failure into a non-fatal state", async () => {
    const service = new DesktopUpdateService("1.0.0", () => Promise.reject(new Error("offline")));

    await expect(service.check()).resolves.toMatchObject({
      status: "error",
      currentVersion: "1.0.0",
    });
  });

  it("leaves the Microsoft Store edition to the Store, without asking GitHub", async () => {
    const fetcher = vi.fn();
    const service = new DesktopUpdateService("1.0.0", fetcher, "microsoft-store");

    await expect(service.check()).resolves.toEqual({ status: "store", currentVersion: "1.0.0" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(service.downloadUrl()).toBe(MICROSOFT_STORE_PRODUCT_URL);
  });

  it("recognises the Store package only on Windows", () => {
    expect(isMicrosoftStorePackage({ platform: "win32", windowsStore: true })).toBe(true);
    expect(isMicrosoftStorePackage({ platform: "win32" })).toBe(false);
    expect(isMicrosoftStorePackage({ platform: "darwin", windowsStore: true })).toBe(false);
  });
});

/** GitHub's latest release, without what the service does not read. */
function latestRelease(version: string) {
  return vi.fn<UpdateFetcher>(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ tag_name: `v${version}` }),
    }),
  );
}

describe("a copy that installs its new versions", () => {
  /** An installation the test drives to its end. */
  function setup({
    released = "2.0.0",
    offered = "2.0.0",
    expected = null,
  }: { released?: string; offered?: string | null; expected?: string | null } = {}) {
    let end!: (outcome: UpdateOutcome) => void;
    let progress!: (percent: number) => void;
    const installer = {
      offered: vi.fn(() => Promise.resolve(offered)),
      install: vi.fn<UpdateInstaller["install"]>((onProgress) => {
        progress = onProgress;
        return new Promise((resolve) => {
          end = resolve;
        });
      }),
      cancel: vi.fn(),
      restart: vi.fn(),
    } satisfies UpdateInstaller;
    const fetcher = latestRelease(released);
    const service = new DesktopUpdateService("1.0.0", fetcher, "github", installer, expected);
    const told: DesktopUpdateState[] = [];
    service.onChange((state) => told.push(state));
    return {
      service,
      installer,
      fetcher,
      told,
      advance: (percent: number) => {
        progress(percent);
      },
      finish: async (outcome: UpdateOutcome) => {
        end(outcome);
        await Promise.resolve();
      },
    };
  }

  const steps = (states: DesktopUpdateState[]) =>
    states.map(({ status, progress }) => progress ?? status);

  it("offers to install the release it finds", async () => {
    const { service } = setup();
    expect(service.state()).toMatchObject({ status: "idle", installable: true });

    await expect(service.check()).resolves.toMatchObject({
      status: "available",
      latestVersion: "2.0.0",
      installable: true,
    });
  });

  // A release can come out without its files for the Mac, or before them.
  it.each([null, "1.9.0"])(
    "sends to the download page when what it could install is %s",
    async (offered) => {
      const { service, installer } = setup({ offered });

      const state = await service.check();
      await service.install();

      expect(state).toMatchObject({ status: "available", latestVersion: "2.0.0" });
      expect(state.installable).toBeUndefined();
      expect(installer.install).not.toHaveBeenCalled();
    },
  );

  it("looks for no file to install when it is up to date", async () => {
    const { service, installer } = setup({ released: "1.0.0" });

    await expect(service.check()).resolves.toMatchObject({
      status: "up-to-date",
      installable: true,
    });
    expect(installer.offered).not.toHaveBeenCalled();
  });

  it("tells each step, and the version that really arrived", async () => {
    const { service, told, advance, finish } = setup();
    await service.check();

    const installed = service.install();
    for (const percent of [0.4, 41.7, 41.9, 99.9, 100]) advance(percent);
    // Another release came out between the check and the click.
    await finish({ status: "ready", version: "2.0.1" });
    await installed;

    expect(steps(told)).toEqual(["checking", "available", 0, 41, 99, 100, "ready"]);
    expect(service.state()).toMatchObject({ status: "ready", latestVersion: "2.0.1" });
    expect(service.state().progress).toBeUndefined();
  });

  it("starts one download for two clicks", async () => {
    const { service, installer } = setup();
    await service.check();

    void service.install();
    void service.install();

    expect(installer.install).toHaveBeenCalledOnce();
  });

  it.each([
    { status: "cancelled" as const, after: { installable: true } },
    { status: "interrupted" as const, after: { installable: true, failure: "interrupted" } },
    { status: "refused" as const, after: { installable: false, failure: "refused" } },
  ])("goes back to the offer once $status", async ({ status, after }) => {
    const { service, finish } = setup();
    const offer = await service.check();

    const installed = service.install();
    await finish({ status });
    await installed;

    expect(service.state()).toEqual({ ...offer, ...after });
  });

  it("forgets a failure as soon as it is tried again", async () => {
    const { service, installer, finish } = setup();
    await service.check();
    const first = service.install();
    await finish({ status: "interrupted" });
    await first;

    void service.install();

    expect(installer.install).toHaveBeenCalledTimes(2);
    expect(service.state()).toMatchObject({ status: "downloading", progress: 0 });
    expect(service.state().failure).toBeUndefined();
  });

  it("answers a check with the version on its way, then with the one that is ready", async () => {
    const { service, fetcher, finish } = setup();
    await service.check();
    const installed = service.install();

    await expect(service.check()).resolves.toMatchObject({ status: "downloading" });
    await finish({ status: "ready", version: "2.0.0" });
    await installed;

    await expect(service.check()).resolves.toMatchObject({ status: "ready" });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  // It came back as it was, on a page that offered the same version again without a word.
  it("says that macOS did not install the version it restarted for", async () => {
    const { service } = setup({ expected: "2.0.0" });

    const state = await service.check();

    expect(state).toMatchObject({
      status: "available",
      latestVersion: "2.0.0",
      failure: "refused",
    });
    expect(state.installable).toBeUndefined();
    // Checking again is asking for another try.
    const next = await service.check();
    expect(next).toMatchObject({ status: "available", installable: true });
    expect(next.failure).toBeUndefined();
  });

  it.each([
    { name: "it is the version it restarted for", released: "1.0.0", expected: "1.0.0" },
    { name: "a newer one is out since", released: "2.0.0", expected: "1.5.0" },
  ])("has no failure to tell when $name", async ({ released, expected }) => {
    const { service } = setup({ released, expected });

    const state = await service.check();

    expect(state).toMatchObject({ installable: true });
    expect(state.failure).toBeUndefined();
  });

  it("restarts only once a version is ready", async () => {
    const { service, installer, finish } = setup();
    await service.check();
    service.restart();
    const installed = service.install();
    service.restart();
    expect(installer.restart).not.toHaveBeenCalled();

    await finish({ status: "ready", version: "2.0.0" });
    await installed;
    service.restart();

    expect(installer.restart).toHaveBeenCalledOnce();
  });
});
