// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpdatesTab } from "@/apps/desktop/renderer/settings/UpdatesTab.js";

// Sans `TranslationProvider`, le traducteur rend la clé : ce sont elles qu'on lit.
afterEach(cleanup);

describe("onglet Mises à jour de l'édition Microsoft Store", () => {
  it("laisse le Store installer les mises à jour et propose seulement de l'ouvrir", async () => {
    const onCheck = vi.fn();
    const onOpenDownload = vi.fn();
    render(
      <UpdatesTab
        state={{ status: "store", currentVersion: "0.7.0" }}
        onCheck={onCheck}
        onOpenDownload={onOpenDownload}
        onInstall={vi.fn()}
        onCancel={vi.fn()}
        onRestart={vi.fn()}
      />,
    );

    expect(screen.getByText("settings.updates.store")).toBeTruthy();
    expect(screen.getByText("0.7.0")).toBeTruthy();
    // Ni vérification auprès de GitHub, ni dernière version publiée là-bas.
    expect(screen.queryByText("settings.updates.check")).toBeNull();
    expect(screen.queryByText("settings.updates.latest")).toBeNull();
    expect(screen.queryByText("settings.updates.startupNote")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /settings\.updates\.openStore/ }));
    expect(onOpenDownload).toHaveBeenCalledTimes(1);
    expect(onCheck).not.toHaveBeenCalled();
  });
});
