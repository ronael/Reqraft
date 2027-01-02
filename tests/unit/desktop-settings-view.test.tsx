// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SettingsApp } from "@/apps/desktop/renderer/settings/SettingsApp.js";
import { TranslationProvider } from "@/apps/desktop/renderer/shared/i18n.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  PermissionsState,
  RequigamiBridge,
  SafeConfig,
} from "@/apps/desktop/shared/ipc-contract.js";
import { createDesktopTranslator, DESKTOP_MESSAGES } from "@/i18n/desktop/index.js";
import { createTranslator } from "@/i18n/translate.js";
import {
  corrompreLaConfiguration,
  dependancesSansTrousseau,
  joindreProcessusPrincipal,
  type CanalPrincipal,
} from "./desktop-main-process.js";
import { openSettings } from "./desktop-settings-harness.js";

/**
 * La fenêtre de réglages montée pour de vrai, avec le seul contact qu'elle a
 * avec le dehors : `window.requigami`.
 *
 * Ce qui est vérifié est ce que la fenêtre affiche. Les onglets pris un à un
 * ont leurs propres suites ; celle-ci couvre la fenêtre autour d'eux.
 */

const t = createDesktopTranslator("en");
/** Le catalogue partagé, où le processus principal prend la phrase des erreurs. */
const tPartage = createTranslator("en");

/**
 * Le pont des réglages, la lecture de la configuration passant par le vrai
 * processus principal.
 *
 * Les autres appels du montage rendent un état neutre : ils ne sont pas le
 * sujet, et la configuration est la seule chose dont les onglets ne peuvent
 * pas se passer.
 */
function installerPont(
  principal: CanalPrincipal,
  permissions: PermissionsState = {
    accessibility: true,
    canReplace: true,
    permissionMissing: false,
  },
): void {
  const pont = {
    platform: "darwin",
    readLocale: (locale = "en") => Promise.resolve({ locale, messages: DESKTOP_MESSAGES[locale] }),
    readConfig: () => principal(IPC_CHANNELS.configRead) as Promise<SafeConfig>,
    providersStatus: () => Promise.resolve([]),
    shortcutsState: () =>
      Promise.resolve({ registered: [], rejected: [], conflicts: [], suspended: false }),
    permissionsState: () => Promise.resolve(permissions),
    updatesState: () => Promise.resolve({ status: "idle", currentVersion: "0.0.0" }),
    onUpdatesChanged: () => () => undefined,
    onSettingsTabAsked: () => () => undefined,
    settingsDrafts: () => Promise.resolve({ profile: null, endpoint: null }),
    keepSettingsDrafts: () => Promise.resolve(),
  } satisfies Partial<RequigamiBridge>;
  // Les autres fonctions du pont restent absentes : un appel inattendu doit
  // échouer bruyamment, pas rendre `undefined`.
  window.requigami = pont as unknown as RequigamiBridge;
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("le titre de la fenêtre, celui de la barre des tâches", () => {
  it("dit que ce sont les réglages : la page est la même que pour les autres fenêtres", async () => {
    document.title = "Requigami";
    openSettings("preferences");

    await waitFor(() => {
      expect(document.title).toBe(t("main.settingsTitle"));
    });
  });

  it("reste celui de la page quand les libellés ne viennent pas", async () => {
    document.title = "Requigami";
    openSettings("preferences", { readLocale: () => Promise.reject(new Error("unreadable")) });

    await screen.findByText("settings.captureShortcut");
    expect(document.title).toBe("Requigami");
  });
});

describe("l'ouverture des réglages", () => {
  it("dit en clair pourquoi une configuration corrompue est illisible", async () => {
    const fichier = await corrompreLaConfiguration();
    installerPont(joindreProcessusPrincipal(dependancesSansTrousseau()));

    render(
      <TranslationProvider>
        <SettingsApp />
      </TranslationProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent.trim()).toBe(
        t("settings.configUnreadable", {
          reason: tPartage("error.config.invalid", { path: fichier }),
        }),
      );
    });
    // La barre d'état ne promet plus des réglages qui ne viendront pas.
    expect(screen.queryByText(t("settings.loadingConfig"))).toBeNull();
  });
});

describe("les autorisations de macOS dans les Réglages", () => {
  it.each([
    { missing: "l'Accessibilité", accessibility: false, hint: true },
    { missing: "l'Automatisation", accessibility: true, hint: false },
  ])("disent quoi faire d'une case déjà cochée quand il manque $missing : $hint", async (row) => {
    // Après une mise à jour, Requigami est encore coché dans Accessibilité et
    // macOS le refuse quand même : le bouton mène à une case déjà cochée.
    installerPont(joindreProcessusPrincipal(dependancesSansTrousseau()), {
      accessibility: row.accessibility,
      canReplace: false,
      permissionMissing: true,
      reason: "Refused.",
    });
    window.history.replaceState(null, "", "/?tab=preferences");

    render(
      <TranslationProvider>
        <SettingsApp />
      </TranslationProvider>,
    );

    const detail = await screen.findByText(/^Refused\./);
    expect(detail.textContent).toBe(
      row.hint ? `Refused. ${t("settings.accessibilityAlreadyTicked")}` : "Refused.",
    );
  });
});
