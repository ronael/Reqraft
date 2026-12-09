import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Les Réglages, une fenêtre à la fois.
 *
 * Une seconde demande ramène celle qui est ouverte, sur l'onglet où on l'a
 * laissée : la changer d'onglet perdrait ce qu'on y regardait. Fermée, elle se
 * rouvre à neuf, sur l'onglet demandé.
 */

const { FakeWindow, created } = vi.hoisted(() => {
  const windows: InstanceType<typeof Fake>[] = [];
  class Fake {
    readonly handlers = new Map<string, (() => void)[]>();
    readonly show = vi.fn();
    readonly focus = vi.fn();
    readonly loadURL = vi.fn(() => Promise.resolve());
    destroyed = false;

    constructor(readonly options: { title: string }) {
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

    /** Le bouton rouge : la destruction, puis `closed`. */
    closeByUser(): void {
      this.destroyed = true;
      for (const handler of this.handlers.get("closed") ?? []) handler();
    }
  }
  return { FakeWindow: Fake, created: windows };
});

vi.mock("electron", () => ({ BrowserWindow: FakeWindow }));

const { createSettingsOpener } = await import("@/apps/desktop/main/windows/settings.js");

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
