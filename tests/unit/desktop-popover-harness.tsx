import { render, screen, waitFor, type RenderResult } from "@testing-library/react";
import { shownLabel } from "./desktop-shown-label.js";
import { userEvent, type UserEvent } from "@testing-library/user-event";
import { expect, vi, type Mock } from "vitest";
import { PopoverApp } from "@/apps/desktop/renderer/popover/PopoverApp.js";
import { TranslationProvider } from "@/apps/desktop/renderer/shared/i18n.js";
import { DESKTOP_EN } from "@/i18n/desktop/en.js";
import type {
  AnnouncementId,
  AppWindowDraft,
  AppWindowPendingResponse,
  ProfileCatalogEntry,
  ProfileCatalogResponse,
  DesktopPlatform,
  RepromptResult,
  RepromptStartRequest,
  RepromptStartResponse,
  RequigamiBridge,
  ResultAcceptMode,
  ResultAcceptResponse,
  RunDeltaPayload,
  WindowOpenAppResponse,
  RunDonePayload,
  RunErrorPayload,
} from "@/apps/desktop/shared/ipc-contract.js";

/**
 * Le popover monté pour de vrai, avec le seul contact qu'il a avec le dehors :
 * `window.requigami`.
 *
 * Même règle que pour la capsule (`desktop-capsule-harness.tsx`) : on écrit
 * dans les champs, on appuie sur les touches, et ce que l'on vérifie est ce
 * que le pont reçoit — c'est-à-dire exactement ce que le processus principal
 * copierait. Rien ici ne relit la source du composant ; une ligne présente ne
 * prouve pas un comportement.
 */

/** Les libellés anglais réels : les tests interrogent ce que l'on voit. */
export const EN = DESKTOP_EN;

export interface PopoverBridgeSpies {
  startReprompt: Mock<(request: RepromptStartRequest) => Promise<RepromptStartResponse>>;
  cancelReprompt: Mock<(runId: string) => Promise<void>>;
  acceptResult: Mock<
    (runId: string, mode: ResultAcceptMode, text?: string) => Promise<ResultAcceptResponse>
  >;
  /** What was copied by hand out of a result. */
  resultCopied: Mock<(text: string) => Promise<void>>;
  openSettings: Mock<(tab?: string) => Promise<void>>;
  announcements: Mock<() => Promise<AnnouncementId[]>>;
  dismissAnnouncement: Mock<(id: AnnouncementId) => Promise<void>>;
  openAppWindow: Mock<(draft?: AppWindowDraft) => Promise<WindowOpenAppResponse>>;
  appWindowPending: Mock<() => Promise<AppWindowPendingResponse>>;
  answerAppWindowOffer: Mock<(accept: boolean) => Promise<AppWindowPendingResponse>>;
}

export interface PopoverPush {
  delta(payload: RunDeltaPayload): void;
  done(payload: RunDonePayload): void;
  error(payload: RunErrorPayload): void;
  cancelled(runId: string): void;
  /** Un profil créé, renommé ou supprimé dans les réglages, ou un autre par défaut. */
  profiles(entries: ProfileCatalogEntry[], defaultProfile?: string): void;
  /** Le panneau propose son texte à la fenêtre. */
  offered(): void;
}

export interface PopoverHarness {
  readonly bridge: PopoverBridgeSpies;
  readonly push: PopoverPush;
  readonly user: UserEvent;
  /** L'identifiant du dernier run ouvert, celui que le pont a rendu. */
  dernierRunId(): string;
  view: RenderResult;
}

export interface PopoverHarnessOptions {
  profiles?: ProfileCatalogEntry[];
  /** Le profil réglé par défaut (`auto` sans cela). */
  defaultProfile?: string;
  /** Ce que `result:accept` répond. */
  accept?: ResultAcceptResponse;
  /** Le système dont le renderer doit présenter et écouter les raccourcis. */
  platform?: DesktopPlatform;
  /** Le panneau (par défaut), ou la fenêtre Requigami. */
  layout?: "panel" | "window";
  /** Ce que la fenêtre reprend en se montant. */
  pending?: AppWindowPendingResponse;
  /** Ce que la fenêtre reçoit quand elle accepte ce que le panneau lui propose. */
  offer?: AppWindowPendingResponse;
  /** Ce qui est nouveau. Rien sans cela : les nouveautés ont leur propre essai. */
  news?: AnnouncementId[];
  /** Ce que `window:open-app` répond : la fenêtre a-t-elle pris le texte ? */
  openWindow?: WindowOpenAppResponse;
}

function catalogue(
  entries: ProfileCatalogEntry[],
  defaultProfile = "auto",
): ProfileCatalogResponse {
  return { entries, problems: [], defaultProfile };
}

export function repromptResult(rewritten: string, original = "note brute"): RepromptResult {
  return {
    original,
    rewritten,
    profile: "writing",
    level: "standard",
    provider: "mock",
    model: "mock-model",
    changes: [],
    quality: { status: "good", signals: [] },
    latencyMs: 1200,
  };
}

interface Listeners {
  delta: ((payload: RunDeltaPayload) => void)[];
  done: ((payload: RunDonePayload) => void)[];
  error: ((payload: RunErrorPayload) => void)[];
  cancelled: ((payload: { runId: string }) => void)[];
  profiles: ((payload: ProfileCatalogResponse) => void)[];
  offered: (() => void)[];
}

function subscription<T>(
  list: ((payload: T) => void)[],
  listener: (payload: T) => void,
): () => void {
  list.push(listener);
  return () => {
    const index = list.indexOf(listener);
    if (index !== -1) list.splice(index, 1);
  };
}

/**
 * Monte le popover et attend que les libellés soient là.
 *
 * Ils arrivent du processus principal par `readLocale`, donc après le premier
 * rendu : interroger l'écran avant trouverait les clés brutes, ce que
 * l'utilisateur ne voit jamais.
 */
export async function monterPopover(options: PopoverHarnessOptions = {}): Promise<PopoverHarness> {
  const listeners: Listeners = {
    delta: [],
    done: [],
    error: [],
    cancelled: [],
    offered: [],
    profiles: [],
  };
  let runs = 0;

  const startReprompt: PopoverBridgeSpies["startReprompt"] = vi.fn(() => {
    runs += 1;
    return Promise.resolve({ runId: `run-${String(runs)}`, requestedProfile: "writing" });
  });
  const cancelReprompt: PopoverBridgeSpies["cancelReprompt"] = vi.fn(() => Promise.resolve());
  const acceptResult: PopoverBridgeSpies["acceptResult"] = vi.fn(() =>
    Promise.resolve(options.accept ?? { applied: true }),
  );
  const resultCopied: PopoverBridgeSpies["resultCopied"] = vi.fn(() => Promise.resolve());
  const openSettings: PopoverBridgeSpies["openSettings"] = vi.fn(() => Promise.resolve());
  const announcements: PopoverBridgeSpies["announcements"] = vi.fn(() =>
    Promise.resolve(options.news ?? []),
  );
  const dismissAnnouncement: PopoverBridgeSpies["dismissAnnouncement"] = vi.fn(() =>
    Promise.resolve(),
  );
  const openAppWindow: PopoverBridgeSpies["openAppWindow"] = vi.fn(() =>
    Promise.resolve(options.openWindow ?? { moved: true }),
  );
  const appWindowPending: PopoverBridgeSpies["appWindowPending"] = vi.fn(() =>
    Promise.resolve(options.pending ?? null),
  );
  const answerAppWindowOffer: PopoverBridgeSpies["answerAppWindowOffer"] = vi.fn((accept) =>
    Promise.resolve(accept ? (options.offer ?? null) : null),
  );

  const partial = {
    platform: options.platform ?? "darwin",
    startReprompt,
    cancelReprompt,
    acceptResult,
    resultCopied,
    openSettings,
    openAppWindow,
    appWindowPending,
    answerAppWindowOffer,
    onAppWindowOffered: (listener: () => void) => subscription(listeners.offered, listener),
    profileCatalog: () =>
      Promise.resolve(catalogue(options.profiles ?? [], options.defaultProfile)),
    readLocale: () => Promise.resolve({ locale: "en" as const, messages: DESKTOP_EN }),
    announcements,
    dismissAnnouncement,
    onProfilesChanged: (listener: (payload: ProfileCatalogResponse) => void) =>
      subscription(listeners.profiles, listener),
    onRunDelta: (listener: (payload: RunDeltaPayload) => void) =>
      subscription(listeners.delta, listener),
    onRunDone: (listener: (payload: RunDonePayload) => void) =>
      subscription(listeners.done, listener),
    onRunError: (listener: (payload: RunErrorPayload) => void) =>
      subscription(listeners.error, listener),
    onRunCancelled: (listener: (payload: { runId: string }) => void) =>
      subscription(listeners.cancelled, listener),
  };

  // Le pont réel porte une quarantaine de fonctions ; le popover en touche
  // quinze. Les autres restent absentes : un appel inattendu doit échouer
  // bruyamment, pas rendre `undefined`.
  window.requigami = partial as unknown as RequigamiBridge;

  const view = render(
    <TranslationProvider>
      <PopoverApp {...(options.layout === undefined ? {} : { layout: options.layout })} />
    </TranslationProvider>,
  );
  await screen.findByPlaceholderText(shownLabel("popover.placeholder", partial.platform));

  const diffuser = <T,>(list: ((payload: T) => void)[], payload: T): void => {
    for (const listener of [...list]) listener(payload);
  };

  return {
    bridge: {
      startReprompt,
      cancelReprompt,
      acceptResult,
      resultCopied,
      openSettings,
      announcements,
      dismissAnnouncement,
      openAppWindow,
      appWindowPending,
      answerAppWindowOffer,
    },
    push: {
      delta: (payload) => {
        diffuser(listeners.delta, payload);
      },
      done: (payload) => {
        diffuser(listeners.done, payload);
      },
      error: (payload) => {
        diffuser(listeners.error, payload);
      },
      cancelled: (runId) => {
        diffuser(listeners.cancelled, { runId });
      },
      profiles: (entries, defaultProfile) => {
        diffuser(listeners.profiles, catalogue(entries, defaultProfile ?? options.defaultProfile));
      },
      offered: () => {
        diffuser(listeners.offered, undefined);
      },
    },
    user: userEvent.setup({ document }),
    dernierRunId: () => `run-${String(runs)}`,
    view,
  };
}

/** Le champ du prompt de départ, tel que la synthèse vocale le trouve. */
export function champPrompt(): HTMLTextAreaElement {
  return screen.getByLabelText<HTMLTextAreaElement>(EN["popover.promptLabel"]);
}

/** Le champ du résultat. */
export function champResultat(): HTMLTextAreaElement {
  return screen.getByLabelText<HTMLTextAreaElement>(EN["popover.resultLabel"]);
}

/** Une commande, par son libellé. */
export function commande(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(label, "i") });
}

/** L'annonce affichée, quel que soit son ton. */
export function annonce(): HTMLElement | null {
  return document.querySelector(".toast-text");
}

/**
 * Écrit un prompt, lance, et attend le résultat.
 *
 * Les mêmes chemins que le produit — aucun état n'est posé de force. La
 * livraison est retentée jusqu'à ce qu'elle porte : le renderer n'apprend son
 * `runId` que lorsque `reprompt:start` a répondu, et un résultat poussé avant
 * est correctement ignoré par le filtrage du contrat.
 */
export async function arriveAuResultat(
  harness: PopoverHarness,
  prompt: string,
  rewritten: string,
): Promise<void> {
  await harness.user.type(champPrompt(), prompt);
  await harness.user.click(commande(EN["capsule.reformulate"]));
  await waitFor(() => {
    expect(harness.bridge.startReprompt).toHaveBeenCalled();
  });
  await pousserResultat(harness, rewritten);
}

/**
 * Écrit un prompt, lance, et attend le début de la réponse à l'écran.
 *
 * Le premier fragment est retenté pour la même raison que le résultat : tant
 * que `reprompt:start` n'a pas répondu, il appartient à un run inconnu.
 */
export async function commenceARecevoir(
  harness: PopoverHarness,
  prompt: string,
  recu: string,
): Promise<void> {
  await harness.user.type(champPrompt(), prompt);
  await harness.user.click(commande(EN["capsule.reformulate"]));
  await waitFor(() => {
    if (screen.queryByText(recu) === null) {
      harness.push.delta({ runId: harness.dernierRunId(), chunk: recu });
    }
    expect(screen.getByText(recu)).toBeDefined();
  });
}

export async function pousserResultat(harness: PopoverHarness, rewritten: string): Promise<void> {
  const result = repromptResult(rewritten);
  await waitFor(() => {
    harness.push.done({ runId: harness.dernierRunId(), result });
    expect(champResultat().value).toBe(rewritten);
  });
}
