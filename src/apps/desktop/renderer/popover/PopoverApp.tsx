import {
  REPROMPT_LEVEL_IDS,
  type AppWindowDraft,
  type AppWindowSession,
  type RepromptResult,
} from "@/apps/desktop/shared/ipc-contract.js";
import { Maximize2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../shared/i18n.js";
import { ipcFailureMessage } from "../shared/ipc-failure.js";
import { ProfileSheet } from "../shared/ProfilePicker.js";
import { ResultEditor } from "../shared/ResultEditor.js";
import { announceCopiedByHand, takenFromResult } from "../shared/copied-result.js";
import {
  CAPSULE_SHORTCUTS,
  formatCapsuleShortcut,
  hasPrimaryModifier,
} from "../shared/shortcut-labels.js";
import { Toast, useToast } from "../shared/Toast.js";
import { existingProfile, useProfiles } from "../shared/useProfiles.js";
import { WindowTitleBar } from "../shared/WindowTitleBar.js";
import { PanelNews } from "./PanelNews.js";

type Level = (typeof REPROMPT_LEVEL_IDS)[number];

export interface PopoverAppProps {
  /**
   * `panel` : accroché à l'icône, 320 × 260. `window` : la fenêtre Requigami, le
   * même contenu dans une fenêtre ordinaire, que l'on agrandit à son gré.
   */
  layout?: "panel" | "window";
}

/**
 * A failed run, as the panel shows it: its title, what went wrong, what to do.
 *
 * It stands where the result would: without the title, it read like one.
 *
 * Every next action is shown: the main process words them for a window — a
 * Settings tab or the redact action, never an `rp` command or a CLI flag.
 * Under the message they scroll with the content zone, so the footer stays
 * where it is.
 */
interface Failure {
  title?: string;
  message: string;
  nextAction?: string;
  /** A refusal over a secret: the footer offers « Redact and continue ». */
  canRedactSecrets?: boolean;
}

/**
 * Le curseur est-il dans un champ de saisie ?
 *
 * Le popover a deux champs, le prompt et le résultat, et ni l'un ni l'autre ne
 * doit se faire confisquer ⌘C, ⌘A ou ⌘V. Poser la question au DOM plutôt qu'à
 * un état React évite qu'un `blur` non émis — un champ démonté par une relance,
 * par exemple — laisse le popover se croire en édition.
 */
function dansUnChamp(node: Element | null): node is HTMLTextAreaElement | HTMLInputElement {
  return node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement;
}

/** Du texte est-il sélectionné à l'écran, hors champ de saisie ? */
function selectionEnCours(): boolean {
  const selection = window.getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString() !== "";
}

/**
 * Popover (DESKTOP.md lot 4): the level-2 surface, for when there is no
 * selection. Write or paste, pick a profile and a level, ⌘⏎ reformulates;
 * the last result waits here. Same engine path as the capsule — everything
 * goes through the IPC bridge.
 *
 * Le prompt et le résultat sont modifiables comme dans la capsule, et pour la
 * même raison : ce qui est affiché est ce qui part. Le résultat réutilise
 * `ResultEditor`, la pièce de la capsule ; le prompt reste le champ de
 * composition du panneau, déjà sans cadre, sans fond et sans halo — un second
 * composant n'ajouterait qu'une deuxième façon d'écrire la même chose.
 *
 * La géométrie du panneau est fixe : 320 × 260, non redimensionnable. Seule la
 * zone centrale défile, le pied ne bouge pas, et rien de ce qui suit ne doit
 * rendre une action inatteignable.
 *
 * La fenêtre Requigami monte ce même composant : mêmes champs, mêmes commandes,
 * mêmes raccourcis. Elle n'ajoute que ce qu'une vraie fenêtre demande — sa
 * barre de titre sous macOS, et une place pour le résultat avant qu'il
 * n'existe — et la feuille de style la met en page pour sa taille.
 */
export function PopoverApp(props: Readonly<PopoverAppProps>): React.JSX.Element {
  const inWindow = props.layout === "window";
  const t = useT();
  const platform = window.requigami.platform;
  const [input, setInput] = useState("");
  const { entries: profiles, defaultProfile } = useProfiles();
  /** The profile chosen here, or `null`: the default one, which the request does not name. */
  const [chosenProfile, setChosenProfile] = useState<string | null>(null);
  const profileId = existingProfile(chosenProfile, profiles);
  const shownProfile = profileId ?? defaultProfile;
  // The list replaces the body rather than floating over it: the window is
  // 320×260 and not resizable, so an overlay would be cut off by its edge.
  const [picking, setPicking] = useState(false);
  const [level, setLevel] = useState<Level>("standard");
  const [running, setRunning] = useState(false);
  const [streamed, setStreamed] = useState("");
  /** The run was interrupted: `streamed` is what it had already written. */
  const [interrupted, setInterrupted] = useState(false);
  const [lastResult, setLastResult] = useState<RepromptResult | null>(null);
  /**
   * Le résultat tel qu'il a été repris, ou `null` s'il n'a pas été touché.
   *
   * Deux valeurs plutôt qu'une copie initialisée depuis le résultat, comme dans
   * la capsule : `null` dit « rien n'a été modifié », et c'est ce qui permet à
   * la copie de ne rien porter, donc au processus principal de copier
   * exactement le texte qu'il a produit.
   */
  const [edited, setEdited] = useState<string | null>(null);
  const [failed, setFailed] = useState<Failure | null>(null);
  const activeRunId = useRef<string | null>(null);
  /** The interruption was asked for before the page knew which run it was. */
  const interruptionDemandee = useRef(false);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { toast, show: annoncer, dismiss: fermerAnnonce } = useToast();

  /** The text of an interrupted run, incomplete, or `null`. */
  const partial = interrupted && streamed !== "" ? streamed : null;
  /** Le texte qui fait foi : celui affiché, repris ou non. */
  const finalText = edited ?? lastResult?.rewritten ?? partial ?? "";
  const resultatVisible = !running && (lastResult !== null || partial !== null);
  const estVide = !running && input.trim() === "" && finalText.trim() === "";
  // Lu par une écoute posée une seule fois, au montage.
  const videRef = useRef(estVide);
  useLayoutEffect(() => {
    videRef.current = estVide;
  }, [estVide]);

  useEffect(() => {
    const offDelta = window.requigami.onRunDelta((payload) => {
      if (payload.runId === activeRunId.current) {
        setStreamed((previous) => (payload.replaces ? "" : previous) + payload.chunk);
      }
    });
    const offDone = window.requigami.onRunDone((payload) => {
      if (payload.runId === activeRunId.current) {
        setLastResult(payload.result);
        setRunning(false);
      }
    });
    const offError = window.requigami.onRunError((payload) => {
      if (payload.runId === activeRunId.current) {
        setFailed({
          title: payload.error.title,
          message: payload.error.message,
          nextAction: payload.error.nextAction,
          canRedactSecrets: payload.canRedactSecrets === true,
        });
        setRunning(false);
      }
    });
    // Interrupted here, or by closing the window: the text already received stays.
    const offCancelled = window.requigami.onRunCancelled((payload) => {
      if (payload.runId === activeRunId.current) {
        setInterrupted(true);
        setRunning(false);
      }
    });
    return () => {
      offDelta();
      offDone();
      offError();
      offCancelled();
    };
  }, []);

  /**
   * La fenêtre reprend ce que le panneau lui a confié : une fois en se montant,
   * puis chaque fois qu'il lui propose son texte et qu'elle est vide.
   *
   * L'écoute est posée avant la demande : le processus principal ne propose
   * rien à une fenêtre qui n'a pas encore demandé sa reprise.
   *
   * Sans garde de démontage : la reprise est consommée par la demande elle-même,
   * et l'abandonner pour un démontage la perdrait pour de bon.
   */
  useEffect(() => {
    if (!inWindow) return undefined;
    const reprendre = (session: AppWindowSession | null): void => {
      if (session === null) return;
      activeRunId.current = session.result?.runId ?? null;
      setInput(session.input);
      setChosenProfile(session.profileId ?? null);
      setLevel(session.level);
      setStreamed(session.result?.partial ?? "");
      setInterrupted(session.result?.partial !== undefined);
      setFailed(null);
      setLastResult(session.result?.result ?? null);
      setEdited(session.result?.edited ?? null);
      setPicking(false);
    };
    const signaler = (reason: unknown): void => {
      setFailed({ message: ipcFailureMessage(reason) });
    };
    const offOffered = window.requigami.onAppWindowOffered(() => {
      window.requigami.answerAppWindowOffer(videRef.current).then(reprendre).catch(signaler);
    });
    window.requigami.appWindowPending().then(reprendre).catch(signaler);
    return offOffered;
  }, [inWindow]);

  const signalerEchec = useCallback(() => {
    annoncer(t("settings.remedy.actionFailed"), "error");
  }, [annoncer, t]);

  const arreter = useCallback(
    (runId: string) => {
      window.requigami.cancelReprompt(runId).catch(signalerEchec);
    },
    [signalerEchec],
  );

  const ouvrirReglages = useCallback(() => {
    window.requigami.openSettings().catch(signalerEchec);
  }, [signalerEchec]);

  /**
   * Interrupts the run in progress, the way the capsule does.
   *
   * The main process may not have said yet which run this is: the request then
   * leaves with its answer, or the button would do nothing.
   */
  const interrompre = useCallback(() => {
    interruptionDemandee.current = true;
    if (activeRunId.current !== null) arreter(activeRunId.current);
  }, [arreter]);

  const lancer = useCallback(
    (redactSecrets: boolean) => {
      if (running) {
        return;
      }
      // Un bouton qui ne fait rien ressemble à une panne. Le dire coûte une
      // annonce et évite de chercher pourquoi ⌘⏎ est resté sans effet.
      if (input.trim() === "") {
        annoncer(t("capsule.promptEmpty"), "warning");
        return;
      }
      // Une nouvelle génération repart du texte du modèle : garder le résultat
      // précédent, ou sa reprise, ferait copier un texte que plus rien à l'écran
      // ne montre — et laisserait l'ancien résultat sous un écran d'erreur.
      activeRunId.current = null;
      interruptionDemandee.current = false;
      setStreamed("");
      setInterrupted(false);
      setFailed(null);
      setLastResult(null);
      setEdited(null);
      setRunning(true);
      window.requigami
        .startReprompt({
          input,
          ...(profileId === null ? {} : { profileId }),
          level,
          ...(redactSecrets ? { redactSecrets: true } : {}),
        })
        .then(({ runId }) => {
          activeRunId.current = runId;
          if (interruptionDemandee.current) arreter(runId);
        })
        .catch((reason: unknown) => {
          setRunning(false);
          setFailed({ message: ipcFailureMessage(reason) });
        });
    },
    [annoncer, arreter, input, profileId, level, running, t],
  );

  const run = useCallback(() => {
    lancer(false);
  }, [lancer]);

  /**
   * Continue dans la fenêtre Requigami, avec le texte, le profil, le niveau et
   * le résultat.
   *
   * Quand la fenêtre les a pris, le panneau les laisse : deux copies du même
   * texte divergeraient à la première frappe, et le résultat appartient
   * désormais au run de la fenêtre. Quand elle a déjà quelque chose, elle garde
   * le sien et le panneau le sien, en le disant : resté muet, le bouton aurait
   * l'air en panne. Un panneau vide, lui, n'a rien à garder, et la montre.
   * Pendant une génération le bouton attend : le texte reçu arrive ici, pas
   * là-bas.
   */
  const continuerEnFenetre = useCallback(() => {
    if (running) return;
    const vide = estVide;
    const draft: AppWindowDraft = {
      input,
      ...(profileId === null ? {} : { profileId }),
      level,
      ...(edited === null ? {} : { edited }),
    };
    window.requigami
      .openAppWindow(draft)
      .then(async ({ moved }) => {
        if (!moved) {
          if (vide) await window.requigami.openAppWindow();
          else annoncer(t("popover.windowBusy"), "warning");
          return;
        }
        activeRunId.current = null;
        // Écrit pendant que la fenêtre se chargeait, un texte reste ici.
        setInput((current) => (current === input ? "" : current));
        setStreamed("");
        setInterrupted(false);
        setFailed(null);
        setLastResult(null);
        setEdited(null);
      })
      .catch((reason: unknown) => {
        annoncer(ipcFailureMessage(reason), "error");
      });
  }, [annoncer, edited, estVide, input, level, profileId, running, t]);

  /**
   * Le texte à copier, ou `undefined` s'il n'a pas été repris.
   *
   * Un résultat vidé n'est pas une reformulation : le copier écraserait le
   * presse-papiers par rien, sans que le geste ait l'air d'avoir échoué.
   */
  const copier = useCallback(() => {
    const runId = activeRunId.current;
    if (runId === null || !resultatVisible) {
      return;
    }
    if (edited !== null && edited.trim() === "") {
      annoncer(t("popover.resultEmpty"), "warning");
      return;
    }
    void window.requigami
      .acceptResult(runId, "copy", edited ?? undefined)
      .then(({ applied }) => {
        annoncer(
          applied ? t("popover.copied") : t("clipboard.copyFailed"),
          applied ? "success" : "error",
        );
      })
      .catch(() => {
        annoncer(t("clipboard.copyFailed"), "error");
      });
  }, [annoncer, edited, resultatVisible, t]);

  /**
   * Les raccourcis du panneau, posés sur la fenêtre plutôt que sur un champ.
   *
   * ⌘⏎ doit relancer depuis n'importe où, y compris depuis le résultat que
   * l'on vient de corriger. ⌘C ne prend le relais que là où il ne prive
   * personne de rien : hors d'un champ et sans sélection en cours — sinon
   * copier « le résultat » remplacerait les trois mots que l'on venait de
   * sélectionner. `esc` fait sortir du champ sans rien jeter : le texte repris
   * reste tel quel, et les commandes du popover redeviennent disponibles.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // Interrupting waits for nothing else, the list of profiles included.
      if (running && event.key === "." && hasPrimaryModifier(event, platform)) {
        event.preventDefault();
        interrompre();
        return;
      }
      // La feuille des profils a ses propres touches, et remplace le corps.
      if (picking) return;
      const cible = document.activeElement;
      if (event.key === "Escape") {
        if (dansUnChamp(cible)) {
          event.preventDefault();
          cible.blur();
        }
        return;
      }
      if (!hasPrimaryModifier(event, platform)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        run();
        return;
      }
      if (event.key.toLowerCase() === "c" && !dansUnChamp(cible) && !selectionEnCours()) {
        event.preventDefault();
        copier();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [copier, interrompre, picking, platform, run, running]);

  /**
   * Une génération est une nouvelle lecture : elle commence par son début.
   *
   * Un résultat long laisse la zone centrale défilée très bas. Sans cette
   * remise à zéro, la génération suivante s'ouvrait au milieu de son texte —
   * la position d'un résultat que plus rien à l'écran ne montre.
   */
  useLayoutEffect(() => {
    if (contentRef.current !== null) contentRef.current.scrollTop = 0;
  }, [lastResult, running]);

  const selectedProfile = profiles.find((entry) => entry.id === shownProfile);
  // Rien en cours ni à lire. Dans la fenêtre, la place du résultat existe avant
  // lui : elle dit ce qui viendra s'y poser, au lieu d'une moitié de fenêtre
  // muette. Dans le panneau, elle sert à dire ce qui est nouveau.
  const placeLibre = !running && failed === null && !resultatVisible;
  const titleBar = inWindow ? <WindowTitleBar /> : null;

  if (picking) {
    return (
      <main className={inWindow ? "popover popover-window popover-window-picking" : "popover"}>
        {titleBar}
        <ProfileSheet
          entries={profiles}
          selectedId={shownProfile}
          onSelect={(id) => {
            // Volontairement sans relance, contrairement à la capsule : ici le
            // profil se choisit avant d'écrire, et relancer jetterait le
            // résultat que l'on est peut-être en train de corriger.
            setChosenProfile(id);
            setPicking(false);
          }}
          onClose={() => {
            setPicking(false);
          }}
          onManage={ouvrirReglages}
        />
        <Toast toast={toast} onDismiss={fermerAnnonce} />
        <footer className="popover-footer">
          <span>
            <kbd>↑↓</kbd> {t("popover.browse")} · <kbd>⏎</kbd> {t("popover.choose")} ·{" "}
            <kbd>esc</kbd> {t("popover.back")}
          </span>
        </footer>
      </main>
    );
  }

  const takeByHand = (event: React.ClipboardEvent): void => {
    const taken = takenFromResult(event.target);
    if (taken !== null) announceCopiedByHand(taken);
  };

  return (
    <main
      className={inWindow ? "popover popover-window" : "popover"}
      onCopy={takeByHand}
      onCut={takeByHand}
    >
      {titleBar}
      <div className="popover-input-zone">
        <textarea
          className="popover-input"
          aria-label={t("popover.promptLabel")}
          placeholder={t("popover.placeholder")}
          rows={2}
          value={input}
          autoFocus
          onChange={(event) => {
            setInput(event.target.value);
          }}
        />
      </div>

      <div className="popover-controls">
        {/* Le même bouton que dans la capsule : un seul contrôle de profil
            dans toute l'application, pas un par surface. */}
        <button
          type="button"
          className="profile-chip profile-chip-pick"
          title={t("capsule.changeProfile")}
          onClick={() => {
            setPicking(true);
          }}
        >
          {selectedProfile?.name ?? shownProfile}
        </button>
        <button
          type="button"
          className="level-toggle"
          title={t("capsule.levelTitle")}
          onClick={() => {
            const nextIndex = (REPROMPT_LEVEL_IDS.indexOf(level) + 1) % REPROMPT_LEVEL_IDS.length;
            setLevel(REPROMPT_LEVEL_IDS[nextIndex] ?? "standard");
          }}
        >
          {level}
        </button>
        {/* Le panneau reste petit et au-dessus de tout : la fenêtre, elle, se
            redimensionne, passe derrière les autres, et reprend ce qui est en
            cours. */}
        {!inWindow && (
          <button
            type="button"
            className="popover-open-window"
            title={t("popover.openWindow")}
            aria-label={t("popover.openWindow")}
            disabled={running}
            onClick={continuerEnFenetre}
          >
            <Maximize2 size={12} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="popover-content" ref={contentRef}>
        {placeLibre && !inWindow && <PanelNews />}

        {placeLibre && inWindow && (
          <div className="popover-section">
            <p className="popover-placeholder">{t("popover.resultPlaceholder")}</p>
          </div>
        )}

        {running && (
          <div className="popover-section">
            <div className="popover-label">{t("popover.receiving")}</div>
            <p className="popover-result">
              {streamed}
              <span className="caret" aria-hidden="true" />
            </p>
          </div>
        )}

        {failed !== null && (
          <div className="popover-section" role="alert">
            <div className="error-title">× {failed.title ?? t("capsule.error")}</div>
            <p className="error-detail">{failed.message}</p>
            {failed.nextAction !== undefined && (
              <p className="error-detail muted">{failed.nextAction}</p>
            )}
          </div>
        )}

        {resultatVisible && (
          <div className="popover-section">
            {partial === null ? (
              <div className="popover-label">{t("popover.lastResult")}</div>
            ) : (
              <p className="popover-partial muted">{t("capsule.partialResult")}</p>
            )}
            <ResultEditor
              value={finalText}
              label={t("popover.resultLabel")}
              readOnly={false}
              surfaceClassName="popover-result"
              onChange={setEdited}
            />
          </div>
        )}
      </div>

      {/* Hors du contenu : l'annonce ne défile pas avec le résultat, ne
          déplace rien, et se pose au-dessus du pied sans le recouvrir. */}
      <Toast toast={toast} onDismiss={fermerAnnonce} />

      <footer className="popover-footer">
        {resultatVisible && (
          <button type="button" className="capsule-key key-primary popover-copy" onClick={copier}>
            <kbd>{formatCapsuleShortcut(CAPSULE_SHORTCUTS.copy, platform)}</kbd>
            {t("popover.copy")}
          </button>
        )}
        {/* Dans le pied et non sous le message : le panneau ne grandit pas,
            et sous l'explication le bouton passait sous la ligne de flottaison. */}
        {failed?.canRedactSecrets === true && (
          <button
            type="button"
            className="capsule-key key-primary"
            onClick={() => {
              lancer(true);
            }}
          >
            {t("capsule.redactAndContinue")}
          </button>
        )}
        {/* Le popover s'ouvre à la souris : son action principale doit s'y
            prendre aussi, pas seulement au clavier. */}
        <button
          type="button"
          className="capsule-key popover-reformulate"
          onClick={(event) => {
            if (!running) {
              run();
              return;
            }
            // The second click of a double-click was meant for "rewrite".
            if (event.detail !== 2) interrompre();
          }}
        >
          <kbd>
            {formatCapsuleShortcut(
              running ? CAPSULE_SHORTCUTS.interrupt : CAPSULE_SHORTCUTS.submit,
              platform,
            )}
          </kbd>
          {t(running ? "capsule.interrupt" : "capsule.reformulate")}
        </button>
        <button type="button" className="popover-settings" onClick={ouvrirReglages}>
          {t("popover.settings")}
        </button>
      </footer>
    </main>
  );
}
