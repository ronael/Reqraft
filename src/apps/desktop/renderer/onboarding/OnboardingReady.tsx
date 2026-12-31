import { useEffect, useState } from "react";
import { Keyboard, LogIn, TriangleAlert, TextSelect } from "lucide-react";
import { useT } from "../shared/i18n.js";
import { Button } from "../shared/Button.js";
import { loginItemProblem } from "../shared/login-item.js";
import { LocalModelAdviceNote } from "./LocalServerField.js";
import type { LocalEndpointView } from "./local-servers.js";
import type { LoginItemState, ShortcutStateInfo } from "@/apps/desktop/shared/ipc-contract.js";

/** An app whose model is still to install is not ready: the title says what is left to do. */
function ReadyHeader({ modelMissing }: Readonly<{ modelMissing: boolean }>): React.JSX.Element {
  const t = useT();
  return (
    <header className="onboarding-header">
      <h1 className="onboarding-heading">
        {t(modelMissing ? "onboarding.modelMissingTitle" : "onboarding.readyTitle")}
      </h1>
      <p className="onboarding-lede">
        {t(modelMissing ? "onboarding.modelMissingLede" : "onboarding.readyLede")}
      </p>
    </header>
  );
}

/**
 * La dernière étape de la configuration : comment s'en servir.
 *
 * La configuration passait la main aux Réglages, sur l'onglet Profils, et
 * rien ne disait quel raccourci déclenche Reqraft — l'icône étant souvent tout
 * ce qu'on voit de l'application, et Windows la rangeant dans le menu de
 * débordement. Cette étape montre les raccourcis réellement enregistrés, pas
 * ceux qu'on espérait : un raccourci pris par une autre application a pu
 * tomber sur son repli.
 *
 * Elle propose aussi d'ouvrir Reqraft à l'ouverture de session, coché par
 * défaut : sans cela, après un redémarrage, les raccourcis ne répondent plus
 * tant que personne n'a relancé l'application.
 *
 * Quand le modèle local reste à installer, sa commande est encore là : elle
 * disparaissait avec le formulaire, au moment d'aller la taper.
 */
export function OnboardingReady({
  local,
}: Readonly<{ local: LocalEndpointView }>): React.JSX.Element {
  const t = useT();
  const [shortcuts, setShortcuts] = useState<ShortcutStateInfo | null>(null);
  const [loginItem, setLoginItem] = useState<LoginItemState | null>(null);
  const [openAtLogin, setOpenAtLogin] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    Promise.resolve()
      .then(() => window.reqraft.shortcutsState())
      .then(setShortcuts)
      .catch(() => {
        setShortcuts({ registered: [], rejected: [], conflicts: [], suspended: false });
      });
    Promise.resolve()
      .then(() => window.reqraft.loginItemState())
      .then(setLoginItem)
      .catch(() => {
        setLoginItem({ available: false });
      });
  }, []);

  const capture = shortcuts?.registered.find((shortcut) => shortcut.intent === "capture");
  const input = shortcuts?.registered.find((shortcut) => shortcut.intent === "input");
  const appManaged = loginItem?.available === true && loginItem.managedBy === "app";
  const systemManaged = loginItem?.available === true && loginItem.managedBy === "system";

  const leave = async (thenTry: boolean): Promise<void> => {
    setLeaving(true);
    // The choice only leaves with the step: unticking then ticking the box must
    // not register or remove anything in between. A failure is said once, then
    // no longer holds the window: Preferences have the same setting.
    if (
      errorKey === null &&
      loginItem?.available === true &&
      loginItem.managedBy === "app" &&
      loginItem.enabled !== openAtLogin
    ) {
      const problem = await window.reqraft
        .setLoginItem(openAtLogin)
        .then((state) => {
          setLoginItem(state);
          return loginItemProblem(state, openAtLogin);
        })
        .catch(() => "refused" as const);
      if (problem !== null) {
        setErrorKey(
          problem === "approval" ? "settings.loginItemNeedsApproval" : "settings.loginItemFailed",
        );
        setLeaving(false);
        return;
      }
    }
    try {
      if (thenTry) await window.reqraft.openInputCapsule();
      window.close();
    } catch {
      setErrorKey("settings.remedy.actionFailed");
      setLeaving(false);
    }
  };

  return (
    <>
      <div className="onboarding-body">
        <ReadyHeader modelMissing={local.note !== undefined} />

        <div className="onboarding-card">
          {local.note && <LocalModelAdviceNote {...local.note} />}
          {shortcuts !== null && capture === undefined ? (
            <div className="onboarding-banner onboarding-banner-warn" role="alert">
              <TriangleAlert size={13} aria-hidden /> {t("onboarding.readyNoShortcut")}
            </div>
          ) : (
            <div className="onboarding-field onboarding-field-compact">
              <span className="onboarding-label onboarding-label-icon">
                <TextSelect size={16} strokeWidth={1.7} aria-hidden />
                <span>
                  <span className="onboarding-label-title">{t("onboarding.readyCapture")}</span>
                  <span className="onboarding-label-detail">
                    {t("onboarding.readyCaptureDetail")}
                  </span>
                </span>
              </span>
              <span className="onboarding-ready-key">
                {capture === undefined ? "…" : <kbd>{capture.label}</kbd>}
              </span>
            </div>
          )}

          {input !== undefined && (
            <div className="onboarding-field onboarding-field-compact">
              <span className="onboarding-label onboarding-label-icon">
                <Keyboard size={16} strokeWidth={1.7} aria-hidden />
                <span>
                  <span className="onboarding-label-title">{t("onboarding.readyInput")}</span>
                  <span className="onboarding-label-detail">
                    {t("onboarding.readyInputDetail")}
                  </span>
                </span>
              </span>
              <span className="onboarding-ready-key">
                <kbd>{input.label}</kbd>
              </span>
            </div>
          )}

          {appManaged && (
            <label className="onboarding-field onboarding-field-compact onboarding-check">
              <span className="onboarding-label onboarding-label-icon">
                <LogIn size={16} strokeWidth={1.7} aria-hidden />
                <span>
                  <span className="onboarding-label-title">{t("onboarding.loginItem")}</span>
                  <span className="onboarding-label-detail">{t("onboarding.loginItemDetail")}</span>
                </span>
              </span>
              <span className="onboarding-ready-key">
                <input
                  type="checkbox"
                  checked={openAtLogin}
                  onChange={(event) => {
                    setOpenAtLogin(event.target.checked);
                    setErrorKey(null);
                  }}
                />
              </span>
            </label>
          )}

          {systemManaged && (
            <div className="onboarding-field onboarding-field-compact">
              <span className="onboarding-label onboarding-label-icon">
                <LogIn size={16} strokeWidth={1.7} aria-hidden />
                <span>
                  <span className="onboarding-label-title">{t("onboarding.loginItem")}</span>
                  <span className="onboarding-label-detail">{t("onboarding.loginItemSystem")}</span>
                </span>
              </span>
            </div>
          )}
        </div>

        {errorKey !== null && (
          <div className="onboarding-banner onboarding-banner-warn" role="alert">
            <TriangleAlert size={13} aria-hidden /> {t(errorKey)}
          </div>
        )}
      </div>

      <footer className="onboarding-footer">
        <div className="onboarding-footer-inner">
          <span className="onboarding-hint">{t("onboarding.readyHint")}</span>
          <Button
            variant="neutral"
            disabled={leaving}
            onClick={() => {
              void leave(false);
            }}
          >
            {t("onboarding.done")}
          </Button>
          <Button
            disabled={leaving}
            onClick={() => {
              void leave(true);
            }}
          >
            {t("onboarding.tryNow")}
          </Button>
        </div>
      </footer>
    </>
  );
}
