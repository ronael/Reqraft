import { chmod } from "node:fs/promises";
import net from "node:net";
import {
  claimReviewAddress,
  MAX_REVIEW_DRAFT_LENGTH,
  readMessage,
  ReviewRequestSchema,
  type ReviewPlace,
  type ReviewResponse,
} from "@/agents/review-protocol.js";

/**
 * The desktop end of `rp edit`'s review: one connection per draft, one JSON
 * line in, one JSON line out (see `review-protocol.ts` for where).
 */

export interface AgentReviewHandler {
  /**
   * Shows the draft and resolves with the person's answer. `signal` aborts
   * when `rp edit` goes away: the review must then close by itself.
   */
  review(draft: string, signal: AbortSignal): Promise<ReviewResponse>;
}

export interface AgentReviewServer {
  /** Stops listening. A review in progress ends there and goes on in its terminal. */
  close(): Promise<void>;
}

export async function startAgentReviewServer(
  place: ReviewPlace,
  handler: AgentReviewHandler,
): Promise<AgentReviewServer> {
  const address = await claimReviewAddress(place);
  const connections = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    connections.add(socket);
    socket.on("close", () => {
      connections.delete(socket);
    });
    answerOneDraft(socket, handler);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => {
      server.off("error", reject);
      resolve();
    });
  });
  // A connection the system refuses is lost; without a listener, it would take
  // the application down with it.
  server.on("error", (error) => {
    console.error("Requigami: an agent could not reach the app:", error);
  });
  if (place.platform !== "win32") await chmod(address, 0o600);

  return {
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        // Or it would wait for the person to answer the draft on screen.
        for (const socket of connections) socket.destroy();
      }),
  };
}

function answerOneDraft(socket: net.Socket, handler: AgentReviewHandler): void {
  const gone = new AbortController();
  let buffer = "";
  let handled = false;
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    if (handled) return;
    buffer += chunk;
    // The draft is bounded by the schema; a line far longer is not ours.
    if (buffer.length > MAX_REVIEW_DRAFT_LENGTH * 4) {
      socket.destroy();
      return;
    }
    const end = buffer.indexOf("\n");
    if (end === -1) return;
    handled = true;
    const request = readMessage(buffer.slice(0, end), ReviewRequestSchema);
    if (request === null) {
      socket.destroy();
      return;
    }
    void handler
      .review(request.draft, gone.signal)
      .then((response) => {
        if (!socket.destroyed) socket.end(`${JSON.stringify(response)}\n`);
      })
      .catch((error: unknown) => {
        console.error("Requigami: an agent's draft could not be shown:", error);
        socket.destroy();
      });
  });
  const leave = (): void => {
    gone.abort();
  };
  socket.on("close", leave);
  socket.on("error", leave);
}
