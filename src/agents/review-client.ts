import net from "node:net";
import {
  findReviewAddress,
  readMessage,
  reviewPlace,
  ReviewResponseSchema,
  type ReviewPlace,
  type ReviewResponse,
} from "./review-protocol.js";

/** What the app answered, or that no app could take the draft. */
export type AppReview = ReviewResponse | { result: "unavailable" };

export interface AppReviewOptions {
  place?: ReviewPlace;
  /** Called once the app took the connection: the review is now on screen. */
  onConnected?: () => void;
  /** The person gave up from the terminal: the draft stays as it was. */
  signal?: AbortSignal;
  /** How long to wait for an app that may not be running. */
  connectTimeoutMs?: number;
}

/**
 * Hands `draft` to the desktop app and waits for the user's answer there.
 *
 * Never rejects: an app that is not running, a refused connection or a
 * connection closed without an answer all come back as `unavailable`, and
 * `rp edit` then reviews in the terminal. There is no timeout once connected:
 * the person may take their time in the capsule.
 */
export async function requestAppReview(
  draft: string,
  options: AppReviewOptions = {},
): Promise<AppReview> {
  const address = await findReviewAddress(options.place ?? reviewPlace());
  if (address === null) return { result: "unavailable" };
  return new Promise((resolve) => {
    let buffer = "";
    const socket = net.createConnection(address);
    // Several ends can come in a row; a promise keeps the first.
    const finish = (answer: AppReview): void => {
      clearTimeout(connectTimer);
      socket.destroy();
      resolve(answer);
    };
    const unavailable = (): void => {
      finish({ result: "unavailable" });
    };
    const connectTimer = setTimeout(unavailable, options.connectTimeoutMs ?? 1500);
    options.signal?.addEventListener(
      "abort",
      () => {
        finish({ result: "cancelled" });
      },
      { once: true },
    );

    socket.setEncoding("utf8");
    socket.on("connect", () => {
      clearTimeout(connectTimer);
      options.onConnected?.();
      socket.write(`${JSON.stringify({ version: 1, draft })}\n`);
    });
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end === -1) return;
      finish(readMessage(buffer.slice(0, end), ReviewResponseSchema) ?? { result: "unavailable" });
    });
    socket.on("error", unavailable);
    socket.on("close", unavailable);
  });
}
