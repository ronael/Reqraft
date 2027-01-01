/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PreferencesTab,
  type PreferencesTabProps,
} from "@/apps/desktop/renderer/settings/PreferencesTab.js";

afterEach(() => {
  cleanup();
});

// Sans `TranslationProvider`, le traducteur rend la clé : les libellés attendus
// ici sont donc les clés elles-mêmes, comme dans les autres tests de réglages.
function renderTab(overrides: Partial<PreferencesTabProps> = {}): {
  onPatchConfig: ReturnType<typeof vi.fn>;
} {
  const onPatchConfig = vi.fn();
  const props: PreferencesTabProps = {
    chosen: {},
    onChoose: () => undefined,
    onResetShortcuts: () => undefined,
    onRetestShortcuts: () => undefined,
    captureShortcut: "",
    inputShortcut: "",
    popoverShortcut: "",
    replaceShortcut: "",
    chooseShortcut: "",
    rejectedShortcuts: [],
    conflictingShortcuts: [],
    shortcutsSuspended: false,
    hasNoShortcut: false,
    permissionDetail: "",
    canReplace: true,
    permissionMissing: false,
    onAskPermissions: () => undefined,
    uiLocale: "auto",
    onChooseLanguage: () => undefined,
    onOpenWelcomeTour: () => undefined,
    keepOpenOnBlur: true,
    timeoutMs: 30_000,
    fidelityMode: "balanced",
    outputLanguage: "auto",
    onPatchConfig,
    ...overrides,
  };
  render(<PreferencesTab {...props} />);
  return { onPatchConfig };
}

function field(label: string): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(label);
}

describe("PreferencesTab — réglages de génération", () => {
  it.each(["win32", "linux"] as const)("propose Ctrl+Alt sous %s", async (platform) => {
    window.requigami = { platform } as typeof window.requigami;
    renderTab();
    const user = userEvent.setup();

    await user.click(screen.getByRole("combobox", { name: "settings.captureShortcut" }));
    const choices = screen.getAllByRole("option").map((option) => option.textContent);
    expect(choices).toContain("shortcut.ctrl + shortcut.alt + R");
    expect(choices).not.toContain("shortcut.cmd + shortcut.ctrl + R");
  });

  it("enregistre le choix de masquer les fenêtres qui perdent le focus", async () => {
    window.requigami = { platform: "darwin" } as typeof window.requigami;
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab({ keepOpenOnBlur: true });

    await user.click(screen.getByRole("combobox", { name: "settings.keepOpenOnBlur" }));
    await user.click(screen.getByRole("option", { name: "settings.keepOpenOnBlurHide" }));

    expect(onPatchConfig).toHaveBeenCalledWith({ desktopKeepOpenOnBlur: false });
  });

  it.each([
    { permissionMissing: true, button: true },
    // Tout est accordé, et macOS ne dit pas quelle application est devant : le
    // bouton rouvrait une autorisation déjà donnée.
    { permissionMissing: false, button: false },
  ])("n'offre d'autoriser que s'il reste quelque chose à autoriser : $button", (row) => {
    window.requigami = { platform: "darwin" } as typeof window.requigami;
    renderTab({ canReplace: false, permissionMissing: row.permissionMissing });

    expect(screen.queryByRole("button", { name: "settings.allow" }) !== null).toBe(row.button);
    expect(screen.queryByText("settings.captureUnavailable") !== null).toBe(!row.button);
  });

  it.each([
    { name: "settings.replaceShortcut", modifier: "shortcut.shift" },
    { name: "settings.chooseShortcut", modifier: "shortcut.option" },
  ])("propose $name, une touche de plus que la capture", async ({ name, modifier }) => {
    window.requigami = { platform: "darwin" } as typeof window.requigami;
    const user = userEvent.setup();
    renderTab();

    await user.click(screen.getByRole("combobox", { name }));
    const choices = screen.getAllByRole("option").map((option) => option.textContent);

    expect(choices).toContain(`shortcut.cmd + shortcut.ctrl + ${modifier} + R`);
  });

  it("affiche le délai en secondes et l'enregistre en millisecondes", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab({ timeoutMs: 30_000 });

    const timeout = field("settings.timeout");
    expect(timeout.value).toBe("30");

    await user.clear(timeout);
    await user.type(timeout, "45");
    await user.tab();

    expect(onPatchConfig).toHaveBeenCalledWith({ timeoutMs: 45_000 });
  });

  it("n'enregistre qu'une fois quand le délai est validé avec Entrée", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab();
    const timeout = field("settings.timeout");

    await user.clear(timeout);
    await user.type(timeout, "45{Enter}");

    expect(onPatchConfig).toHaveBeenCalledTimes(1);
    expect(onPatchConfig).toHaveBeenCalledWith({ timeoutMs: 45_000 });
  });

  it("refuse un délai nul et le dit à côté du champ", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab();

    const timeout = field("settings.timeout");
    await user.clear(timeout);
    await user.type(timeout, "0");
    await user.tab();

    expect(onPatchConfig).not.toHaveBeenCalled();
    const error = screen.getByRole("alert");
    expect(error.textContent).toContain("settings.timeoutInvalid");
    expect(timeout.getAttribute("aria-invalid")).toBe("true");
    expect(timeout.getAttribute("aria-describedby")).toBe(error.id);
  });

  it("refuse un délai plus long que ce qu'un minuteur sait compter, et dit la limite", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab();

    const timeout = field("settings.timeout");
    await user.clear(timeout);
    await user.type(timeout, "2147484");
    await user.tab();

    expect(onPatchConfig).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("settings.timeoutTooLong");
    expect(timeout.getAttribute("aria-invalid")).toBe("true");

    await user.clear(timeout);
    await user.type(timeout, "2147483");
    await user.tab();

    expect(onPatchConfig).toHaveBeenCalledWith({ timeoutMs: 2_147_483_000 });
  });

  it("laisse vider le plafond de tokens pour revenir à l'automatique", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab({ maxOutputTokens: 2048 });

    const tokens = field("settings.maxOutputTokens");
    expect(tokens.value).toBe("2048");

    await user.clear(tokens);
    await user.tab();

    expect(onPatchConfig).toHaveBeenCalledWith({ maxOutputTokens: undefined });
  });

  it("refuse un plafond de tokens qui n'est pas un entier positif", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab();

    const tokens = field("settings.maxOutputTokens");
    await user.type(tokens, "0");
    await user.tab();

    expect(onPatchConfig).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("settings.maxOutputTokensInvalid");
  });

  it("enregistre le mode de fidélité choisi", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab();

    await user.click(screen.getByRole("combobox", { name: "settings.fidelity" }));
    await user.click(screen.getByRole("option", { name: "settings.fidelityStrict" }));

    expect(onPatchConfig).toHaveBeenCalledWith({ fidelityMode: "strict" });
  });

  it("n'enregistre la langue de sortie qu'une fois saisie", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab({ outputLanguage: "auto" });

    await user.click(screen.getByRole("combobox", { name: "settings.outputLanguage" }));
    await user.click(screen.getByRole("option", { name: "settings.outputLanguageCustom" }));
    expect(onPatchConfig).not.toHaveBeenCalled();

    const custom = field("settings.outputLanguageCustomLabel");
    await user.type(custom, "en-US");
    await user.tab();

    expect(onPatchConfig).toHaveBeenCalledWith({ outputLanguage: "en-US" });
  });

  it("revient à « auto » quand la langue personnalisée est abandonnée", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab({ outputLanguage: "en-US" });

    expect(field("settings.outputLanguageCustomLabel").value).toBe("en-US");

    await user.click(screen.getByRole("combobox", { name: "settings.outputLanguage" }));
    await user.click(screen.getByRole("option", { name: "settings.outputLanguageAuto" }));

    expect(onPatchConfig).toHaveBeenCalledWith({ outputLanguage: "auto" });
  });

  it("refuse une langue personnalisée vide", async () => {
    const user = userEvent.setup();
    const { onPatchConfig } = renderTab({ outputLanguage: "auto" });

    await user.click(screen.getByRole("combobox", { name: "settings.outputLanguage" }));
    await user.click(screen.getByRole("option", { name: "settings.outputLanguageCustom" }));
    const custom = field("settings.outputLanguageCustomLabel");
    await user.click(custom);
    await user.tab();

    expect(onPatchConfig).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("settings.outputLanguageInvalid");
  });
});
