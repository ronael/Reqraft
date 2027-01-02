import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { identifyWindowsApp, WINDOWS_APP_ID } from "@/apps/desktop/main/windows-app-id.js";

function fakeApp(isPackaged: boolean) {
  return { isPackaged, setAppUserModelId: vi.fn<(id: string) => void>() };
}

describe("l'identifiant de Requigami sous Windows", () => {
  it("est celui que l'installateur donne à ses raccourcis", () => {
    const packaging = readFileSync("electron-builder.yml", "utf8");

    expect(packaging).toContain(`\nappId: ${WINDOWS_APP_ID}\n`);
  });

  it("est pris par l'application installée", () => {
    const app = fakeApp(true);

    identifyWindowsApp(app, { platform: "win32" });

    expect(app.setAppUserModelId).toHaveBeenCalledWith(WINDOWS_APP_ID);
  });

  it.each([
    ["l'édition Store, qui a déjà le sien", true, { platform: "win32", windowsStore: true }],
    ["un lancement de développement", false, { platform: "win32" }],
    ["macOS", true, { platform: "darwin" }],
  ])("n'est pas pris par %s", (_label, isPackaged, proc) => {
    const app = fakeApp(isPackaged);

    identifyWindowsApp(app, proc);

    expect(app.setAppUserModelId).not.toHaveBeenCalled();
  });
});
