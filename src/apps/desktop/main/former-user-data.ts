import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

/** The file that holds the API keys on Windows, in the application's data folder. */
export const WINDOWS_CREDENTIALS_FILE = "credentials.v1.json";

/** That folder's name up to version 0.6.5, when Requigami was called Reqraft. */
const FORMER_DATA_FOLDER = "Reqraft";

/**
 * The data folder to go on with, when keys saved on Windows under the former
 * name are the only ones there; `undefined` leaves the usual folder.
 *
 * Electron names that folder after the application. The keys cannot move to the
 * new one by themselves: Windows decrypts them with what Chromium keeps beside
 * them, in `Local State`.
 */
export function formerUserData(
  userData: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const holdsKeys = (folder: string): boolean =>
    existsSync(path.join(folder, WINDOWS_CREDENTIALS_FILE));
  if (platform !== "win32" || holdsKeys(userData)) return undefined;
  const former = path.join(path.dirname(userData), FORMER_DATA_FOLDER);
  return holdsKeys(former) ? former : undefined;
}
