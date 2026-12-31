import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import {
  ResultAcceptRequestSchema,
  ResultCopiedRequestSchema,
} from "@/apps/desktop/shared/ipc-contract.js";
import { writeClipboard } from "./clipboard-write.js";
import type { DesktopIpcDependencies } from "./ipc.js";
import { pasteIntoSource, type PasteHooks } from "./paste.js";
import type { RepromptService } from "./reprompt-service.js";

/** What the two gestures that take a result need. */
export interface ResultHandlerDependencies
  extends
    PasteHooks,
    Pick<DesktopIpcDependencies, "ipcMain" | "clipboard" | "captureService" | "agentDrafts"> {
  service: Pick<RepromptService, "acceptableText">;
}

/** A result accepted, to paste, to copy or to give back to an agent, or copied by hand. */
export function registerResultHandlers(dependencies: ResultHandlerDependencies): void {
  const { ipcMain, clipboard, captureService, agentDrafts, service } = dependencies;

  ipcMain.handle(IPC_CHANNELS.resultAccept, async (_event, payload) => {
    // La validation d'abord, le run ensuite : un texte hors bornes est refusé
    // quel que soit le run, et l'acceptation entière échoue plutôt que de
    // retomber sur le résultat d'origine — accepter silencieusement autre chose
    // que ce que la capsule montrait serait pire qu'une erreur.
    const { runId, mode, text } = ResultAcceptRequestSchema.parse(payload);
    // Le résultat du run, ou le texte reçu avant une interruption : la capsule
    // garde ce dernier à l'écran (§8.2), il doit donc rester acceptable.
    const stored = service.acceptableText(runId);
    if (stored === undefined) {
      return { applied: false };
    }
    // Une seule opération, un seul message : le texte repris à la main arrive
    // avec l'acceptation, jamais par un enregistrement préalable. Il n'y a donc
    // pas d'instant où le texte appliqué pourrait différer de celui affiché.
    const accepted = text ?? stored;
    if (mode === "copy") {
      const applied = await writeClipboard(clipboard, accepted);
      if (applied) captureService?.rememberCopy(accepted);
      return { applied };
    }
    // Only the capsule replaces, and it shows an agent's draft: that one goes
    // back to `rp edit`, which waits for it, rather than into the terminal.
    if (agentDrafts?.active === true) {
      agentDrafts.accept(accepted);
      return { applied: true };
    }
    // "replace" reinjects into the recorded source app — never into whatever
    // is frontmost now, which would be the capsule itself (§5.2).
    if (!captureService) {
      return { applied: false };
    }
    return await pasteIntoSource(dependencies, captureService, accepted);
  });

  ipcMain.handle(IPC_CHANNELS.resultCopied, (_event, payload) => {
    captureService?.rememberCopyByHand(ResultCopiedRequestSchema.parse(payload).text);
  });
}
