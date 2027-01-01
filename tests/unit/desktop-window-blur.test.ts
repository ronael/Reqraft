import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Ce que fait une fenêtre qui perd le focus.
 *
 * La capsule et le popover se masquaient à la moindre perte de focus : un clic
 * ailleurs pour relire ou copier quelque chose jetait le résultat. Ils restent
 * désormais quand la préférence le demande, et ce choix est relu à chaque perte
 * de focus, pour qu'un changement dans les réglages s'applique sans relancer.
 */

const { FakeWindow, created } = vi.hoisted(() => {
  const windows: InstanceType<typeof Fake>[] = [];
  class Fake {
    readonly handlers = new Map<string, (event?: { preventDefault(): void }) => void>();
    readonly hide = vi.fn(() => {
      this.visible = false;
    });
    readonly show = vi.fn(() => {
      this.visible = true;
    });
    readonly focus = vi.fn();
    readonly isFocused = vi.fn(() => this.visible);
    readonly setPosition = vi.fn();
    readonly setBounds = vi.fn();
    readonly setOpacity = vi.fn();
    visible = false;
    readonly loadURL = vi.fn(() => Promise.resolve());
    readonly setVisibleOnAllWorkspaces = vi.fn();
    readonly webContents = { isDevToolsOpened: () => false, isCrashed: () => false };

    constructor() {
      windows.push(this);
    }

    on(event: string, handler: (event?: { preventDefault(): void }) => void): this {
      this.handlers.set(event, handler);
      return this;
    }

    isDestroyed(): boolean {
      return false;
    }

    isVisible(): boolean {
      return this.visible;
    }

    /** ⌘W, ou le système qui ferme la fenêtre. */
    closeBySystem(): void {
      this.handlers.get("close")?.({ preventDefault: () => undefined });
    }

    /** Ce qu'Electron déclenche quand une autre application prend le focus. */
    loseFocus(): void {
      this.handlers.get("blur")?.();
    }
  }
  return { FakeWindow: Fake, created: windows };
});

vi.mock("electron", () => ({
  BrowserWindow: FakeWindow,
  app: { on: vi.fn() },
  screen: {
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 852 } }),
  },
}));

const { createCapsuleWindow } = await import("@/apps/desktop/main/windows/capsule.js");
const { createPopoverWindow } = await import("@/apps/desktop/main/windows/popover.js");

const OPTIONS = { preloadPath: "preload.cjs", rendererUrl: "rq://renderer/index.html" };
const ICON = { x: 1300, y: 852, width: 24, height: 48 };

function lastWindow(): InstanceType<typeof FakeWindow> {
  const window = created.at(-1);
  if (window === undefined) throw new Error("no window created");
  return window;
}

describe.each([
  [
    "la capsule",
    (keepOpenOnBlur?: () => boolean) =>
      createCapsuleWindow(keepOpenOnBlur ? { ...OPTIONS, keepOpenOnBlur } : OPTIONS),
  ],
  [
    "le popover",
    (keepOpenOnBlur?: () => boolean) =>
      createPopoverWindow(keepOpenOnBlur ? { ...OPTIONS, keepOpenOnBlur } : OPTIONS),
  ],
])("%s qui perd le focus", (_name, create) => {
  it("reste affiché quand la préférence le demande", () => {
    create(() => true);
    lastWindow().loseFocus();
    expect(lastWindow().hide).not.toHaveBeenCalled();
  });

  it("se masque sans préférence, comme avant", () => {
    create();
    lastWindow().loseFocus();
    expect(lastWindow().hide).toHaveBeenCalledOnce();
  });

  it("relit la préférence à chaque perte de focus", () => {
    let keepOpen = true;
    create(() => keepOpen);
    const window = lastWindow();

    window.loseFocus();
    keepOpen = false;
    window.loseFocus();

    expect(window.hide).toHaveBeenCalledOnce();
  });
});

/**
 * Sous Windows, appuyer sur l'icône prend le clavier au panneau avant que
 * l'icône entende le clic : le panneau est déjà caché quand on demande à le
 * fermer.
 */
describe("l'icône, quand le panneau se masque au clic ailleurs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function openPanel() {
    const panel = createPopoverWindow(OPTIONS);
    panel.toggle(ICON);
    return { panel, window: lastWindow() };
  }

  it("ferme le panneau ouvert, sans le rouvrir du même clic", () => {
    const { panel, window } = openPanel();
    expect(window.visible).toBe(true);

    window.loseFocus();
    vi.advanceTimersByTime(20);
    panel.toggle(ICON);
    expect(window.visible).toBe(false);

    vi.advanceTimersByTime(300);
    panel.toggle(ICON);
    expect(window.visible).toBe(true);
  });

  it("rouvre le panneau qu'un clic ailleurs avait caché", () => {
    const { panel, window } = openPanel();
    window.loseFocus();
    vi.advanceTimersByTime(1000);

    panel.toggle(ICON);

    expect(window.visible).toBe(true);
  });

  it("rouvre aussitôt le panneau que le raccourci vient de fermer", () => {
    const { panel, window } = openPanel();
    panel.toggle(ICON);
    // Se cacher fait aussi perdre le clavier : ce n'est pas un clic ailleurs.
    window.loseFocus();

    panel.toggle(ICON);

    expect(window.visible).toBe(true);
  });
});

describe("les fenêtres cachées avec ⌘H", () => {
  it("sont mises de côté avant que la capsule ou le panneau s'affiche", () => {
    const beforeShow = vi.fn();
    const options = { ...OPTIONS, beforeShow };

    createCapsuleWindow(options).show({ kind: "centered" }, "input");
    expect(lastWindow().show).toHaveBeenCalledAfter(beforeShow);

    beforeShow.mockClear();
    createPopoverWindow(options).show(ICON);
    expect(lastWindow().show).toHaveBeenCalledAfter(beforeShow);
  });
});

/** Ce qui suit la fermeture : voir `createFrontReturn`. */
describe("le panneau que la personne ferme", () => {
  function openPanel() {
    const onClosed = vi.fn();
    const panel = createPopoverWindow({ ...OPTIONS, keepOpenOnBlur: () => true, onClosed });
    panel.toggle(ICON);
    return { onClosed, panel, window: lastWindow() };
  }

  it("le dit, fermé par le raccourci ou par ⌘W", () => {
    const { onClosed, panel, window } = openPanel();
    panel.toggle(ICON);
    expect(window.visible).toBe(false);
    expect(onClosed).toHaveBeenCalledOnce();

    panel.toggle(ICON);
    window.closeBySystem();
    expect(window.visible).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(2);
  });

  it("n'en dit rien quand il n'avait pas le clavier, ou quand une autre fenêtre s'ouvre", () => {
    const { onClosed, panel, window } = openPanel();
    window.isFocused.mockReturnValueOnce(false);
    panel.toggle(ICON);

    panel.toggle(ICON);
    panel.hide();
    expect(onClosed).not.toHaveBeenCalled();
  });
});
