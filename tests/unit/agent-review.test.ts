import { mkdtemp, readFile, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestAppReview } from "@/agents/review-client.js";
import {
  claimReviewAddress,
  findReviewAddress,
  type ReviewPlace,
  type ReviewResponse,
} from "@/agents/review-protocol.js";
import type { AgentDraftCapsule } from "@/apps/desktop/main/agent-drafts.js";
import { createAgentReview, type AgentReview } from "@/apps/desktop/main/agent-review.js";
import {
  startAgentReviewServer,
  type AgentReviewHandler,
  type AgentReviewServer,
} from "@/apps/desktop/main/agent-review-server.js";

/**
 * `rp edit` and the desktop app, over the real connection of this system, in a
 * temporary folder.
 */

let directory: string | undefined;
let server: AgentReviewServer | undefined;
let review: AgentReview | undefined;

afterEach(async () => {
  await server?.close();
  await review?.listen(false);
  server = undefined;
  review = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

/** The configuration folder as the first launch finds it: not there yet. */
async function newPlace(platform: NodeJS.Platform = process.platform): Promise<ReviewPlace> {
  directory = await mkdtemp(path.join(os.tmpdir(), "rq-review-"));
  return { platform, configDir: path.join(directory, "rp") };
}

/** The app, answering each draft with `answer`. */
async function appAnswers(answer: AgentReviewHandler["review"]): Promise<ReviewPlace> {
  const place = await newPlace();
  server = await startAgentReviewServer(place, { review: answer });
  return place;
}

/** A person who takes their time: the draft stays on screen until its connection goes. */
function neverAnswers() {
  let shown: () => void = () => undefined;
  let left: () => void = () => undefined;
  const onScreen = new Promise<void>((resolve) => (shown = resolve));
  const gone = new Promise<void>((resolve) => (left = resolve));
  const answer = (_draft: string, signal: AbortSignal): Promise<ReviewResponse> => {
    signal.addEventListener("abort", () => {
      left();
    });
    shown();
    return new Promise(() => undefined);
  };
  return { answer, onScreen, gone };
}

describe("where rp edit finds the app", () => {
  it("is in the configuration folder on macOS and Linux", async () => {
    const place = await newPlace("darwin");
    const address = path.join(place.configDir, "agent-review.sock");
    await expect(claimReviewAddress(place)).resolves.toBe(address);
    await expect(findReviewAddress(place)).resolves.toBe(address);
  });

  it("is a name nobody else can guess on Windows, where every account shares them", async () => {
    const place = await newPlace("win32");
    await expect(findReviewAddress(place)).resolves.toBeNull();

    const first = await claimReviewAddress(place);
    expect(first).toMatch(/^\\\\\.\\pipe\\requigami-[0-9a-f-]{36}$/);
    await expect(findReviewAddress(place)).resolves.toBe(first);

    const second = await claimReviewAddress(place);
    expect(second).not.toBe(first);
    await expect(findReviewAddress(place)).resolves.toBe(second);
    await expect(readFile(path.join(place.configDir, "agent-review.pipe"), "utf8")).resolves.toBe(
      second,
    );
  });
});

describe("rp edit and the app", () => {
  it("brings the answer back, and says when the app has the draft", async () => {
    const place = await appAnswers((draft) =>
      Promise.resolve({ result: "kept", text: `${draft}, réécrit\nsur deux lignes` }),
    );
    const onConnected = vi.fn();
    await expect(requestAppReview("mon brouillon", { place, onConnected })).resolves.toEqual({
      result: "kept",
      text: "mon brouillon, réécrit\nsur deux lignes",
    });
    expect(onConnected).toHaveBeenCalledOnce();
  });

  it("finds nobody when the app is closed, or was closed badly", async () => {
    const place = await newPlace();
    const onConnected = vi.fn();
    await expect(requestAppReview("x", { place, onConnected })).resolves.toEqual({
      result: "unavailable",
    });

    // The address is there, and nothing listens on it any more.
    await claimReviewAddress(place);
    await expect(requestAppReview("x", { place, onConnected })).resolves.toEqual({
      result: "unavailable",
    });
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("closes a connection that does not send a draft", async () => {
    const answer = vi.fn<AgentReviewHandler["review"]>();
    const place = await appAnswers(answer);
    const address = (await findReviewAddress(place)) ?? "";
    await new Promise<void>((resolve) => {
      const socket = net.createConnection(address, () => {
        socket.write('{"version":2,"draft":"x"}\n');
      });
      socket.on("close", () => {
        resolve();
      });
    });
    expect(answer).not.toHaveBeenCalled();
  });

  it("tells the app when the person gives up in the terminal, and leaves the draft", async () => {
    const { answer, onScreen, gone } = neverAnswers();
    const place = await appAnswers(answer);
    const givingUp = new AbortController();
    const reviewed = requestAppReview("x", { place, signal: givingUp.signal });
    await onScreen;
    givingUp.abort();
    await expect(reviewed).resolves.toEqual({ result: "cancelled" });
    await expect(gone).resolves.toBeUndefined();
  });

  it("goes back to the terminal when the app quits with the draft on screen", async () => {
    const { answer, onScreen } = neverAnswers();
    const place = await appAnswers(answer);
    const reviewed = requestAppReview("x", { place });
    await onScreen;
    await server?.close();
    await expect(reviewed).resolves.toEqual({ result: "unavailable" });
  });

  it("goes back to the terminal when the capsule cannot be opened", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const place = await appAnswers(() => Promise.reject(new Error("no window")));
    await expect(requestAppReview("x", { place })).resolves.toEqual({ result: "unavailable" });
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });
});

describe("Settings › AI agents › Review", () => {
  /** A capsule that shows the draft and is accepted at once. */
  const accepting = (): AgentDraftCapsule => ({
    open: () => {
      setImmediate(() => review?.drafts.accept("réécrit"));
      return Promise.resolve(true);
    },
    hide: () => undefined,
    returnToSource: () => undefined,
  });

  it("takes the drafts while it says the capsule, whatever was chosen in between", async () => {
    const place = await newPlace();
    review = createAgentReview(accepting(), place);
    const KEPT = { result: "kept", text: "réécrit" };

    await review.listen(true);
    await expect(requestAppReview("x", { place })).resolves.toEqual(KEPT);

    await review.listen(false);
    await expect(requestAppReview("x", { place })).resolves.toEqual({ result: "unavailable" });

    void review.listen(true);
    void review.listen(false);
    void review.listen(true);
    await review.listen(true);
    await expect(requestAppReview("x", { place })).resolves.toEqual(KEPT);
  });

  it("does not wait for the draft on screen to be turned off", async () => {
    const place = await newPlace();
    let shown: () => void = () => undefined;
    const onScreen = new Promise<void>((resolve) => (shown = resolve));
    const hide = vi.fn();
    review = createAgentReview(
      {
        open: () => {
          shown();
          return Promise.resolve(true);
        },
        hide,
        returnToSource: () => undefined,
      },
      place,
    );
    await review.listen(true);
    const reviewed = requestAppReview("x", { place });
    await onScreen;

    await review.listen(false);

    await expect(reviewed).resolves.toEqual({ result: "unavailable" });
    await vi.waitFor(() => {
      expect(hide).toHaveBeenCalledOnce();
    });
    expect(review.drafts.active).toBe(false);
  });
});
