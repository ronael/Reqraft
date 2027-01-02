import { useEffect } from "react";
import type { AnnouncementId } from "@/apps/desktop/shared/ipc-contract.js";
import { Button } from "../shared/Button.js";
import { useT } from "../shared/i18n.js";
import { InlineMessage } from "../shared/InlineMessage.js";
import { useNewestValue } from "../shared/useNewestValue.js";

/**
 * What is new since the last version seen: said once, whether the person opens
 * it or puts it off.
 *
 * In the panel, where a result would stand, for as long as there is none. Read
 * again when the panel opens: it lives as long as the application, and whoever
 * has just read the discovery has nothing left to learn here.
 */
export function PanelNews(): React.JSX.Element | null {
  const t = useT();
  const {
    value: news,
    showSaved,
    showRead,
  } = useNewestValue<AnnouncementId | undefined>(undefined);

  useEffect(() => {
    const read = (): void => {
      showRead(window.requigami.announcements().then(([first]) => first)).catch(() => undefined);
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("focus", read);
    };
  }, [showRead]);

  if (news === undefined) return null;

  const close = (): void => {
    showSaved(undefined);
    void window.requigami.dismissAnnouncement(news).catch(() => undefined);
  };

  return (
    <div className="popover-section popover-announcement">
      <InlineMessage tone="info">{t("popover.agentsNew")}</InlineMessage>
      <div className="popover-announcement-actions">
        <Button variant="neutral" onClick={close}>
          {t("popover.agentsLater")}
        </Button>
        <Button
          onClick={() => {
            close();
            void window.requigami.openSettings("agents").catch(() => undefined);
          }}
        >
          {t("popover.agentsSetup")}
        </Button>
      </div>
    </div>
  );
}
