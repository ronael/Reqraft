import { spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import type { DesktopE2eReadyPayload } from "@/apps/desktop/shared/e2e-report.js";
import { CURRENT_WELCOME_TOUR_VERSION } from "@/apps/desktop/shared/ipc-contract.js";
import {
  desktopExecutable,
  desktopTestConfigDirectory,
  desktopTestEnvironment,
} from "./desktop-process.js";

/** Le bundle que `pnpm build:desktop` produit. */
export const DESKTOP_MAIN_ENTRY = path.resolve("release/desktop/bundle/main/index.mjs");

/** Où `pnpm pack:desktop` laisse l'application, sur les systèmes où on la vérifie. */
const PACKAGED_APPS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "release/desktop/package/mac-arm64/Requigami.app/Contents/MacOS/Requigami",
  win32: "release/desktop/package/win-unpacked/Requigami.exe",
};

/**
 * La configuration minimale qui laisse un run partir, sans clé ni réseau.
 *
 * Visite d'accueil déjà vue : elle s'ouvrirait à chaque démarrage, prendrait le
 * clavier et passerait devant la fenêtre qu'un scénario pilote.
 */
export const MOCK_CONFIG = {
  defaultProvider: "mock",
  defaultModel: "mock-model",
  defaultProfile: "writing",
  defaultLevel: "standard",
  telemetry: false,
  desktopWelcomeTourVersion: CURRENT_WELCOME_TOUR_VERSION,
};

export type DesktopProcess = ChildProcessByStdio<null, Readable, Readable>;

const temporaryHomes: string[] = [];

export async function createIsolatedHome(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "requigami-desktop-e2e-"));
  temporaryHomes.push(directory);
  // Un profil Windows a toujours ces deux dossiers. Sans eux, PowerShell écrit
  // son cache dans le dossier courant, donc dans le dépôt.
  for (const folder of ["Local", "Roaming"]) {
    await mkdir(path.join(directory, "AppData", folder), { recursive: true });
  }
  return directory;
}

/**
 * Les reprises servent à Windows : un fichier reste verrouillé tant que le
 * dernier processus d'Electron n'a pas fini de se fermer.
 */
export async function removeIsolatedHomes(): Promise<void> {
  await Promise.all(
    temporaryHomes
      .splice(0)
      .map((directory) =>
        rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
      ),
  );
}

/**
 * Une configuration écrite avant le démarrage.
 *
 * Sans elle, l'application considère l'installation à faire et ouvre
 * l'onboarding : aucun run ne peut partir. Le fournisseur `mock` ne demande ni
 * clé ni réseau, ce qui rend le scénario reproductible partout.
 */
export async function writeConfig(home: string, config: Record<string, unknown>): Promise<void> {
  const directory = desktopTestConfigDirectory(home);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "config.json"), JSON.stringify(config), "utf8");
}

/** L'application que `pnpm pack:desktop` a construite, telle qu'on l'installe. */
export function packagedApp(): string {
  const relative = PACKAGED_APPS[process.platform];
  if (relative === undefined) {
    throw new Error("The packaged desktop app is only checked on macOS and Windows.");
  }
  const executable = path.resolve(relative);
  if (!existsSync(executable)) throw new Error(`Packaged app not found at ${executable}`);
  return executable;
}

/**
 * Lance l'application réelle dans un profil utilisateur isolé.
 *
 * Deux isolations, pas une : l'environnement déplace la configuration, et
 * `--user-data-dir` déplace le verrou d'instance unique — que `userData` ne
 * suit pas sur macOS. Sans le second, la nouvelle instance partage le verrou,
 * quitte en silence avec le code 0, et le test croit à un crash muet.
 *
 * `executable` désigne l'application construite ; sans lui, c'est le bundle de
 * développement qui tourne dans l'Electron du dépôt.
 */
export function spawnDesktop(
  home: string,
  userDataDir: string,
  extraEnv: NodeJS.ProcessEnv,
  options: { readonly args?: readonly string[]; readonly executable?: string } = {},
): DesktopProcess {
  const env = desktopTestEnvironment(home, {
    ...process.env,
    ...extraEnv,
  });
  const args = [`--user-data-dir=${userDataDir}`, ...(options.args ?? [])];
  const [executable, entry] =
    options.executable === undefined
      ? [desktopExecutable(), [DESKTOP_MAIN_ENTRY]]
      : [options.executable, []];

  return spawn(executable, [...entry, ...args], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function waitForReadiness(
  child: DesktopProcess,
  timeoutMs = 40_000,
): Promise<DesktopE2eReadyPayload> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      action();
    };
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      finish(() => {
        reject(new Error(`desktop probe timed out\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      });
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      const line = stdout
        .split(/\r?\n/)
        .find((candidate) => candidate.startsWith("REQUIGAMI_DESKTOP_E2E_READY "));
      if (line !== undefined) {
        finish(() => {
          resolve(
            JSON.parse(line.slice("REQUIGAMI_DESKTOP_E2E_READY ".length)) as DesktopE2eReadyPayload,
          );
        });
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      finish(() => {
        reject(error);
      });
    });
    child.on("exit", (code, signal) => {
      finish(() => {
        const status = code === null ? (signal ?? "unknown") : String(code);
        reject(
          new Error(
            `desktop probe exited without readiness line (${status})\nstdout:\n${stdout}\nstderr:\n${stderr}`,
          ),
        );
      });
    });
  });
}

export function waitForExit(
  child: DesktopProcess,
  timeoutMs = 15_000,
): Promise<{ code: number | null; stdout: string }> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve({ code: child.exitCode, stdout: "" });
  }
  return new Promise((resolve, reject) => {
    let stdout = "";
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("desktop process did not exit"));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timeout);
      resolve({ code, stdout });
    });
  });
}

export async function terminate(child: DesktopProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, 5_000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}
