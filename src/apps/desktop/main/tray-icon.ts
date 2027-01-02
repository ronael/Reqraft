/**
 * Tray icons — tiny PNGs embedded as base64 so the tray works identically in
 * dev, in the bundled main process and inside the packaged asar (lot 6): no
 * asset path to resolve, ever.
 *
 * Each icon is a 128×128 RGBA monogram, generated from the editable master by
 * scripts/generate-icon.ts and brought to the size of the screen by
 * tray-image.ts. Violet at rest, strong violet while a run is in flight, rose on
 * error — the three tray states of DESKTOP.md lot 4.
 */

import ICONS from "./tray-icons.generated.json" with { type: "json" };
import { t } from "./i18n.js";

export type TrayState = "repos" | "busy" | "error";

/**
 * The state of the icon, run after run. The capsule, the panel and the Requigami
 * window can rewrite at the same time: the icon stays busy until the last run
 * ends, then shows how that one ended.
 */
export function createRunTrayState(): (
  event: "start" | "done" | "error" | "cancelled",
) => TrayState {
  let running = 0;
  return (event) => {
    running += event === "start" ? 1 : -1;
    if (running > 0) return "busy";
    return event === "error" ? "error" : "repos";
  };
}

/** Raw PNG bytes for a tray state — the caller wraps them in a nativeImage. */
export function trayIconPng(state: TrayState): Buffer {
  return Buffer.from(ICONS[state], "base64");
}

const TOOLTIP_KEYS: Record<TrayState, string> = {
  repos: "main.trayIdle",
  busy: "main.trayBusy",
  error: "main.trayError",
};

export function trayTooltip(state: TrayState): string {
  return t(TOOLTIP_KEYS[state]);
}

export function suspendedTrayTooltip(): string {
  return t("main.trayShortcutsSuspendedTooltip");
}
