import { reviewPlace, type ReviewPlace } from "@/agents/review-protocol.js";
import { AgentDrafts, type AgentDraftCapsule } from "./agent-drafts.js";
import { startAgentReviewServer, type AgentReviewServer } from "./agent-review-server.js";
import type { CaptureService } from "./capture-service.js";
import type { DesktopNativeBridge } from "./native-bridge.js";
import type { CapsuleTriggers } from "./shortcut-handlers.js";

/** Agents' drafts reviewed in the capsule (`rp edit`), and the setting that allows it. */
export interface AgentReview {
  drafts: AgentDrafts;
  /** Takes the drafts while `on`; otherwise `rp edit` finds nobody and reviews in its terminal. */
  listen(on: boolean): Promise<void>;
}

export function createAgentReview(
  capsule: AgentDraftCapsule,
  place: ReviewPlace = reviewPlace(),
): AgentReview {
  const drafts = new AgentDrafts(capsule);
  let server: AgentReviewServer | null = null;
  // One change at a time: a quick double choice must not open two of them.
  let last: Promise<void> = Promise.resolve();

  const change = async (on: boolean): Promise<void> => {
    if (on) {
      server ??= await startAgentReviewServer(place, drafts);
      return;
    }
    const open = server;
    server = null;
    await open?.close();
  };

  return {
    drafts,
    listen: (on) => {
      last = last
        .then(() => change(on))
        .catch((error: unknown) => {
          console.error("Reqraft: agents cannot hand their drafts to the app:", error);
        });
      return last;
    },
  };
}

/**
 * The review in Reqraft's capsule. Once accepted, the terminal the draft came
 * from comes back in front, as the application of a selection does.
 */
export function createCapsuleReview(
  { openAgentDraft }: Pick<CapsuleTriggers, "openAgentDraft">,
  capsule: () => { hide(): void },
  bridge: Pick<DesktopNativeBridge, "activateApp">,
  captureService: Pick<CaptureService, "sourceApp">,
): AgentReview {
  return createAgentReview({
    open: openAgentDraft,
    hide: () => {
      capsule().hide();
    },
    returnToSource: () => {
      const { sourceApp } = captureService;
      if (sourceApp === null) return;
      bridge.activateApp(sourceApp).catch((error: unknown) => {
        console.error("Reqraft: could not go back to the agent's terminal:", error);
      });
    },
  });
}
