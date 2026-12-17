import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CircleCheck, LoaderCircle } from "lucide-react";
import type { ReplaceNoticePayload } from "@/apps/desktop/shared/ipc-contract.js";
import { REPLACE_NOTICE_FADE_MS } from "@/apps/desktop/shared/replace-notice.js";
import { useT } from "../shared/i18n.js";

/** Ce que la pastille affiche : tout sauf la sortie, qui garde le contenu. */
type Shown = Exclude<ReplaceNoticePayload, { phase: "leaving" }>;

interface NoticeState {
  shown: Shown | null;
  visible: boolean;
  /**
   * La largeur s'anime-t-elle vers ce contenu ?
   *
   * Seulement d'une phase visible à la suivante. À l'entrée, la pastille
   * arrive déjà à sa taille : décidé au moment où le message arrive, et non
   * d'après le rendu précédent, qu'une mesure de largeur relance aussitôt.
   */
  morph: boolean;
}

const HIDDEN: NoticeState = { shown: null, visible: false, morph: false };

/**
 * Le bandeau du remplacement, seul dans sa fenêtre (`shared/replace-notice.ts`).
 *
 * Le processus principal tient la minuterie et pousse les phases ; cette
 * surface ne fait que les rendre. La pastille est toujours montée, même vide
 * et transparente : c'est ce qui laisse son entrée se fondre au lieu
 * d'apparaître d'un coup, et sa sortie garde le dernier contenu — vidée au
 * départ du fondu, elle rétrécirait en s'effaçant.
 */
export function ReplaceNoticeApp(): React.JSX.Element {
  const t = useT();
  const [state, setState] = useState<NoticeState>(HIDDEN);

  useEffect(
    () =>
      window.reqraft.onReplaceNotice((payload) => {
        if (payload.phase === "leaving") {
          setState((previous) => ({ ...previous, visible: false, morph: false }));
          return;
        }
        setState((previous) => ({ shown: payload, visible: true, morph: previous.visible }));
      }),
    [],
  );

  // La largeur suit le contenu, mesuré avant de peindre : une largeur fixée
  // est ce qui permet de l'animer d'un libellé au suivant.
  const content = useRef<HTMLSpanElement>(null);
  const [contentWidth, setContentWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = content.current;
    if (node !== null) setContentWidth(Math.ceil(node.getBoundingClientRect().width));
  }, [state.shown, t]);

  const style = {
    "--rq-notice-fade": `${String(REPLACE_NOTICE_FADE_MS)}ms`,
    ...(contentWidth === null ? {} : { "--rq-notice-content": `${String(contentWidth)}px` }),
  } as CSSProperties;

  return (
    <div className="replace-notice">
      <div
        className="replace-notice-pill"
        data-visible={state.visible}
        data-morph={state.morph}
        data-tone={state.shown?.phase === "done" ? "success" : "info"}
        role="status"
        aria-live="polite"
        style={style}
      >
        {/* Remonté à chaque phase : le fondu du nouveau libellé rejoue. */}
        <span ref={content} key={state.shown?.phase} className="replace-notice-content">
          {state.shown === null ? null : <NoticeContent shown={state.shown} />}
        </span>
      </div>
    </div>
  );
}

function NoticeContent({ shown }: Readonly<{ shown: Shown }>): React.JSX.Element {
  const t = useT();
  if (shown.phase === "pending") {
    return (
      <>
        <LoaderCircle size={14} className="replace-notice-icon spin" aria-hidden />
        <span className="replace-notice-text">{t("replaceNotice.pending")}</span>
      </>
    );
  }
  if (shown.terminal && shown.app !== null) {
    return <Confirmation label={t("replaceNotice.pastedIn", { app: shown.app })} />;
  }
  return (
    <>
      <Confirmation
        label={
          shown.app === null
            ? t("replaceNotice.done")
            : t("replaceNotice.doneIn", { app: shown.app })
        }
      />
      <span className="replace-notice-hint" aria-hidden>
        ·
      </span>
      <span className="replace-notice-hint">{t("replaceNotice.undo")}</span>
    </>
  );
}

function Confirmation({ label }: Readonly<{ label: string }>): React.JSX.Element {
  return (
    <>
      <CircleCheck size={14} className="replace-notice-icon" aria-hidden />
      <span className="replace-notice-text">{label}</span>
    </>
  );
}
