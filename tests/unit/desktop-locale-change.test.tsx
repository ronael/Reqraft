// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setMainLocale } from "@/apps/desktop/main/i18n.js";
import { RepromptService } from "@/apps/desktop/main/reprompt-service.js";
import { TranslationProvider, useT } from "@/apps/desktop/renderer/shared/i18n.js";
import type { RequigamiBridge } from "@/apps/desktop/shared/ipc-contract.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { DESKTOP_EN } from "@/i18n/desktop/en.js";
import { DESKTOP_FR } from "@/i18n/desktop/fr.js";
import { DESKTOP_MESSAGES } from "@/i18n/desktop/index.js";
import type { UiLocale } from "@/i18n/locale.js";
import { createTranslator } from "@/i18n/translate.js";

/**
 * The language chosen in the setup, in the windows already loaded.
 *
 * The capsule and the panel are built at launch and never reloaded: they read
 * their labels once, in the system's language, and kept it until the next
 * launch whatever had been chosen.
 */

afterEach(() => {
  cleanup();
  setMainLocale("en");
  document.documentElement.lang = "";
});

const KEY = "settings.nav.preferences";

function Label(): React.JSX.Element {
  return <p>{useT()(KEY)}</p>;
}

describe("a language change while the windows are open", () => {
  it("is read again by a window that is already there, until it goes away", async () => {
    let locale: UiLocale = "en";
    const listeners = new Set<() => void>();
    window.requigami = {
      platform: "darwin",
      readLocale: () => Promise.resolve({ locale, messages: DESKTOP_MESSAGES[locale] }),
    } satisfies Partial<RequigamiBridge> as unknown as RequigamiBridge;

    const { unmount } = render(
      <TranslationProvider
        onLocaleChanged={(listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        }}
      >
        <Label />
      </TranslationProvider>,
    );
    await screen.findByText(DESKTOP_EN[KEY]);

    locale = "fr";
    act(() => {
      for (const listener of listeners) listener();
    });

    expect(await screen.findByText(DESKTOP_FR[KEY])).toBeDefined();
    expect(document.documentElement.lang).toBe("fr");
    unmount();
    expect(listeners.size).toBe(0);
  });

  it("is followed by the next run, not only by the labels", async () => {
    // The language a rewriting falls back to is worded in the interface's.
    const fallbacks: (string | undefined)[] = [];
    const service = new RepromptService({
      executeReprompt: (request) => {
        fallbacks.push(request.fallbackLanguage);
        return Promise.reject(new Error("no provider here"));
      },
      loadConfig: () => Promise.resolve(DEFAULT_CONFIG),
      env: {},
    });
    const run = async (): Promise<void> => {
      const before = fallbacks.length;
      await service.start(
        { input: "Rewrite this." },
        { send: () => undefined, isDestroyed: () => false },
      );
      await expect.poll(() => fallbacks.length).toBe(before + 1);
    };

    await run();
    setMainLocale("fr");
    await run();

    expect(fallbacks).toEqual([
      createTranslator("en")("reprompt.interfaceLanguage"),
      createTranslator("fr")("reprompt.interfaceLanguage"),
    ]);
    expect(fallbacks[0]).not.toBe(fallbacks[1]);
  });
});
