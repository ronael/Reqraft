import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_WINDOW_DEFAULT_SIZE,
  APP_WINDOW_MIN_SIZE,
  appWindowSession,
  centerInWorkArea,
  fitAppWindowSize,
  parseSavedSize,
} from "@/apps/desktop/main/windows/app-window-geometry.js";
import type { RunEventSender } from "@/apps/desktop/main/reprompt-service.js";
import type { AppWindowDraft } from "@/apps/desktop/shared/ipc-contract.js";
import { FAKE_RESULT } from "./desktop-ipc-harness.js";

/**
 * La fenêtre Reqraft : le contenu du panneau dans une fenêtre ordinaire.
 *
 * Ce qu'on en attend : une seule fenêtre à la fois, qu'un second appel ramène
 * au lieu d'en ouvrir une autre ; le texte du panneau repris une fois, par
 * elle seule ; sa taille gardée d'une ouverture à l'autre ; et sous macOS une
 * icône dans le Dock tant qu'elle est ouverte, pas une seconde de plus.
 */

const { FakeWindow, created, fakeApp } = vi.hoisted(() => {
  const windows: InstanceType<typeof Fake>[] = [];
  let nextId = 0;
  class Fake {
    readonly handlers = new Map<string, (() => void)[]>();
    readonly webContents: { id: number };
    readonly show = vi.fn();
    readonly focus = vi.fn();
    readonly restore = vi.fn();
    readonly loadURL = vi.fn(() => Promise.resolve());
    destroyed = false;
    minimized = false;

    constructor(readonly options: { width: number; height: number; x: number; y: number }) {
      nextId += 1;
      this.webContents = { id: nextId };
      windows.push(this);
    }

    on(event: string, handler: () => void): this {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
      return this;
    }

    once(event: string, handler: () => void): this {
      return this.on(event, handler);
    }

    emit(event: string): void {
      for (const handler of this.handlers.get(event) ?? []) handler();
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    isMinimized(): boolean {
      return this.minimized;
    }

    /** Ce que la personne a laissé : 120 px de plus en largeur, 80 en hauteur. */
    getNormalBounds(): { x: number; y: number; width: number; height: number } {
      return {
        x: this.options.x,
        y: this.options.y,
        width: this.options.width + 120,
        height: this.options.height + 80,
      };
    }

    /** Le bouton rouge : `close`, puis la destruction, puis `closed`. */
    closeByUser(): void {
      this.emit("close");
      this.destroyed = true;
      this.emit("closed");
    }
  }
  const appHandlers = new Map<string, () => void>();
  const app = {
    handlers: appHandlers,
    on: vi.fn((event: string, handler: () => void) => {
      appHandlers.set(event, handler);
    }),
    getName: () => "Reqraft",
    focus: vi.fn(),
    dock: {
      show: vi.fn(() => Promise.resolve()),
      hide: vi.fn(),
      isVisible: vi.fn(() => false),
    },
  };
  return { FakeWindow: Fake, created: windows, fakeApp: app };
});

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  app: fakeApp,
  screen: {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
  },
}));

const { createAppWindowController } = await import("@/apps/desktop/main/windows/app-window.js");

const WORK_AREA = { x: 0, y: 25, width: 1440, height: 875 };
const DRAFT: AppWindowDraft = { input: "écris un mail", profileId: "email", level: "complete" };
const PANEL = { send: vi.fn(), isDestroyed: () => false } satisfies RunEventSender;
const RUN = { runId: "run-7", result: FAKE_RESULT };

function lastWindow(): InstanceType<typeof FakeWindow> {
  const window = created.at(-1);
  if (window === undefined) throw new Error("no window created");
  return window;
}

/**
 * Un dossier à soi par test : la taille gardée ne passe pas d'un test à l'autre.
 *
 * Hors du Dock, la plateforme est Linux : sous macOS, chaque fermeture laisse
 * un minuteur de retrait, qui viendrait compter dans le test suivant.
 */
const realPlatform = process.platform;
let folder = "";
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "reqraft-app-window-"));
  created.length = 0;
  vi.clearAllMocks();
  fakeApp.dock.isVisible.mockReturnValue(false);
  Object.defineProperty(process, "platform", { value: "linux" });
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: realPlatform });
  rmSync(folder, { recursive: true, force: true });
});

function controller(handOverRun = vi.fn(() => RUN)) {
  const onClosed = vi.fn();
  const beforeOpen = vi.fn();
  const windows = createAppWindowController({
    preloadPath: "preload.cjs",
    rendererUrl: "rq://renderer/index.html?surface=window",
    sizeFile: path.join(folder, "app-window.json"),
    beforeOpen,
    handOverRun,
    onClosed,
  });
  return { windows, handOverRun, onClosed, beforeOpen };
}

describe("la géométrie de la fenêtre", () => {
  it("relit une taille gardée, et rien d'autre", () => {
    expect(parseSavedSize('{"width":1000,"height":700}')).toEqual({ width: 1000, height: 700 });
    expect(parseSavedSize(undefined)).toBeNull();
    expect(parseSavedSize('{"width":1000')).toBeNull();
    expect(parseSavedSize('{"width":-4,"height":700}')).toBeNull();
    expect(parseSavedSize('{"width":10.5,"height":700}')).toBeNull();
    expect(parseSavedSize('{"width":1000,"height":700,"x":3}')).toBeNull();
  });

  it("s'ouvre à sa taille par défaut, sans dépasser l'écran ni descendre sous son minimum", () => {
    expect(fitAppWindowSize(null, WORK_AREA)).toEqual(APP_WINDOW_DEFAULT_SIZE);
    expect(fitAppWindowSize({ width: 3000, height: 2000 }, WORK_AREA)).toEqual({
      width: 1440,
      height: 875,
    });
    expect(fitAppWindowSize({ width: 100, height: 100 }, WORK_AREA)).toEqual(APP_WINDOW_MIN_SIZE);
  });

  it("se centre dans la zone de travail de l'écran", () => {
    expect(centerInWorkArea({ width: 880, height: 560 }, WORK_AREA)).toEqual({ x: 280, y: 183 });
  });

  it("ne reprend la retouche du résultat qu'avec le résultat", () => {
    expect(appWindowSession({ ...DRAFT, edited: "repris" }, null)).toEqual(DRAFT);
    expect(appWindowSession({ ...DRAFT, edited: "repris" }, RUN)).toEqual({
      ...DRAFT,
      result: { ...RUN, edited: "repris" },
    });
    expect(appWindowSession(DRAFT, RUN)).toEqual({ ...DRAFT, result: RUN });
  });
});

describe("la fenêtre Reqraft", () => {
  it("range le panneau avant de s'ouvrir, et avant de revenir devant", () => {
    const { windows, beforeOpen } = controller();

    windows.open();
    expect(beforeOpen).toHaveBeenCalledTimes(1);

    // Déjà ouverte, elle revient devant : le panneau, au-dessus de tout, la
    // couvrirait encore.
    windows.open({ draft: DRAFT, from: PANEL });
    expect(beforeOpen).toHaveBeenCalledTimes(2);
    expect(created).toHaveLength(1);
  });

  it("s'ouvre vide depuis le menu de l'icône", () => {
    const { windows, handOverRun } = controller();

    expect(windows.open()).toEqual({ moved: false });

    expect(created).toHaveLength(1);
    expect(handOverRun).not.toHaveBeenCalled();
    expect(windows.pending(lastWindow().webContents as unknown as RunEventSender)).toBeNull();
    expect(lastWindow().loadURL).toHaveBeenCalledWith("rq://renderer/index.html?surface=window");
  });

  it("reprend le texte et le run du panneau, une fois, pour elle seule", () => {
    const { windows, handOverRun } = controller();

    expect(windows.open({ draft: { ...DRAFT, edited: "repris" }, from: PANEL })).toEqual({
      moved: true,
    });
    const window = lastWindow();
    const contents = window.webContents as unknown as RunEventSender;
    expect(handOverRun).toHaveBeenCalledWith(PANEL, contents);

    // Le panneau charge le même preload : il ne reçoit rien.
    expect(windows.pending(PANEL)).toBeNull();
    expect(windows.pending(contents)).toEqual({
      ...DRAFT,
      result: { ...RUN, edited: "repris" },
    });
    expect(windows.pending(contents)).toBeNull();
  });

  it("revient devant quand elle est déjà ouverte, sans rien remplacer", () => {
    const { windows, handOverRun } = controller();
    windows.open();
    const window = lastWindow();
    window.minimized = true;

    expect(windows.open({ draft: DRAFT, from: PANEL })).toEqual({ moved: false });

    expect(created).toHaveLength(1);
    expect(handOverRun).not.toHaveBeenCalled();
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.show).toHaveBeenCalled();
    expect(window.focus).toHaveBeenCalled();
  });

  it("se montre une fois son contenu prêt, et revient au clic sur l'icône du Dock", async () => {
    const { windows } = controller();
    windows.open();
    const window = lastWindow();
    expect(window.show).not.toHaveBeenCalled();

    window.emit("ready-to-show");
    await vi.waitFor(() => {
      expect(window.show).toHaveBeenCalledOnce();
    });

    fakeApp.handlers.get("activate")?.();
    expect(window.show).toHaveBeenCalledTimes(2);
  });

  it("garde sa taille et lâche son run en se fermant, puis se rouvre à cette taille", () => {
    const { windows, onClosed } = controller();
    windows.open();
    const first = lastWindow();
    const contents = first.webContents;

    first.closeByUser();

    expect(onClosed).toHaveBeenCalledWith(contents);
    expect(windows.current()).toBeNull();
    expect(JSON.parse(readFileSync(path.join(folder, "app-window.json"), "utf8"))).toEqual({
      width: APP_WINDOW_DEFAULT_SIZE.width + 120,
      height: APP_WINDOW_DEFAULT_SIZE.height + 80,
    });

    windows.open();
    expect(created).toHaveLength(2);
    expect(lastWindow().options).toMatchObject({
      width: APP_WINDOW_DEFAULT_SIZE.width + 120,
      height: APP_WINDOW_DEFAULT_SIZE.height + 80,
    });
  });

  it("s'ouvre à sa taille par défaut quand le fichier gardé est abîmé", () => {
    writeFileSync(path.join(folder, "app-window.json"), "{ abîmé");
    const { windows } = controller();
    windows.open();
    expect(lastWindow().options).toMatchObject(APP_WINDOW_DEFAULT_SIZE);
  });

  it("oublie ce qu'elle n'a pas repris quand elle se ferme", () => {
    const { windows } = controller();
    windows.open({ draft: DRAFT, from: PANEL });
    const first = lastWindow();
    first.closeByUser();

    windows.open();
    const second = lastWindow().webContents as unknown as RunEventSender;
    expect(windows.pending(second)).toBeNull();
    expect(windows.pending(first.webContents as unknown as RunEventSender)).toBeNull();
  });
});

describe("la fenêtre Reqraft dans le Dock (macOS)", () => {
  beforeEach(() => {
    Object.defineProperty(process, "platform", { value: "darwin" });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("y paraît tant qu'elle est ouverte, et le quitte en se fermant", () => {
    const { windows } = controller();
    windows.open();
    expect(fakeApp.dock.show).toHaveBeenCalledOnce();
    expect(lastWindow().options).toMatchObject({ titleBarStyle: "hiddenInset" });

    lastWindow().closeByUser();
    expect(fakeApp.dock.hide).toHaveBeenCalledOnce();
  });

  it("redemande le retrait quand macOS a ignoré le premier, fenêtre fermée trop vite", () => {
    const { windows } = controller();
    windows.open();
    lastWindow().closeByUser();
    fakeApp.dock.isVisible.mockReturnValue(true);

    vi.advanceTimersByTime(1100);

    expect(fakeApp.dock.hide).toHaveBeenCalledTimes(2);
  });

  it("garde l'icône quand une nouvelle fenêtre s'est ouverte entre-temps", () => {
    const { windows } = controller();
    windows.open();
    lastWindow().closeByUser();
    windows.open();
    fakeApp.dock.isVisible.mockReturnValue(true);

    vi.advanceTimersByTime(1100);

    expect(fakeApp.dock.hide).toHaveBeenCalledOnce();
  });
});
