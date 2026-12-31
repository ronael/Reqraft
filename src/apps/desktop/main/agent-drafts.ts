import type { ReviewResponse } from "@/agents/review-protocol.js";
import type { AgentReviewHandler } from "./agent-review-server.js";

/**
 * One agent's draft under review in the capsule.
 *
 * The draft takes the path of a selection: kept with the terminal as the
 * application to go back to, then shown and rewritten as usual. Only the end
 * differs. Accepting hands the text back to `rp edit` instead of pasting it,
 * and whatever else takes the draft off the screen leaves it as it was.
 */
export interface AgentDraftCapsule {
  /**
   * Shows the draft once what came before it is over. `onEnd` is called when
   * the capsule no longer shows it: hidden, or opened for something else.
   * False when the capsule could not take it.
   */
  open(draft: string, options: { signal: AbortSignal; onEnd: () => void }): Promise<boolean>;
  hide(): void;
  /** Brings back the application the draft came from. */
  returnToSource(): void;
}

export class AgentDrafts implements AgentReviewHandler {
  /** Answers the agent whose draft is on screen; null when none is. */
  private answer: ((response: ReviewResponse) => void) | null = null;
  /** From the request to its answer, the wait for the capsule included. */
  private busy = false;

  constructor(private readonly capsule: AgentDraftCapsule) {}

  /**
   * True while the capsule shows a draft: what is accepted there answers it.
   * Not while the draft waits for its turn, when the capsule may still show a
   * selection whose result has to be pasted.
   */
  get active(): boolean {
    return this.answer !== null;
  }

  async review(draft: string, signal: AbortSignal): Promise<ReviewResponse> {
    // One at a time: the capsule shows one text, and a second agent reviews in
    // its own terminal rather than taking the place of the first.
    if (this.busy) return { result: "busy" };
    this.busy = true;
    try {
      return await this.show(draft, signal);
    } finally {
      this.answer = null;
      this.busy = false;
    }
  }

  private async show(draft: string, signal: AbortSignal): Promise<ReviewResponse> {
    let answer!: (response: ReviewResponse) => void;
    const answered = new Promise<ReviewResponse>((resolve) => {
      answer = resolve;
    });
    const cancel = (): void => {
      // At once: a capsule opened for something else must not answer the agent.
      this.answer = null;
      answer({ result: "cancelled" });
    };
    if (!(await this.capsule.open(draft, { signal, onEnd: cancel }))) return { result: "busy" };
    this.answer = answer;

    // `rp edit` has left: nobody waits for this text any more.
    const leave = (): void => {
      cancel();
      this.capsule.hide();
    };
    if (signal.aborted) leave();
    signal.addEventListener("abort", leave, { once: true });
    try {
      return await answered;
    } finally {
      signal.removeEventListener("abort", leave);
    }
  }

  /** Accepted in the capsule: the text goes back to the agent. */
  accept(text: string): void {
    const { answer } = this;
    if (answer === null) return;
    this.answer = null;
    answer({ result: "kept", text });
    this.capsule.hide();
    this.capsule.returnToSource();
  }
}
