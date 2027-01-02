import type { HandlerRegistry } from "./ipc-failures.js";
import { RQ_RENDERER_HOST, RQ_SCHEME } from "./protocol.js";

/**
 * Which pages are Requigami's own, and what every other page is refused.
 *
 * The preload hands a page the whole IPC contract: the captured text, the
 * replacement, the providers and their keys. Nothing in the renderer leads
 * outside today; these guards keep it true of a link or a frame added later.
 */
export type OwnPages = (url: string) => boolean;

/** `devServerUrl` is the Vite server the windows load from in development. */
export function ownPages(devServerUrl: string | undefined): OwnPages {
  const devServer = devServerUrl === undefined ? null : URL.parse(devServerUrl);
  return (url) => {
    const page = URL.parse(url);
    if (page === null) return false;
    if (page.protocol === `${RQ_SCHEME}:`) return page.host === RQ_RENDERER_HOST;
    return page.origin === devServer?.origin;
  };
}

interface PageEvent {
  /** Electron's calling frame: null once it has navigated or closed. */
  readonly senderFrame: { readonly url: string } | null;
}

/** `ipcMain`, answering Requigami's own pages only. */
export function answerOwnPages<Event extends PageEvent>(
  ipcMain: HandlerRegistry<Event>,
  isOwnPage: OwnPages,
): HandlerRegistry<Event> {
  return {
    handle(channel, listener) {
      ipcMain.handle(channel, (event, payload) => {
        if (event.senderFrame === null || !isOwnPage(event.senderFrame.url)) {
          throw new Error(`Requigami: ${channel} was called from a page that is not its own.`);
        }
        return listener(event, payload);
      });
    },
  };
}

/** The part of Electron's `WebContents` the navigation guard uses. */
interface GuardedContents {
  on(
    event: "will-navigate",
    listener: (event: { readonly url: string; preventDefault: () => void }) => void,
  ): unknown;
  setWindowOpenHandler(handler: () => { action: "deny" }): void;
}

/** Keeps every window on Requigami's own pages, and lets none open another. */
export function keepOnOwnPages(
  app: {
    on(
      event: "web-contents-created",
      listener: (event: unknown, contents: GuardedContents) => void,
    ): unknown;
  },
  isOwnPage: OwnPages,
): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event) => {
      if (!isOwnPage(event.url)) event.preventDefault();
    });
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}
