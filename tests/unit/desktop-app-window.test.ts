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
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { AppWindowDraft } from "@/apps/desktop/shared/ipc-contract.js";
import { FAKE_RESULT } from "./desktop-ipc-harness.js";

/**
 * La fenêtre Requigami : le contenu du panneau dans une fenêtre ordinaire.
 *
 * Ce qu'on en attend : une seule fenêtre à la fois, qu'un second appel ramène
 * au lieu d'en ouvrir une autre ; le texte du panneau repris une fois, par
 * elle seule ; ce qu'elle contient et sa taille gardés quand on la ferme ; et
 * sous macOS une icône dans le Dock tant qu'elle est ouverte, pas une seconde
 * de plus.
 */

const { FakeWindow, created, fakeApp, fakeScreen } = vi.hoisted(() => {
  const windows: InstanceType<typeof Fake>[] = [];
  let nextId = 0;
  type Handler = (event: { preventDefault: () => void }) => void;
  interface Rectangle {
    x: number;
    y: number;
    width: number;
    height: number;
  }
  class Fake {
    readonly handlers = new Map<string, Handler[]>();
    readonly webContents: { id: number; send: ReturnType<typeof vi.fn> };
    readonly show = vi.fn();
    readonly hide = vi.fn();
    readonly focus = vi.fn();
    readonly restore = vi.fn();
    /** Comme une vraie fenêtre, elle refuse une taille sous son minimum. */
    readonly setBounds = vi.fn((bounds: Rectangle) => {
      this.bounds = {
        ...bounds,
        width: Math.max(bounds.width, this.minimum.width),
        height: Math.max(bounds.height, this.minimum.height),
      };
    });
    readonly setMinimumSize = vi.fn((width: number, height: number) => {
      this.minimum = { width, height };
    });
    readonly unmaximize = vi.fn();
    readonly setFullScreen = vi.fn();
    readonly loadURL = vi.fn(() => Promise.resolve());
    destroyed = false;
    minimized = false;
    maximized = false;
    fullScreen = false;
    bounds: Rectangle;
    minimum: { width: number; height: number };

    constructor(readonly options: Rectangle & { minWidth?: number; minHeight?: number }) {
      nextId += 1;
      this.bounds = options;
      this.minimum = { width: options.minWidth ?? 0, height: options.minHeight ?? 0 };
      this.webContents = { id: nextId, send: vi.fn() };
      windows.push(this);
    }

    on(event: string, handler: Handler): this {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
      return this;
    }

    once(event: string, handler: Handler): this {
      return this.on(event, handler);
    }

    removeListener(event: string, handler: Handler): this {
      const others = (this.handlers.get(event) ?? []).filter((known) => known !== handler);
      this.handlers.set(event, others);
      return this;
    }

    /** Vrai quand un des abonnés a refusé la suite. */
    emit(event: string): boolean {
      let prevented = false;
      const preventDefault = (): void => {
        prevented = true;
      };
      for (const handler of this.handlers.get(event) ?? []) handler({ preventDefault });
      return prevented;
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    isMinimized(): boolean {
      return this.minimized;
    }

    isMaximized(): boolean {
      return this.maximized;
    }

    isFullScreen(): boolean {
      return this.fullScreen;
    }

    getNormalBounds(): Rectangle {
      return this.bounds;
    }

    /** La personne tire le coin de la fenêtre. */
    resizeByUser(size: { width: number; height: number }): void {
      this.bounds = { ...this.bounds, ...size };
    }

    /** Le bouton rouge : `close`, puis, si personne ne s'y oppose, `closed`. */
    closeByUser(): void {
      if (this.emit("close")) return;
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
    getName: () => "Requigami",
    focus: vi.fn(),
    dock: {
      show: vi.fn(() => Promise.resolve()),
      hide: vi.fn(),
      isVisible: vi.fn(() => false),
    },
  };
  const screen = { workArea: { x: 0, y: 25, width: 1440, height: 875 } };
  return { FakeWindow: Fake, created: windows, fakeApp: app, fakeScreen: screen };
});

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  app: fakeApp,
  screen: {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => fakeScreen,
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
  folder = mkdtempSync(path.join(tmpdir(), "requigami-app-window-"));
  created.length = 0;
  vi.clearAllMocks();
  fakeApp.dock.isVisible.mockReturnValue(false);
  fakeScreen.workArea = WORK_AREA;
  Object.defineProperty(process, "platform", { value: "linux" });
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: realPlatform });
  rmSync(folder, { recursive: true, force: true });
});

function controller(others: InstanceType<typeof FakeWindow>[] = []) {
  const handOverRun = vi.fn(() => RUN);
  const onPutAway = vi.fn();
  const onClosed = vi.fn();
  const beforeOpen = vi.fn();
  const windows = createAppWindowController({
    preloadPath: "preload.cjs",
    rendererUrl: "rq://renderer/index.html?surface=window",
    sizeFile: sizeFile(),
    otherWindows: () =>
      others.filter((window) => !window.destroyed) as unknown as Electron.BrowserWindow[],
    beforeOpen,
    handOverRun,
    onPutAway,
    onClosed,
  });
  return { windows, handOverRun, onPutAway, onClosed, beforeOpen };
}

function sizeFile(): string {
  return path.join(folder, "app-window.json");
}

function keptSize(): unknown {
  return JSON.parse(readFileSync(sizeFile(), "utf8"));
}

/** ⌘Q, l'extinction de l'ordinateur ou une relance : `before-quit` d'abord. */
function quitApplication(): void {
  fakeApp.handlers.get("before-quit")?.();
  lastWindow().closeByUser();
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
    expect(fitAppWindowSize(null, WORK_AREA)).toMatchObject(APP_WINDOW_DEFAULT_SIZE);
    expect(fitAppWindowSize({ width: 3000, height: 2000 }, WORK_AREA)).toMatchObject({
      width: 1440,
      height: 875,
    });
    expect(fitAppWindowSize({ width: 100, height: 100 }, WORK_AREA)).toMatchObject(
      APP_WINDOW_MIN_SIZE,
    );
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

  it("reprend de même le texte d'un run interrompu", () => {
    const interrupted = { runId: "run-8", partial: "Écris un mail" };
    expect(appWindowSession({ ...DRAFT, edited: "Écris un mail court" }, interrupted)).toEqual({
      ...DRAFT,
      result: { ...interrupted, edited: "Écris un mail court" },
    });
  });
});

describe("la fenêtre Requigami", () => {
  it("range le panneau avant de s'ouvrir, et avant de revenir devant", () => {
    const { windows, beforeOpen } = controller();

    windows.open();
    expect(beforeOpen).toHaveBeenCalledTimes(1);

    // Déjà ouverte, elle revient devant : le panneau, au-dessus de tout, la
    // couvrirait encore.
    windows.open();
    expect(beforeOpen).toHaveBeenCalledTimes(2);
    expect(created).toHaveLength(1);
  });

  it("s'ouvre vide depuis le menu de l'icône", () => {
    const { windows, handOverRun } = controller();

    windows.open();

    expect(created).toHaveLength(1);
    expect(handOverRun).not.toHaveBeenCalled();
    expect(windows.pending(lastWindow().webContents as unknown as RunEventSender)).toBeNull();
    expect(lastWindow().loadURL).toHaveBeenCalledWith("rq://renderer/index.html?surface=window");
  });

  it("reprend le texte et le run du panneau, une fois, pour elle seule", async () => {
    const { windows, handOverRun } = controller();

    const response = windows.take({ draft: { ...DRAFT, edited: "repris" }, from: PANEL });
    const window = lastWindow();
    const contents = window.webContents as unknown as RunEventSender;
    // Sa page n'a encore rien lu : le panneau garde tout, au cas où elle ne
    // se chargerait jamais.
    expect(handOverRun).not.toHaveBeenCalled();

    // Le panneau charge le même preload : il ne reçoit rien.
    expect(windows.pending(PANEL)).toBeNull();
    expect(windows.pending(contents)).toEqual({
      ...DRAFT,
      result: { ...RUN, edited: "repris" },
    });
    await expect(response).resolves.toEqual({ moved: true });
    expect(handOverRun).toHaveBeenCalledWith(PANEL, contents);
    expect(windows.pending(contents)).toBeNull();
  });

  it("revient devant quand elle est déjà ouverte", () => {
    const { windows } = controller();
    windows.open();
    const window = lastWindow();
    window.minimized = true;

    windows.open();

    expect(created).toHaveLength(1);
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

  it("se range en se fermant, et se rouvre avec ce qu'elle contenait", async () => {
    const { windows, onPutAway, onClosed } = controller();
    windows.open();
    const window = lastWindow();

    window.closeByUser();

    // Fermée pour la personne et pour tout ce qui demande « y a-t-il une
    // fenêtre ? », vivante pour son renderer, qui garde le texte et le résultat.
    expect(window.hide).toHaveBeenCalledOnce();
    expect(window.isDestroyed()).toBe(false);
    expect(windows.current()).toBeNull();
    expect(onPutAway).toHaveBeenCalledWith(window.webContents);
    expect(onClosed).not.toHaveBeenCalled();

    windows.open();
    await vi.waitFor(() => {
      expect(window.show).toHaveBeenCalledOnce();
    });
    expect(created).toHaveLength(1);
    expect(windows.current()).toBe(window);
  });

  it("garde sa taille en se fermant, et se rouvre à cette taille, au centre de l'écran", () => {
    const { windows } = controller();
    windows.open();
    const window = lastWindow();
    const kept = { width: 1000, height: 640 };
    window.resizeByUser(kept);
    window.maximized = true;
    window.closeByUser();

    expect(keptSize()).toEqual(kept);

    windows.open();
    expect(window.unmaximize).toHaveBeenCalledOnce();
    expect(window.setBounds).toHaveBeenCalledWith({
      ...kept,
      ...centerInWorkArea(kept, WORK_AREA),
    });
  });

  it("ne garde pas la taille que l'écran d'un portable lui a imposée", () => {
    const chosen = { width: 1400, height: 1000 };
    writeFileSync(sizeFile(), JSON.stringify(chosen));
    const { windows } = controller();

    // Réduite d'office à l'ouverture, puis à la réouverture : personne n'y a touché.
    fakeScreen.workArea = { x: 0, y: 25, width: 1280, height: 775 };
    windows.open();
    const window = lastWindow();
    expect(window.options).toMatchObject({ width: 1280, height: 775 });
    window.closeByUser();
    windows.open();
    window.closeByUser();
    expect(keptSize()).toEqual(chosen);

    fakeScreen.workArea = { x: 0, y: 25, width: 2560, height: 1415 };
    windows.open();
    expect(window.bounds).toMatchObject(chosen);

    window.resizeByUser({ width: 1200, height: 900 });
    quitApplication();
    expect(keptSize()).toEqual({ width: 1200, height: 900 });
  });

  it("cède de sa taille minimale sur un écran plus petit qu'elle", () => {
    fakeScreen.workArea = { x: 0, y: 0, width: 683, height: 336 };
    const { windows } = controller();

    windows.open();

    expect(lastWindow().options).toMatchObject({ height: 336, minHeight: 336, minWidth: 440 });
  });

  it("se rouvre dans un écran plus petit que celui où elle est née", () => {
    const { windows } = controller();
    windows.open();
    const window = lastWindow();
    window.closeByUser();

    // L'écran externe débranché, ou l'échelle changée.
    fakeScreen.workArea = { x: 0, y: 0, width: 683, height: 336 };
    windows.open();

    expect(window.bounds).toEqual({ x: 0, y: 0, width: 683, height: 336 });
  });

  it("se ferme pour de bon quand l'application quitte, et lâche son run", () => {
    const { windows, onPutAway, onClosed } = controller();
    windows.open();
    const window = lastWindow();

    quitApplication();

    expect(window.isDestroyed()).toBe(true);
    expect(window.hide).not.toHaveBeenCalled();
    expect(onPutAway).not.toHaveBeenCalled();
    expect(onClosed).toHaveBeenCalledWith(window.webContents);
    expect(windows.current()).toBeNull();
  });

  it("rangée, n'empêche pas l'application de quitter", () => {
    const { windows, onClosed } = controller();
    windows.open();
    const window = lastWindow();
    window.closeByUser();

    quitApplication();

    expect(window.isDestroyed()).toBe(true);
    expect(onClosed).toHaveBeenCalledWith(window.webContents);
  });

  it("reste rangée quand son contenu finit de charger après sa fermeture", async () => {
    const { windows } = controller();
    windows.open();
    const window = lastWindow();
    window.closeByUser();

    window.emit("ready-to-show");
    await Promise.resolve();
    fakeApp.handlers.get("activate")?.();

    expect(window.show).not.toHaveBeenCalled();
  });

  it("quitte le plein écran avant de se ranger, sans laisser d'écran noir", () => {
    const { windows } = controller();
    windows.open();
    const window = lastWindow();
    window.fullScreen = true;

    window.closeByUser();
    expect(window.setFullScreen).toHaveBeenCalledWith(false);
    expect(window.hide).not.toHaveBeenCalled();
    expect(windows.current()).toBeNull();

    window.emit("leave-full-screen");
    expect(window.hide).toHaveBeenCalledOnce();
  });

  it("s'ouvre à sa taille par défaut quand le fichier gardé est abîmé", () => {
    writeFileSync(sizeFile(), "{ abîmé");
    const { windows } = controller();
    windows.open();
    expect(lastWindow().options).toMatchObject(APP_WINDOW_DEFAULT_SIZE);
  });

  it("reprend encore le texte du panneau quand on la ferme avant qu'elle l'ait lu", async () => {
    const { windows } = controller();
    const response = windows.take({ draft: DRAFT, from: PANEL });
    const window = lastWindow();
    window.closeByUser();

    expect(windows.pending(window.webContents as unknown as RunEventSender)).toEqual({
      ...DRAFT,
      result: RUN,
    });
    await expect(response).resolves.toEqual({ moved: true });
  });

  it("laisse le texte au panneau quand elle disparaît avant de l'avoir lu", async () => {
    const { windows, handOverRun } = controller();
    const response = windows.take({ draft: DRAFT, from: PANEL });

    quitApplication();

    await expect(response).resolves.toEqual({ moved: false });
    expect(handOverRun).not.toHaveBeenCalled();
  });
});

describe("le texte du panneau, pour une fenêtre qui existe déjà", () => {
  /** Une fenêtre ouverte, dont la page est montée : elle seule sait si elle est vide. */
  function mountedWindow() {
    const harness = controller();
    harness.windows.open();
    const window = lastWindow();
    const contents = window.webContents as unknown as RunEventSender;
    harness.windows.pending(contents);
    harness.beforeOpen.mockClear();
    return { ...harness, window, contents };
  }

  it("lui est proposé, et ne la rejoint qu'une fois accepté", async () => {
    const { windows, window, contents, handOverRun, beforeOpen } = mountedWindow();

    const response = windows.take({ draft: DRAFT, from: PANEL });

    // Rien ne bouge avant sa réponse : ni le run, ni le panneau, encore ouvert.
    expect(window.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.appWindowOffered);
    expect(handOverRun).not.toHaveBeenCalled();
    expect(beforeOpen).not.toHaveBeenCalled();

    expect(windows.answer(contents, true)).toEqual({ ...DRAFT, result: RUN });
    await expect(response).resolves.toEqual({ moved: true });
    expect(handOverRun).toHaveBeenCalledWith(PANEL, contents);
    expect(beforeOpen).toHaveBeenCalledOnce();
    expect(window.show).toHaveBeenCalledOnce();
    expect(created).toHaveLength(1);
  });

  it("reste dans le panneau quand elle contient déjà quelque chose", async () => {
    const { windows, window, contents, handOverRun, beforeOpen } = mountedWindow();

    const response = windows.take({ draft: DRAFT, from: PANEL });

    expect(windows.answer(contents, false)).toBeNull();
    await expect(response).resolves.toEqual({ moved: false });
    expect(handOverRun).not.toHaveBeenCalled();
    // Le panneau reste ouvert : c'est lui qui dit pourquoi.
    expect(beforeOpen).not.toHaveBeenCalled();
    expect(window.show).not.toHaveBeenCalled();
  });

  it("rouvre une fenêtre rangée et vide, et laisse rangée celle qui garde un texte", async () => {
    const { windows, window, contents } = mountedWindow();
    window.closeByUser();

    const refused = windows.take({ draft: DRAFT, from: PANEL });
    windows.answer(contents, false);
    await expect(refused).resolves.toEqual({ moved: false });
    expect(windows.current()).toBeNull();

    const accepted = windows.take({ draft: DRAFT, from: PANEL });
    windows.answer(contents, true);
    await expect(accepted).resolves.toEqual({ moved: true });
    expect(windows.current()).toBe(window);
  });

  it("attend dans le processus principal une fenêtre vide qui n'est pas encore montée", async () => {
    const { windows } = controller();
    windows.open();
    const window = lastWindow();
    const contents = window.webContents as unknown as RunEventSender;

    const response = windows.take({ draft: DRAFT, from: PANEL });

    // Un message poussé se perdrait : sa page n'écoute pas encore.
    expect(window.webContents.send).not.toHaveBeenCalled();
    expect(windows.pending(contents)).toEqual({ ...DRAFT, result: RUN });
    await expect(response).resolves.toEqual({ moved: true });
  });

  it("n'écoute que la réponse de la fenêtre, et un second clic attend la même", async () => {
    const { windows, window, contents } = mountedWindow();
    const first = windows.take({ draft: DRAFT, from: PANEL });
    const second = windows.take({ draft: DRAFT, from: PANEL });
    expect(window.webContents.send).toHaveBeenCalledOnce();

    expect(windows.answer(PANEL, true)).toBeNull();
    expect(windows.answer(contents, true)).toEqual({ ...DRAFT, result: RUN });

    await expect(first).resolves.toEqual({ moved: true });
    await expect(second).resolves.toEqual({ moved: true });
    // La proposition est close : une seconde réponse ne donne plus rien.
    expect(windows.answer(contents, true)).toBeNull();
  });

  it("reste dans le panneau quand l'application quitte avant la réponse", async () => {
    const { windows } = mountedWindow();
    const response = windows.take({ draft: DRAFT, from: PANEL });

    quitApplication();

    await expect(response).resolves.toEqual({ moved: false });
  });
});

describe("la fenêtre Requigami dans le Dock (macOS)", () => {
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

    // Une fois, pas davantage : une icône qui resterait ne se redemande pas sans fin.
    vi.advanceTimersByTime(10_000);
    expect(fakeApp.dock.hide).toHaveBeenCalledTimes(2);
  });

  it("redemande le retrait à la fermeture des Réglages ouverts entre-temps", () => {
    const others: InstanceType<typeof FakeWindow>[] = [];
    const { windows } = controller(others);
    windows.open();
    lastWindow().closeByUser();
    fakeApp.dock.isVisible.mockReturnValue(true);
    const settings = new FakeWindow({ x: 0, y: 25, width: 900, height: 640 });
    others.push(settings);

    vi.advanceTimersByTime(1100);
    expect(fakeApp.dock.hide).toHaveBeenCalledOnce();

    settings.closeByUser();
    expect(fakeApp.dock.hide).toHaveBeenCalledTimes(2);
  });

  it("y reste tant que les Réglages sont ouverts, et le quitte avec eux", () => {
    // Quitter le Dock fait passer une autre application devant : des Réglages
    // encore ouverts finiraient derrière elle.
    const settings = new FakeWindow({ x: 0, y: 25, width: 900, height: 640 });
    const { windows } = controller([settings]);
    windows.open();
    lastWindow().closeByUser();
    vi.advanceTimersByTime(1100);
    expect(fakeApp.dock.hide).not.toHaveBeenCalled();

    settings.closeByUser();
    expect(fakeApp.dock.hide).toHaveBeenCalledOnce();
  });

  it("y reste quand elle s'est rouverte avant que les Réglages se ferment", () => {
    const settings = new FakeWindow({ x: 0, y: 25, width: 900, height: 640 });
    const { windows } = controller([settings]);
    windows.open();
    lastWindow().closeByUser();
    windows.open();

    settings.closeByUser();

    expect(fakeApp.dock.hide).not.toHaveBeenCalled();
  });

  it("garde l'icône quand elle s'est rouverte entre-temps", () => {
    const { windows } = controller();
    windows.open();
    lastWindow().closeByUser();
    windows.open();
    expect(fakeApp.dock.show).toHaveBeenCalledTimes(2);
    fakeApp.dock.isVisible.mockReturnValue(true);

    vi.advanceTimersByTime(1100);

    expect(fakeApp.dock.hide).toHaveBeenCalledOnce();
  });
});
