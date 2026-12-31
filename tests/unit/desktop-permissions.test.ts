import { describe, expect, it, vi } from "vitest";
import {
  isWayland,
  openPermissionSettings,
  PERMISSION_SETTINGS_URLS,
  probePermissions,
  type PermissionsProbe,
} from "@/apps/desktop/main/permissions.js";
import { t } from "@/apps/desktop/main/i18n.js";
import { MacosNoAnswerError } from "@/apps/desktop/main/macos.js";

const answered = (): Promise<void> => Promise.resolve();
/** Ce que le vrai osascript écrit quand l'Automatisation est refusée. */
const refused = (): Promise<void> =>
  Promise.reject(
    new Error(
      "36:74: execution error: Not authorized to send Apple events to System Events. (-1743)",
    ),
  );

function createProbe(overrides: Partial<PermissionsProbe>): PermissionsProbe {
  return {
    platform: "darwin",
    env: {},
    isTrustedAccessibilityClient: () => false,
    probe: refused,
    ...overrides,
  };
}

describe("probePermissions (DESKTOP.md §5.9)", () => {
  it("macOS : les deux permissions accordées → cycle complet possible", async () => {
    const report = await probePermissions(
      createProbe({
        isTrustedAccessibilityClient: () => true,
        probe: answered,
      }),
    );

    expect(report.canReplace).toBe(true);
    expect(report.gap).toBe("none");
  });

  it("macOS : aucune des deux → le message les nomme toutes les deux", async () => {
    // §5.9 : le message de dégradation doit dire LAQUELLE manque. « Aucune
    // permission accordée » ne disait rien de ce qu'il faut aller autoriser,
    // et les deux se demandent dans deux panneaux différents.
    const report = await probePermissions({
      platform: "darwin",
      env: {},
      isTrustedAccessibilityClient: () => false,
      probe: refused,
    });

    expect(report.gap).toBe("both");
    expect(report.message).toContain("Accessibility");
    expect(report.message).toContain("Automation");
  });

  it("macOS : Accessibilité seule → le message nomme l'Automatisation", async () => {
    const report = await probePermissions(
      createProbe({
        isTrustedAccessibilityClient: () => true,
        probe: refused,
      }),
    );

    expect(report.accessibility).toBe(true);
    expect(report.canReplace).toBe(false);
    expect(report.gap).toBe("automation");
    expect(report.message).toContain("Automation");
  });

  it("macOS : Automatisation seule → le message nomme l'Accessibilité", async () => {
    const report = await probePermissions(
      createProbe({
        isTrustedAccessibilityClient: () => false,
        probe: answered,
      }),
    );

    expect(report.gap).toBe("accessibility");
    expect(report.message).toContain("Accessibility");
  });

  it("macOS : tout est accordé, mais la lecture échoue → pas de remplacement annoncé", async () => {
    // La page Diagnostic annonçait un remplacement possible alors que chaque
    // capture échouait : elle doit rapporter l'échec, sans accuser un réglage
    // déjà accordé.
    const report = await probePermissions(
      createProbe({
        isTrustedAccessibilityClient: () => true,
        probe: () => Promise.reject(new Error("System Events got an error: … (-1728)")),
      }),
    );

    expect(report).toMatchObject({
      accessibility: true,
      automation: true,
      canReplace: false,
      gap: "reading",
    });
    expect(report.message).toContain("(-1728)");
  });

  it("macOS : sans réponse à temps, l'Automatisation n'est pas dite accordée", async () => {
    const report = await probePermissions(
      createProbe({
        isTrustedAccessibilityClient: () => true,
        probe: () => Promise.reject(new MacosNoAnswerError()),
      }),
    );

    expect(report).toMatchObject({ automation: false, canReplace: false, gap: "automation" });
    expect(report.message).toBe(t("main.macosNoAnswer"));
  });

  it("macOS : aucune permission → mode dégradé explicite, jamais bloquant", async () => {
    const report = await probePermissions(createProbe({}));

    expect(report.canReplace).toBe(false);
    expect(report.gap).toBe("both");
    expect(report.message.length).toBeGreaterThan(0);
  });

  it("Wayland : mode plancher annoncé, pas un bug à contourner (§5.4)", async () => {
    const report = await probePermissions(
      createProbe({
        platform: "linux",
        env: { XDG_SESSION_TYPE: "wayland" },
        isTrustedAccessibilityClient: () => true,
        probe: answered,
      }),
    );

    expect(report.canReplace).toBe(false);
    expect(report.gap).toBe("wayland");
    expect(report.message).toContain("Wayland");
  });

  it("Windows : aucune permission à demander, mais la lecture doit marcher", async () => {
    const windows = { platform: "win32" } as const;

    await expect(
      probePermissions(createProbe({ ...windows, probe: answered })),
    ).resolves.toMatchObject({ canReplace: true, gap: "none" });
    await expect(
      probePermissions(
        createProbe({
          ...windows,
          probe: () => Promise.reject(new Error("Windows did not answer")),
        }),
      ),
    ).resolves.toMatchObject({
      canReplace: false,
      gap: "reading",
      message: expect.stringContaining("Windows did not answer") as string,
    });
  });

  it("Linux : rien n'y colle encore, avec ou sans Wayland", async () => {
    const report = await probePermissions(
      createProbe({ platform: "linux", env: { XDG_SESSION_TYPE: "x11" }, probe: answered }),
    );

    expect(report).toMatchObject({ canReplace: false, gap: "linux" });
    expect(report.message).toContain("Linux");
  });
});

describe("isWayland", () => {
  it("ne se déclenche que sous Linux avec XDG_SESSION_TYPE=wayland", () => {
    expect(isWayland({ XDG_SESSION_TYPE: "wayland" }, "linux")).toBe(true);
    expect(isWayland({ XDG_SESSION_TYPE: "wayland" }, "darwin")).toBe(false);
    expect(isWayland({ XDG_SESSION_TYPE: "x11" }, "linux")).toBe(false);
    expect(isWayland({}, "linux")).toBe(false);
  });
});

describe("openPermissionSettings", () => {
  it("ouvre uniquement le volet macOS correspondant à l'énumération", async () => {
    const openExternal = vi.fn(() => Promise.resolve());

    await expect(openPermissionSettings("accessibility", "darwin", openExternal)).resolves.toBe(
      true,
    );
    expect(openExternal).toHaveBeenCalledWith(PERMISSION_SETTINGS_URLS.accessibility);
  });

  it("reste inerte hors macOS", async () => {
    const openExternal = vi.fn(() => Promise.resolve());

    await expect(openPermissionSettings("automation", "linux", openExternal)).resolves.toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });
});
