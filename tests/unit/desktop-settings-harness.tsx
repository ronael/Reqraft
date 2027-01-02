import { act, render } from "@testing-library/react";
import { userEvent, type UserEvent } from "@testing-library/user-event";
import { SettingsApp } from "@/apps/desktop/renderer/settings/SettingsApp.js";
import { TranslationProvider } from "@/apps/desktop/renderer/shared/i18n.js";
import type { RequigamiBridge, SafeConfig } from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { DESKTOP_EN } from "@/i18n/desktop/en.js";

/** The Settings window on one of its tabs, over a bridge that has nothing special to say. */
export function openSettings(tab: string, overrides: Partial<RequigamiBridge> = {}): UserEvent {
  const bridge = {
    platform: "darwin",
    readLocale: () => Promise.resolve({ locale: "en", messages: DESKTOP_EN }),
    readConfig: () => Promise.resolve({ ...DEFAULT_CONFIG } as SafeConfig),
    providersStatus: () => Promise.resolve([]),
    shortcutsState: () =>
      Promise.resolve({
        registered: [{ accelerator: "Command+Control+R", label: "⌘⌃R", intent: "capture" }],
        rejected: [],
        conflicts: [],
        suspended: false,
      }),
    permissionsState: () =>
      Promise.resolve({ accessibility: true, canReplace: true, permissionMissing: false }),
    updatesState: () => Promise.resolve({ status: "up-to-date", currentVersion: "0.0.0" }),
    onUpdatesChanged: () => () => undefined,
    onSettingsTabAsked: () => () => undefined,
    loginItemState: () => Promise.resolve({ available: false }),
    settingsDrafts: () => Promise.resolve({ profile: null, endpoint: null }),
    keepSettingsDrafts: () => Promise.resolve(),
    ...overrides,
  } satisfies Partial<RequigamiBridge>;
  // The rest of the bridge stays absent: an unexpected call must fail loudly.
  window.requigami = bridge as unknown as RequigamiBridge;
  window.history.replaceState(null, "", `/?tab=${tab}`);
  const user = userEvent.setup();
  render(
    <TranslationProvider>
      <SettingsApp />
    </TranslationProvider>,
  );
  return user;
}

/** The person comes back to the window from somewhere else. */
export async function comeBack(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise((done) => setTimeout(done, 0));
  });
}
