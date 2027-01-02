import { afterEach, describe, expect, it, vi } from "vitest";
import { setMainLocale } from "@/apps/desktop/main/i18n.js";
import {
  desktopMenuTemplate,
  FORBIDDEN_MENU_ROLES,
  installDesktopMenu,
  type MenuTemplateItem,
} from "@/apps/desktop/main/menu.js";

/**
 * Le menu applicatif, et les raccourcis qu'il ne doit pas confisquer.
 *
 * Electron pose un menu par défaut quand l'application n'en pose aucun, et ce
 * menu détient `⌘R`. Sur macOS un raccourci de menu est traité avant que la
 * frappe n'atteigne la page : la capsule a beau couper `⌘R` pendant l'édition,
 * la fenêtre se rechargeait quand même et le texte corrigé disparaissait. Le
 * scénario `capsule-ui` vérifie le menu réellement installé ; ces cas-ci
 * tiennent le gabarit dont il sort.
 */

function roles(items: MenuTemplateItem[]): string[] {
  return items.flatMap((item) => [
    ...(item.role === undefined ? [] : [item.role]),
    ...(item.submenu === undefined ? [] : roles(item.submenu)),
  ]);
}

describe("le gabarit du menu desktop", () => {
  it("ne porte aucun rôle qui vole un raccourci de la capsule", () => {
    for (const platform of ["darwin", "win32"] as const) {
      for (const devTools of [true, false]) {
        const installed = roles(desktopMenuTemplate({ devTools, platform }));
        for (const interdit of FORBIDDEN_MENU_ROLES) {
          expect(installed, `${platform}, devTools=${String(devTools)}`).not.toContain(interdit);
        }
      }
    }
  });

  it("garde le menu Édition, dont dépendent ⌘C, ⌘V et ⌘A dans les champs", () => {
    // Sur macOS ces raccourcis passent par les rôles du menu : sans lui, la
    // saisie des réglages, de l'onboarding et de la capsule cesse de répondre.
    expect(roles(desktopMenuTemplate({ devTools: false, platform: "darwin" }))).toContain(
      "editMenu",
    );
  });

  it("garde le menu de l'application, donc ⌘Q et les services", () => {
    expect(roles(desktopMenuTemplate({ devTools: false, platform: "darwin" }))).toContain(
      "appMenu",
    );
  });

  it("n'expose les outils de développement qu'en développement", () => {
    for (const platform of ["darwin", "win32"] as const) {
      expect(roles(desktopMenuTemplate({ devTools: true, platform }))).toContain("toggleDevTools");
      expect(roles(desktopMenuTemplate({ devTools: false, platform }))).not.toContain(
        "toggleDevTools",
      );
    }
  });

  it("n'a rien à montrer sous Windows dans l'application livrée", () => {
    expect(desktopMenuTemplate({ devTools: false, platform: "win32" })).toEqual([]);
  });
});

/** Every entry, submenus included, separators left out. */
function entries(items: MenuTemplateItem[]): MenuTemplateItem[] {
  return items
    .filter((item) => item.type !== "separator")
    .flatMap((item) => [item, ...entries(item.submenu ?? [])]);
}

describe("the macOS menu bar", () => {
  afterEach(() => {
    setMainLocale("en");
  });

  const menu = (): MenuTemplateItem[] =>
    entries(desktopMenuTemplate({ devTools: false, platform: "darwin" }));

  it("carries its own labels, or Electron writes its own, in English", () => {
    // Except the first menu: macOS writes the application's name there.
    const unlabelled = menu().filter((item) => item.label === undefined);
    expect(unlabelled.map((item) => item.role)).toEqual(["appMenu"]);
  });

  it("speaks the language of the interface, read each time it is installed", () => {
    setMainLocale("fr");
    const labels = menu().map((item) => item.label);
    expect(labels).toContain("Édition");
    expect(labels).toContain("Coller");
    expect(labels).toContain("Fenêtre");
    expect(labels).toContain("Quitter Requigami");
    expect(labels).not.toContain("Paste");
  });

  it("closes the window holding the keyboard with ⌘W, and nothing without one", () => {
    const item = menu().find((entry) => entry.accelerator === "Command+W");
    const close = vi.fn();

    item?.click?.(item, { close });
    expect(close).toHaveBeenCalledTimes(1);
    expect(() => item?.click?.(item, undefined)).not.toThrow();
  });

  it("leaves Windows without that shortcut, which would close the capsule", () => {
    const portable = entries(desktopMenuTemplate({ devTools: true, platform: "win32" }));
    expect(portable.some((entry) => entry.accelerator !== undefined)).toBe(false);
  });
});

describe("installDesktopMenu", () => {
  it("construit le gabarit et l'installe, dans cet ordre", () => {
    const built = { id: "menu" };
    const buildFromTemplate = vi.fn(() => built);
    const setApplicationMenu = vi.fn();

    const options = { devTools: false, platform: "darwin" } as const;
    installDesktopMenu({ buildFromTemplate, setApplicationMenu }, options);

    expect(buildFromTemplate).toHaveBeenCalledWith(desktopMenuTemplate(options));
    expect(setApplicationMenu).toHaveBeenCalledWith(built);
  });

  it("retire le menu par défaut d'Electron quand il n'a rien à montrer", () => {
    const buildFromTemplate = vi.fn();
    const setApplicationMenu = vi.fn();

    installDesktopMenu(
      { buildFromTemplate, setApplicationMenu },
      { devTools: false, platform: "win32" },
    );

    expect(buildFromTemplate).not.toHaveBeenCalled();
    expect(setApplicationMenu).toHaveBeenCalledWith(null);
  });
});
