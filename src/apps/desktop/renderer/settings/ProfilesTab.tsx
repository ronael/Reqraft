import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useT, type Translate } from "../shared/i18n.js";
import {
  Check,
  Circle,
  CircleDot,
  CopyPlus,
  Download,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  isTakenByReqraft,
  isValidCustomProfileId,
  REPROMPT_LEVEL_IDS,
  type ProfileCatalogEntry,
  type ProfileCatalogResponse,
  type ProfileDetail,
  type ProfileDraft,
  type ProfileSaveRequest,
  type SafeConfig,
} from "@/apps/desktop/shared/ipc-contract.js";
import { Button } from "../shared/Button.js";
import { InlineMessage } from "../shared/InlineMessage.js";
import { ipcFailureMessage } from "../shared/ipc-failure.js";
import { Select } from "../shared/Select.js";
import { useNewestValue } from "../shared/useNewestValue.js";

/**
 * Settings → Profils.
 *
 * Every read and every write goes through the IPC bridge: this file never
 * touches a file, a path or a schema. What it validates below is only there to
 * show a problem before a round trip — the main process validates for real,
 * against `src/profiles/`, and its refusal is what actually protects the store.
 */

/** Built-in ids a local profile may inherit from, mirrored from the catalogue. */
function builtinIds(entries: readonly ProfileCatalogEntry[]): string[] {
  return entries.filter((entry) => entry.origin === "builtin").map((entry) => entry.id);
}

/**
 * A usable id derived from a display name.
 *
 * Only a suggestion, and only for the field's convenience: the id the user
 * ends up with is validated by the main process. Accents are stripped before
 * the charset filter, so "Rédaction web" gives "redaction-web".
 */
export function suggestId(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part !== "")
    .join("-")
    .slice(0, 64)
    .replace(/-$/, "");
}

const EMPTY_FORM: ProfileDraft = {
  mode: "create",
  id: "",
  name: "",
  description: "",
  extends: "",
  defaultLevel: "standard",
  instructions: "",
};

/**
 * The first thing wrong with the form, or `undefined`.
 *
 * One message at a time, in field order, so the user is not handed a list to
 * map back onto rows.
 */
export function findFormProblem(
  form: ProfileDraft,
  taken: readonly string[],
  t: Translate = (key) => key,
): string | undefined {
  if (form.name.trim() === "") return t("profiles.nameRequired");
  const id = form.id.trim();
  if (id === "") return t("profiles.idRequired");
  // An edit keeps its own id, so it is not a collision with itself.
  if (isTakenByReqraft(id) || (form.mode !== "update" && taken.includes(id))) {
    return t("profiles.idTaken", { id });
  }
  if (!isValidCustomProfileId(id)) return t("profiles.idInvalid");
  if (form.mode === "duplicate") return undefined;
  if (form.description.trim() === "") return t("profiles.descriptionRequired");
  if (form.instructions.trim() === "") return t("profiles.instructionsRequired");
  return undefined;
}

export interface ProfilesTabProps {
  config: SafeConfig;
  /** Held by the window: this tab goes away as soon as another one opens. */
  draft: ProfileDraft | null;
  onDraftChange: Dispatch<SetStateAction<ProfileDraft | null>>;
  /** What went wrong, said by the window; `null` once something else is asked. */
  onFailure(message: string | null): void;
  onSelectDefault(id: string): void;
}

export function ProfilesTab({
  config,
  draft: form,
  onDraftChange: setForm,
  onFailure,
  onSelectDefault,
}: Readonly<ProfilesTabProps>): React.JSX.Element {
  const t = useT();
  const {
    value: catalog,
    showSaved: showCatalog,
    showRead: showCatalogRead,
  } = useNewestValue<ProfileCatalogResponse | null>(null);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  /** Why the list could not be read, until it can. */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    showCatalogRead(window.reqraft.profileCatalog())
      .then(() => {
        setUnreadable(null);
      })
      .catch((cause: unknown) => {
        setUnreadable(ipcFailureMessage(cause));
      });
  }, [showCatalogRead]);

  // Again on coming back: `rp profiles` writes the same files.
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  /** Runs a mutation, its failure said instead of crashing the tab. */
  const run = useCallback(
    async (operation: () => Promise<{ catalog: ProfileCatalogResponse }>): Promise<boolean> => {
      setBusy(true);
      onFailure(null);
      try {
        const { catalog: next } = await operation();
        showCatalog(next);
        return true;
      } catch (cause) {
        onFailure(ipcFailureMessage(cause));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onFailure, showCatalog],
  );

  const entries = catalog?.entries ?? [];
  const locals = entries.filter((entry) => entry.origin === "local");
  const takenIds = entries.map((entry) => entry.id);

  const openEdit = useCallback(
    (id: string) => {
      onFailure(null);
      setProblem(undefined);
      void window.reqraft
        .readProfile(id)
        .then((detail: ProfileDetail) => {
          setForm({
            mode: "update",
            sourceId: detail.id,
            id: detail.id,
            name: detail.name,
            description: detail.description,
            extends: detail.extends ?? "",
            defaultLevel: detail.defaultLevel,
            instructions: detail.instructions,
          });
        })
        .catch((cause: unknown) => {
          onFailure(ipcFailureMessage(cause));
        });
    },
    [onFailure, setForm],
  );

  const submit = useCallback(async () => {
    if (form === null) return;
    const found = findFormProblem(form, takenIds, t);
    if (found !== undefined) {
      setProblem(found);
      return;
    }
    setProblem(undefined);

    const ok = await run(() =>
      form.mode === "duplicate"
        ? window.reqraft.duplicateProfile({
            sourceId: form.sourceId ?? "",
            targetId: form.id.trim(),
            name: form.name.trim(),
          })
        : window.reqraft.saveProfile({
            mode: form.mode === "update" ? "update" : "create",
            profile: {
              id: form.id.trim(),
              name: form.name.trim(),
              description: form.description.trim(),
              ...(form.extends === ""
                ? {}
                : {
                    extends: form.extends as NonNullable<ProfileSaveRequest["profile"]["extends"]>,
                  }),
              defaultLevel: form.defaultLevel,
              instructions: form.instructions.trim(),
            },
          }),
    );
    // Only what was saved is cleared: someone may have left the tab meanwhile
    // and come back to write something else.
    if (ok) setForm((current) => (current === form ? null : current));
  }, [form, run, setForm, t, takenIds]);

  if (form !== null) {
    return (
      <ProfileForm
        form={form}
        bases={builtinIds(entries)}
        problem={problem}
        busy={busy}
        onChange={(next) => {
          setForm(next);
          // A problem on screen keeps Save disabled, so it follows the form:
          // fixing the field re-enables Save, and the next field still wrong
          // takes its place.
          if (problem !== undefined) setProblem(findFormProblem(next, takenIds, t));
        }}
        onCancel={() => {
          setForm(null);
          setProblem(undefined);
          onFailure(null);
        }}
        onSubmit={() => {
          void submit();
        }}
      />
    );
  }

  return (
    <>
      {unreadable !== null && (
        <InlineMessage tone="error" role="alert" className="settings-config-notice">
          {unreadable}
        </InlineMessage>
      )}
      {catalog?.problems.map((entry) => (
        // Un profil masqué par le projet fonctionne : il n'est pas un
        // avertissement, seulement une note. Les peindre pareil apprendrait à
        // ignorer les deux.
        <p
          key={entry.path}
          className={entry.kind === "shadowed" ? "settings-note muted" : "settings-warning"}
        >
          {entry.detail}
          {/* The file has to be fixed by hand, and this is the only place that
              says where it is. */}
          {entry.kind === "invalid" && <span className="settings-warning-path">{entry.path}</span>}
        </p>
      ))}

      <div className="profile-toolbar">
        <p className="profile-intro">{t("profiles.intro")}</p>
        <Button
          className="profile-new"
          onClick={() => {
            onFailure(null);
            setForm({ ...EMPTY_FORM });
          }}
        >
          <Plus size={15} aria-hidden />
          {t("profiles.new")}
        </Button>
      </div>

      {locals.length === 0 && <p className="profile-empty-note">{t("profiles.empty")}</p>}

      <div className="profile-list" role="list">
        {entries.map((entry) => (
          <ProfileRow
            key={entry.id}
            entry={entry}
            busy={busy}
            confirming={pendingDelete === entry.id}
            isDefault={entry.id === config.defaultProfile}
            onCancelDelete={() => {
              setPendingDelete(null);
            }}
            onConfirmDelete={() => {
              void run(() => window.reqraft.deleteProfile(entry.id)).then((ok) => {
                if (ok) setPendingDelete(null);
              });
            }}
            onDuplicate={() => {
              onFailure(null);
              setForm({
                ...EMPTY_FORM,
                mode: "duplicate",
                sourceId: entry.id,
                name: entry.name,
                description: "",
                defaultLevel: entry.defaultLevel ?? "standard",
                // The id is left empty: a duplicate opening on a taken
                // id would only ever fail on save.
                instructions: "",
              });
            }}
            onEdit={() => {
              openEdit(entry.id);
            }}
            onExport={() => {
              onFailure(null);
              void window.reqraft.exportProfile(entry.id).catch((cause: unknown) => {
                onFailure(ipcFailureMessage(cause));
              });
            }}
            onSelectDefault={() => {
              onSelectDefault(entry.id);
            }}
            onStartDelete={() => {
              setPendingDelete(entry.id);
            }}
          />
        ))}
      </div>
    </>
  );
}

interface ProfileRowProps {
  entry: ProfileCatalogEntry;
  busy: boolean;
  confirming: boolean;
  isDefault: boolean;
  onCancelDelete(): void;
  onConfirmDelete(): void;
  onDuplicate(): void;
  onEdit(): void;
  onExport(): void;
  onSelectDefault(): void;
  onStartDelete(): void;
}

function ProfileRow({
  entry,
  busy,
  confirming,
  isDefault,
  onCancelDelete,
  onConfirmDelete,
  onDuplicate,
  onEdit,
  onExport,
  onSelectDefault,
  onStartDelete,
}: Readonly<ProfileRowProps>): React.JSX.Element {
  const t = useT();
  const isLocal = entry.origin === "local";
  const isAuto = entry.origin === "auto";
  const meta = profileMeta(entry, isDefault, t);

  return (
    <div className={isDefault ? "profile-row profile-row-active" : "profile-row"} role="listitem">
      <div className="profile-identity">
        <div className="profile-card-head">
          <div className="settings-row-title profile-name">
            <span className="profile-name-text">{entry.name}</span>
            <span className="profile-origin">{profileOriginLabel(entry.origin, t)}</span>
          </div>
        </div>
        <div className="settings-row-detail profile-description">{entry.description}</div>
        {confirming && (
          <div className="settings-row-detail profile-confirm">
            {t("profiles.confirmDeleteQuestion", { id: entry.id })}
          </div>
        )}
      </div>

      <div className="profile-row-footer">
        <div className="settings-row-detail profile-meta">{meta}</div>
        <div className="profile-actions">
          {confirming ? (
            <DeleteConfirmationActions
              busy={busy}
              onCancel={onCancelDelete}
              onConfirm={onConfirmDelete}
            />
          ) : (
            <ProfileRowActions
              isAuto={isAuto}
              isDefault={isDefault}
              isLocal={isLocal}
              onDuplicate={onDuplicate}
              onEdit={onEdit}
              onExport={onExport}
              onSelectDefault={onSelectDefault}
              onStartDelete={onStartDelete}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function profileOriginLabel(
  origin: ProfileCatalogEntry["origin"],
  t: Translate = (key) => key,
): string {
  // `Auto` et `Local` sont les mêmes mots dans les deux langues ; seul
  // « Intégré » change.
  if (origin === "auto") return "Auto";
  if (origin === "local") return "Local";
  return t("profiles.builtin");
}

function profileMeta(
  entry: ProfileCatalogEntry,
  isDefault: boolean,
  t: Translate = (key) => key,
): string {
  if (entry.defaultLevel !== undefined) {
    return t("profiles.levelMeta", { level: entry.defaultLevel });
  }
  if (isDefault) return t("profiles.tooltipInUse");
  return entry.id;
}

interface DeleteConfirmationActionsProps {
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}

function DeleteConfirmationActions({
  busy,
  onCancel,
  onConfirm,
}: Readonly<DeleteConfirmationActionsProps>): React.JSX.Element {
  const t = useT();
  return (
    <>
      <IconButton
        label={t("profiles.confirmDelete")}
        tone="danger"
        disabled={busy}
        onClick={onConfirm}
      >
        <Check size={15} aria-hidden />
      </IconButton>
      <IconButton label={t("settings.cancel")} onClick={onCancel}>
        <X size={15} aria-hidden />
      </IconButton>
    </>
  );
}

interface ProfileRowActionsProps {
  isAuto: boolean;
  isDefault: boolean;
  isLocal: boolean;
  onDuplicate(): void;
  onEdit(): void;
  onExport(): void;
  onSelectDefault(): void;
  onStartDelete(): void;
}

function ProfileRowActions({
  isAuto,
  isDefault,
  isLocal,
  onDuplicate,
  onEdit,
  onExport,
  onSelectDefault,
  onStartDelete,
}: Readonly<ProfileRowActionsProps>): React.JSX.Element {
  const t = useT();
  return (
    <>
      <IconButton
        label={isDefault ? t("profiles.tooltipInUse") : t("profiles.use")}
        active={isDefault}
        // Not disabled: a radio you cannot press reads as broken, and
        // re-selecting the current one is harmless.
        onClick={onSelectDefault}
      >
        {isDefault ? <CircleDot size={15} aria-hidden /> : <Circle size={15} aria-hidden />}
      </IconButton>
      {isLocal && (
        <IconButton label={t("settings.edit")} onClick={onEdit}>
          <Pencil size={15} aria-hidden />
        </IconButton>
      )}
      {!isAuto && (
        <IconButton label={t("profiles.duplicate")} onClick={onDuplicate}>
          <CopyPlus size={15} aria-hidden />
        </IconButton>
      )}
      {!isAuto && (
        <IconButton label={t("profiles.export")} onClick={onExport}>
          <Download size={15} aria-hidden />
        </IconButton>
      )}
      {isLocal && (
        <IconButton label={t("settings.delete")} tone="danger" onClick={onStartDelete}>
          <Trash2 size={15} aria-hidden />
        </IconButton>
      )}
    </>
  );
}

interface ProfileFormProps {
  form: ProfileDraft;
  bases: readonly string[];
  problem: string | undefined;
  busy: boolean;
  onChange(next: ProfileDraft): void;
  onCancel(): void;
  onSubmit(): void;
}

function ProfileForm({
  form,
  bases,
  problem,
  busy,
  onChange,
  onCancel,
  onSubmit,
}: Readonly<ProfileFormProps>): React.JSX.Element {
  const t = useT();
  const setField = (patch: Partial<ProfileDraft>): void => {
    onChange({ ...form, ...patch, typed: true });
  };
  const duplicate = form.mode === "duplicate";

  return (
    <section className="settings-section profile-form">
      <header className="profile-form-head">
        <div className="profile-form-title">
          {form.mode === "update" && t("profiles.formUpdateTitle", { id: form.sourceId ?? "" })}
          {form.mode === "duplicate" &&
            t("profiles.formDuplicateTitle", { id: form.sourceId ?? "" })}
          {form.mode === "create" && t("profiles.formCreateTitle")}
        </div>
      </header>

      {(duplicate || problem !== undefined) && (
        <div className="settings-messages profile-form-messages">
          {duplicate && <InlineMessage tone="info">{t("profiles.duplicateNote")}</InlineMessage>}
          {problem !== undefined && (
            <InlineMessage tone="warning" role="alert">
              {problem}
            </InlineMessage>
          )}
        </div>
      )}

      <div className="settings-group profile-form-group">
        <div className="profile-form-grid">
          <label className="profile-field">
            <span>{t("profiles.name")}</span>
            <input
              className="settings-input"
              value={form.name}
              onChange={(event) => {
                const name = event.target.value;
                // The id follows the name until the user types one of their own.
                const follows = form.mode !== "update" && form.id === suggestId(form.name);
                setField(follows ? { name, id: suggestId(name) } : { name });
              }}
            />
          </label>

          <label className="profile-field">
            <span>
              {t("settings.identifier")}
              {form.mode === "update" && (
                <span className="profile-origin">{t("profiles.notEditableTag")}</span>
              )}
            </span>
            <input
              className="settings-input"
              value={form.id}
              disabled={form.mode === "update"}
              onChange={(event) => {
                setField({ id: event.target.value });
              }}
            />
          </label>

          {!duplicate && (
            <>
              <label className="profile-field profile-field-wide">
                <span>{t("profiles.description")}</span>
                <input
                  className="settings-input"
                  value={form.description}
                  onChange={(event) => {
                    setField({ description: event.target.value });
                  }}
                />
              </label>

              <div className="profile-field">
                <span>{t("profiles.base")}</span>
                <Select
                  value={form.extends}
                  ariaLabel={t("profiles.base")}
                  onChange={(value) => {
                    setField({ extends: value });
                  }}
                  options={[
                    { value: "", label: t("profiles.noneLevel") },
                    ...bases.map((id) => ({ value: id, label: id })),
                  ]}
                />
              </div>

              <div className="profile-field">
                <span>{t("profiles.defaultLevel")}</span>
                <Select
                  value={form.defaultLevel}
                  ariaLabel={t("profiles.defaultLevel")}
                  onChange={(value) => {
                    setField({ defaultLevel: value as ProfileDraft["defaultLevel"] });
                  }}
                  options={REPROMPT_LEVEL_IDS.map((level) => ({ value: level, label: level }))}
                />
              </div>

              <label className="profile-field profile-field-wide profile-instructions">
                <span>{t("profiles.instructions")}</span>
                <textarea
                  className="settings-input profile-textarea"
                  rows={6}
                  value={form.instructions}
                  onChange={(event) => {
                    setField({ instructions: event.target.value });
                  }}
                />
              </label>
            </>
          )}
        </div>

        <div className="settings-group-foot">
          <div className="settings-actions profile-form-actions">
            <Button variant="neutral" disabled={busy} onClick={onCancel}>
              {t("settings.cancel")}
            </Button>
            <Button disabled={busy || problem !== undefined} onClick={onSubmit}>
              {busy ? t("settings.saving") : t("settings.save")}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

interface IconButtonProps {
  /** Read by screen readers and shown as the native tooltip. */
  label: string;
  tone?: "neutral" | "danger";
  active?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: React.ReactNode;
}

/**
 * A square action button carrying an icon.
 *
 * The label is never dropped, only moved: five labelled buttons per row left
 * the description wrapping in a 170px column, so the wording moves to
 * `aria-label` and `title` — visible on hover, and the only thing a screen
 * reader ever had.
 */
function IconButton({
  label,
  tone = "neutral",
  active = false,
  disabled = false,
  onClick,
  children,
}: Readonly<IconButtonProps>): React.JSX.Element {
  const classes = ["icon-button"];
  if (tone === "danger") classes.push("icon-button-danger");
  if (active) classes.push("icon-button-active");

  return (
    <button
      type="button"
      className={classes.join(" ")}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
