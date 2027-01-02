import type { ReplaceNoticePayload } from "@/apps/desktop/shared/ipc-contract.js";
import {
  REPLACE_NOTICE_FADE_MS,
  REPLACE_NOTICE_PILL_HEIGHT,
  REPLACE_NOTICE_READING_MS,
  REPLACE_NOTICE_WINDOW,
} from "@/apps/desktop/shared/replace-notice.js";
import { isTerminal } from "./terminals.js";
import { placeReplaceNotice, type CapsulePlacement, type Point } from "./windows/placement.js";

/** Ce que le bandeau demande à sa fenêtre (`windows/replace-notice.ts`). */
export interface ReplaceNoticeSurface {
  /** La pose à cet endroit et la montre, sans jamais lui donner le clavier. */
  showAt(origin: Point): void;
  send(payload: ReplaceNoticePayload): void;
  hide(): void;
}

/**
 * Entre la fin du fondu et la fenêtre cachée.
 *
 * Le message part par IPC et la transition démarre à l'image suivante :
 * cacher pile à la fin du fondu en couperait les dernières images.
 */
const HIDE_MARGIN_MS = 80;

type Phase = "hidden" | "pending" | "done" | "leaving";

/**
 * Le déroulé du bandeau de remplacement (`shared/replace-notice.ts`).
 *
 * Sans Electron : la fenêtre est injectée, et la minuterie est celle du
 * processus, ce qui laisse les tests avancer le temps à la main.
 */
export class ReplaceNotice {
  private phase: Phase = "hidden";
  private app: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly surface: ReplaceNoticeSurface) {}

  /**
   * La capsule vient de se cacher pour coller : le bandeau prend sa place.
   *
   * `app` est retenu dès maintenant pour la confirmation : c'est le nom que
   * la capsule affichait pour la sélection. Sans place connue, il n'y a rien
   * à remplacer à côté de quoi se poser, et le bandeau ne s'affiche pas.
   */
  pending(near: CapsulePlacement | null, app: string | null): void {
    if (near === null) return;
    this.cancelTimer();
    this.app = app;
    this.phase = "pending";
    this.surface.showAt(
      placeReplaceNotice(near, REPLACE_NOTICE_PILL_HEIGHT, REPLACE_NOTICE_WINDOW),
    );
    this.surface.send({ phase: "pending" });
  }

  /**
   * La frappe est partie : le dire, puis s'effacer après la lecture.
   *
   * `confirmed` quand la sélection a été vue disparaître. Claude, Discord et
   * d'autres ne la laissent pas lire : le bandeau dit alors « Collé », qui est
   * tout ce que Requigami sait, et non « Remplacé ».
   */
  done(confirmed: boolean): void {
    if (this.phase !== "pending") return;
    this.phase = "done";
    this.surface.send({
      phase: "done",
      app: this.app,
      confirmed,
      terminal: isTerminal(this.app),
    });
    this.timer = setTimeout(() => {
      this.leave();
    }, REPLACE_NOTICE_READING_MS);
  }

  /** S'effacer tout de suite : le remplacement a échoué, ou une capsule s'ouvre. */
  dismiss(): void {
    if (this.phase === "pending" || this.phase === "done") this.leave();
  }

  private leave(): void {
    this.cancelTimer();
    this.phase = "leaving";
    this.surface.send({ phase: "leaving" });
    this.timer = setTimeout(() => {
      this.timer = null;
      this.phase = "hidden";
      this.surface.hide();
    }, REPLACE_NOTICE_FADE_MS + HIDE_MARGIN_MS);
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
