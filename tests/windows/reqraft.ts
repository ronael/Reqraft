import path from "node:path";
import type { ShortcutCandidate } from "@/apps/desktop/main/shortcuts.js";
import type { ShortcutIntent } from "@/apps/desktop/shared/ipc-contract.js";
import {
  createIsolatedHome,
  MOCK_CONFIG,
  packagedApp,
  spawnDesktop,
  terminate,
  waitForReadiness,
  writeConfig,
  type DesktopProcess,
} from "../e2e/desktop-launcher.js";
import { DebuggedPage, debuggingAddress } from "./devtools.js";
import type { WindowsDriver } from "./driver.js";

/**
 * The application as people install it, in a profile of its own: the settings
 * and the keys of the person at this computer stay out of reach.
 */
export class Reqraft {
  private constructor(
    private readonly driver: WindowsDriver,
    private readonly child: DesktopProcess,
    private readonly address: string,
    readonly shortcuts: readonly ShortcutCandidate[],
    readonly capsule: DebuggedPage,
    readonly popover: DebuggedPage,
  ) {}

  static async start(driver: WindowsDriver): Promise<Reqraft> {
    const home = await createIsolatedHome();
    await writeConfig(home, { ...MOCK_CONFIG, desktopWelcomeTourVersion: 1 });
    const child = spawnDesktop(
      home,
      path.join(home, "electron"),
      { REQRAFT_DESKTOP_E2E_PROBE: "1", REQRAFT_DESKTOP_E2E_HOLD: "1" },
      { args: ["--remote-debugging-port=0"], executable: packagedApp() },
    );
    try {
      const [report, address] = await Promise.all([
        waitForReadiness(child),
        debuggingAddress(child.stderr),
      ]);
      return new Reqraft(
        driver,
        child,
        address,
        report.shortcuts.registered,
        await openSurface(address, null),
        await openSurface(address, "popover"),
      );
    } catch (cause) {
      await terminate(child);
      throw cause;
    }
  }

  /** Which windows are Reqraft's. */
  get processId(): number {
    if (this.child.pid === undefined) throw new Error("Reqraft did not start.");
    return this.child.pid;
  }

  /**
   * Presses, on the real keyboard, the shortcut Reqraft registered for this.
   * `hold` keeps it down that long, in milliseconds.
   */
  async press(intent: ShortcutIntent, hold?: number): Promise<void> {
    const shortcut = this.shortcuts.find((candidate) => candidate.intent === intent);
    if (shortcut === undefined) throw new Error(`Reqraft registered no shortcut for ${intent}.`);
    await this.driver.ask("press", { keys: keysOf(shortcut.accelerator), hold });
  }

  /** Opens the settings, as their button does, and gives their page. */
  async openSettings(): Promise<DebuggedPage> {
    await this.capsule.evaluate("window.reqraft.openSettings()");
    return await openSurface(this.address, "settings");
  }

  /** Back to nothing on screen, whatever a test left open. */
  async hide(): Promise<void> {
    await this.capsule.evaluate("window.close()");
    await this.popover.evaluate("window.close()");
  }

  async stop(): Promise<void> {
    this.capsule.close();
    this.popover.close();
    await terminate(this.child);
  }
}

/** Every surface is the same page; the capsule is the one that names none. */
async function openSurface(address: string, surface: string | null): Promise<DebuggedPage> {
  return await DebuggedPage.open(
    address,
    (url) => url.protocol === "rq:" && url.searchParams.get("surface") === surface,
  );
}

/** `CommandOrControl+Alt+R`, Electron's spelling, as the helper's keys. */
function keysOf(accelerator: string): string {
  return accelerator
    .split("+")
    .map((key) => (/^(?:CommandOrControl|Control)$/.test(key) ? "ctrl" : key.toLowerCase()))
    .join("+");
}
