import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplaceNotice, type ReplaceNoticeSurface } from "@/apps/desktop/main/replace-notice.js";
import {
  placeReplaceNotice,
  type CapsulePlacement,
  type WorkArea,
} from "@/apps/desktop/main/windows/placement.js";
import type { ReplaceNoticePayload } from "@/apps/desktop/shared/ipc-contract.js";
import {
  REPLACE_NOTICE_FADE_MS,
  REPLACE_NOTICE_PILL_HEIGHT,
  REPLACE_NOTICE_READING_MS,
  REPLACE_NOTICE_WINDOW,
} from "@/apps/desktop/shared/replace-notice.js";

/**
 * Le bandeau du remplacement : où il se pose, et dans quel ordre il parle.
 *
 * La capsule se cachait pour coller, puis plus rien jusqu'à ce que le texte
 * change — parfois une seconde plus tard pour un long texte. Le bandeau prend
 * sa place pendant ce temps, confirme, puis s'efface.
 */

const WORK_AREA: WorkArea = { x: 0, y: 25, width: 1512, height: 955 };
/** L'écart entre le haut de la fenêtre et celui de la pastille. */
const PILL_INSET = (REPLACE_NOTICE_WINDOW.height - REPLACE_NOTICE_PILL_HEIGHT) / 2;

function capsuleAt(bounds: CapsulePlacement["bounds"], side: CapsulePlacement["side"]) {
  return { bounds, side, workArea: WORK_AREA };
}

describe("placeReplaceNotice : là où était la capsule", () => {
  it("pose la pastille sur le haut d'une capsule ouverte sous le curseur", () => {
    const capsule = capsuleAt({ x: 476, y: 308, width: 560, height: 480 }, "below");
    const origin = placeReplaceNotice(capsule, REPLACE_NOTICE_PILL_HEIGHT, REPLACE_NOTICE_WINDOW);

    expect(origin.y + PILL_INSET).toBe(308);
    expect(origin.x + REPLACE_NOTICE_WINDOW.width / 2).toBe(476 + 560 / 2);
  });

  it("pose la pastille sur le bas d'une capsule ouverte au-dessus du curseur", () => {
    const capsule = capsuleAt({ x: 476, y: 100, width: 560, height: 400 }, "above");
    const origin = placeReplaceNotice(capsule, REPLACE_NOTICE_PILL_HEIGHT, REPLACE_NOTICE_WINDOW);

    expect(origin.y + PILL_INSET + REPLACE_NOTICE_PILL_HEIGHT).toBe(500);
  });

  it("reste dans la zone de travail quand la capsule touchait un bord", () => {
    const capsule = capsuleAt({ x: 1300, y: 900, width: 200, height: 68 }, "centered");
    const origin = placeReplaceNotice(capsule, REPLACE_NOTICE_PILL_HEIGHT, REPLACE_NOTICE_WINDOW);

    expect(origin.x + REPLACE_NOTICE_WINDOW.width).toBeLessThanOrEqual(1512);
    expect(origin.y + REPLACE_NOTICE_WINDOW.height).toBeLessThanOrEqual(25 + 955);
  });
});

describe("ReplaceNotice : le déroulé", () => {
  const CAPSULE = capsuleAt({ x: 476, y: 308, width: 560, height: 480 }, "below");
  let events: string[];
  let surface: ReplaceNoticeSurface;

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
    surface = {
      showAt: () => events.push("show"),
      send: (payload: ReplaceNoticePayload) => events.push(phaseOf(payload)),
      hide: () => events.push("hide"),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("annonce le collage, confirme, puis s'efface après le temps de lecture", () => {
    const notice = new ReplaceNotice(surface);

    notice.pending(CAPSULE, "Notes");
    notice.done(true);
    expect(events).toEqual(["show", "pending", "done:Notes"]);

    vi.advanceTimersByTime(REPLACE_NOTICE_READING_MS);
    expect(events.at(-1)).toBe("leaving");

    // La fenêtre n'est cachée qu'après le fondu : plus tôt, il serait coupé.
    vi.advanceTimersByTime(REPLACE_NOTICE_FADE_MS);
    expect(events.at(-1)).toBe("leaving");
    vi.advanceTimersByTime(100);
    expect(events.at(-1)).toBe("hide");
  });

  it("sait qu'un terminal ajoute le texte au lieu de le remplacer", () => {
    const sent: ReplaceNoticePayload[] = [];
    surface.send = (payload) => sent.push(payload);
    const notice = new ReplaceNotice(surface);

    for (const app of ["Notes", "WindowsTerminal"]) {
      notice.pending(CAPSULE, app);
      notice.done(app === "Notes");
    }

    expect(sent.filter(({ phase }) => phase === "done")).toEqual([
      { phase: "done", app: "Notes", confirmed: true, terminal: false },
      { phase: "done", app: "WindowsTerminal", confirmed: false, terminal: true },
    ]);
  });

  it("s'efface sans confirmer quand le collage échoue", () => {
    const notice = new ReplaceNotice(surface);

    notice.pending(CAPSULE, "Notes");
    notice.dismiss();
    // Une confirmation qui arriverait après coup n'annonce rien.
    notice.done(true);
    vi.runAllTimers();

    expect(events).toEqual(["show", "pending", "leaving", "hide"]);
  });

  it("revient sans disparaître quand un autre remplacement suit pendant le fondu", () => {
    const notice = new ReplaceNotice(surface);
    notice.pending(CAPSULE, "Notes");
    notice.dismiss();

    notice.pending(CAPSULE, "Mail");
    notice.done(true);
    vi.advanceTimersByTime(REPLACE_NOTICE_FADE_MS + 100);

    expect(events).toEqual(["show", "pending", "leaving", "show", "pending", "done:Mail"]);
  });

  it("ne s'affiche pas sans la place de la capsule", () => {
    const notice = new ReplaceNotice(surface);

    notice.pending(null, "Notes");
    notice.done(true);
    vi.runAllTimers();

    expect(events).toEqual([]);
  });
});

function phaseOf(payload: ReplaceNoticePayload): string {
  return payload.phase === "done" ? `done:${payload.app ?? "?"}` : payload.phase;
}
