import { useEffect } from "react";
import {
  AUTO_PROFILE_ID,
  type ProfileCatalogEntry,
  type ProfileCatalogResponse,
} from "@/apps/desktop/shared/ipc-contract.js";
import { useNewestValue } from "./useNewestValue.js";

/** The profiles a surface offers, and the one a run uses when nobody chose. */
type OfferedProfiles = Pick<ProfileCatalogResponse, "entries" | "defaultProfile">;

const NOT_READ: OfferedProfiles = { entries: [], defaultProfile: AUTO_PROFILE_ID };

/**
 * The profiles a surface offers, kept current.
 *
 * The capsule, the panel and the Requigami window live as long as the
 * application. Read once, their list would be the one of its launch: a profile
 * created in the settings would be missing, a deleted one still offered. The
 * command line writes profiles too, and nothing announces it: they are read
 * again when the person comes back to the surface.
 *
 * Files on disk: an unreadable catalogue leaves the list empty, and the surface
 * works without its picker.
 */
export function useProfiles(): OfferedProfiles {
  const { value: profiles, showSaved, showRead } = useNewestValue(NOT_READ);

  useEffect(() => {
    const read = (): void => {
      showRead(window.requigami.profileCatalog()).catch(() => undefined);
    };
    const offChanged = window.requigami.onProfilesChanged(showSaved);
    read();
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("focus", read);
      offChanged();
    };
  }, [showRead, showSaved]);

  return profiles;
}

/**
 * The profile chosen in a surface, or null once it is gone: the surface goes
 * back to its default choice, instead of sending a profile that no longer
 * exists. An empty list has not been read, and says nothing about the choice.
 */
export function existingProfile(
  chosen: string | null,
  profiles: readonly ProfileCatalogEntry[],
): string | null {
  const isKnown = profiles.length === 0 || profiles.some(({ id }) => id === chosen);
  return isKnown ? chosen : null;
}
