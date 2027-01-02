import { useState } from "react";
import { CircleArrowUp, CloudDownload, ExternalLink, Package, RefreshCw } from "lucide-react";
import type { DesktopUpdateState } from "@/apps/desktop/shared/ipc-contract.js";
import { useLocale, useT, type Translate } from "../shared/i18n.js";
import { Button } from "../shared/Button.js";
import { InlineMessage, type MessageTone } from "../shared/InlineMessage.js";

export interface UpdatesTabProps {
  state: DesktopUpdateState | null;
  onCheck(): void;
  onOpenDownload(): void;
  /** In a copy that installs its updates itself. */
  onInstall(): void;
  onCancel(): void;
  onRestart(): void;
}

/** Everything arrived: macOS is checking it, and there is nothing left to cancel. */
const ARRIVED = 100;

export function describeUpdateState(state: DesktopUpdateState | null, t: Translate): string {
  const version = state?.latestVersion ?? "";
  switch (state?.status) {
    case "checking":
      return t("settings.updates.checking");
    case "available":
      return t(`settings.updates.${state.failure ?? "available"}`, { version });
    case "downloading":
      return state.progress === ARRIVED
        ? t("settings.updates.verifying", { version })
        : t("settings.updates.downloading", { version });
    case "ready":
      return t("settings.updates.ready", { version });
    case "up-to-date":
      return t("settings.updates.upToDate");
    case "store":
      return t("settings.updates.store");
    case "error":
      return t("settings.updates.error");
    default:
      return t("settings.updates.notChecked");
  }
}

export function updateStateTone(state: DesktopUpdateState | null): MessageTone {
  switch (state?.status) {
    case "checking":
    case "downloading":
      return "pending";
    case "up-to-date":
    case "ready":
      return "success";
    case "error":
      return "error";
    default:
      return state?.failure === undefined ? "info" : "error";
  }
}

/**
 * « Update » and « Cancel » take each other's place under the pointer: the second half of a
 * double click would undo the first.
 */
function onFirstClick(act: () => void): React.MouseEventHandler {
  return (event) => {
    if (event.detail < 2) act();
  };
}

/** Where a new version comes from: this copy itself, or the download page. */
function GetUpdate(props: Readonly<UpdatesTabProps>): React.JSX.Element {
  const t = useT();
  if (props.state?.installable !== true) {
    return (
      <Button className="settings-action-entering" onClick={props.onOpenDownload}>
        <ExternalLink size={13} aria-hidden /> {t("settings.updates.download")}
      </Button>
    );
  }
  return (
    <Button className="settings-action-entering" onClick={onFirstClick(props.onInstall)}>
      <CircleArrowUp size={13} aria-hidden />
      {t(props.state.failure === undefined ? "settings.updates.install" : "settings.updates.retry")}
    </Button>
  );
}

/** How far the download is, and the way out of it. */
function DownloadActions(
  props: Readonly<{ progress: number; onCancel(): void }>,
): React.JSX.Element {
  const t = useT();
  const { locale } = useLocale();
  const percent = new Intl.NumberFormat(locale ?? "en", { style: "percent" });
  return (
    <div className="settings-actions">
      <span className="update-percent" aria-hidden>
        {percent.format(props.progress / ARRIVED)}
      </span>
      <Button
        variant="neutral"
        disabled={props.progress === ARRIVED}
        onClick={onFirstClick(props.onCancel)}
      >
        {t("settings.cancel")}
      </Button>
    </div>
  );
}

/**
 * The Store edition has a single action: the Store installs its updates, and
 * the GitHub installer must not reach it.
 */
function UpdateActions(props: Readonly<UpdatesTabProps>): React.JSX.Element {
  const t = useT();
  const { state } = props;
  if (state?.status === "store") {
    return (
      <div className="settings-actions">
        <Button variant="neutral" onClick={props.onOpenDownload}>
          <ExternalLink size={13} aria-hidden /> {t("settings.updates.openStore")}
        </Button>
      </div>
    );
  }
  if (state?.status === "ready") {
    return (
      <div className="settings-actions">
        <Button className="settings-action-entering" onClick={props.onRestart}>
          <RefreshCw size={13} aria-hidden /> {t("settings.updates.restart")}
        </Button>
      </div>
    );
  }

  const checking = state?.status === "checking";
  return (
    <div className="settings-actions">
      <Button variant="neutral" disabled={checking} aria-busy={checking} onClick={props.onCheck}>
        <RefreshCw size={13} className={checking ? "spin" : undefined} aria-hidden />
        {t("settings.updates.check")}
      </Button>
      {state?.status === "available" && <GetUpdate {...props} />}
    </div>
  );
}

/** The line above the message: it fills as the file arrives, then fades away. */
function DownloadLine(
  props: Readonly<{ progress: number | undefined; label: string }>,
): React.JSX.Element {
  // Where the download stood stays drawn while the line fades.
  const [drawn, setDrawn] = useState(0);
  if (props.progress !== undefined && props.progress !== drawn) setDrawn(props.progress);
  const hidden = props.progress === undefined;
  return (
    <div
      className={hidden ? "update-line" : "update-line update-line-filling"}
      role="progressbar"
      aria-hidden={hidden}
      aria-label={props.label}
      aria-valuenow={drawn}
    >
      <span style={{ transform: `scaleX(${String(drawn / ARRIVED)})` }} />
    </div>
  );
}

export function UpdatesTab(props: Readonly<UpdatesTabProps>): React.JSX.Element {
  const t = useT();
  const { state } = props;
  const tone = updateStateTone(state);
  const message = describeUpdateState(state, t);
  const fromStore = state?.status === "store";
  const progress = state?.status === "downloading" ? state.progress : undefined;

  return (
    <>
      <section className="settings-section">
        <div className="settings-section-head">
          <h3 className="settings-subhead">{t("settings.updates.versionGroup")}</h3>
        </div>
        <div className="settings-group">
          <div className="settings-group-rows">
            <div className="settings-group-row">
              <span className="settings-row-icon">
                <Package size={18} strokeWidth={1.7} aria-hidden />
              </span>
              <span className="settings-group-copy">
                <span className="settings-row-title">{t("settings.updates.current")}</span>
                <span className="settings-row-detail">{t("settings.updates.currentDetail")}</span>
              </span>
              <span className="settings-row-control">
                <span className="settings-state mono">{state?.currentVersion ?? "—"}</span>
              </span>
            </div>
            {!fromStore && (
              <div className="settings-group-row">
                <span className="settings-row-icon">
                  <CloudDownload size={18} strokeWidth={1.7} aria-hidden />
                </span>
                <span className="settings-group-copy">
                  <span className="settings-row-title">{t("settings.updates.latest")}</span>
                  <span className="settings-row-detail">{t("settings.updates.latestDetail")}</span>
                </span>
                <span className="settings-row-control">
                  <span className="settings-state mono">{state?.latestVersion ?? "—"}</span>
                </span>
              </div>
            )}
          </div>

          <div className="settings-group-foot settings-group-foot-split update-foot">
            <DownloadLine progress={progress} label={message} />
            <InlineMessage tone={tone} role={tone === "error" ? "alert" : "status"}>
              {message}
            </InlineMessage>
            {progress === undefined ? (
              <UpdateActions {...props} />
            ) : (
              <DownloadActions progress={progress} onCancel={props.onCancel} />
            )}
          </div>
        </div>
      </section>

      {!fromStore && (
        <p className="settings-note muted">
          {t(
            state?.installable === true
              ? "settings.updates.installNote"
              : "settings.updates.startupNote",
          )}
        </p>
      )}
    </>
  );
}
