/* @jsxImportSource @opentui/react */
import React from "react";
import { PromptEditor } from "@/apps/cli/tui/components/PromptEditor.js";
import { Transcript } from "@/apps/cli/tui/components/Transcript.js";
import { Header } from "@/apps/cli/tui/components/Header.js";
import { StatusBar } from "@/apps/cli/tui/components/StatusBar.js";
import { SelectPicker } from "@/apps/cli/tui/components/SelectPicker.js";
import { CommandPalette } from "@/apps/cli/tui/components/CommandPalette.js";
import { HelpOverlay } from "@/apps/cli/tui/components/HelpOverlay.js";
import { TooSmall } from "@/apps/cli/tui/components/TooSmall.js";
import { Toast, type ToastTone } from "@/apps/cli/tui/components/Toast.js";
import { ProfileActions } from "@/apps/cli/tui/components/ProfileActions.js";
import { ProfileForm } from "@/apps/cli/tui/components/ProfileForm.js";
import type { ProfileFormState } from "@/apps/cli/ui/profile-form.js";
import type { ProfileOrigin } from "@/profiles/catalog.js";
import { Stack } from "@/apps/cli/tui/primitives/Stack.js";
import { theme, editorSurfaceOverhead } from "@/apps/cli/tui/theme/index.js";
import { resolveLayout } from "@/apps/cli/tui/model/layout.js";
import { hasResult, isBusy, type ResultState } from "@/apps/cli/tui/model/result-state.js";
import {
  hasOverlay as isOverlayOpen,
  isActive,
  isListOverlay,
  type OverlayState,
} from "@/apps/cli/tui/model/overlay.js";
import { isZoneFocused, type FocusState } from "@/apps/cli/tui/model/focus.js";
import { getPickerRows, takesTypedModel, type PickerId } from "@/apps/cli/ui/modal-options.js";
import type { ResultViewMode } from "@/apps/cli/ui/result-view.js";
import type { CommandId } from "@/apps/cli/tui/model/commands.js";
import type { ToolbarValues } from "@/apps/cli/tui/components/Toolbar.js";
import type { Translator } from "@/i18n/translate.js";

export interface ToastState {
  message: string;
  tone: ToastTone;
  key: number;
}

/** What each picker is called, and what it says when nothing matches. */
const PICKER_TEXTS = {
  profile: { title: "tui.changeProfile", noMatch: "tui.picker.noMatch.profile" },
  level: { title: "tui.changeLevel", noMatch: "tui.picker.noMatch.level" },
  provider: { title: "tui.changeProvider", noMatch: "tui.picker.noMatch.provider" },
  model: { title: "tui.changeModel", noMatch: "tui.picker.noMatch.model" },
} as const satisfies Record<PickerId, unknown>;

export interface EditorScreenProps {
  width: number;
  height: number;
  prompt: string;
  /** Snapshot of the submitted prompt, kept stable across edits after a run. */
  submittedPrompt: string | null;
  result: ResultState;
  view: ResultViewMode;
  focus: FocusState;
  overlay: OverlayState;
  settings: ToolbarValues;
  ready: boolean;
  /** What it is busy with, when that is not a result. */
  preparing?: string;
  toast: ToastState | null;
  /** Opened by `rp edit` on an agent's draft: the result goes back to the agent. */
  agentDraft?: boolean;
  t: Translator;
  onPromptChange(value: string): void;
  /** Moves the application focus to the editor after a mouse click. */
  onFocusEditor?(): void;
  onCommand(id: CommandId): void;
  /** Selecting a value in a picker overlay, distinct from a CommandId. */
  onOverlaySelect(overlay: PickerId, value: string): void;
  /** Open form, or `null`. Owned by the app: this screen only draws it. */
  profileForm?: ProfileFormState | null;
  /** Profile the actions overlay applies to. */
  profileTarget?: string | null;
  /** Where that profile comes from: only a local one is writable. */
  profileTargetOrigin?: ProfileOrigin;
  /** Id awaiting a delete confirmation. */
  pendingDelete?: string | null;
  onProfileInstructionsChange?(value: string): void;
}

/**
 * The main screen: composition only.
 *
 * It decides where things go, not what they mean. Generation, providers and
 * parsing arrive as `result`/`settings` and leave as `onCommand`. The
 * composition is a single vertical flow — header, transcript, editor, footer —
 * with overlays and toasts floating above it.
 */
export function EditorScreen({
  width,
  height,
  prompt,
  submittedPrompt,
  result,
  view,
  focus,
  overlay,
  settings,
  ready,
  preparing,
  toast,
  agentDraft = false,
  t,
  onPromptChange,
  onFocusEditor,
  onCommand,
  onOverlaySelect,
  profileForm = null,
  profileTarget = null,
  profileTargetOrigin = "builtin",
  pendingDelete = null,
  onProfileInstructionsChange,
}: Readonly<EditorScreenProps>): React.ReactNode {
  // Rows the prompt actually occupies once wrapped, not logical lines: a long
  // single-line prompt wraps across several rows, and counting it as one row
  // squeezed the surface until its title was pushed out of the box.
  const editorInnerWidth = Math.max(
    20,
    width - 2 - 2 * theme.components.surface.paddingX.comfortable,
  );
  const promptLines =
    prompt === ""
      ? 1
      : prompt
          .split("\n")
          .reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / editorInnerWidth)), 0);
  const layout = resolveLayout(
    width,
    height,
    undefined,
    {
      comfortable: editorSurfaceOverhead(theme.components, "comfortable"),
      compact: editorSurfaceOverhead(theme.components, "compact"),
    },
    promptLines,
  );
  const { color } = theme.tokens;
  const density = layout.mode === "compact" ? "compact" : "comfortable";

  const context = {
    hasOverlay: isOverlayOpen(overlay),
    hasResult: hasResult(result),
    isGenerating: isBusy(result),
    inputLength: prompt.length,
    agentDraft,
  };

  if (layout.mode === "too-small") {
    return (
      <box
        style={{
          flexDirection: "column",
          backgroundColor: color.background,
          width: "100%",
          height: "100%",
        }}
      >
        <TooSmall t={t} />
      </box>
    );
  }

  const editor = (
    <PromptEditor
      value={prompt}
      focused={isZoneFocused(focus, "editor")}
      rows={layout.editorRows}
      disabled={isBusy(result)}
      density={density}
      meta={layout.showMetadata ? settings.model : undefined}
      t={t}
      onChange={onPromptChange}
      onFocusRequest={onFocusEditor}
    />
  );

  return (
    <box
      style={{
        flexDirection: "column",
        backgroundColor: color.background,
        gap: theme.tokens.spacing.xs,
        width: "100%",
        height: "100%",
        position: "relative",
      }}
    >
      {layout.showHeader && (
        <Header
          values={settings}
          ready={ready}
          preparing={preparing}
          t={t}
          compact={!layout.showMetadata}
          onActivate={onCommand}
        />
      )}

      <Stack direction="column" gap="xs" grow>
        <Transcript
          submittedPrompt={submittedPrompt}
          state={result}
          view={view}
          context={context}
          height={layout.transcriptRows}
          focused={isZoneFocused(focus, "result")}
          t={t}
          onCommand={onCommand}
        />
        {editor}
      </Stack>

      {layout.showStatusBar && <StatusBar context={context} t={t} />}

      {isOverlayOpen(overlay) && (
        <Overlays
          overlay={overlay}
          context={context}
          settings={settings}
          width={width}
          height={height}
          t={t}
          onCommand={onCommand}
          onOverlaySelect={onOverlaySelect}
          profileForm={profileForm}
          profileTarget={profileTarget}
          profileTargetOrigin={profileTargetOrigin}
          pendingDelete={pendingDelete}
          onProfileInstructionsChange={onProfileInstructionsChange}
        />
      )}

      {/* An open form says itself why it was refused. */}
      {toast !== null && toast.message !== profileForm?.error && (
        <Toast key={toast.key} message={toast.message} tone={toast.tone} terminalWidth={width} />
      )}
    </box>
  );
}

/** The four pickers: the same list, with other rows and other words. */
function PickerOverlay({
  picker,
  overlay,
  settings,
  width,
  height,
  t,
  onOverlaySelect,
}: Readonly<{
  picker: PickerId;
  overlay: OverlayState;
  settings: ToolbarValues;
  width: number;
  height: number;
  t: Translator;
  onOverlaySelect(overlay: PickerId, value: string): void;
}>): React.ReactNode {
  const typesModel = picker === "model" && takesTypedModel(settings.provider);
  const search =
    overlay.query === ""
      ? t("tui.picker.searchHint")
      : `${t("tui.picker.search")} ${overlay.query}`;
  return (
    <SelectPicker
      title={t(PICKER_TEXTS[picker].title)}
      open
      options={getPickerRows(picker, settings, overlay.query, t)}
      typing={typesModel ? t("tui.picker.modelHint") : search}
      noMatch={typesModel ? undefined : t(PICKER_TEXTS[picker].noMatch)}
      currentValue={settings[picker]}
      highlighted={overlay.index}
      terminalWidth={width}
      terminalHeight={height}
      // Only the profile picker manages anything; the other three are plain
      // choices, and an action hint there would advertise a key that is inert.
      hint={picker === "profile" ? t("tui.picker.profileHint") : undefined}
      t={t}
      onSelect={(value) => {
        onOverlaySelect(picker, value);
      }}
    />
  );
}

function Overlays({
  overlay,
  height,
  context,
  settings,
  width,
  t,
  onCommand,
  onOverlaySelect,
  profileForm,
  profileTarget,
  profileTargetOrigin,
  pendingDelete,
  onProfileInstructionsChange,
}: Readonly<{
  overlay: OverlayState;
  /** Viewport height, so a dialog can cap itself instead of running off it. */
  height: number;
  context: Parameters<typeof StatusBar>[0]["context"];
  settings: ToolbarValues;
  width: number;
  t: Translator;
  onCommand(id: CommandId): void;
  onOverlaySelect(overlay: PickerId, value: string): void;
  // Always supplied by `EditorScreen`, which defaults them: this inner
  // component is not part of the screen's public surface.
  profileForm: ProfileFormState | null;
  profileTarget: string | null;
  profileTargetOrigin: ProfileOrigin;
  pendingDelete: string | null;
  onProfileInstructionsChange?(value: string): void;
}>): React.ReactNode {
  if (isActive(overlay, "profile-form") && profileForm !== null) {
    return (
      <ProfileForm
        open
        state={profileForm}
        terminalWidth={width}
        terminalHeight={height}
        t={t}
        onInstructionsChange={onProfileInstructionsChange ?? ((): void => undefined)}
      />
    );
  }

  if (isActive(overlay, "profile-actions") && profileTarget !== null) {
    return (
      <ProfileActions
        open
        profileId={profileTarget}
        origin={profileTargetOrigin}
        highlighted={overlay.index}
        pendingDelete={pendingDelete}
        terminalWidth={width}
        terminalHeight={height}
        t={t}
      />
    );
  }

  if (isListOverlay(overlay.active)) {
    return (
      <PickerOverlay
        picker={overlay.active}
        overlay={overlay}
        settings={settings}
        width={width}
        height={height}
        t={t}
        onOverlaySelect={onOverlaySelect}
      />
    );
  }

  if (isActive(overlay, "palette")) {
    return (
      <CommandPalette
        open
        context={context}
        query={overlay.query}
        highlighted={overlay.index}
        terminalWidth={width}
        terminalHeight={height}
        t={t}
        onSelect={onCommand}
      />
    );
  }

  if (isActive(overlay, "help")) {
    return (
      <HelpOverlay
        open
        terminalWidth={width}
        terminalHeight={height}
        agentDraft={context.agentDraft === true}
        t={t}
      />
    );
  }

  return null;
}
