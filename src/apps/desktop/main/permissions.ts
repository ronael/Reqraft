import type { SystemPermissionPane } from "@/apps/desktop/shared/ipc-contract.js";
import type { DesktopNativeBridge } from "./native-bridge.js";
import { MacosNoAnswerError } from "./macos.js";
import { permissionOf } from "./native-permission.js";
import { t } from "./i18n.js";

/**
 * Permissions probing (DESKTOP.md §5.9, updated after the spike).
 *
 * macOS gates the product behind TWO distinct permissions:
 *  - Accessibility — posting keystrokes, probed through
 *    `systemPreferences.isTrustedAccessibilityClient(false)` ;
 *  - Automation — addressing System Events via osascript.
 * One without the other is not enough, so the report always says WHICH one is
 * missing.
 *
 * Both can be granted and the cycle still fail. The probe therefore asks the
 * question every capture starts with, never another one that could succeed
 * when that one fails.
 *
 * The app must work without them (§2.6): capture degrades to manual paste and
 * `⏎` copies instead of replacing. Under Wayland the injection is refused by
 * design (§5.4): the floor mode is the explicit behaviour, not a fallback.
 *
 * Electron-free by design: every probe is injected.
 */

export type PermissionGap =
  | "none"
  | "accessibility"
  | "automation"
  | "both"
  /** Nothing to grant, but the application in front cannot be read. */
  | "reading"
  | "linux"
  | "wayland";

export interface PermissionsProbe {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** The real Accessibility check; never triggers the system prompt. */
  isTrustedAccessibilityClient(): boolean;
  probe: DesktopNativeBridge["probe"];
}

export interface PermissionsReport {
  accessibility: boolean;
  automation: boolean;
  /** True when the full capture → replace cycle is possible. */
  canReplace: boolean;
  gap: PermissionGap;
  /** User-facing French message naming the missing permission. */
  message: string;
}

export function isWayland(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  return platform === "linux" && env.XDG_SESSION_TYPE === "wayland";
}

export async function probePermissions(probe: PermissionsProbe): Promise<PermissionsReport> {
  if (probe.platform === "linux") {
    const wayland = isWayland(probe.env, probe.platform);
    return {
      accessibility: false,
      automation: false,
      canReplace: false,
      gap: wayland ? "wayland" : "linux",
      message: t(wayland ? "main.permissionsWaylandDetail" : "main.permissionsLinuxDetail"),
    };
  }

  const failure = await probe.probe().then(
    () => null,
    (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
  );

  if (probe.platform !== "darwin") {
    // Windows has nothing to grant.
    return {
      accessibility: true,
      automation: true,
      canReplace: failure === null,
      gap: failure === null ? "none" : "reading",
      message: failure === null ? t("main.permissionsNotNeeded") : describeFailure(failure),
    };
  }

  const accessibility = probe.isTrustedAccessibilityClient();
  // An error of System Events itself is an answer: the Automation is granted.
  const automation = !(failure instanceof MacosNoAnswerError) && permissionOf(failure) === null;
  const gap = macosGap(accessibility, automation, failure === null);

  return {
    accessibility,
    automation,
    canReplace: gap === "none",
    gap,
    message: describeMacosGap(gap, failure),
  };
}

/** Whether macOS has something left to allow, which nothing else can solve. */
export function isPermissionMissing({ gap }: PermissionsReport): boolean {
  return gap === "accessibility" || gap === "automation" || gap === "both";
}

type MacosGap = Exclude<PermissionGap, "linux" | "wayland">;

function macosGap(accessibility: boolean, automation: boolean, reads: boolean): MacosGap {
  if (!accessibility) return automation ? "accessibility" : "both";
  if (!automation) return "automation";
  return reads ? "none" : "reading";
}

function describeMacosGap(gap: MacosGap, failure: Error | null): string {
  switch (gap) {
    case "none":
      return t("main.permissionsGranted");
    case "accessibility":
      return t("main.permissionsAccessibilityMissing");
    case "automation":
      return failure instanceof MacosNoAnswerError
        ? failure.message
        : t("main.permissionsAutomationMissing");
    case "both":
      return t("main.permissionsNoneGranted");
    case "reading":
      return describeFailure(failure);
  }
}

function describeFailure(failure: Error | null): string {
  return t("main.permissionsReadingFailed", { detail: failure?.message ?? "" });
}

/**
 * Où macOS range chacune des deux permissions.
 *
 * Le schéma `x-apple.systempreferences:` ouvre le volet directement, ce qu'un
 * texte d'aide ne remplace pas : « Réglages système › Confidentialité et
 * sécurité › Accessibilité » est un chemin que personne ne parcourt du premier
 * coup, et l'invite Accessibilité ne se réaffiche pas après un refus.
 *
 * La table vit ici, du côté qui connaît la plateforme. Le renderer ne nomme
 * qu'une permission : aucune URL ne traverse l'IPC, donc aucune chaîne venue
 * du renderer ne peut atteindre `shell.openExternal`.
 */
export const PERMISSION_SETTINGS_URLS: Record<SystemPermissionPane, string> = {
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  automation: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
};

/**
 * Ouvre le volet système d'une permission, sur macOS uniquement.
 *
 * Ailleurs, il n'y a rien à ouvrir : Windows et X11 n'ont pas ces autorisations
 * et Wayland refuse l'injection par conception. Rendre `false` plutôt que
 * d'ouvrir un lien mort laisse l'appelant honnête sur ce qui s'est passé.
 */
export async function openPermissionSettings(
  pane: SystemPermissionPane,
  platform: NodeJS.Platform,
  openExternal: (url: string) => Promise<void>,
): Promise<boolean> {
  if (platform !== "darwin") return false;
  await openExternal(PERMISSION_SETTINGS_URLS[pane]);
  return true;
}

/** Narrow slice of Electron's `systemPreferences`, injected for testability. */
export interface SystemPreferencesLike {
  isTrustedAccessibilityClient(prompt: boolean): boolean;
}

/**
 * Triggers the macOS Accessibility prompt. Only ever called on explicit user
 * action, never at startup (§5.9). The answer arrives asynchronously — the
 * caller re-probes afterwards.
 */
export function requestAccessibility(systemPreferences: SystemPreferencesLike): void {
  systemPreferences.isTrustedAccessibilityClient(true);
}

/** Builds the probe for the real runtime, or a non-macOS equivalent. */
export function createSystemPermissionsProbe(
  systemPreferences: SystemPreferencesLike,
  bridge: DesktopNativeBridge,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): PermissionsProbe {
  return {
    platform,
    env,
    isTrustedAccessibilityClient: () =>
      platform === "darwin" ? systemPreferences.isTrustedAccessibilityClient(false) : true,
    probe: bridge.probe,
  };
}
