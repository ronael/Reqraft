import { BrandMark } from "../shared/BrandMark.js";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ProfileSheet } from "../shared/ProfilePicker.js";
import { Toast, toastDurationMs, useToast } from "../shared/Toast.js";
import { PromptEditor } from "./PromptEditor.js";
import { ResultEditor } from "../shared/ResultEditor.js";
import { useCapsuleHeight } from "./useCapsuleHeight.js";
import { useCapsuleOpenings, useFirstPaint } from "./useCapsuleOpenings.js";
import { useT } from "../shared/i18n.js";
import { ipcFailureMessage } from "../shared/ipc-failure.js";
import { describeQualityVerdict } from "../shared/quality.js";
import {
  AUTO_PROFILE_ID,
  type ProfileCatalogEntry,
  type CapsuleOpenedPayload,
  type RepromptResult,
  type SettingsTabId,
  type UiError,
} from "@/apps/desktop/shared/ipc-contract.js";
import { transition, type CapsuleState } from "@/apps/desktop/shared/capsule-machine.js";
import {
  comparisonEvent,
  keepsComparison,
  NO_COMPARISON,
  preventsBrowserDefault,
  reduceComparison,
  resolveCapsuleKeyDown,
  resolveCapsuleKeyUp,
  wantsComparison,
  type CapsuleIntent,
} from "./keyboard.js";
import { autoApplyDecision, isUserIntervention } from "./auto-apply.js";
import {
  afterCopiedInstead,
  emptyCaptureNotice,
  noticeKey,
  type CapsuleNotice,
} from "./capsule-notice.js";
import { CapsuleNoticeView } from "./CapsuleNotice.js";
import { CapsuleFooter } from "./CapsuleFooter.js";
import { EMPTY_DRAFT, type CapsuleDraft } from "./draft.js";
import { cycleRepromptLevel, offersLowerLevel, type Level } from "./levels.js";

/** Nommé une fois : l'état apparaît dans trois conditions différentes. */
const GENERATING = "generating";

const PROMPT_EMPTY_MESSAGE = "capsule.promptEmpty";
const CORRECTION_PROFILE = "clean";

function offersCorrectionOnly(
  state: CapsuleState,
  picking: boolean,
  result: RepromptResult | null,
): boolean {
  const ready = state === "ready" || state === "comparison";
  if (!ready || picking || result === null) return false;
  return result.profile !== CORRECTION_PROFILE || result.level !== "minimal";
}

interface CapsuleHeaderProps {
  origin: string | null;
  displayedProfile: string | null;
  autoRequested: boolean;
  detecting: boolean;
  closable: boolean;
  onClose(): void;
}

/** La bande du haut : d'où vient le texte, quel profil, et la sortie. */
function CapsuleHeader(props: Readonly<CapsuleHeaderProps>): React.JSX.Element {
  const t = useT();
  return (
    <header className="capsule-band">
      <BrandMark />
      <span className="capsule-origin">
        {props.origin !== null
          ? t("capsule.selectionFrom", { app: props.origin })
          : t("capsule.newReformulation")}
      </span>
      <span className="capsule-profile">
        {props.detecting && (
          <>
            {t("capsule.profile")} <b>auto</b>
            <span className="capsule-profile-note pulse"> · {t("capsule.analysing")}</span>
          </>
        )}
        {props.displayedProfile !== null && (
          <>
            {t("capsule.profile")} <b>{props.displayedProfile}</b>
            {props.autoRequested && (
              <span className="capsule-profile-note"> · {t("capsule.autoDetected")}</span>
            )}
          </>
        )}
      </span>
      {props.closable && (
        <button type="button" className="capsule-key capsule-escape" onClick={props.onClose}>
          <kbd>esc</kbd>
        </button>
      )}
    </header>
  );
}

function CapsuleSource(
  props: Readonly<{
    input: string;
    label: string;
    editLabel: string;
    editable: boolean;
    readOnly: boolean;
    onChange(text: string): void;
    onEditingChange(editing: boolean): void;
  }>,
): React.JSX.Element {
  return (
    <div className="capsule-source">
      <span className="capsule-source-label">{props.label}</span>
      {props.editable ? (
        <PromptEditor
          value={props.input}
          label={props.editLabel}
          readOnly={props.readOnly}
          onChange={props.onChange}
          onEditingChange={props.onEditingChange}
        />
      ) : (
        <span className="capsule-source-text">{props.input}</span>
      )}
    </div>
  );
}

/** What a session starts on: the draft to carry on, or a selection to read. */
function startOf(
  opening: CapsuleOpenedPayload,
  draft: CapsuleDraft,
): { state: CapsuleState; draft: CapsuleDraft } {
  return opening.mode === "input"
    ? { state: "input", draft }
    : { state: "capture", draft: EMPTY_DRAFT };
}

interface CapsuleSessionProps {
  opening: CapsuleOpenedPayload;
  /** What was being written; empty when this opening has nothing to do with it. */
  draft: CapsuleDraft;
  onDraftChange(draft: CapsuleDraft): void;
  profiles: ProfileCatalogEntry[];
}

/**
 * One opening of the capsule, from the shortcut to its end. UI states are
 * driven by the §8.2 state machine — any transition the table refuses is a
 * no-op here. The fidelity verdict always renders BEFORE the rewritten text
 * (§2.5).
 *
 * The displayed profile is never hardcoded (the spike's known bug), but it is
 * not always known at start either: an explicit profile is shown immediately,
 * whereas `auto` is decided by the model during the run and only becomes
 * displayable when the result arrives.
 */
function CapsuleSession(props: Readonly<CapsuleSessionProps>): React.JSX.Element {
  const { opening, draft, onDraftChange, profiles } = props;
  const t = useT();
  const platform = window.reqraft.platform;
  const start = startOf(opening, draft);
  const [state, setState] = useState<CapsuleState>(start.state);
  const [input, setInput] = useState(start.draft.text);
  const [origin, setOrigin] = useState<string | null>(null);
  const [requestedProfile, setRequestedProfile] = useState<string | null>(null);
  const [level, setLevel] = useState<Level>(start.draft.level);
  const [streamed, setStreamed] = useState("");
  const [result, setResult] = useState<RepromptResult | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  /** The error is a refusal for a secret, which the main process can redact. */
  const [canRedactSecrets, setCanRedactSecrets] = useState(false);
  /** L'onglet des Réglages que l'erreur affichée nomme, pour en faire un bouton. */
  const [settingsTab, setSettingsTab] = useState<SettingsTabId | null>(null);
  /**
   * Le texte reçu avant une interruption, ou `null`.
   *
   * §8.2 : un run interrompu après ses premiers mots revient sur `ready` avec
   * ce texte. Sans valeur à part, `ready` n'affichait rien — le champ n'existe
   * que pour un résultat — et ⏎ répondait « échec » sur un écran vide.
   */
  const [partial, setPartial] = useState<string | null>(null);
  const [notice, setNotice] = useState<CapsuleNotice | null>(null);
  /**
   * Profil choisi à la main ; `null` laisse le défaut de la configuration.
   *
   * Un choix fait dans une capsule ne vaut pas pour la capture suivante : sinon
   * « auto » et le profil configuré seraient contournés sans que rien ne le dise.
   */
  const [chosenProfile, setChosenProfile] = useState<string | null>(start.draft.profileId);
  const [picking, setPicking] = useState(false);
  /**
   * Le résultat tel qu'il a été repris, ou `null` s'il n'a pas été touché.
   *
   * Deux valeurs distinctes plutôt qu'une copie initialisée depuis le
   * résultat : `null` dit « rien n'a été modifié », et c'est ce qui permet à
   * l'acceptation de ne rien porter du tout, donc au processus principal
   * d'appliquer exactement le texte qu'il a produit.
   */
  const [edited, setEdited] = useState<string | null>(null);
  /** Le curseur est dans le champ du résultat : la frappe lui appartient. */
  const [editing, setEditing] = useState(false);
  const { toast, show: annoncer, dismiss: fermerAnnonce } = useToast();
  /**
   * Temps écoulé depuis le déclenchement, en millisecondes.
   *
   * Une attente sans repère paraît plus longue qu'elle ne l'est, et rien ne
   * distinguait « le modèle réfléchit » de « c'est bloqué ». La durée finale
   * existait déjà, mais seulement une fois le résultat arrivé — trop tard pour
   * rassurer pendant l'attente.
   */
  const [elapsedMs, setElapsedMs] = useState(0);
  /**
   * Instant du départ, plutôt qu'un simple drapeau « en cours ».
   *
   * Ancré sur `running`, le chrono ne repartait pas si un nouveau
   * déclenchement arrivait pendant qu'un run tournait : il continuait de
   * compter depuis le précédent et annonçait 17 s pour une capture qui venait
   * de commencer.
   */
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const activeRunId = useRef<string | null>(null);
  /** The latest run asked for: the answer to an earlier one no longer counts. */
  const latestStart = useRef(0);
  /** False once the window has moved on to another opening. */
  const isOnScreen = useRef(true);
  /** The text was typed here: neither a selection nor the copied text offered. */
  const isDraft = useRef(opening.mode === "input");
  /**
   * Ouverte par le raccourci de remplacement direct, sans intervention depuis.
   *
   * Une référence et non un état : la désarmer ne doit rien redessiner, et
   * l'effet qui décide la lit au moment où le résultat arrive.
   */
  const autoApplyArmed = useRef(opening.autoApply === true);
  const bodyRef = useRef<HTMLElement | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  /**
   * Ce qui demande la comparaison : `⌥` maintenu, `⌘D` épinglé, ou les deux.
   *
   * Un état plutôt qu'une référence : la machine est réalignée par un effet à
   * partir de cette intention, ce qui rend l'ordre des deux touches sans
   * importance — relâcher `⌥` sur une comparaison épinglée ne la referme pas,
   * et `⌘D` pendant un maintien ne laisse pas la capsule sans issue.
   */
  const [comparison, setComparison] = useState(NO_COMPARISON);
  /** Mirror of `streamed` readable from event callbacks. */
  const streamedRef = useRef("");
  const setStreamedBoth = useCallback((update: (previous: string) => string): void => {
    setStreamed((previous) => {
      const next = update(previous);
      streamedRef.current = next;
      return next;
    });
  }, []);

  const dispatch = useCallback((event: Parameters<typeof transition>[1]) => {
    setState((current) => transition(current, event) ?? current);
  }, []);

  const startRun = useCallback(
    (text: string, chosenLevel: Level, profileId = chosenProfile, redactSecrets = false) => {
      // Entrer dans `analysis` ici, pas chez l'appelant.
      //
      // Trois chemins sur cinq l'oubliaient — ⌘R, ⇥ et la pastille de niveau —
      // et un run parti de `ready` y restait : `run-accepted` était refusé, donc
      // ni barre d'activité, ni texte en cours de réception, ni écran d'erreur
      // si le fournisseur refusait. Seul le résultat final finissait par
      // apparaître, sans rien entre les deux. Depuis `analysis` ou `input`,
      // l'événement est sans effet : la transition a déjà eu lieu.
      dispatch("rerun");
      setStartedAt(Date.now());
      setElapsedMs(0);
      setStreamedBoth(() => "");
      setResult(null);
      setPartial(null);
      setError(null);
      setCanRedactSecrets(false);
      setSettingsTab(null);
      setNotice(null);
      // Une nouvelle génération repart du texte du modèle : garder l'édition
      // précédente ferait copier et remplacer un texte que plus rien à l'écran
      // ne montre.
      setEdited(null);
      setEditing(false);
      activeRunId.current = null;
      latestStart.current += 1;
      const thisStart = latestStart.current;
      window.reqraft
        .startReprompt({
          input: text,
          level: chosenLevel,
          ...(profileId === null ? {} : { profileId }),
          ...(redactSecrets ? { redactSecrets: true } : {}),
        })
        .then((response) => {
          // The capsule moved on before this answer. Following the run would show
          // the previous text; letting it finish would spend tokens for nothing.
          if (latestStart.current !== thisStart) {
            void window.reqraft.cancelReprompt(response.runId);
            return;
          }
          activeRunId.current = response.runId;
          // analysis → run-accepted → generating (§8.2). The event only means
          // the run started: for `auto`, the applied profile is still unknown
          // here and lands with the result.
          setRequestedProfile(response.requestedProfile);
          dispatch("run-accepted");
        })
        .catch((reason: unknown) => {
          if (latestStart.current !== thisStart) return;
          setError({
            title: t("capsule.error"),
            message: ipcFailureMessage(reason),
          });
          dispatch("failed");
        });
    },
    [chosenProfile, dispatch, setStreamedBoth, t],
  );

  /** Stops the run, even one the main process has not answered for yet. */
  const abandonRun = useCallback(() => {
    latestStart.current += 1;
    const runId = activeRunId.current;
    if (runId !== null) void window.reqraft.cancelReprompt(runId);
  }, []);

  // The next opening ends this one. Its run stops, since its result has no
  // screen left, and whatever still answers must not touch a window that now
  // shows something else.
  useEffect(() => {
    isOnScreen.current = true;
    return () => {
      isOnScreen.current = false;
      abandonRun();
    };
  }, [abandonRun]);

  /**
   * Keeps the text for a later capsule, with what was chosen for it, if it was
   * typed here. `EMPTY_DRAFT` once its rewrite is copied or pasted: it has served.
   */
  const keepDraft = useCallback(
    (next: CapsuleDraft) => {
      if (isDraft.current) onDraftChange(next);
    },
    [onDraftChange],
  );

  // Read once: `startRun` changes when the interface texts arrive, and reading
  // the selection again would start a second rewrite.
  const hasReadSelection = useRef(false);
  useEffect(() => {
    if (opening.mode !== "capture" || hasReadSelection.current) return;
    hasReadSelection.current = true;
    window.reqraft
      .captureSelection()
      .then((capture) => {
        if (!isOnScreen.current) return;
        if ("text" in capture) {
          setInput(capture.text);
          setOrigin(capture.sourceApp);
          dispatch("captured");
          startRun(capture.text, "standard", null);
          return;
        }
        // Une capture vide a deux causes très différentes : rien n'était
        // sélectionné, ou macOS a refusé. Seule la seconde demande une
        // action, et elle est invisible si on ne la dit pas. Le texte copié,
        // s'il y en a, est proposé (voir `emptyCaptureNotice`), sauf si le
        // raccourci a été pressé pendant qu'on écrivait : ce texte-là reste.
        const wasWriting = draft.text.trim() !== "";
        if (wasWriting) {
          setInput(draft.text);
          setChosenProfile(draft.profileId);
          setLevel(draft.level);
          isDraft.current = true;
          keepDraft(draft);
        } else {
          setInput(capture.clipboardText ?? "");
        }
        setNotice(emptyCaptureNotice(capture, !wasWriting));
        dispatch("nothing-to-capture");
      })
      .catch(() => {
        dispatch("nothing-to-capture");
      });
  }, [dispatch, draft, keepDraft, opening.mode, startRun]);

  // Run events, filtered by runId; every subscription is removed on unmount
  // (§5.6).
  useEffect(() => {
    const offDelta = window.reqraft.onRunDelta((payload) => {
      if (payload.runId === activeRunId.current) {
        if (streamedRef.current === "") {
          dispatch("first-chunk");
        }
        setStreamedBoth((previous) => previous + payload.chunk);
      }
    });
    const offDone = window.reqraft.onRunDone((payload) => {
      if (payload.runId === activeRunId.current) {
        setResult(payload.result);
        dispatch("result-complete");
      }
    });
    const offError = window.reqraft.onRunError((payload) => {
      if (payload.runId === activeRunId.current) {
        setError(payload.error);
        setCanRedactSecrets(payload.canRedactSecrets === true);
        setSettingsTab(payload.settingsTab ?? null);
        dispatch("failed");
      }
    });
    const offCancelled = window.reqraft.onRunCancelled((payload) => {
      if (payload.runId === activeRunId.current) {
        // §8.2: partial text lands on ready, otherwise the capsule closes.
        if (streamedRef.current === "") {
          window.close();
        } else {
          setPartial(streamedRef.current);
          dispatch("interrupted");
        }
      }
    });
    return () => {
      offDelta();
      offDone();
      offError();
      offCancelled();
    };
  }, [dispatch, setStreamedBoth]);

  /**
   * Un remplacement qui n'a pas eu lieu doit se voir, et laisser la main.
   *
   * `dispatch("accept")` a déjà fait passer la capsule sur `applying`, où le
   * pied ne rend plus aucune touche : sans retour explicite vers `ready`, la
   * fenêtre restait muette et inerte, esc mis à part.
   */
  const echecDuRemplacement = useCallback(
    (reason?: string) => {
      annoncer(
        reason === undefined
          ? t("capsule.replaceFailed")
          : t("capsule.replaceFailedWhy", { reason }),
        "error",
      );
      dispatch("failed");
    },
    [annoncer, dispatch, t],
  );

  /**
   * Le texte à appliquer, ou `undefined` s'il n'a pas été repris.
   *
   * Un résultat vidé n'est pas une reformulation : le laisser partir
   * remplacerait la sélection par rien. Le contrat le refuse déjà côté
   * principal ; le dire ici évite un aller-retour dont le seul résultat serait
   * un échec.
   */
  const texteAAppliquer = useCallback((): { ok: true; text?: string } | { ok: false } => {
    if (edited === null) return { ok: true };
    if (edited.trim() === "") {
      annoncer(t("capsule.editEmpty"), "warning");
      return { ok: false };
    }
    return { ok: true, text: edited };
  }, [annoncer, edited, t]);

  const accept = useCallback(() => {
    const runId = activeRunId.current;
    if (runId === null) {
      return;
    }
    const texte = texteAAppliquer();
    if (!texte.ok) {
      return;
    }
    // La même fenêtre sert à toutes les ouvertures : rouverte avant la fin de
    // ce remplacement, la capsule ne doit ni se fermer ni parler pour lui.
    const encoreCelleCi = (): boolean => isOnScreen.current;
    dispatch("accept");
    window.reqraft
      .acceptResult(runId, "replace", texte.text)
      .then(async ({ applied, reason, permission }) => {
        if (!encoreCelleCi()) return;
        if (applied) {
          keepDraft(EMPTY_DRAFT);
          dispatch("applied");
          window.close();
          return;
        }
        // Floor mode (permissions, Wayland, unknown source app): copy instead
        // of replacing, and say so (§2.6, §5.4). The reason comes from the
        // main process when it has one — « indisponible » alone leaves the
        // user with nothing to act on.
        const copy = await window.reqraft.acceptResult(runId, "copy", texte.text);
        if (!encoreCelleCi()) return;
        if (!copy.applied) {
          // Ni remplacé, ni copié : le résultat est perdu de vue si on ne le
          // dit pas, et la capsule resterait figée sur `applying`.
          echecDuRemplacement(reason);
          return;
        }
        keepDraft(EMPTY_DRAFT);
        const fallback = afterCopiedInstead({ reason, permission }, t);
        if (fallback.kind === "notice") {
          // Une permission refusée bloque chaque remplacement tant qu'elle
          // manque : la capsule la nomme, offre son volet et reste ouverte sur
          // le résultat copié, au lieu de se fermer sous une annonce.
          setNotice(fallback.notice);
          dispatch("failed");
          return;
        }
        const message = fallback.message;
        annoncer(message, "warning");
        dispatch("applied");
        window.setTimeout(() => {
          if (encoreCelleCi()) window.close();
        }, toastDurationMs(message));
      })
      .catch((cause: unknown) => {
        if (!encoreCelleCi()) return;
        echecDuRemplacement(cause instanceof Error ? ipcFailureMessage(cause) : undefined);
      });
  }, [annoncer, dispatch, echecDuRemplacement, keepDraft, t, texteAAppliquer]);

  // Le raccourci de remplacement direct : le résultat part dès qu'il est prêt,
  // sauf s'il demande une relecture ou si quelqu'un a repris la main entre-temps
  // (voir `auto-apply.ts`). Une seule décision par ouverture.
  useEffect(() => {
    if (state !== "ready") return;
    const decision = autoApplyDecision({ armed: autoApplyArmed.current, result });
    if (decision === "wait") return;
    autoApplyArmed.current = false;
    if (decision === "apply") {
      accept();
    } else {
      annoncer(t("capsule.autoApplyReview"), "warning");
    }
  }, [accept, annoncer, result, state, t]);

  // Une vraie frappe ou un clic désarme le remplacement direct : la personne
  // reprend la main, et ⏎ décidera comme dans une capsule ordinaire. En phase
  // de capture, pour passer avant les gestionnaires qui consomment la touche.
  useEffect(() => {
    const disarmOnKey = (event: KeyboardEvent): void => {
      if (isUserIntervention(event)) autoApplyArmed.current = false;
    };
    const disarm = (): void => {
      autoApplyArmed.current = false;
    };
    // Un clic ailleurs déplace le curseur, ou fait passer une autre application
    // devant : collé tout seul, le résultat n'irait plus sur la sélection.
    const disarmOnLeave = (): void => {
      if (!autoApplyArmed.current) return;
      disarm();
      annoncer(t("capsule.autoApplyLeft"), "warning");
    };
    window.addEventListener("keydown", disarmOnKey, true);
    window.addEventListener("pointerdown", disarm, true);
    window.addEventListener("blur", disarmOnLeave);
    return () => {
      window.removeEventListener("keydown", disarmOnKey, true);
      window.removeEventListener("pointerdown", disarm, true);
      window.removeEventListener("blur", disarmOnLeave);
    };
  }, [annoncer, t]);

  const cancelRun = useCallback(() => {
    const runId = activeRunId.current;
    if (runId !== null) {
      void window.reqraft.cancelReprompt(runId);
    }
  }, []);

  const copier = useCallback(() => {
    const runId = activeRunId.current;
    if (runId === null) {
      return;
    }
    const texte = texteAAppliquer();
    if (!texte.ok) {
      return;
    }
    void window.reqraft
      .acceptResult(runId, "copy", texte.text)
      .then(({ applied }) => {
        if (!isOnScreen.current) return;
        if (applied) keepDraft(EMPTY_DRAFT);
        annoncer(
          applied ? t("capsule.copied") : t("clipboard.copyFailed"),
          applied ? "success" : "error",
        );
      })
      .catch(() => {
        annoncer(t("clipboard.copyFailed"), "error");
      });
  }, [annoncer, keepDraft, t, texteAAppliquer]);

  const promptEstVide = input.trim() === "";

  const relancer = useCallback(() => {
    if (promptEstVide) {
      annoncer(t(PROMPT_EMPTY_MESSAGE), "warning");
      return;
    }
    startRun(input, level);
  }, [annoncer, input, level, promptEstVide, startRun, t]);

  const corrigerSeulement = useCallback(() => {
    if (promptEstVide) {
      annoncer(t(PROMPT_EMPTY_MESSAGE), "warning");
      return;
    }
    setChosenProfile(CORRECTION_PROFILE);
    setLevel("minimal");
    startRun(input, "minimal", CORRECTION_PROFILE);
  }, [annoncer, input, promptEstVide, startRun, t]);

  /** ⇥ monte d'un niveau, ⇧⇥ redescend ; le clic n'a pas de modificateur. */
  const changerNiveau = useCallback(
    (direction: 1 | -1) => {
      if (promptEstVide) {
        annoncer(t(PROMPT_EMPTY_MESSAGE), "warning");
        return;
      }
      const next = cycleRepromptLevel(level, direction);
      setLevel(next);
      startRun(input, next);
    },
    [annoncer, input, level, promptEstVide, startRun, t],
  );

  const fermer = useCallback(() => {
    abandonRun();
    setState("closed");
    window.close();
  }, [abandonRun]);

  /**
   * Les Réglages sur l'onglet que l'erreur nomme ; la capsule se retire, comme
   * après le bouton d'une permission refusée : la suite se passe là-bas.
   */
  const ouvrirReglages = useCallback(() => {
    if (settingsTab === null) return;
    window.reqraft
      .openSettings(settingsTab)
      .then(() => {
        window.close();
      })
      .catch((cause: unknown) => {
        annoncer(ipcFailureMessage(cause), "error");
      });
  }, [annoncer, settingsTab]);

  /** Le clic fait ce que ⌘D fait : épingler. Un clic ne se maintient pas. */
  const basculerComparaison = useCallback(() => {
    setComparison((current) => reduceComparison(current, "pin-comparison"));
  }, []);

  /**
   * L'édition ne retient les touches que là où le champ existe.
   *
   * Un champ démonté n'émet pas toujours son `blur` : `editing` pourrait
   * rester vrai après une relance, et la capsule serait sourde à ⏎, ⌘C et ⌘R
   * sans que rien à l'écran ne l'explique. Croiser avec l'état rend cette
   * survivance sans effet.
   */
  const contexteClavier = useMemo(
    () => ({
      state,
      editing: editing && state === "ready",
      picking,
      canOpenSettings: settingsTab !== null,
    }),
    [state, editing, picking, settingsTab],
  );

  // Keyboard: ⏎ remplacer, ⌥ comparer (maintenu), ⌘D comparer (épinglé),
  // ⌘C copier, ⌘R relancer, ⇥/⇧⇥ niveau, esc fermer, ⌘. interrompre.
  //
  // Quelle frappe fait quoi est décidé dans `keyboard.ts`, hors du DOM : c'est
  // la seule forme sous laquelle la règle est testable ici, la suite tournant
  // sans environnement DOM.
  useEffect(() => {
    const executer: Record<CapsuleIntent, () => void> = {
      close: fermer,
      cancel: cancelRun,
      accept,
      copy: copier,
      rerun: relancer,
      "level-next": () => {
        changerNiveau(1);
      },
      "level-previous": () => {
        changerNiveau(-1);
      },
      // Les trois commandes de comparaison ne dispatchent rien elles-mêmes :
      // elles ne font qu'écrire l'intention, qu'un effet aligne sur la machine.
      "hold-comparison": () => {
        setComparison((current) => reduceComparison(current, "hold-comparison"));
      },
      "release-comparison": () => {
        setComparison((current) => reduceComparison(current, "release-comparison"));
      },
      "pin-comparison": basculerComparaison,
      "open-settings": ouvrirReglages,
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      // La cible DOM est la vérité au moment exact de la frappe. L'état React
      // reste utile pour figer la géométrie, mais il peut avoir un rendu de
      // retard après un focus programmatique : dans cet intervalle, ⌘R tapé
      // dans le champ ne doit surtout pas devenir une relance.
      const target = event.target;
      // Entrée sur un bouton active ce bouton ; elle ne remplace pas aussi la sélection.
      if (
        event.key === "Enter" &&
        target instanceof HTMLElement &&
        target.closest("button") !== null
      )
        return;
      const eventComesFromEditor =
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      const keyboardContext = {
        ...contexteClavier,
        editing: contexteClavier.editing || eventComesFromEditor,
      };
      // Couper le navigateur d'abord, et sur la frappe : une répétition de ⌘D
      // n'a plus de commande à exécuter mais reste une frappe de la capsule.
      if (preventsBrowserDefault(event, keyboardContext, platform)) event.preventDefault();
      const intent = resolveCapsuleKeyDown(event, keyboardContext, platform);
      if (intent !== null) executer[intent]();
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      const intent = resolveCapsuleKeyUp(event);
      if (intent !== null) executer[intent]();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    contexteClavier,
    accept,
    basculerComparaison,
    cancelRun,
    changerNiveau,
    copier,
    fermer,
    ouvrirReglages,
    relancer,
    platform,
  ]);

  /**
   * La machine suit l'intention de comparaison, et l'intention suit la machine.
   *
   * Le second sens est celui qui manquait à `⌘D` : une comparaison épinglée
   * n'est vraie que tant que l'« avant » affiché est l'entrée du résultat
   * montré. Une nouvelle capture, une nouvelle génération, une fermeture ou un
   * remplacement appliqué font sortir de ces états — et l'épinglage part avec,
   * au lieu de rouvrir la comparaison sur le run suivant.
   */
  useEffect(() => {
    if (!keepsComparison(state)) {
      setComparison(NO_COMPARISON);
      return;
    }
    const event = comparisonEvent(state, wantsComparison(comparison));
    if (event !== null) dispatch(event);
  }, [state, comparison, dispatch]);

  // Choisir un profil a un sens avant de lancer, et devant un résultat qu'on
  // peut relancer autrement. Pendant le travail, non.
  const profilChoisissable =
    profiles.length > 0 && (state === "input" || state === "ready" || state === "comparison");

  const running = state === GENERATING || state === "streaming" || state === "analysis";

  // La fenêtre suit le contenu, mais seulement quand le contenu s'est posé :
  // ni pendant le streaming, ni pendant la frappe. Voir `useCapsuleHeight`.
  useCapsuleHeight({ state, picking, editing, result, notice: noticeKey(notice, t), error });

  // Un résultat long peut laisser le corps défilé très bas. La comparaison
  // est une nouvelle lecture : elle doit toujours commencer par l'« avant »,
  // pas hériter de la position du champ qui vient d'être démonté.
  useLayoutEffect(() => {
    if (state === "comparison" && bodyRef.current !== null) {
      bodyRef.current.scrollTop = 0;
    }
  }, [state]);

  // A text found again, or the copied one, is there to be carried on: the caret
  // goes after it. A field that appears filled leaves it before.
  useLayoutEffect(() => {
    if (state !== "input" || picking) return;
    const field = fieldRef.current;
    field?.setSelectionRange(field.value.length, field.value.length);
  }, [state, picking]);

  useEffect(() => {
    if (!running || startedAt === null) {
      return undefined;
    }
    // 100ms : le dixième de seconde change à l'écran sans faire travailler le
    // rendu plus que nécessaire.
    const timer = setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => {
      clearInterval(timer);
    };
  }, [running, startedAt]);

  const showResult =
    (state === "ready" || state === "comparison" || state === "applying") && result !== null;
  const finalResult = showResult ? result : null;
  /**
   * Le texte qui fait foi : celui affiché, repris ou non.
   *
   * Une seule valeur pour l'affichage, la copie, le remplacement et le « + »
   * de la comparaison. Deux sources — le résultat du modèle d'un côté,
   * l'édition de l'autre — feraient tôt ou tard copier autre chose que ce que
   * la comparaison montre.
   */
  const finalText = edited ?? result?.rewritten ?? partial ?? "";
  /** Un texte à montrer devant `ready` : un résultat, ou ce qu'un run interrompu avait reçu. */
  const hasText = result !== null || partial !== null;
  const promptEditable = state === "ready" || state === "applying";
  const promptVisibleOutsideComparison = state !== "input" && state !== "comparison";
  const promptVisible = promptVisibleOutsideComparison && (input !== "" || promptEditable);

  const verdict =
    finalResult === null ? null : describeQualityVerdict(finalResult, finalText, t, input);
  const canCorrectOnly = offersCorrectionOnly(state, picking, result);

  // `result.profile` is the profile actually applied and outranks anything
  // known at start. Until it arrives, an explicit request is already its own
  // answer, while `auto` has none to show yet.
  const autoRequested = requestedProfile === AUTO_PROFILE_ID;
  const appliedProfile = result?.profile ?? null;
  const displayedProfile = appliedProfile ?? (autoRequested ? null : requestedProfile);
  // Ce qui s'applique, pas ce qui a été demandé : afficher « auto » pendant
  // que l'en-tête annonce « clean » donnerait deux vérités côte à côte.
  const profilAffiche = chosenProfile ?? displayedProfile ?? AUTO_PROFILE_ID;
  const awaitingDetection = autoRequested && appliedProfile === null;

  const choisirProfil = useCallback(
    (id: string) => {
      setChosenProfile(id);
      setPicking(false);
      // Depuis un résultat, le choix se voit tout de suite : le relancer est
      // ce que « changer de profil » veut dire à ce moment-là.
      if (state !== "ready" && state !== "comparison") {
        keepDraft({ text: input, profileId: id, level });
        return;
      }
      if (promptEstVide) {
        annoncer(t(PROMPT_EMPTY_MESSAGE), "warning");
        return;
      }
      startRun(input, level, id);
    },
    [annoncer, input, keepDraft, level, promptEstVide, startRun, state, t],
  );

  return (
    <main
      className="capsule"
      // By hand, from a result on screen: the text has served as with the command.
      onCopy={() => {
        if (hasText) keepDraft(EMPTY_DRAFT);
      }}
    >
      <CapsuleHeader
        origin={origin}
        displayedProfile={displayedProfile}
        autoRequested={autoRequested}
        detecting={running && awaitingDetection}
        closable={state === "input"}
        onClose={fermer}
      />
      {(running || state === "capture") && <div className="capsule-bar" aria-hidden="true" />}

      {picking ? (
        <ProfileSheet
          entries={profiles}
          selectedId={chosenProfile ?? displayedProfile ?? AUTO_PROFILE_ID}
          onSelect={choisirProfil}
          onClose={() => {
            setPicking(false);
          }}
          onManage={() => void window.reqraft.openSettings()}
        />
      ) : (
        <section
          ref={bodyRef}
          className={state === "input" ? "capsule-body capsule-flush" : "capsule-body"}
        >
          {/* Un bloc intrinsèque autour du corps : c'est lui qu'on mesure pour
              décider de la hauteur de la fenêtre. `.capsule-body` est le
              `flex: 1` de la capsule et rend toujours la place qu'on lui a
              laissée, donc la capsule ne rétrécirait jamais. */}
          <div className="capsule-content">
            {state === "input" && (
              <>
                <textarea
                  ref={fieldRef}
                  className="capsule-input"
                  placeholder={t("capsule.placeholder")}
                  value={input}
                  rows={4}
                  autoFocus
                  onChange={(event) => {
                    const text = event.target.value;
                    setInput(text);
                    isDraft.current = true;
                    keepDraft({ text, profileId: chosenProfile, level });
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      (platform === "darwin" ? event.metaKey : event.ctrlKey) &&
                      input.trim() !== ""
                    ) {
                      dispatch("submitted");
                      startRun(input, level);
                    }
                  }}
                />
              </>
            )}

            {promptVisible && (
              <CapsuleSource
                input={input}
                label={t("capsule.before")}
                editLabel={t("capsule.editPromptLabel")}
                editable={promptEditable}
                readOnly={state === "applying"}
                onChange={(text) => {
                  setInput(text);
                  keepDraft({ text, profileId: chosenProfile, level });
                }}
                onEditingChange={setEditing}
              />
            )}

            {state === "capture" && <p className="muted">{t("capsule.readingSelection")}</p>}

            {state === "analysis" && <p className="muted">{t("capsule.analysingIntent")}</p>}

            {state === GENERATING && (
              <p className="muted">
                {displayedProfile !== null
                  ? t("capsule.detectedPreparing", { profile: displayedProfile })
                  : t("capsule.preparing")}
              </p>
            )}

            {state === "streaming" && (
              <pre className="capsule-stream">
                {streamed}
                <span className="caret" aria-hidden="true" />
              </pre>
            )}

            {(state === "ready" || state === "applying") && hasText && (
              <ResultEditor
                value={finalText}
                label={t("capsule.editLabel")}
                surfaceClassName="capsule-result"
                // Une fois l'acceptation partie, le texte est celui qui part.
                readOnly={state === "applying"}
                onChange={setEdited}
                onEditingChange={setEditing}
              />
            )}

            {state === "comparison" && hasText && (
              <div className="capsule-diff">
                <div className="diff-before">− {input}</div>
                <div className="diff-after">+ {finalText}</div>
              </div>
            )}

            {state === "error" && error !== null && (
              <div role="alert">
                <div className="error-title">× {error.title}</div>
                <p className="error-detail">{error.message}</p>
                {error.nextAction !== undefined && <p className="muted">{error.nextAction}</p>}
              </div>
            )}

            <CapsuleNoticeView
              notice={notice}
              onSettingsOpened={() => {
                window.close();
              }}
              onOpenFailed={(message) => {
                annoncer(message, "error");
              }}
            />
          </div>
        </section>
      )}

      <div className="capsule-bottom">
        <CapsuleFooter
          platform={platform}
          state={state}
          canLowerLevel={offersLowerLevel(result, level)}
          comparisonPinned={comparison.pinned}
          running={running}
          elapsedMs={elapsedMs}
          finalResult={finalResult}
          verdictLabel={verdict?.label ?? ""}
          verdictDetail={verdict?.detail ?? ""}
          verdictItems={verdict?.items ?? []}
          verdictTone={verdict?.tone ?? "good"}
          canCorrectOnly={canCorrectOnly}
          canRedactSecrets={canRedactSecrets}
          partial={partial !== null && finalResult === null}
          settingsTab={settingsTab}
          profileLabel={profilAffiche}
          pickable={profilChoisissable}
          onPick={() => {
            setPicking(true);
          }}
          onRedactSecrets={() => {
            // The same request as the refused one, with the secrets masked.
            startRun(input, level, chosenProfile, true);
          }}
          onCycleLevel={() => {
            const next = cycleRepromptLevel(level, 1);
            setLevel(next);
            keepDraft({ text: input, profileId: chosenProfile, level: next });
          }}
          level={level}
          onSubmit={() => {
            if (input.trim() === "") return;
            dispatch("submitted");
            startRun(input, level);
          }}
          onAccept={accept}
          onCompare={basculerComparaison}
          onCopy={copier}
          onRerun={relancer}
          onCorrectOnly={corrigerSeulement}
          onLevel={() => {
            changerNiveau(1);
          }}
          onLowerLevel={() => {
            changerNiveau(-1);
          }}
          onCancel={cancelRun}
          onOpenSettings={ouvrirReglages}
          onClose={fermer}
        />

        {/* Ancré au pied lui-même : sa hauteur peut changer sans que le toast
            repose sur une constante qui finira par devenir fausse. */}
        <Toast toast={toast} onDismiss={fermerAnnonce} />
      </div>
    </main>
  );
}

/**
 * The capsule (DESKTOP.md lot 3): the product's main surface.
 *
 * One window serves every opening: it is hidden between two of them, never
 * destroyed. Each opening gets a session of its own (`key`), so nothing of the
 * previous one can show up in it: not a text, a profile, an announcement, an
 * open list, nor the answer of a run started before. Resetting each piece of
 * state by hand left some behind.
 *
 * Only what someone was writing outlives a session. It is kept here.
 */
export function App(): React.JSX.Element {
  const [session, setSession] = useState<{
    opening: CapsuleOpenedPayload;
    startsFromDraft: boolean;
  } | null>(null);
  const [draft, setDraft] = useState<CapsuleDraft>(EMPTY_DRAFT);
  const [profiles, setProfiles] = useState<ProfileCatalogEntry[]>([]);
  /** The text of the session on screen is the draft, not a selection. */
  const showsDraft = useRef(false);

  const open = useCallback((opening: CapsuleOpenedPayload) => {
    const isInterrupted = opening.wasOnScreen === true && showsDraft.current;
    showsDraft.current = opening.mode === "input";
    setSession({ opening, startsFromDraft: showsDraft.current || isInterrupted });
  }, []);
  useCapsuleOpenings(open);
  useFirstPaint(session?.opening.id ?? null);

  const changeDraft = useCallback((next: CapsuleDraft) => {
    showsDraft.current = true;
    setDraft(next);
  }, []);

  useEffect(() => {
    // Des fichiers sur disque : un catalogue illisible ne doit pas empêcher la
    // capsule de fonctionner, elle se passera simplement du sélecteur.
    window.reqraft
      .profileCatalog()
      .then((catalog) => {
        setProfiles(catalog.entries);
      })
      .catch(() => {
        setProfiles([]);
      });
  }, []);

  // Before the first opening the window is hidden: nothing to show or to read.
  if (session === null) return <main className="capsule" />;
  return (
    <CapsuleSession
      key={session.opening.id}
      opening={session.opening}
      draft={session.startsFromDraft ? draft : EMPTY_DRAFT}
      onDraftChange={changeDraft}
      profiles={profiles}
    />
  );
}
