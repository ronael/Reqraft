import { describe, expect, it } from "vitest";
import {
  clearCopyToast,
  closeModal,
  completeGeneration,
  createInitialAppState,
  openModal,
  pinInput,
  resetSession,
  selectLevel,
  selectModel,
  selectProfile,
  selectProvider,
  showView,
  toggleView,
  updatePromptInput,
} from "@/apps/cli/ui/app-state.js";
import {
  createUiRepromptInput,
  prepareInput,
  resolveUiStreamPreference,
} from "@/apps/cli/ui/app-actions.js";
import { createTranslator } from "@/i18n/translate.js";
import { resolveCommandIntent } from "@/apps/cli/ui/command-intents.js";
import {
  getCommandOptions,
  getFallbackModelForProvider,
  getModelOptions,
  getProviderOptions,
  getProfileOptions,
  HELP_OPTIONS,
  LEVEL_OPTIONS,
} from "@/apps/cli/ui/modal-options.js";
import { formatDiff, formatExplain, formatResultView } from "@/apps/cli/ui/result-view.js";
import { getEmptyStateTitle, getModalTitle, getResultTitle } from "@/apps/cli/ui/view-labels.js";
import type { RepromptResult } from "@/core/types.js";
import { qualitySignalViewKey } from "@/apps/cli/ui/quality.js";
import {
  beginGeneration,
  canStartGeneration,
  completeCopy,
  failCopy,
  failGeneration,
} from "@/apps/cli/ui/generation-state.js";
import type { UiError } from "@/shared/errors.js";

const OLD_ERROR: UiError = { title: "Erreur", message: "ancienne erreur" };
const NEW_ERROR: UiError = { title: "Erreur", message: "nouvelle erreur" };
const COPY_ERROR: UiError = { title: "Erreur", message: "copie impossible" };

// Layout sizing lives in tests/unit/responsive.test.ts, colour and symbol
// fallbacks in tests/unit/theme.test.ts.

describe("quality notice", () => {
  it("keeps React keys unique when several model warnings share the same code", () => {
    const first = qualitySignalViewKey(
      { code: "model_warning", severity: "warning", detail: "Premier warning" },
      0,
    );
    const second = qualitySignalViewKey(
      { code: "model_warning", severity: "warning", detail: "Second warning" },
      1,
    );

    expect(first).not.toBe(second);
  });
});

describe("result view formatting", () => {
  const result: RepromptResult = {
    original: "corrige ceci\nmerci",
    rewritten: "Corrige ceci, merci.",
    profile: "auto",
    level: "standard",
    provider: "mock",
    model: "mock-model",
    changes: ["Correction de la casse.", "Ponctuation ajoutée."],
    quality: {
      status: "review",
      signals: [{ code: "model_warning", severity: "warning", detail: "Ambiguïté conservée." }],
    },
  };

  it("returns the rewritten prompt for the result view", () => {
    expect(formatResultView(result, "result")).toBe("Corrige ceci, merci.");
  });

  it("formats changed lines as a compact diff", () => {
    expect(formatDiff(result.original, result.rewritten)).toBe(
      "- corrige ceci\n+ Corrige ceci, merci.\n- merci\n+ ",
    );
  });

  // `rp --file` and the terminal's own paste both bring the endings of the source.
  it("compares the lines of a Windows text, not their endings", () => {
    expect(formatDiff("one\r\ntwo\r\nthree", "one\n2\nthree")).toBe("  one\n- two\n+ 2\n  three");
  });

  it("formats changes and warnings for the explain view", () => {
    expect(formatExplain(result)).toBe(
      [
        "Modifications :",
        "- Correction de la casse.",
        "- Ponctuation ajoutée.",
        "",
        "Avertissements :",
        "- Ambiguïté conservée.",
      ].join("\n"),
    );
    expect(formatExplain(result, createTranslator("en")).split("\n")).toEqual(
      expect.arrayContaining(["Changes:", "Warnings:"]),
    );
  });
});

describe("modal options", () => {
  it("keeps level and help options centralized", () => {
    expect(LEVEL_OPTIONS.map((option) => option.value)).toEqual([
      "minimal",
      "standard",
      "complete",
    ]);
    expect(HELP_OPTIONS.map((option) => option.value)).toContain("reset");
  });

  it("builds profile and model choices from registries", () => {
    expect(getProfileOptions()[0]).toEqual({ label: "auto (détection)", value: "auto" });
    expect(getModelOptions("openai").map((option) => option.value)).toContain("gpt-6-luna");
    expect(getFallbackModelForProvider("openai")).toBe("gpt-6.2-sol");
  });

  it("builds provider choices from the central provider catalog", () => {
    expect(getProviderOptions()).toContainEqual({ label: "openai — OpenAI", value: "openai" });
    expect(getProviderOptions()).toContainEqual({
      label: "anthropic — Anthropic",
      value: "anthropic",
    });
    expect(getProviderOptions()).toContainEqual({
      label: "openai-compatible — OpenAI Compatible",
      value: "openai-compatible",
    });
  });

  it("does not offer the test provider", () => {
    expect(getProviderOptions().map((option) => option.value)).not.toContain("mock");
  });

  describe("the model a provider switch lands on, as rp --provider picks it", () => {
    const configured = { defaultProvider: "anthropic" as const, defaultModel: "claude-opus-4-5" };

    it("keeps the configured model for a provider without presets", () => {
      // openai-compatible has none: the switch used to leave the model empty.
      expect(getFallbackModelForProvider("openai-compatible", configured)).toBe("claude-opus-4-5");
      expect(
        getFallbackModelForProvider("openai-compatible", {
          defaultProvider: "openai-compatible",
          defaultModel: "llama3.1:8b",
        }),
      ).toBe("llama3.1:8b");
    });

    it("takes another provider's recommended preset", () => {
      expect(getFallbackModelForProvider("openai", configured)).toBe("gpt-6.2-sol");
    });

    it("comes back to the configured model on the configured provider", () => {
      expect(getFallbackModelForProvider("anthropic", configured)).toBe("claude-opus-4-5");
    });
  });

  it("only exposes result actions after a generation exists", () => {
    expect(getCommandOptions(false).map((option) => option.value)).not.toContain("copy");
    expect(getCommandOptions(true).map((option) => option.value)).toEqual([
      "generate",
      "profile",
      "level",
      "provider",
      "model",
      "result",
      "diff",
      "explain",
      "copy",
    ]);
  });
});

describe("command intents", () => {
  it("routes command palette actions without string casts in the TUI", () => {
    expect(resolveCommandIntent("profile")).toEqual({ type: "open-modal", modal: "profile" });
    expect(resolveCommandIntent("model")).toEqual({ type: "open-modal", modal: "model" });
    expect(resolveCommandIntent("generate")).toEqual({ type: "generate" });
    expect(resolveCommandIntent("copy")).toEqual({ type: "copy" });
    expect(resolveCommandIntent("diff")).toEqual({ type: "show-view", view: "diff" });
  });
});

describe("view labels", () => {
  it("keeps section titles centralized by view and modal", () => {
    expect(getResultTitle("result")).toBe("Prompt amélioré");
    expect(getResultTitle("diff")).toBe("Diff");
    expect(getEmptyStateTitle("explain")).toBe(
      "L’explication sera disponible après une génération.",
    );
    expect(getModalTitle("commands")).toBe("Palette d’actions");
  });
});

describe("app state transitions", () => {
  const defaults = {
    defaultProfile: "auto",
    defaultLevel: "standard" as const,
    defaultProvider: "openai",
    defaultModel: "gpt-4.1-mini",
  };

  const result: RepromptResult = {
    original: "test",
    rewritten: "Test.",
    profile: "auto",
    level: "standard",
    provider: "mock",
    model: "mock-model",
    changes: [],
    quality: { status: "good", signals: [] },
  };

  it("creates the TUI state from the defaults", () => {
    expect(createInitialAppState(defaults)).toMatchObject({
      input: "",
      profile: "auto",
      provider: "openai",
      model: "gpt-4.1-mini",
      view: "result",
      modal: null,
    });
  });

  it("keeps provider and modal transitions explicit", () => {
    const state = openModal(createInitialAppState(defaults), "provider");
    const selected = selectProvider(state, "mistral", "mistral-small-2603");

    expect(selected).toMatchObject({
      provider: "mistral",
      model: "mistral-small-2603",
      modal: null,
    });
    expect(selectProfile(state, "frontend", "standard").profile).toBe("frontend");
    expect(selectLevel(state, "minimal").level).toBe("minimal");
    expect(selectModel(state, "gpt-5-mini").model).toBe("gpt-5-mini");
    expect(closeModal(state).modal).toBeNull();
  });

  it("handles input, views, copy toast and generation completion", () => {
    const state = {
      ...createInitialAppState(defaults),
      input: "ancienne",
      modal: "commands" as const,
      copied: true,
      view: "result" as const,
    };

    expect(updatePromptInput(state, "nouvelle").input).toBe("nouvelle");
    expect(clearCopyToast(state).copied).toBe(false);
    expect(pinInput(state, "courante", { modal: "help" })).toMatchObject({
      input: "courante",
      modal: "help",
    });
    expect(showView(state, "explain")).toMatchObject({ view: "explain", modal: null });
    expect(toggleView(state, "diff", "courante")).toMatchObject({
      input: "courante",
      view: "diff",
    });
    expect(completeGeneration(state, result)).toMatchObject({ result, view: "result" });
  });

  it("resets transient session data without changing the selected context", () => {
    const state = {
      ...createInitialAppState(defaults),
      input: "prompt courant",
      result,
      error: OLD_ERROR,
      modal: "help" as const,
      copied: true,
      view: "explain" as const,
      provider: "mistral",
      model: "mistral-small-2603",
      profile: "code",
      level: "complete" as const,
    };

    expect(resetSession(state)).toEqual({
      ...state,
      input: "",
      result: null,
      error: null,
      modal: null,
      copied: false,
      view: "result",
    });
  });
});

describe("app action inputs", () => {
  it("builds the shared reprompt use-case input from TUI state and config", () => {
    const state = {
      ...createInitialAppState({
        defaultProfile: "auto",
        defaultLevel: "standard",
        defaultProvider: "openai",
        defaultModel: "gpt-4.1-mini",
      }),
      input: "corrige ça",
      profile: "frontend",
      level: "complete" as const,
      provider: "mock",
      model: "mock-model",
    };

    const input = createUiRepromptInput(
      state,
      {
        defaultProfile: "frontend",
        defaultLevel: "complete",
        defaultProvider: "mock",
        defaultModel: "mock-model",
        providers: {},
        stream: true,
        showStats: true,
        usageLog: true,
        showChanges: true,
        copyAfterGeneration: false,
        telemetry: false,
        uiLocale: "auto",
        outputLanguage: "auto",
        fidelityMode: "strict",
        timeoutMs: 12_000,
        maxOutputTokens: 900,
      },
      { OPENAI_API_KEY: "redacted" },
    );

    expect(input).toMatchObject({
      input: "corrige ça",
      profileId: "frontend",
      level: "complete",
      providerId: "mock",
      requestedModel: "mock-model",
      defaultModel: "mock-model",
      stream: true,
      fidelityMode: "strict",
      timeoutMs: 12_000,
      maxOutputTokens: 900,
    });
    expect(input.env.OPENAI_API_KEY).toBe("redacted");
  });

  it("falls back to the default stream preference before config is loaded", () => {
    expect(resolveUiStreamPreference(null)).toBe(true);
  });
});

describe("generation state", () => {
  it("does not start empty or concurrent generations", () => {
    expect(canStartGeneration("", false)).toBe(false);
    expect(canStartGeneration("   ", false)).toBe(false);
    expect(canStartGeneration("corrige ça", true)).toBe(false);
    expect(canStartGeneration("corrige ça", false)).toBe(true);
  });

  it("keeps the previous result visible while a new request starts or fails", () => {
    const previous = { rewritten: "Résultat payé" };
    const started = beginGeneration({ error: OLD_ERROR, result: previous, modal: null });
    const failed = failGeneration(started, NEW_ERROR);

    expect(started).toEqual({ error: null, result: previous, modal: null });
    expect(failed).toEqual({ error: NEW_ERROR, result: previous, modal: null });
  });
});

describe("clipboard state", () => {
  it("marks a successful copy and optionally closes the modal", () => {
    const copied = completeCopy({ copied: false, error: OLD_ERROR, modal: "commands" }, true);

    expect(copied).toEqual({ copied: true, error: null, modal: null });
  });

  it("surfaces copy failures without changing the current modal", () => {
    const failed = failCopy({ copied: true, error: null, modal: "commands" }, COPY_ERROR);

    expect(failed).toEqual({ copied: false, error: COPY_ERROR, modal: "commands" });
  });
});

describe("secondary views", () => {
  const onResult = {
    ...createInitialAppState({
      defaultProfile: "auto",
      defaultLevel: "standard" as const,
      defaultProvider: "openai",
      defaultModel: "gpt-4.1-mini",
    }),
    view: "result" as const,
  };

  it("returns to the result when the same view is asked for twice", () => {
    // Diff already did this; explain only ever switched on, which made Ctrl+E a
    // one-way door out of the result.
    for (const view of ["diff", "explain"] as const) {
      const opened = toggleView(onResult, view);
      expect(opened.view).toBe(view);
      expect(toggleView(opened, view).view).toBe("result");
    }
  });

  it("switches between secondary views rather than closing", () => {
    // Asking for the diff while reading the explanation means "show me the
    // diff", not "show me nothing".
    const explaining = toggleView(onResult, "explain");
    expect(toggleView(explaining, "diff").view).toBe("diff");
  });

  it("leaves the prompt alone unless an input is given", () => {
    const state = { ...onResult, input: "inchangé" };
    expect(toggleView(state, "diff").input).toBe("inchangé");
    expect(toggleView(state, "diff", "remplacé").input).toBe("remplacé");
  });
});

describe("the editor's secret check", () => {
  const t = createTranslator("en");
  const holdsSecret = "deploy with AKIAIOSFODNN7EXAMPLE today";

  it("lets a prompt without a secret through", () => {
    const input = "fix the form on mobile";
    expect(prepareInput(input, {}, t)).toEqual({ input });
  });

  it("stops a prompt holding a secret and names each kind once", () => {
    const prepared = prepareInput(
      `use AKIAIOSFODNN7EXAMPLE, then AKIAIOSFODNN7EXAMPL2 and ghp_${"a1B2".repeat(9)}`,
      {},
      t,
    );

    expect(prepared).toEqual({
      refusal: {
        title: t("tui.secret.title"),
        message: t("tui.secret.message", { kinds: "GitHub token, AWS access key" }),
        nextAction: t("tui.secret.action"),
      },
    });
  });

  it("masks it when the interface was opened with --redact-secrets", () => {
    expect(prepareInput(holdsSecret, { redactSecrets: true }, t)).toEqual({
      input: "deploy with [REDACTED] today",
    });
  });

  it("sends it as typed when the interface was opened with --force", () => {
    expect(prepareInput(holdsSecret, { force: true }, t)).toEqual({ input: holdsSecret });
  });
});
