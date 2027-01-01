import { useT } from "../shared/i18n.js";
import { PROFILE_SHEET_FORM } from "../shared/ProfilePicker.js";
import { CAPSULE_SHORTCUTS, formatCapsuleShortcut } from "../shared/shortcut-labels.js";
import {
  REPROMPT_LEVEL_IDS,
  type DesktopPlatform,
  type RepromptResult,
  type SettingsTabId,
} from "@/apps/desktop/shared/ipc-contract.js";
import type { CapsuleState } from "@/apps/desktop/shared/capsule-machine.js";
import type { DesktopMessageKey } from "@/i18n/desktop/index.js";
import type { Level } from "./levels.js";

/**
 * Un raccourci affiché, et cliquable.
 *
 * Les indices du pied étaient inertes : la capsule s'ouvre au clavier, mais
 * rien n'oblige à la terminer au clavier — et un raccourci qu'on lit sans
 * pouvoir l'actionner est une notice, pas une commande.
 */
function CapsuleKey(
  props: Readonly<{
    /** `null` while that key would not reach the capsule. */
    touche: string | null;
    children: React.ReactNode;
    className?: string;
    /** Pour une commande qui reste enclenchée — ⌘D. Absent = pas une bascule. */
    pressed?: boolean;
    title?: string;
    onClick(): void;
  }>,
): React.JSX.Element {
  return (
    <button
      type="button"
      className={props.className === undefined ? "capsule-key" : `capsule-key ${props.className}`}
      aria-pressed={props.pressed}
      title={props.title}
      onClick={props.onClick}
    >
      {props.touche !== null && <kbd>{props.touche}</kbd>} {props.children}
    </button>
  );
}

/**
 * Copies, and leaves the capsule open.
 *
 * When ⏎ copies, a second “copy” beside it says nothing more, and pushed `esc`
 * to a second row. The shortcut still works.
 */
function CopyKey(
  props: Readonly<Pick<CapsuleFooterProps, "canReplace" | "platform" | "onCopy">>,
): React.JSX.Element | null {
  const t = useT();
  if (!props.canReplace) return null;
  return (
    <CapsuleKey
      touche={formatCapsuleShortcut(CAPSULE_SHORTCUTS.copy, props.platform)}
      onClick={props.onCopy}
    >
      {t("capsule.copy")}
    </CapsuleKey>
  );
}

/**
 * Until the selection is read, the keyboard is in the application it is read
 * from: esc would go there.
 */
function CloseKey(
  props: Readonly<Pick<CapsuleFooterProps, "state" | "onClose">>,
): React.JSX.Element {
  const t = useT();
  return (
    <CapsuleKey
      touche={props.state === "capture" ? null : "esc"}
      className="key-close"
      onClick={props.onClose}
    >
      {t("capsule.close")}
    </CapsuleKey>
  );
}

function acceptLabel(canReplace: boolean): DesktopMessageKey {
  return canReplace ? "capsule.replace" : "capsule.copyAndClose";
}

export interface CapsuleFooterProps {
  platform: DesktopPlatform;
  state: CapsuleState;
  /** ⏎ pastes over the selection. Otherwise no application is known, and it can only copy. */
  canReplace: boolean;
  /** Le résultat est trop long et un niveau plus bas existe : « minimal » n'en a pas. */
  canLowerLevel: boolean;
  /** La comparaison est-elle épinglée (⌘D), plutôt que maintenue (⌥) ? */
  comparisonPinned: boolean;
  running: boolean;
  elapsedMs: number;
  finalResult: RepromptResult | null;
  verdictLabel: string;
  verdictDetail: string;
  verdictItems: string[];
  verdictTone: RepromptResult["quality"]["status"];
  canCorrectOnly: boolean;
  /** The run was refused for a secret: it can start again with each one masked. */
  canRedactSecrets: boolean;
  /** Le texte affiché vient d'un run interrompu : incomplet, et sans verdict. */
  partial: boolean;
  /** L'onglet des Réglages qui règle l'erreur affichée, s'il y en a un. */
  settingsTab: SettingsTabId | null;
  profileLabel: string;
  pickable: boolean;
  level: Level;
  onPick(): void;
  onRedactSecrets(): void;
  onChooseLevel(level: Level): void;
  onCycleLevel(): void;
  onSubmit(): void;
  onAccept(): void;
  onCompare(): void;
  onCopy(): void;
  onRerun(): void;
  onCorrectOnly(): void;
  onLevel(): void;
  onLowerLevel(): void;
  onCancel(): void;
  onOpenSettings(): void;
  onClose(): void;
}

/**
 * The footer under the list that asks for a profile.
 *
 * The three levels show together: here the level is the other half of the
 * question, where the other footers only recall the one in use.
 */
function ChoiceFooter(
  props: Readonly<Pick<CapsuleFooterProps, "level" | "onChooseLevel">>,
): React.JSX.Element {
  const t = useT();
  return (
    <div className="capsule-hints">
      <div
        className="level-choice"
        role="group"
        aria-label={t("capsule.chooseLevel")}
        title={t("capsule.levelCycleTitle")}
      >
        <kbd>⇥</kbd>
        <span className="level-choice-label">{t("capsule.level")}</span>
        {REPROMPT_LEVEL_IDS.map((level) => (
          <button
            key={level}
            type="button"
            className="level-option"
            aria-pressed={level === props.level}
            onClick={() => {
              props.onChooseLevel(level);
            }}
          >
            {level}
          </button>
        ))}
      </div>
      <button type="submit" form={PROFILE_SHEET_FORM} className="capsule-key capsule-hint-key">
        <kbd>⏎</kbd> {t("capsule.reformulate")}
      </button>
    </div>
  );
}

/** Le pied : ce qu'on peut faire maintenant, au clavier comme à la souris. */
export function CapsuleFooter(props: Readonly<CapsuleFooterProps>): React.JSX.Element {
  if (props.state === "choosing") return <ChoiceFooter {...props} />;
  return <CommandsFooter {...props} />;
}

function CommandsFooter(props: Readonly<CapsuleFooterProps>): React.JSX.Element {
  const t = useT();
  const levelLabel = t("capsule.level");
  return (
    <>
      {props.state === "input" ? (
        <div className="capsule-hints">
          <button
            type="button"
            className="profile-chip profile-chip-pick"
            disabled={!props.pickable}
            title={props.pickable ? t("capsule.changeProfile") : undefined}
            onClick={props.onPick}
          >
            {props.profileLabel}
          </button>
          <button
            type="button"
            className="level-toggle"
            title={t("capsule.levelTitle")}
            onClick={props.onCycleLevel}
          >
            {props.level}
          </button>
          <CapsuleKey
            touche={formatCapsuleShortcut(CAPSULE_SHORTCUTS.submit, props.platform)}
            className="capsule-hint-key"
            onClick={props.onSubmit}
          >
            {t("capsule.reformulate")}
          </CapsuleKey>
        </div>
      ) : (
        <footer className="capsule-footer">
          <div
            className={
              props.finalResult === null
                ? "capsule-verdict"
                : "capsule-verdict capsule-verdict-result"
            }
          >
            {(props.state === "generating" || props.state === "streaming") && (
              <>
                <span className="pulse accent">{t("capsule.receiving")}</span>
                <span className="capsule-elapsed">{(props.elapsedMs / 1000).toFixed(1)} s</span>
              </>
            )}
            {props.finalResult !== null && (
              <>
                <div className="capsule-verdict-head">
                  <span className={`verdict-${props.verdictTone}`}>{props.verdictLabel}</span>
                  <span
                    className="capsule-meta"
                    title={`${levelLabel} ${props.finalResult.level} · ${props.finalResult.model}`}
                  >
                    {levelLabel} {props.finalResult.level} · {props.finalResult.model}
                    {props.finalResult.latencyMs !== undefined &&
                      ` · ${(props.finalResult.latencyMs / 1000).toFixed(1)} s`}
                  </span>
                </div>
                <div className="capsule-verdict-detail">
                  {props.verdictItems.length > 0 ? (
                    <>
                      <span className="muted">{t("capsule.missingTechnicalTermsLabel")}</span>
                      <span className="capsule-term-list">
                        {props.verdictItems.map((item, index) => (
                          <code
                            className="capsule-term"
                            key={`${item}-${String(index)}`}
                            title={item}
                          >
                            {item}
                          </code>
                        ))}
                      </span>
                    </>
                  ) : (
                    <span className="muted">{props.verdictDetail}</span>
                  )}
                  {props.canCorrectOnly && (
                    <button
                      type="button"
                      className="capsule-key capsule-correction"
                      title={t("capsule.correctOnlyTitle")}
                      onClick={props.onCorrectOnly}
                    >
                      {t("capsule.correctOnly")}
                    </button>
                  )}
                </div>
              </>
            )}
            {props.partial && (props.state === "ready" || props.state === "comparison") && (
              <span className="muted">{t("capsule.partialResult")}</span>
            )}
            {props.state === "error" && props.canRedactSecrets && (
              <button
                type="button"
                className="capsule-key key-primary capsule-redact"
                onClick={props.onRedactSecrets}
              >
                {t("capsule.redactAndContinue")}
              </button>
            )}
          </div>
          <div className="capsule-keys">
            {(props.state === "ready" || props.state === "comparison") && (
              <>
                {/* Le même déclencheur que sur C0, à l'endroit où l'on agit. */}
                <button
                  type="button"
                  className="profile-chip profile-chip-pick"
                  disabled={!props.pickable}
                  title={props.pickable ? t("capsule.changeProfile") : undefined}
                  onClick={props.onPick}
                >
                  {props.profileLabel}
                </button>
                {/* Vers le bas, donc ⇧⇥ : ⇥ monte. */}
                {props.canLowerLevel && (
                  <CapsuleKey touche="⇧⇥" className="key-primary" onClick={props.onLowerLevel}>
                    {t("capsule.lowerLevel")}
                  </CapsuleKey>
                )}
                <CapsuleKey touche="⏎" className="key-primary" onClick={props.onAccept}>
                  {t(acceptLabel(props.canReplace))}
                </CapsuleKey>
                {/* La touche annoncée est celle qui bascule : un clic ne se
                    maintient pas, ⌥ non plus une fois la souris partie. Le
                    maintien de ⌥ reste actif, et l'infobulle le dit. */}
                <CapsuleKey
                  touche={formatCapsuleShortcut(CAPSULE_SHORTCUTS.compare, props.platform)}
                  pressed={props.comparisonPinned}
                  title={t("capsule.compareTitle")}
                  onClick={props.onCompare}
                >
                  {t("capsule.compare")}
                </CapsuleKey>
                <CopyKey {...props} />
                <CapsuleKey
                  touche={formatCapsuleShortcut(CAPSULE_SHORTCUTS.rerun, props.platform)}
                  onClick={props.onRerun}
                >
                  {t("capsule.rerun")}
                </CapsuleKey>
                <CapsuleKey touche="⇥" title={t("capsule.levelCycleTitle")} onClick={props.onLevel}>
                  {levelLabel}
                </CapsuleKey>
              </>
            )}
            {/* Une erreur laisse une issue : régler ce qu'elle nomme, ou
                réessayer. Pas de second essai pour un secret refusé, qui
                échouerait pareil : « Masquer et continuer » est là pour ça. */}
            {props.state === "error" && props.settingsTab !== null && (
              <CapsuleKey touche="⏎" className="key-primary" onClick={props.onOpenSettings}>
                {t("capsule.openSettings")}
              </CapsuleKey>
            )}
            {props.state === "error" && !props.canRedactSecrets && (
              <CapsuleKey
                touche={formatCapsuleShortcut(CAPSULE_SHORTCUTS.rerun, props.platform)}
                className={props.settingsTab === null ? "key-primary" : undefined}
                onClick={props.onRerun}
              >
                {t("capsule.retry")}
              </CapsuleKey>
            )}
            {props.running && (
              <>
                <CapsuleKey
                  touche={formatCapsuleShortcut(CAPSULE_SHORTCUTS.interrupt, props.platform)}
                  onClick={props.onCancel}
                >
                  {t("capsule.interrupt")}
                </CapsuleKey>
                {/* La capsule travaille sans le focus : le dire évite d'attendre
                  devant elle pour rien. */}
                <span className="capsule-hint">{t("capsule.switchApps")}</span>
              </>
            )}
            <CloseKey {...props} />
          </div>
        </footer>
      )}
    </>
  );
}
