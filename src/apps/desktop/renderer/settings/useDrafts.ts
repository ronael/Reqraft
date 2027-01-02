import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { EndpointDraft, ProfileDraft } from "@/apps/desktop/shared/ipc-contract.js";

interface Drafts {
  profile: ProfileDraft | null;
  setProfile: Dispatch<SetStateAction<ProfileDraft | null>>;
  endpoint: EndpointDraft | null;
  setEndpoint: Dispatch<SetStateAction<EndpointDraft | null>>;
}

/** A form that was only opened is read again next time: its file may have changed. */
function typedDraft<T extends { typed?: true }>(draft: T | null): T | null {
  return draft?.typed === true ? draft : null;
}

/**
 * The profile and the provider being written in Settings.
 *
 * They live above the tabs, which are unmounted as soon as another one opens,
 * and in the main process too: this page ends with its window.
 */
export function useDrafts(): Drafts {
  const [profile, setProfile] = useState<ProfileDraft | null>(null);
  const [endpoint, setEndpoint] = useState<EndpointDraft | null>(null);
  // Before it, the forms are empty because nothing was read yet: saying so to
  // the main process would erase what it keeps.
  const [read, setRead] = useState(false);

  useEffect(() => {
    window.requigami
      .settingsDrafts()
      .then((kept) => {
        setProfile((current) => current ?? kept.profile);
        setEndpoint((current) => current ?? kept.endpoint);
      })
      // The forms then open empty, as they do when nothing was left.
      .catch(() => undefined)
      .finally(() => {
        setRead(true);
      });
  }, []);

  useEffect(() => {
    if (!read) return;
    window.requigami
      .keepSettingsDrafts({ profile: typedDraft(profile), endpoint: typedDraft(endpoint) })
      // Nothing is lost yet: the text is on screen, and the next key tries again.
      .catch(() => undefined);
  }, [endpoint, profile, read]);

  return { profile, setProfile, endpoint, setEndpoint };
}
