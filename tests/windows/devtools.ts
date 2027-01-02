import { setTimeout as delay } from "node:timers/promises";
import type { Readable } from "node:stream";

/**
 * What Requigami's pages show, read through Chromium's debugging port.
 *
 * The suite only looks through it: every action goes through the real keyboard
 * and mouse. The questions are asked from Node, because a hidden window slows
 * its own timers down.
 */

interface PageTarget {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl: string;
}

interface EvaluationReply {
  readonly id?: number;
  readonly error?: { readonly message: string };
  readonly result?: {
    readonly result?: { readonly value?: unknown };
    readonly exceptionDetails?: {
      readonly text: string;
      readonly exception?: { readonly description?: string };
    };
  };
}

const ANNOUNCEMENT = /DevTools listening on ws:\/\/([^/\s]+)\//;
const REPLY_TIMEOUT_MS = 10_000;

/** The `host:port` Chromium announces on stderr when started with port 0. */
export function debuggingAddress(stderr: Readable, timeoutMs = 30_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let received = "";
    const stop = (): void => {
      clearTimeout(timeout);
      stderr.off("data", read);
    };
    const read = (chunk: Buffer | string): void => {
      received += chunk.toString();
      const address = ANNOUNCEMENT.exec(received)?.[1];
      if (address === undefined) return;
      stop();
      resolve(address);
    };
    const timeout = setTimeout(() => {
      stop();
      reject(new Error(`Chromium announced no debugging port.\n${received}`));
    }, timeoutMs);
    stderr.on("data", read);
  });
}

/** One page of the application. */
export class DebuggedPage {
  private nextId = 1;
  private readonly waiting = new Map<number, (reply: EvaluationReply) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event: MessageEvent<string>) => {
      const reply = JSON.parse(event.data) as EvaluationReply;
      if (reply.id === undefined) return;
      this.waiting.get(reply.id)?.(reply);
      this.waiting.delete(reply.id);
    });
  }

  /** The first page whose address matches, waited for: a window may still be loading. */
  static async open(
    address: string,
    matches: (url: URL) => boolean,
    timeoutMs = 10_000,
  ): Promise<DebuggedPage> {
    const deadline = Date.now() + timeoutMs;
    let seen: string[] = [];
    while (Date.now() < deadline) {
      const response = await fetch(`http://${address}/json/list`);
      const targets = (await response.json()) as PageTarget[];
      const pages = targets.filter(({ type }) => type === "page");
      const target = pages.find(({ url }) => URL.canParse(url) && matches(new URL(url)));
      if (target !== undefined) return await DebuggedPage.connect(target.webSocketDebuggerUrl);
      seen = pages.map(({ url }) => url);
      await delay(100);
    }
    throw new Error(`No such page. Open pages: ${seen.join(", ") || "none"}`);
  }

  private static async connect(url: string): Promise<DebuggedPage> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => {
        resolve();
      });
      socket.addEventListener("error", () => {
        reject(new Error(`Could not reach the page at ${url}`));
      });
    });
    return new DebuggedPage(socket);
  }

  /** Runs an expression in the page; a promise is awaited, the value comes back as JSON. */
  async evaluate<T>(expression: string): Promise<T> {
    const reply = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    const failure = reply.result?.exceptionDetails;
    if (failure !== undefined) {
      throw new Error(`${failure.exception?.description ?? failure.text}\nin: ${expression}`);
    }
    return reply.result?.result?.value as T;
  }

  close(): void {
    this.socket.close();
  }

  private async send(method: string, params: Record<string, unknown>): Promise<EvaluationReply> {
    const id = this.nextId;
    this.nextId += 1;
    const reply = await new Promise<EvaluationReply>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`The page did not answer ${method}.`));
      }, REPLY_TIMEOUT_MS);
      this.waiting.set(id, (message) => {
        clearTimeout(timeout);
        resolve(message);
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
    if (reply.error !== undefined) throw new Error(reply.error.message);
    return reply;
  }
}
