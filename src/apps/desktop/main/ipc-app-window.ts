import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import {
  AppWindowAnswerRequestSchema,
  EmptyRequestSchema,
  WindowOpenAppRequestSchema,
  type AppWindowDraft,
  type AppWindowPendingResponse,
  type WindowOpenAppResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { IpcMainLike } from "./ipc.js";
import type { RunEventSender } from "./reprompt-service.js";
import type { AppWindowController } from "./windows/app-window.js";

/** Ce que les canaux de la fenêtre Requigami demandent au processus principal. */
export interface AppWindowIpcDependencies {
  /**
   * Opens the Requigami window, or brings it back. `draft` is the panel's, and
   * `from` the window that sent it: its last result goes along with it.
   */
  openAppWindow?: (
    draft: AppWindowDraft | undefined,
    from: RunEventSender,
  ) => WindowOpenAppResponse | Promise<WindowOpenAppResponse>;
  /**
   * What the Requigami window takes over as it opens, answered to that window
   * only: the preload is the same for every surface, and the panel's text must
   * not reach another one.
   */
  appWindowPending?: (sender: RunEventSender) => AppWindowPendingResponse;
  /** The window's answer to the panel's offer: what it takes over, if it accepted. */
  appWindowAnswer?: (sender: RunEventSender, accept: boolean) => AppWindowPendingResponse;
}

/**
 * La fenêtre Requigami : l'ouvrir, et lui donner ce que le panneau lui confie.
 *
 * Sans fenêtre câblée (les tests du contrat), rien n'est déplacé et rien n'est
 * en attente : le panneau garde alors son texte, ce qui est la réponse sûre.
 */
export function registerAppWindowHandlers(
  dependencies: AppWindowIpcDependencies & { ipcMain: IpcMainLike },
): void {
  const { ipcMain } = dependencies;
  ipcMain.handle(IPC_CHANNELS.windowOpenApp, (event, payload) => {
    const request = WindowOpenAppRequestSchema.parse(payload);
    return dependencies.openAppWindow?.(request?.draft, event.sender) ?? { moved: false };
  });

  ipcMain.handle(IPC_CHANNELS.appWindowPending, (event, payload) => {
    EmptyRequestSchema.parse(payload);
    return dependencies.appWindowPending?.(event.sender) ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.appWindowAnswer, (event, payload) => {
    const { accept } = AppWindowAnswerRequestSchema.parse(payload);
    return dependencies.appWindowAnswer?.(event.sender, accept) ?? null;
  });
}

/**
 * The handlers' dependencies, read from the window's controller.
 *
 * A draft comes with the window that sent it, whose run the Requigami window
 * takes over; a request without one opens the window as it is.
 */
export function appWindowIpc(
  controller: Omit<AppWindowController, "current">,
): Required<AppWindowIpcDependencies> {
  return {
    openAppWindow: async (draft, from) => {
      if (draft !== undefined) return await controller.take({ draft, from });
      controller.open();
      return { moved: false };
    },
    appWindowPending: (sender) => controller.pending(sender),
    appWindowAnswer: (sender, accept) => controller.answer(sender, accept),
  };
}
