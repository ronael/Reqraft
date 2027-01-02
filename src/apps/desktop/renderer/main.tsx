// First: the IPC contract builds zod schemas as soon as it is imported.
import "./zod-jitless.js";
import { createRoot } from "react-dom/client";
import type { RequigamiBridge } from "@/apps/desktop/shared/ipc-contract.js";
import { PALETTE_VALUES } from "@/shared/palette-values.js";
import { App as CapsuleApp } from "./capsule/App.js";
import { PopoverApp } from "./popover/PopoverApp.js";
import { SettingsApp } from "./settings/SettingsApp.js";
import { OnboardingApp } from "./onboarding/OnboardingApp.js";
import { ReplaceNoticeApp } from "./replace-notice/ReplaceNoticeApp.js";
import { TranslationProvider } from "./shared/i18n.js";
import "./shared/desktop.css";

/**
 * Renderer entry point. One bundle, several surfaces: the main process picks
 * through the `surface` query parameter (capsule by default, popover under
 * the tray icon, the Requigami window — the popover's content in an ordinary
 * window —, settings window, onboarding on a blank installation, the notice
 * shown while a replacement is pasted). Brand colours come from the single
 * source of truth, `ui/theme/palette-values.ts`, injected as CSS custom
 * properties.
 */
const THEME_VARIABLES: Record<string, string> = {
  "--rq-accent": PALETTE_VALUES.accent,
  "--rq-accent-strong": PALETTE_VALUES.accentStrong,
  "--rq-success": PALETTE_VALUES.success,
  "--rq-warning": PALETTE_VALUES.warning,
  "--rq-danger": PALETTE_VALUES.danger,
};

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Requigami: the renderer has no #root element.");
}

for (const [name, value] of Object.entries(THEME_VARIABLES)) {
  document.documentElement.style.setProperty(name, value);
}

// Read by the stylesheet: only macOS blurs what lies behind a panel.
document.documentElement.dataset.platform = window.requigami.platform;

const surface = new URLSearchParams(window.location.search).get("surface");

function Surface(): React.JSX.Element {
  switch (surface) {
    case "popover":
      return <PopoverApp />;
    case "window":
      return <PopoverApp layout="window" />;
    case "settings":
      return <SettingsApp />;
    case "onboarding":
      return <OnboardingApp />;
    case "replace-notice":
      return <ReplaceNoticeApp />;
    default:
      return <CapsuleApp />;
  }
}

/** Out of the tree, so that it stays the same function from one render to the next. */
const onLocaleChanged: RequigamiBridge["onLocaleChanged"] = (listener) =>
  window.requigami.onLocaleChanged(listener);

createRoot(rootElement).render(
  <TranslationProvider onLocaleChanged={onLocaleChanged}>
    <Surface />
  </TranslationProvider>,
);
