import type { CommandRunner, ReleaseDependencies } from "./release.js";

/**
 * The macOS files of a release, signed and notarised on the Mac of whoever publishes: the private
 * key never leaves its keychain (docs/desktop-platform-support.md).
 */

/** Two names the keychain knows. Neither is a secret. */
export interface MacSigning {
  /** `Developer ID Application: <holder> (<team>)` */
  identity: string;
  /** The notarytool profile Apple is asked with. */
  notaryProfile: string;
}

const CERTIFICATE_KIND = "Developer ID Application: ";
const PACKAGES = "release/desktop/package";
const FEED = `${PACKAGES}/latest-mac.yml`;
// electron-builder would take these rather than the identity and the profile it is given.
const OTHER_CREDENTIALS = [
  "CSC_LINK",
  "CSC_KEY_PASSWORD",
  "APPLE_ID",
  "APPLE_APP_SPECIFIC_PASSWORD",
  "APPLE_TEAM_ID",
  "APPLE_API_KEY",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER",
];

export function readMacSigning(env: NodeJS.ProcessEnv): MacSigning {
  const identity = env.REQUIGAMI_MAC_IDENTITY ?? "";
  const notaryProfile = env.APPLE_KEYCHAIN_PROFILE ?? "";
  if (!identity.startsWith(CERTIFICATE_KIND) || notaryProfile === "") {
    throw new Error(
      `Les fichiers Mac doivent être signés : définir REQUIGAMI_MAC_IDENTITY (« ${CERTIFICATE_KIND}… ») et APPLE_KEYCHAIN_PROFILE, ou passer --unsigned.`,
    );
  }
  return { identity, notaryProfile };
}

/** Asked before anything is pushed: the build only needs them once CI has passed. */
export function assertCanSign({ identity, notaryProfile }: MacSigning, run: CommandRunner): void {
  const identities = run("security", ["find-identity", "-v", "-p", "codesigning"], true);
  const found = identities.split("\n").filter((line) => line.endsWith(`"${identity}"`)).length;
  if (found !== 1) {
    throw new Error(
      `Le trousseau doit contenir une fois « ${identity} », et la contient ${String(found)} fois.`,
    );
  }
  run("xcrun", ["notarytool", "history", "--keychain-profile", notaryProfile], true);
}

/** Builds the files, checks them, and returns the ones to attach to the release. */
export function buildSignedMacFiles(
  version: string,
  signing: MacSigning,
  { run, append }: Pick<ReleaseDependencies, "run" | "append">,
): string[] {
  // CI tested the packages of the lockfile: this folder may still hold older ones.
  run("pnpm", ["install", "--frozen-lockfile"]);
  run("env", [
    ...OTHER_CREDENTIALS.flatMap((name) => ["-u", name]),
    // electron-builder adds the kind of certificate itself, and refuses a name that has it.
    `CSC_NAME=${signing.identity.slice(CERTIFICATE_KIND.length)}`,
    "CSC_IDENTITY_AUTO_DISCOVERY=false",
    "pnpm",
    "dist:desktop:mac:signed",
  ]);
  const image = `${PACKAGES}/Requigami-${version}-mac-arm64.dmg`;
  const archive = `${PACKAGES}/Requigami-${version}-mac-arm64.zip`;
  signDiskImage(image, signing, run);
  const oldestMacos = assertMacOpensIt(archive, run);
  append(FEED, `minimumSystemVersion: ${kernelOf(oldestMacos)}`);
  return [image, archive, FEED];
}

/**
 * macOS puts a version in place without asking whether it can open it. The installed copies look
 * for that in the feed, where electron-builder leaves it out, and electron-updater compares the
 * kernel's number: nine above macOS's own, up to macOS 15.
 */
function kernelOf(macos: string): string {
  return `${String(Number.parseInt(macos, 10) + 9)}.0.0`;
}

/**
 * electron-builder signs the application, and leaves the image people download it in as it is.
 * notarytool may end well on a refusal, but only a file Apple accepted has a ticket to staple.
 */
function signDiskImage(
  image: string,
  { identity, notaryProfile }: MacSigning,
  run: CommandRunner,
): void {
  run("codesign", ["--sign", identity, "--timestamp", image]);
  run("xcrun", ["notarytool", "submit", image, "--keychain-profile", notaryProfile, "--wait"]);
  run("xcrun", ["stapler", "staple", image]);
  const asDownloaded = ["--type", "open", "--context", "context:primary-signature"];
  run("spctl", ["--assess", ...asDownloaded, "--verbose=2", image]);
}

/**
 * electron-builder only warns when nothing was notarised. The application is taken from the
 * archive, which is what the installed copies receive. Returns the oldest macOS that opens it.
 */
function assertMacOpensIt(archive: string, run: CommandRunner): string {
  const folder = `${PACKAGES}/from-archive`;
  const app = `${folder}/Requigami.app`;
  const info = `${app}/Contents/Info.plist`;
  run("rm", ["-rf", folder]);
  run("ditto", ["-x", "-k", archive, folder]);
  run("xcrun", ["stapler", "validate", app]);
  run("spctl", ["--assess", "--type", "execute", "--verbose=2", app]);
  const oldestMacos = run("plutil", ["-extract", "LSMinimumSystemVersion", "raw", info], true);
  run("rm", ["-rf", folder]);
  return oldestMacos;
}
