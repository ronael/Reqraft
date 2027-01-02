import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";

/**
 * Les Réglages, une fenêtre à la fois.
 *
 * Une seconde demande ramène celle qui est ouverte, sur l'onglet où on l'a
 * laissée : la changer d'onglet perdrait ce qu'on y regardait. Fermée, elle se
 * rouvre à neuf, sur l'onglet demandé.
 */

const { FakeWindow, created, display, focusApp } = vi.hoisted(() => {
  const windows: InstanceType<typeof Fake>[] = [];
  class Fake {
    readonly handlers = new Map<string, (() => void)[]>();
    readonly show = vi.fn();
    readonly focus = vi.fn();
    readonly restore = vi.fn();
    readonly loadURL = vi.fn(() => Promise.resolve());
    readonly webContents = { send: vi.fn() };
    destroyed = false;
    minimized = false;

    constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
      windows.push(this);
    }

    on(event: string, handler: () => void): this {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
      return this;
    }

    once(event: string, handler: () => void): this {
      return this.on(event, handler);
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    isMinimized(): boolean {
      return this.minimized;
    }

    /** La page est prête à être montrée. */
    ready(): void {
      for (const handler of this.handlers.get("ready-to-show") ?? []) handler();
    }

    /** Le bouton rouge : la destruction, puis `closed`. */
    closeByUser(): void {
      this.destroyed = true;
      for (const handler of this.handlers.get("closed") ?? []) handler();
    }
  }
  const screen = { workArea: { x: 0, y: 25, width: 1440, height: 875 } };
  return { FakeWindow: Fake, created: windows, display: screen, focusApp: vi.fn() };
});

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  app: { focus: focusApp },
  screen: { getPrimaryDisplay: () => display },
}));

const { createSettingsOpener } = await import("@/apps/desktop/main/windows/settings.js");
const { createOnboardingOpener } = await import("@/apps/desktop/main/windows/onboarding.js");

function lastWindow(): InstanceType<typeof FakeWindow> {
  const window = created.at(-1);
  if (window === undefined) throw new Error("no window created");
  return window;
}

/** Les adresses du renderer, l'onglet compris : ce que le test lit ensuite. */
function opener() {
  return createSettingsOpener("preload.cjs", (params) => {
    const query = new URLSearchParams({ surface: "settings", ...params });
    return { rendererUrl: `rq://renderer/index.html?${query.toString()}` };
  });
}

beforeEach(() => {
  created.length = 0;
  display.workArea = { x: 0, y: 25, width: 1440, height: 875 };
  focusApp.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("les Réglages", () => {
  it("s'ouvrent sur l'onglet demandé", () => {
    const settings = opener();

    settings.open("providers");

    expect(created).toHaveLength(1);
    expect(lastWindow().loadURL).toHaveBeenCalledWith(
      "rq://renderer/index.html?surface=settings&tab=providers",
    );
    expect(settings.current()).toBe(lastWindow());
  });

  it("reviennent devant tels quels quand ils sont déjà ouverts", () => {
    const settings = opener();
    settings.open();
    const window = lastWindow();

    settings.open("diagnostic");

    expect(created).toHaveLength(1);
    expect(window.loadURL).toHaveBeenCalledTimes(1);
    expect(window.show).toHaveBeenCalled();
    expect(window.focus).toHaveBeenCalled();
    expect(window.webContents.send).not.toHaveBeenCalled();
  });

  // « Mettre à jour » dans le menu de l'icône ne veut rien dire sur une autre page.
  it("changent d'onglet quand la demande ne tient que sur celui-là", () => {
    const settings = opener();
    settings.openAt("updates");
    const window = lastWindow();
    expect(window.loadURL).toHaveBeenCalledWith(
      "rq://renderer/index.html?surface=settings&tab=updates",
    );
    expect(window.webContents.send).not.toHaveBeenCalled();

    settings.openAt("updates");

    expect(created).toHaveLength(1);
    expect(window.webContents.send.mock.calls).toEqual([
      [IPC_CHANNELS.settingsTabAsked, "updates"],
    ]);
    expect(window.show).toHaveBeenCalled();
  });

  it("se rouvrent à neuf une fois fermés", () => {
    const settings = opener();
    settings.open();
    lastWindow().closeByUser();

    expect(settings.current()).toBeNull();

    settings.open("diagnostic");
    expect(created).toHaveLength(2);
    expect(lastWindow().loadURL).toHaveBeenCalledWith(
      "rq://renderer/index.html?surface=settings&tab=diagnostic",
    );
  });
});

describe.each([
  { name: "les Réglages", size: { width: 900, height: 680 }, create: opener },
  {
    name: "la première configuration",
    size: { width: 680, height: 600 },
    create: () =>
      createOnboardingOpener("preload.cjs", () => ({
        rendererUrl: "rq://renderer/index.html?surface=onboarding",
      })),
  },
])("la fenêtre de $name", ({ size, create }) => {
  it("tient dans l'écran d'un portable très agrandi, sa taille minimale comprise", () => {
    create().open();
    expect(lastWindow().options).toMatchObject(size);

    // 1366 × 768 à 150 %, barre des tâches déduite.
    display.workArea = { x: 0, y: 0, width: 911, height: 464 };
    create().open();
    expect(lastWindow().options).toMatchObject({ height: 464, minHeight: 464 });
  });

  // Un clic dans le menu de l'icône ne rend pas Requigami actif : la fenêtre
  // s'ouvrait derrière celle où l'on travaille.
  it("prend le clavier à l'application active sur macOS, ouverte ou redemandée", () => {
    vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
    const windows = create();
    windows.open();
    lastWindow().ready();
    expect(focusApp.mock.calls).toEqual([[{ steal: true }]]);

    windows.open();

    expect(focusApp.mock.calls).toEqual([[{ steal: true }], [{ steal: true }]]);
  });

  it("sort du Dock ou de la barre des tâches quand on la redemande", () => {
    const windows = create();
    windows.open();
    const window = lastWindow();
    window.minimized = true;

    windows.open();

    expect(created).toHaveLength(1);
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.show).toHaveBeenCalledAfter(window.restore);
  });
});
