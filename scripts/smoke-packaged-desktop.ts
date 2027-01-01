import path from "node:path";
import type { DesktopE2eReadyPayload } from "@/apps/desktop/shared/e2e-report.js";
import {
  createIsolatedHome,
  MOCK_CONFIG,
  packagedApp,
  removeIsolatedHomes,
  spawnDesktop,
  terminate,
  waitForExit,
  waitForReadiness,
  writeConfig,
} from "../tests/e2e/desktop-launcher.js";

function validate(payload: DesktopE2eReadyPayload): void {
  if (!payload.ready) throw new Error("Packaged desktop did not report ready.");
  if (payload.appName !== "Requigami") {
    throw new Error(`Unexpected packaged app name: ${payload.appName}`);
  }
  for (const surface of ["capsule", "popover"]) {
    const window = payload.windows.find((candidate) => candidate.surface === surface);
    if (window === undefined || window.destroyed) {
      throw new Error(`Packaged desktop is missing its ${surface} window.`);
    }
    if (!window.url.startsWith("rq://renderer/")) {
      throw new Error(`The packaged ${surface} window is not on Requigami's page: "${window.url}"`);
    }
  }
  const intents = new Set(payload.shortcuts.registered.map(({ intent }) => intent));
  if (!intents.has("capture") || !intents.has("input")) {
    throw new Error("Packaged desktop did not register both global shortcut intents.");
  }
}

async function main(): Promise<void> {
  const executable = packagedApp();
  const home = await createIsolatedHome();
  // Already set up: the first-run window would open and take the focus.
  await writeConfig(home, { ...MOCK_CONFIG, desktopWelcomeTourVersion: 1 });
  const child = spawnDesktop(
    home,
    path.join(home, "electron"),
    {
      REQUIGAMI_DESKTOP_E2E_PROBE: "1",
      // Where nothing listens: the installed app must load its own pages anyway.
      REQUIGAMI_DESKTOP_DEV_SERVER: "http://127.0.0.1:9/",
    },
    { executable },
  );
  try {
    validate(await waitForReadiness(child));
    const { code } = await waitForExit(child);
    if (code !== 0) throw new Error(`Packaged desktop exited with ${String(code)}.`);
    console.log("Packaged desktop smoke passed (Requigami, capsule, popover, shortcuts).");
  } finally {
    await terminate(child);
    await removeIsolatedHomes();
  }
}

void main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
