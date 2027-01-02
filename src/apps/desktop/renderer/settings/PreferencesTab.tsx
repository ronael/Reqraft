import { useCallback, useEffect, useId, useState } from "react";
import {
  Compass,
  Gauge,
  Globe,
  Hash,
  Languages,
  ListChecks,
  LogIn,
  PanelTop,
  Pin,
  RefreshCw,
  Replace,
  RotateCcw,
  ShieldCheck,
  SquarePen,
  TextSelect,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { useT } from "../shared/i18n.js";
import {
  FIDELITY_MODE_IDS,
  shortcutPresets,
  type ConfigWriteRequest,
  type DesktopFidelityMode,
  type DesktopPlatform,
  type LoginItemState,
  type ShortcutIntent,
} from "@/apps/desktop/shared/ipc-contract.js";
import { formatAccelerator } from "../shared/shortcut-labels.js";
import { Button } from "../shared/Button.js";
import { InlineMessage } from "../shared/InlineMessage.js";
import { loginItemProblem } from "../shared/login-item.js";
import { Select } from "../shared/Select.js";
import { useNewestValue } from "../shared/useNewestValue.js";

/** Le choix de langue tel qu'il est enregistré : « auto » en fait partie. */
export type UiLocalePreference = "auto" | "en" | "fr";

export interface PreferencesTabProps {
  chosen: Partial<Record<ShortcutIntent, string>>;
  onChoose(intent: ShortcutIntent, accelerator: string): void;
  onResetShortcuts(): void;
  onRetestShortcuts(): void;
  /** The accelerator in force, "" when there is none, null until that is known. */
  captureShortcut: string | null;
  inputShortcut: string | null;
  popoverShortcut: string | null;
  replaceShortcut: string | null;
  chooseShortcut: string | null;
  rejectedShortcuts: string[];
  conflictingShortcuts: string[];
  shortcutsSuspended: boolean;
  hasNoShortcut: boolean;
  permissionDetail: string;
  canReplace: boolean | null;
  permissionMissing: boolean;
  onAskPermissions: () => void;
  uiLocale: UiLocalePreference;
  onChooseLanguage(preference: UiLocalePreference): void;
  onOpenWelcomeTour(): void;
  /** Whether the capsule and the popover stay open when they lose the focus. */
  keepOpenOnBlur: boolean;
  timeoutMs: number;
  maxOutputTokens?: number;
  fidelityMode: DesktopFidelityMode;
  outputLanguage: string;
  onPatchConfig(patch: ConfigWriteRequest): void;
}

/** Onglet Réglages (R4) : raccourcis et conflits (§5.5), langue, permissions. */
export function PreferencesTab(props: Readonly<PreferencesTabProps>): React.JSX.Element {
  const t = useT();
  const platform = window.requigami.platform;
  const presets = shortcutPresets(platform);
  return (
    <>
      <section className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-subhead">{t("settings.preferences.shortcutsGroup")}</h3>
        </div>
        <div className="settings-group">
          <div className="settings-group-rows">
            <ShortcutRow
              icon={TextSelect}
              title={t("settings.captureShortcut")}
              detail={t("settings.captureShortcutDetail")}
              active={props.captureShortcut}
              presets={presets.capture}
              chosen={props.chosen.capture ?? ""}
              onChoose={(accelerator) => {
                props.onChoose("capture", accelerator);
              }}
            />
            <ShortcutRow
              icon={Replace}
              title={t("settings.replaceShortcut")}
              detail={t("settings.replaceShortcutDetail")}
              active={props.replaceShortcut}
              presets={presets.replace}
              chosen={props.chosen.replace ?? ""}
              onChoose={(accelerator) => {
                props.onChoose("replace", accelerator);
              }}
            />
            <ShortcutRow
              icon={ListChecks}
              title={t("settings.chooseShortcut")}
              detail={t("settings.chooseShortcutDetail")}
              active={props.chooseShortcut}
              presets={presets.choose}
              chosen={props.chosen.choose ?? ""}
              onChoose={(accelerator) => {
                props.onChoose("choose", accelerator);
              }}
            />
            <ShortcutRow
              icon={SquarePen}
              title={t("settings.inputShortcut")}
              detail={t("settings.inputShortcutDetail")}
              active={props.inputShortcut}
              presets={presets.input}
              chosen={props.chosen.input ?? ""}
              onChoose={(accelerator) => {
                props.onChoose("input", accelerator);
              }}
            />
            <ShortcutRow
              icon={PanelTop}
              title={t("settings.popoverShortcut")}
              detail={t("settings.popoverShortcutDetail")}
              active={props.popoverShortcut}
              presets={presets.popover}
              chosen={props.chosen.popover ?? ""}
              onChoose={(accelerator) => {
                props.onChoose("popover", accelerator);
              }}
            />
          </div>
          <div className="settings-group-foot settings-group-foot-split">
            <p className="settings-note muted">{t("settings.shortcutRestart")}</p>
            <div className="settings-actions shortcut-actions">
              <Button variant="neutral" onClick={props.onResetShortcuts}>
                <RotateCcw size={13} aria-hidden /> {t("settings.shortcutsReset")}
              </Button>
              <Button variant="neutral" onClick={props.onRetestShortcuts}>
                <RefreshCw size={13} aria-hidden /> {t("settings.shortcutsRetest")}
              </Button>
            </div>
          </div>
        </div>

        <ShortcutMessages
          rejected={props.rejectedShortcuts}
          conflicting={props.conflictingShortcuts}
          suspended={props.shortcutsSuspended}
          hasNoShortcut={props.hasNoShortcut}
        />
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-subhead">{t("settings.preferences.interfaceGroup")}</h3>
        </div>
        <div className="settings-group">
          <div className="settings-group-rows">
            <LanguageRow chosen={props.uiLocale} onChoose={props.onChooseLanguage} />
            <KeepOpenRow
              keepOpen={props.keepOpenOnBlur}
              onChoose={(desktopKeepOpenOnBlur) => {
                props.onPatchConfig({ desktopKeepOpenOnBlur });
              }}
            />
            <div className="settings-group-row">
              <span className="settings-row-icon">
                <Compass size={18} strokeWidth={1.7} aria-hidden />
              </span>
              <span className="settings-group-copy">
                <span className="settings-row-title">{t("settings.welcomeTour")}</span>
                <span className="settings-row-detail">{t("settings.welcomeTourDetail")}</span>
              </span>
              <span className="settings-row-control">
                <Button variant="neutral" onClick={props.onOpenWelcomeTour}>
                  <RotateCcw size={13} aria-hidden /> {t("settings.welcomeTourReplay")}
                </Button>
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-subhead">{t("settings.preferences.generationGroup")}</h3>
        </div>
        <div className="settings-group">
          <div className="settings-group-rows">
            <FidelityRow
              chosen={props.fidelityMode}
              onChoose={(fidelityMode) => {
                props.onPatchConfig({ fidelityMode });
              }}
            />
            <OutputLanguageRow
              key={`output-language:${props.outputLanguage}`}
              value={props.outputLanguage}
              onCommit={(outputLanguage) => {
                props.onPatchConfig({ outputLanguage });
              }}
            />
            <TimeoutRow
              key={`timeout:${String(props.timeoutMs)}`}
              timeoutMs={props.timeoutMs}
              onCommit={(timeoutMs) => {
                props.onPatchConfig({ timeoutMs });
              }}
            />
            <MaxOutputTokensRow
              key={`max-output-tokens:${String(props.maxOutputTokens ?? "auto")}`}
              value={props.maxOutputTokens}
              onCommit={(maxOutputTokens) => {
                props.onPatchConfig({ maxOutputTokens });
              }}
            />
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-subhead">{t("settings.preferences.systemGroup")}</h3>
        </div>
        <div className="settings-group">
          <div className="settings-group-rows">
            <LoginItemRow />
            <div className="settings-group-row">
              <span className="settings-row-icon">
                <ShieldCheck size={18} strokeWidth={1.7} aria-hidden />
              </span>
              <span className="settings-group-copy">
                <span className="settings-row-title">
                  {t(
                    platform === "darwin" ? "settings.macosPermissions" : "settings.captureAccess",
                  )}
                </span>
                <span className="settings-row-detail">{props.permissionDetail}</span>
              </span>
              <span className="settings-row-control">
                <PermissionControl
                  platform={platform}
                  canReplace={props.canReplace}
                  permissionMissing={props.permissionMissing}
                  onAskPermissions={props.onAskPermissions}
                />
              </span>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * Opens Requigami when the session opens.
 *
 * Without it, the shortcuts no longer answer after a restart, until someone
 * starts the application again. The state is read again after each choice:
 * macOS may accept the request and wait for the person's approval, and this is
 * what the line must say. It is read on coming back to the window too, since
 * that approval is given in the system's settings. The Microsoft Store edition
 * leaves Windows in charge of its start-up task: the line leads there instead
 * of offering a choice that would have no effect.
 */
function LoginItemRow(): React.JSX.Element | null {
  const t = useT();
  const controlId = useId();
  const { value: state, showSaved, showRead } = useNewestValue<LoginItemState | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const read = useCallback(() => {
    // Dans la chaîne de la promesse : un processus principal qui ne connaît
    // pas ce canal cache la ligne au lieu de casser l'onglet.
    showRead(Promise.resolve().then(() => window.requigami.loginItemState()))
      .then((isNewest) => {
        if (isNewest) setErrorKey(null);
      })
      .catch(() => {
        setUnreadable(true);
      });
  }, [showRead]);

  useEffect(() => {
    read();
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("focus", read);
    };
  }, [read]);

  // Once read, the last state stays when a later reading fails.
  if (state === null ? unreadable : !state.available) return null;

  const openSystem = (): void => {
    window.requigami.openLoginItemSettings().catch(() => {
      setErrorKey("settings.remedy.actionFailed");
    });
  };

  const choose = (enabled: boolean): void => {
    setErrorKey(null);
    window.requigami
      .setLoginItem(enabled)
      .then((next) => {
        showSaved(next);
        if (loginItemProblem(next, enabled) === "refused") setErrorKey("settings.loginItemFailed");
      })
      .catch(() => {
        setErrorKey("settings.loginItemFailed");
      });
  };

  function detail(): string {
    if (state?.available !== true) return t("settings.loginItemDetail");
    if (state.managedBy === "system") return t("settings.loginItemManagedBySystem");
    return state.needsApproval
      ? t("settings.loginItemNeedsApproval")
      : t("settings.loginItemDetail");
  }

  function control(): React.JSX.Element {
    if (state === null) {
      return <span className="settings-state">{t("settings.permissionsChecking")}</span>;
    }
    if (!state.available) return <span />;
    const toSystem = <Button onClick={openSystem}>{t("settings.loginItemOpenSystem")}</Button>;
    if (state.managedBy === "system" || state.needsApproval) return toSystem;
    return (
      <>
        <Select
          id={controlId}
          value={state.enabled ? "open" : "skip"}
          ariaLabel={t("settings.loginItem")}
          onChange={(value) => {
            choose(value === "open");
          }}
          options={[
            { value: "open", label: t("settings.loginItemOn") },
            { value: "skip", label: t("settings.loginItemOff") },
          ]}
        />
        {errorKey !== null && toSystem}
      </>
    );
  }

  return (
    <div className="settings-group-row">
      <span className="settings-row-icon">
        <LogIn size={18} strokeWidth={1.7} aria-hidden />
      </span>
      <span className="settings-group-copy">
        <span className="settings-row-title">{t("settings.loginItem")}</span>
        <span className="settings-row-detail">{detail()}</span>
        {errorKey !== null && (
          <span className="settings-row-error" role="alert">
            {t(errorKey)}
          </span>
        )}
      </span>
      <span className="settings-row-control">{control()}</span>
    </div>
  );
}

/**
 * L'état de la capture, et la seule action qu'il appelle.
 *
 * Le bouton « Autoriser » n'est là que s'il reste une autorisation de macOS à
 * accorder. Sinon, comme sous Windows et Linux qui n'en demandent aucune, la
 * ligne dit seulement si la capture et le remplacement marchent.
 */
function PermissionControl(
  props: Readonly<{
    platform: DesktopPlatform;
    canReplace: boolean | null;
    permissionMissing: boolean;
    onAskPermissions: () => void;
  }>,
): React.JSX.Element {
  const t = useT();
  if (props.canReplace === null) {
    return <span className="settings-state">{t("settings.permissionsChecking")}</span>;
  }
  if (props.canReplace) {
    return (
      <span className="settings-state settings-state-ok">
        <ShieldCheck size={13} aria-hidden />
        {t(props.platform === "darwin" ? "settings.permissionsOk" : "settings.captureOk")}
      </span>
    );
  }
  if (!props.permissionMissing) {
    return <span className="settings-state">{t("settings.captureUnavailable")}</span>;
  }
  return <Button onClick={props.onAskPermissions}>{t("settings.allow")}</Button>;
}

function ShortcutMessages(
  props: Readonly<{
    rejected: string[];
    conflicting: string[];
    suspended: boolean;
    hasNoShortcut: boolean;
  }>,
): React.JSX.Element | null {
  const t = useT();
  const nothingToSay =
    props.rejected.length === 0 &&
    props.conflicting.length === 0 &&
    !props.suspended &&
    !props.hasNoShortcut;
  if (nothingToSay) return null;

  return (
    <div className="settings-messages">
      {props.rejected.length > 0 && (
        <InlineMessage tone="warning" role="alert">
          {t("settings.shortcutsTaken", { list: props.rejected.join(", ") })}
        </InlineMessage>
      )}
      {props.hasNoShortcut && (
        <InlineMessage tone="error" role="alert">
          {t("settings.shortcutsNone")}
        </InlineMessage>
      )}
      {props.conflicting.length > 0 && (
        <InlineMessage tone="warning" role="alert">
          {t("settings.shortcutsConflicting", { list: props.conflicting.join(", ") })}
        </InlineMessage>
      )}
      {props.suspended && (
        <InlineMessage tone="info">{t("settings.shortcutsSuspended")}</InlineMessage>
      )}
    </div>
  );
}

function LanguageRow(
  props: Readonly<{
    chosen: UiLocalePreference;
    onChoose(preference: UiLocalePreference): void;
  }>,
): React.JSX.Element {
  const t = useT();
  return (
    <div className="settings-group-row">
      <span className="settings-row-icon">
        <Languages size={18} strokeWidth={1.7} aria-hidden />
      </span>
      <span className="settings-group-copy">
        <span className="settings-row-title">{t("settings.language")}</span>
        <span className="settings-row-detail">{t("settings.languageDetail")}</span>
      </span>
      <span className="settings-row-control">
        <Select
          value={props.chosen}
          ariaLabel={t("settings.language")}
          onChange={(value) => {
            props.onChoose(value as UiLocalePreference);
          }}
          options={[
            { value: "auto", label: t("settings.languageAuto") },
            { value: "en", label: t("settings.languageEn") },
            { value: "fr", label: t("settings.languageFr") },
          ]}
        />
      </span>
    </div>
  );
}

function EditableRow(
  props: Readonly<{
    icon: LucideIcon;
    title: string;
    detail: string;
    controlId: string;
    errorId: string;
    error: string | null;
    controlClassName?: string;
    children: React.ReactNode;
  }>,
): React.JSX.Element {
  const Icon = props.icon;
  return (
    <div className="settings-group-row">
      <span className="settings-row-icon">
        <Icon size={18} strokeWidth={1.7} aria-hidden />
      </span>
      <span className="settings-group-copy">
        <label className="settings-row-title" htmlFor={props.controlId}>
          {props.title}
        </label>
        <span className="settings-row-detail">{props.detail}</span>
        {props.error !== null && (
          <span className="settings-row-error" id={props.errorId} role="alert">
            {props.error}
          </span>
        )}
      </span>
      <span className={["settings-row-control", props.controlClassName].filter(Boolean).join(" ")}>
        {props.children}
      </span>
    </div>
  );
}

/**
 * Whether the capsule and the popover stay on screen when they lose the focus.
 *
 * A two-way choice in the same selector as the other preferences, rather than
 * a switch: the row reads the same as its neighbours, and each option says
 * what happens instead of leaving an on/off state to interpret.
 */
function KeepOpenRow(
  props: Readonly<{
    keepOpen: boolean;
    onChoose(keepOpen: boolean): void;
  }>,
): React.JSX.Element {
  const t = useT();
  const controlId = useId();
  return (
    <EditableRow
      icon={Pin}
      title={t("settings.keepOpenOnBlur")}
      detail={t("settings.keepOpenOnBlurDetail")}
      controlId={controlId}
      errorId={`${controlId}-error`}
      error={null}
    >
      <Select
        id={controlId}
        value={props.keepOpen ? "keep" : "hide"}
        ariaLabel={t("settings.keepOpenOnBlur")}
        onChange={(value) => {
          props.onChoose(value === "keep");
        }}
        options={[
          { value: "keep", label: t("settings.keepOpenOnBlurKeep") },
          { value: "hide", label: t("settings.keepOpenOnBlurHide") },
        ]}
      />
    </EditableRow>
  );
}

function FidelityRow(
  props: Readonly<{
    chosen: DesktopFidelityMode;
    onChoose(mode: DesktopFidelityMode): void;
  }>,
): React.JSX.Element {
  const t = useT();
  const controlId = useId();
  const labels: Record<DesktopFidelityMode, string> = {
    strict: t("settings.fidelityStrict"),
    balanced: t("settings.fidelityBalanced"),
    permissive: t("settings.fidelityPermissive"),
  };
  return (
    <EditableRow
      icon={Gauge}
      title={t("settings.fidelity")}
      detail={t("settings.fidelityDetail")}
      controlId={controlId}
      errorId={`${controlId}-error`}
      error={null}
    >
      <Select
        id={controlId}
        value={props.chosen}
        ariaLabel={t("settings.fidelity")}
        onChange={(value) => {
          props.onChoose(value as DesktopFidelityMode);
        }}
        options={FIDELITY_MODE_IDS.map((mode) => ({ value: mode, label: labels[mode] }))}
      />
    </EditableRow>
  );
}

/** What a Node timer can count: the engine waits no longer, whatever is saved. */
const LONGEST_TIMEOUT_MS = 2 ** 31 - 1;

function TimeoutRow(
  props: Readonly<{ timeoutMs: number; onCommit(timeoutMs: number): void }>,
): React.JSX.Element {
  const t = useT();
  const controlId = useId();
  const errorId = `${controlId}-error`;
  const [draft, setDraft] = useState(() => String(props.timeoutMs / 1000));
  const [error, setError] = useState<string | null>(null);

  const commit = (): void => {
    const seconds = Number(draft.trim().replace(",", "."));
    const milliseconds = Math.round(seconds * 1000);
    if (draft.trim() === "" || !Number.isFinite(seconds) || milliseconds <= 0) {
      setError(t("settings.timeoutInvalid"));
      return;
    }
    if (milliseconds > LONGEST_TIMEOUT_MS) {
      setError(t("settings.timeoutTooLong"));
      return;
    }
    setError(null);
    if (milliseconds !== props.timeoutMs) props.onCommit(milliseconds);
  };

  return (
    <EditableRow
      icon={Timer}
      title={t("settings.timeout")}
      detail={t("settings.timeoutDetail")}
      controlId={controlId}
      errorId={errorId}
      error={error}
    >
      <span className="settings-row-detail">{t("settings.timeoutUnit")}</span>
      <input
        id={controlId}
        className="settings-input settings-input-compact"
        type="number"
        inputMode="decimal"
        min={1}
        step={1}
        value={draft}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </EditableRow>
  );
}

function MaxOutputTokensRow(
  props: Readonly<{ value?: number; onCommit(value: number | undefined): void }>,
): React.JSX.Element {
  const t = useT();
  const controlId = useId();
  const errorId = `${controlId}-error`;
  const [draft, setDraft] = useState(() => (props.value === undefined ? "" : String(props.value)));
  const [error, setError] = useState<string | null>(null);

  const commit = (): void => {
    const raw = draft.trim();
    if (raw === "") {
      setError(null);
      if (props.value !== undefined) props.onCommit(undefined);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      setError(t("settings.maxOutputTokensInvalid"));
      return;
    }
    setError(null);
    if (parsed !== props.value) props.onCommit(parsed);
  };

  return (
    <EditableRow
      icon={Hash}
      title={t("settings.maxOutputTokens")}
      detail={t("settings.maxOutputTokensDetail")}
      controlId={controlId}
      errorId={errorId}
      error={error}
    >
      <input
        id={controlId}
        className="settings-input settings-input-compact"
        type="number"
        inputMode="numeric"
        min={1}
        step={1}
        value={draft}
        placeholder={t("settings.maxOutputTokensAuto")}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </EditableRow>
  );
}

function OutputLanguageRow(
  props: Readonly<{ value: string; onCommit(value: string): void }>,
): React.JSX.Element {
  const t = useT();
  const controlId = useId();
  const customId = `${controlId}-custom`;
  const errorId = `${controlId}-error`;
  const [custom, setCustom] = useState(() => props.value !== "auto");
  const [draft, setDraft] = useState(() => (props.value === "auto" ? "" : props.value));
  const [error, setError] = useState<string | null>(null);

  const commit = (): void => {
    const value = draft.trim();
    if (value === "") {
      setError(t("settings.outputLanguageInvalid"));
      return;
    }
    setError(null);
    if (value !== props.value) props.onCommit(value);
  };

  return (
    <EditableRow
      icon={Globe}
      title={t("settings.outputLanguage")}
      detail={t("settings.outputLanguageDetail")}
      controlId={controlId}
      errorId={errorId}
      error={error}
      controlClassName="settings-row-control-language"
    >
      <Select
        id={controlId}
        value={custom ? "custom" : "auto"}
        ariaLabel={t("settings.outputLanguage")}
        onChange={(value) => {
          if (value === "custom") {
            setCustom(true);
            return;
          }
          setCustom(false);
          setError(null);
          if (props.value !== "auto") props.onCommit("auto");
        }}
        options={[
          { value: "auto", label: t("settings.outputLanguageAuto") },
          { value: "custom", label: t("settings.outputLanguageCustom") },
        ]}
      />
      {custom && (
        <input
          id={customId}
          className="settings-input"
          value={draft}
          aria-label={t("settings.outputLanguageCustomLabel")}
          placeholder={t("settings.outputLanguagePlaceholder")}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      )}
    </EditableRow>
  );
}

interface ShortcutRowProps {
  icon: LucideIcon;
  title: string;
  detail: string;
  /**
   * The accelerator actually in force right now, fallback included, raw: ""
   * when there is none, null until that is known.
   */
  active: string | null;
  presets: readonly string[];
  chosen: string;
  onChoose(accelerator: string): void;
}

/**
 * One shortcut: what is in force, and what may be chosen instead.
 *
 * The two values are shown separately on purpose. "Automatique" does not mean "none":
 * it means the application walks its own list, and the combination that came
 * out of it is the one displayed beside it. Merging them would hide the case
 * where a preferred choice was refused and something else is answering.
 */
function ShortcutRow(props: Readonly<ShortcutRowProps>): React.JSX.Element {
  const t = useT();
  const platform = window.requigami.platform;
  const Icon = props.icon;
  const active = props.active === null ? "…" : formatAccelerator(props.active, t, platform);
  // Raw against raw. Comparing formatted labels made this fire whenever the two
  // formatters disagreed, which is a bug report about a shortcut that works.
  const overridden =
    props.active !== null &&
    props.active !== "" &&
    props.chosen !== "" &&
    props.chosen !== props.active;

  // A value stored before the offered list changed still belongs in the list:
  // without it the select silently shows its first option, which is a choice
  // the user never made.
  const options = props.presets.includes(props.chosen)
    ? props.presets
    : [...props.presets, ...(props.chosen === "" ? [] : [props.chosen])];

  return (
    <div className="settings-group-row">
      <span className="settings-row-icon">
        <Icon size={18} strokeWidth={1.7} aria-hidden />
      </span>
      <span className="settings-group-copy">
        <span className="settings-row-title">{props.title}</span>
        <span className="settings-row-detail">{props.detail}</span>
        {overridden && (
          <span className="settings-row-detail shortcut-overridden">
            {t("settings.shortcutUnavailable", { accelerator: active })}
          </span>
        )}
      </span>
      <span className="settings-row-control shortcut-control">
        <kbd>{active}</kbd>
        <Select
          value={props.chosen}
          ariaLabel={props.title}
          onChange={(value) => {
            props.onChoose(value);
          }}
          options={[
            { value: "", label: t("settings.automatic") },
            ...options.map((accelerator) => ({
              value: accelerator,
              label: formatAccelerator(accelerator, t, platform),
            })),
          ]}
        />
      </span>
    </div>
  );
}
