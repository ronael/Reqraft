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

export interface ProfileSheetProps {
  entries: ProfileCatalogEntry[];
  selectedId: string;
  onSelect(id: string): void;
  onClose(): void;
  onManage(): void;
}

export function ProfileSheet(props: Readonly<ProfileSheetProps>): React.JSX.Element {
  const t = useT();
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => filterProfiles(props.entries, query), [props.entries, query]);
  const groups = useMemo(() => groupProfiles(matches), [matches]);
  // Flattened in display order, so the arrows walk the list as it is read.
  const walkable = useMemo(() => groups.flatMap((group) => group.entries), [groups]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    setHighlighted(0);
  }, [query]);

  const walk = (step: 1 | -1): void => {
    if (walkable.length === 0) return;
    const next = (highlighted + step + walkable.length) % walkable.length;
    setHighlighted(next);
    // The panel shows five rows or so: past them, the arrows walked out of sight.
    const option = listRef.current?.querySelectorAll(".profile-option").item(next);
    if (typeof option?.scrollIntoView === "function") option.scrollIntoView({ block: "nearest" });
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
        <button
          type="button"
          className="profile-sheet-back"
          aria-label={t("picker.backToInput")}
          onClick={props.onClose}
        >
          <ChevronLeft size={13} aria-hidden />
          {t("picker.title")}
        </button>
        <span className="profile-sheet-count">
          {t(props.entries.length > 1 ? "picker.available" : "picker.availableOne", {
            count: String(props.entries.length),
          })}
        </span>
      </div>

      <div className="profile-sheet-search">
        <Search size={12} aria-hidden />
        <input
          ref={searchRef}
          className="profile-sheet-input"
          placeholder={t("picker.search")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          // Here only: anywhere else, Enter belongs to the button that has the focus.
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            claim(event);
            const target = walkable[highlighted];
            if (target) props.onSelect(target.id);
          }}
        />
      </div>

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
                    setHighlighted(index);
                  }}
                  onFocus={() => {
                    setHighlighted(index);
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
