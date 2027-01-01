import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "./i18n.js";
import { ChevronLeft, Search } from "lucide-react";
import { type ProfileCatalogEntry } from "@/apps/desktop/shared/ipc-contract.js";
import { filterProfiles, groupProfiles } from "./profiles.js";

/**
 * Choosing a profile when there may be many of them.
 *
 * A row of chips works for the six built-ins and falls apart the moment
 * someone writes their own: eight profiles already wrapped onto three lines.
 * So the choice is progressive — a trigger showing what is active, and a
 * searchable list behind it, whose height never depends on the catalogue.
 *
 * The list takes over the popover body rather than floating above it. The
 * window is 320×260, fixed and not resizable, and Electron draws nothing
 * outside those bounds: an overlay panel is simply cut off. Replacing the body
 * is what keeps every row reachable at that size.
 */

/** The list as a form: a button outside it can take the highlighted profile. */
export const PROFILE_SHEET_FORM = "profile-sheet";

export interface ProfileSheetProps {
  entries: ProfileCatalogEntry[];
  selectedId: string;
  /**
   * The list asks a question before a run, instead of covering a screen: there
   * is nothing to go back to, and Enter alone takes the profile in use.
   */
  isQuestion?: boolean;
  onSelect(id: string): void;
  onClose(): void;
  onManage(): void;
}

/** The panel shows five rows or so: past them, the arrows walked out of sight. */
function bringIntoView(list: HTMLElement | null, index: number): void {
  const option = list?.querySelectorAll(".profile-option").item(index);
  if (typeof option?.scrollIntoView === "function") option.scrollIntoView({ block: "nearest" });
}

export function ProfileSheet(props: Readonly<ProfileSheetProps>): React.JSX.Element {
  const t = useT();
  const { isQuestion = false } = props;
  const [query, setQuery] = useState("");
  /** The row the arrows or the mouse went to, until the search changes the list. */
  const [pointed, setPointed] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => filterProfiles(props.entries, query), [props.entries, query]);
  const groups = useMemo(() => groupProfiles(matches), [matches]);
  // Flattened in display order, so the arrows walk the list as it is read.
  const walkable = useMemo(() => groups.flatMap((group) => group.entries), [groups]);
  const inUse = walkable.findIndex((entry) => entry.id === props.selectedId);
  const highlighted = pointed ?? (isQuestion && query === "" ? Math.max(inUse, 0) : 0);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // The profile in use can be one that does not show when the list opens.
  useEffect(() => {
    if (isQuestion && pointed === null) bringIntoView(listRef.current, highlighted);
  }, [highlighted, isQuestion, pointed]);

  const walk = (step: 1 | -1): void => {
    if (walkable.length === 0) return;
    const next = (highlighted + step + walkable.length) % walkable.length;
    setPointed(next);
    bringIntoView(listRef.current, next);
  };

  const takeHighlighted = (): void => {
    // No list could be read: the profile in use still is one.
    const unlisted = props.entries.length === 0 ? props.selectedId : undefined;
    const id = walkable[highlighted]?.id ?? unlisted;
    if (id !== undefined) props.onSelect(id);
  };

  /**
   * The keys of the list stop here. A browser runs React's update between two
   * listeners of the same key press: the window, by then without its list, took
   * esc for its own, and the capsule closed with its result.
   */
  const claim = (event: React.KeyboardEvent): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <section
      className="profile-sheet"
      role="dialog"
      aria-label={t("picker.dialogLabel")}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          claim(event);
          props.onClose();
          return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          claim(event);
          // Back where Enter takes the profile the arrows highlight.
          searchRef.current?.focus();
          walk(event.key === "ArrowDown" ? 1 : -1);
        }
      }}
    >
      <div className="profile-sheet-head">
        {isQuestion ? (
          <span className="profile-sheet-question">{t("picker.dialogLabel")}</span>
        ) : (
          <button
            type="button"
            className="profile-sheet-back"
            aria-label={t("picker.backToInput")}
            onClick={props.onClose}
          >
            <ChevronLeft size={13} aria-hidden />
            {t("picker.title")}
          </button>
        )}
        <span className="profile-sheet-count">
          {t(props.entries.length > 1 ? "picker.available" : "picker.availableOne", {
            count: String(props.entries.length),
          })}
        </span>
      </div>

      <form
        id={PROFILE_SHEET_FORM}
        className="profile-sheet-search"
        onSubmit={(event) => {
          event.preventDefault();
          takeHighlighted();
        }}
      >
        <Search size={12} aria-hidden />
        <input
          ref={searchRef}
          className="profile-sheet-input"
          placeholder={t("picker.search")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPointed(null);
          }}
          // Here only: anywhere else, Enter belongs to the button that has the focus.
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            claim(event);
            takeHighlighted();
          }}
        />
      </form>

      <div className="profile-sheet-list" ref={listRef}>
        {walkable.length === 0 && <p className="profile-sheet-empty">{t("picker.noMatch")}</p>}
        {groups.map((group) => (
          <div key={group.origin} className="profile-sheet-group">
            <div className="profile-sheet-group-label">{t(group.labelKey)}</div>
            {group.entries.map((entry) => {
              const index = walkable.indexOf(entry);
              const active = entry.id === props.selectedId;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={
                    index === highlighted
                      ? "profile-option profile-option-highlighted"
                      : "profile-option"
                  }
                  aria-current={active}
                  title={entry.description}
                  onMouseEnter={() => {
                    setPointed(index);
                  }}
                  onFocus={() => {
                    setPointed(index);
                  }}
                  onClick={() => {
                    props.onSelect(entry.id);
                  }}
                >
                  <span
                    className={active ? "profile-dot profile-dot-active" : "profile-dot"}
                    aria-hidden
                  />
                  <span className="profile-option-name mono">{entry.name}</span>
                  <span className="profile-option-hint">
                    {active ? t("picker.active") : entry.description}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <button type="button" className="profile-sheet-manage" onClick={props.onManage}>
        <span>{t("picker.manage")}</span>
        <span aria-hidden>›</span>
      </button>
    </section>
  );
}
