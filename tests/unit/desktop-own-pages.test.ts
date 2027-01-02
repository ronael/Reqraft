import { describe, expect, it, vi } from "vitest";
import { answerOwnPages, keepOnOwnPages, ownPages } from "@/apps/desktop/main/own-pages.js";
import { rqRendererUrl } from "@/apps/desktop/main/protocol.js";

const DEV_SERVER = "http://localhost:5173/";

describe("pages de Requigami", () => {
  it.each([
    ["sa propre page", undefined, rqRendererUrl("settings", { tab: "providers" }), true],
    ["un autre hôte du même schéma", undefined, "rq://ailleurs/index.html", false],
    ["un site", undefined, "https://exemple.test/", false],
    ["un fichier local", undefined, "file:///tmp/page.html", false],
    ["une adresse illisible", undefined, "", false],
    ["le serveur de dev, hors développement", undefined, DEV_SERVER, false],
    ["le serveur de dev", DEV_SERVER, `${DEV_SERVER}?surface=popover`, true],
    ["un autre port que le serveur de dev", DEV_SERVER, "http://localhost:8080/", false],
  ])("reconnaît %s", (_label, devServerUrl, url, expected) => {
    expect(ownPages(devServerUrl)(url)).toBe(expected);
  });

  it.each([
    ["une autre page", { url: "https://exemple.test/" }],
    ["un cadre déjà fermé", null],
  ])("ne répond pas à %s", async (_label, senderFrame) => {
    const channel = fakeChannel();
    const listener = vi.fn(() => "réponse");
    answerOwnPages(channel, ownPages(undefined)).handle("config:read", listener);

    await expect(channel.call({ senderFrame })).rejects.toThrow("config:read");
    expect(listener).not.toHaveBeenCalled();
  });

  it("répond à ses propres pages", async () => {
    const channel = fakeChannel();
    answerOwnPages(channel, ownPages(undefined)).handle(
      "config:read",
      (_event, payload) => payload,
    );

    await expect(channel.call({ senderFrame: { url: rqRendererUrl() } })).resolves.toBe("demande");
  });

  it("retient ses fenêtres sur ses pages et n'en laisse ouvrir aucune autre", () => {
    const contents = fakeContents();
    keepOnOwnPages(
      {
        on: (_event, listener) => {
          listener({}, contents);
        },
      },
      ownPages(undefined),
    );

    expect(contents.navigate("https://exemple.test/")).toBe("retenue");
    expect(contents.navigate(rqRendererUrl("popover"))).toBe("suivie");
    expect(contents.openWindow()).toEqual({ action: "deny" });
  });
});

interface FakeEvent {
  readonly senderFrame: { readonly url: string } | null;
}

/** `ipcMain` avec un seul canal, dont l'appel échoue comme dans Electron : par un rejet. */
function fakeChannel(): {
  handle: (channel: string, listener: (event: FakeEvent, payload: unknown) => unknown) => void;
  call: (event: FakeEvent) => Promise<unknown>;
} {
  let registered: ((event: FakeEvent, payload: unknown) => unknown) | undefined;
  return {
    handle: (_channel, listener) => {
      registered = listener;
    },
    call: async (event) => await Promise.resolve(registered?.(event, "demande")),
  };
}

type NavigationListener = (event: { url: string; preventDefault: () => void }) => void;

function fakeContents(): {
  on: (event: "will-navigate", listener: NavigationListener) => void;
  setWindowOpenHandler: (handler: () => { action: "deny" }) => void;
  navigate: (url: string) => "retenue" | "suivie";
  openWindow: () => unknown;
} {
  let willNavigate: NavigationListener | undefined;
  let openHandler: (() => { action: "deny" }) | undefined;
  return {
    on: (_event, listener) => {
      willNavigate = listener;
    },
    setWindowOpenHandler: (handler) => {
      openHandler = handler;
    },
    navigate: (url) => {
      const preventDefault = vi.fn();
      willNavigate?.({ url, preventDefault });
      return preventDefault.mock.calls.length > 0 ? "retenue" : "suivie";
    },
    openWindow: () => openHandler?.(),
  };
}
