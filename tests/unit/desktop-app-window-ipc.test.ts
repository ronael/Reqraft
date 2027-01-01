import { describe, expect, it, vi } from "vitest";
import type { ExecuteRepromptInput, ExecuteRepromptResult } from "@/application/reprompt.js";
import { appWindowIpc } from "@/apps/desktop/main/ipc-app-window.js";
import { registerIpcHandlers } from "@/apps/desktop/main/ipc.js";
import { RepromptService } from "@/apps/desktop/main/reprompt-service.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import {
  createFakeSender,
  FAKE_RESULT,
  MOCK_CONFIG,
  setup,
  streamingExecute,
} from "./desktop-ipc-harness.js";

/**
 * Du panneau à la fenêtre Requigami.
 *
 * « Ouvrir dans une fenêtre » emporte le texte, le profil, le niveau et le
 * dernier résultat. Le résultat doit rester copiable dans la fenêtre : son run
 * change de propriétaire dans le processus principal, et la fenêtre le lâche en
 * se fermant.
 */

const DRAFT = { input: "écris un mail", profileId: "email", level: "complete" } as const;

describe("window:open-app", () => {
  it("passe le brouillon validé et la fenêtre qui l'envoie", async () => {
    const harness = setup({});
    const openAppWindow = vi.fn(() => ({ moved: true }));
    registerIpcHandlers({ ipcMain: harness.ipcMain, clipboard: harness.clipboard, openAppWindow });

    const response = await harness.ipcMain.invoke(
      IPC_CHANNELS.windowOpenApp,
      { draft: { ...DRAFT, edited: "repris" } },
      harness.sender,
    );

    expect(response).toEqual({ moved: true });
    expect(openAppWindow).toHaveBeenCalledWith({ ...DRAFT, edited: "repris" }, harness.sender);
  });

  it("passe un brouillon pour lequel aucun profil n'a été choisi", async () => {
    const harness = setup({});
    const openAppWindow = vi.fn(() => ({ moved: true }));
    registerIpcHandlers({ ipcMain: harness.ipcMain, clipboard: harness.clipboard, openAppWindow });
    const draft = { input: DRAFT.input, level: DRAFT.level };

    await harness.ipcMain.invoke(IPC_CHANNELS.windowOpenApp, { draft }, harness.sender);

    expect(openAppWindow).toHaveBeenCalledWith(draft, harness.sender);
  });

  it("ouvre une fenêtre vide quand rien n'est envoyé", async () => {
    const harness = setup({});
    const openAppWindow = vi.fn(() => ({ moved: false }));
    registerIpcHandlers({ ipcMain: harness.ipcMain, clipboard: harness.clipboard, openAppWindow });

    await harness.ipcMain.invoke(IPC_CHANNELS.windowOpenApp, undefined, harness.sender);

    expect(openAppWindow).toHaveBeenCalledWith(undefined, harness.sender);
  });

  it("sans fenêtre câblée, ne déplace rien : le panneau garde son texte", async () => {
    const harness = setup({});
    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.windowOpenApp, { draft: DRAFT }, harness.sender),
    ).resolves.toEqual({ moved: false });
  });

  it.each([
    ["un niveau inconnu", { draft: { ...DRAFT, level: "maximal" } }],
    ["un profil vide", { draft: { ...DRAFT, profileId: "" } }],
    ["un champ en trop", { draft: { ...DRAFT, provider: "openai" } }],
    ["un brouillon sans texte", { draft: { profileId: "email", level: "complete" } }],
  ])("refuse %s", async (_name, payload) => {
    const harness = setup({});
    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.windowOpenApp, payload, harness.sender),
    ).rejects.toThrow();
  });
});

describe("app-window:pending", () => {
  it("répond à la fenêtre qui demande, par le processus principal", async () => {
    const harness = setup({});
    const session = { ...DRAFT };
    const appWindowPending = vi.fn(() => session);
    registerIpcHandlers({
      ipcMain: harness.ipcMain,
      clipboard: harness.clipboard,
      appWindowPending,
    });

    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.appWindowPending, undefined, harness.sender),
    ).resolves.toEqual(session);
    expect(appWindowPending).toHaveBeenCalledWith(harness.sender);
  });

  it("n'a rien en attente sans fenêtre câblée, et refuse une charge", async () => {
    const harness = setup({});
    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.appWindowPending, undefined, harness.sender),
    ).resolves.toBeNull();
    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.appWindowPending, { input: "x" }, harness.sender),
    ).rejects.toThrow();
  });
});

function service(
  execute: (input: ExecuteRepromptInput) => Promise<ExecuteRepromptResult> = streamingExecute(),
) {
  let runs = 0;
  return new RepromptService({
    executeReprompt: execute,
    loadConfig: () => Promise.resolve(MOCK_CONFIG),
    env: {},
    createRunId: () => {
      runs += 1;
      return `run-${String(runs)}`;
    },
  });
}

async function finishedRun(
  runs: RepromptService,
  window: ReturnType<typeof createFakeSender>,
): Promise<string> {
  const { runId } = await runs.start({ input: "demande brute" }, window.sender);
  await vi.waitFor(() => {
    expect(runs.storedResult(runId)).toBeDefined();
  });
  return runId;
}

describe("le run du panneau, confié à la fenêtre", () => {
  it("reste copiable dans la fenêtre, même quand le panneau repart", async () => {
    const runs = service();
    const panel = createFakeSender();
    const window = createFakeSender();
    const runId = await finishedRun(runs, panel);

    expect(runs.handOver(panel.sender, window.sender)).toEqual({ runId, result: FAKE_RESULT });

    // Le panneau lance autre chose : le run confié n'est plus le sien.
    await runs.start({ input: "autre chose" }, panel.sender);
    expect(runs.acceptableText(runId)).toBe(FAKE_RESULT.rewritten);
  });

  it("s'efface quand la fenêtre lance son propre run", async () => {
    const runs = service();
    const panel = createFakeSender();
    const window = createFakeSender();
    const runId = await finishedRun(runs, panel);
    runs.handOver(panel.sender, window.sender);

    await runs.start({ input: "depuis la fenêtre" }, window.sender);

    expect(runs.storedResult(runId)).toBeUndefined();
  });

  it("confie aussi le texte d'un run interrompu, que le panneau montre encore", async () => {
    const execute = vi.fn(
      (input: ExecuteRepromptInput) =>
        new Promise<ExecuteRepromptResult>((_resolve, reject) => {
          input.onDelta?.('{"rewritten":"Écris un mail');
          input.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );
    const runs = service(execute);
    const panel = createFakeSender();
    const window = createFakeSender();
    const { runId } = await runs.start({ input: "long" }, panel.sender);
    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledOnce();
    });
    runs.cancel(runId);
    await vi.waitFor(() => {
      expect(runs.acceptableText(runId)).toBe("Écris un mail");
    });

    expect(runs.handOver(panel.sender, window.sender)).toEqual({ runId, partial: "Écris un mail" });

    // Il appartient à la fenêtre : le panneau qui se tait ne l'efface plus.
    runs.release(panel.sender);
    expect(runs.acceptableText(runId)).toBe("Écris un mail");
  });

  it("ne confie rien sans résultat terminé", async () => {
    const runs = service(() => new Promise<ExecuteRepromptResult>(() => undefined));
    const panel = createFakeSender();
    const window = createFakeSender();

    expect(runs.handOver(panel.sender, window.sender)).toBeNull();
    await runs.start({ input: "en cours" }, panel.sender);
    expect(runs.handOver(panel.sender, window.sender)).toBeNull();
  });
});

describe("la fenêtre rangée", () => {
  it("arrête son run en cours : personne ne paie pour une fenêtre fermée", async () => {
    const execute = vi.fn(
      (input: ExecuteRepromptInput) =>
        new Promise<ExecuteRepromptResult>((_resolve, reject) => {
          input.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );
    const runs = service(execute);
    const window = createFakeSender();
    await runs.start({ input: "long" }, window.sender);
    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledOnce();
    });

    runs.stop(window.sender);

    await vi.waitFor(() => {
      expect(window.sent.map(({ channel }) => channel)).toContain(IPC_CHANNELS.runCancelled);
    });
  });

  it("garde le résultat qu'elle montrera encore en se rouvrant", async () => {
    const runs = service();
    const window = createFakeSender();
    const runId = await finishedRun(runs, window);

    runs.stop(window.sender);

    expect(runs.acceptableText(runId)).toBe(FAKE_RESULT.rewritten);
  });
});

describe("la fenêtre fermée avec l'application", () => {
  it("arrête son run en cours", async () => {
    const execute = vi.fn(
      (input: ExecuteRepromptInput) =>
        new Promise<ExecuteRepromptResult>((_resolve, reject) => {
          input.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );
    const runs = service(execute);
    const window = createFakeSender();
    await runs.start({ input: "long" }, window.sender);
    await vi.waitFor(() => {
      expect(execute).toHaveBeenCalledOnce();
    });

    runs.release(window.sender);

    await vi.waitFor(() => {
      expect(window.sent.map(({ channel }) => channel)).toContain(IPC_CHANNELS.runCancelled);
    });
  });

  it("lâche le résultat qu'elle gardait", async () => {
    const runs = service();
    const window = createFakeSender();
    const runId = await finishedRun(runs, window);

    runs.release(window.sender);

    expect(runs.storedResult(runId)).toBeUndefined();
    expect(runs.acceptableText(runId)).toBeUndefined();
  });

  it("ne touche pas aux autres fenêtres", async () => {
    const runs = service();
    const window = createFakeSender();
    const capsule = createFakeSender();
    const runId = await finishedRun(runs, capsule);

    runs.release(window.sender);

    expect(runs.storedResult(runId)).toEqual(FAKE_RESULT);
  });
});

describe("app-window:answer", () => {
  it("passe la réponse de la fenêtre, et lui rend ce qu'elle reprend", async () => {
    const harness = setup({});
    const session = { ...DRAFT };
    const appWindowAnswer = vi.fn(() => session);
    registerIpcHandlers({
      ipcMain: harness.ipcMain,
      clipboard: harness.clipboard,
      appWindowAnswer,
    });

    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.appWindowAnswer, { accept: true }, harness.sender),
    ).resolves.toEqual(session);
    expect(appWindowAnswer).toHaveBeenCalledWith(harness.sender, true);
  });

  it("ne rend rien sans fenêtre câblée, et refuse une réponse mal formée", async () => {
    const harness = setup({});
    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.appWindowAnswer, { accept: true }, harness.sender),
    ).resolves.toBeNull();
    await expect(
      harness.ipcMain.invoke(IPC_CHANNELS.appWindowAnswer, { accept: "oui" }, harness.sender),
    ).rejects.toThrow();
  });
});

describe("appWindowIpc", () => {
  it("passe un brouillon avec la fenêtre qui l'envoie, et ouvre telle quelle sans lui", async () => {
    const open = vi.fn();
    const take = vi.fn(() => Promise.resolve({ moved: true }));
    const pending = vi.fn(() => null);
    const answer = vi.fn(() => null);
    const ipc = appWindowIpc({ open, take, pending, answer });
    const panel = createFakeSender().sender;

    await expect(ipc.openAppWindow(DRAFT, panel)).resolves.toEqual({ moved: true });
    expect(take).toHaveBeenCalledWith({ draft: DRAFT, from: panel });
    expect(open).not.toHaveBeenCalled();

    await expect(ipc.openAppWindow(undefined, panel)).resolves.toEqual({ moved: false });
    expect(open).toHaveBeenCalledOnce();
    expect(take).toHaveBeenCalledOnce();

    expect(ipc.appWindowPending(panel)).toBeNull();
    expect(pending).toHaveBeenCalledWith(panel);
    expect(ipc.appWindowAnswer(panel, true)).toBeNull();
    expect(answer).toHaveBeenCalledWith(panel, true);
  });
});
