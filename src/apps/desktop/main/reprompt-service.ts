import { randomUUID } from "node:crypto";
import type { executeReprompt } from "@/application/reprompt.js";
import type { Config } from "@/config/schema.js";
import { hasSecrets } from "@/core/secret-detector.js";
import { previewRewritten } from "@/core/stream-preview.js";
import type { RepromptResult } from "@/core/types.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { AUTO_PROFILE_ID } from "@/profiles/profile-ids.js";
import { resolveProfile } from "@/profiles/registry.js";
import { resolveEffectiveLevel } from "@/profiles/level.js";
import type { UiError } from "@/shared/errors.js";
import { redactSecrets } from "@/utils/redaction.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type {
  LastRun,
  RepromptStartRequest,
  RepromptStartResponse,
  RunDeltaPayload,
  RunErrorPayload,
} from "@/apps/desktop/shared/ipc-contract.js";
import { mainLocale, t as desktopT } from "./i18n.js";
import { describeDesktopRunError } from "./provider-advice.js";
import { finishBeforeQuit } from "./quit.js";

/** Minimal slice of `WebContents`, injected so the service stays testable. */
export interface RunEventSender {
  send(channel: string, payload: unknown): void;
  isDestroyed(): boolean;
}

export interface RepromptServiceDependencies {
  executeReprompt: typeof executeReprompt;
  loadConfig: () => Promise<Config>;
  /**
   * Reads the local profiles again before a run resolves one. `rp profiles`
   * writes the same files: without it, a profile created there was unknown until
   * the next launch, and a changed one kept its old instructions.
   */
  loadProfiles?: () => Promise<unknown>;
  env: NodeJS.ProcessEnv;
  translator?: Translator;
  createRunId?: () => string;
  /** Macrotask scheduler, injected so tests control the kick ordering. */
  schedule?: (callback: () => void) => void;
  /** Lot 4: lifecycle notifications driving the menu-bar tray state. */
  onRunEvent?: (event: "start" | "done" | "error" | "cancelled") => void;
}

// La langue résolue au démarrage, comme le reste du processus principal :
// « fr » était codé en dur ici et imposait le français à quiconque n'avait
// rien demandé. Résolue à la construction, pas à l'import — le service naît
// après la lecture de la configuration.

/**
 * Owns the lifecycle of reprompt runs for the desktop main process.
 *
 * Every run goes through `application/reprompt.ts` — the single entry point
 * of the business engine — with streaming deltas, completion, error and
 * cancellation pushed to the renderer under the run's `runId` (DESKTOP.md
 * §8.1). Electron-free by design: the renderer endpoint is injected.
 */
export class RepromptService {
  private readonly controllers = new Map<string, AbortController>();
  private readonly results = new Map<string, RepromptResult>();
  /**
   * What an interrupted run had already shown, keyed by its runId.
   *
   * §8.2 leaves that text on screen, editable, so the window can still copy
   * or replace it. Held under the same rule as `results`: one entry per
   * window, dropped when the window starts another run.
   */
  private readonly partials = new Map<string, string>();
  /**
   * The run each window started last, keyed by its event sender.
   *
   * A window only ever accepts the result of its latest run: the capsule and
   * the popover let go of the previous one when they start another. The main
   * process lets go of it too, so it holds one result per window instead of
   * every run until the app quits.
   */
  private readonly latestRuns = new WeakMap<RunEventSender, string>();
  private readonly schedule: (callback: () => void) => void;

  constructor(private readonly dependencies: RepromptServiceDependencies) {
    this.schedule = dependencies.schedule ?? ((callback) => setTimeout(callback, 0));
  }

  /**
   * Validates the requested profile, then starts the run in the background.
   *
   * `resolveProfile` is called for its validation and alias canonicalisation
   * only — an unknown id must reject the invoke here rather than surface later
   * as a run error. It does NOT decide what `auto` means: no local heuristic
   * resolves it anymore, so the response reports `auto` as-is and the applied
   * profile arrives with the result (`RepromptResult.profile`). Keeping a
   * single source of truth is why the response deliberately carries no guess.
   *
   * The run itself is kicked on a macrotask: the invoke response carrying the
   * runId is always delivered before the first pushed event, otherwise the
   * renderer would drop an instant failure (e.g. detected secrets) as
   * belonging to an unknown run.
   */
  async start(
    request: RepromptStartRequest,
    sender: RunEventSender,
  ): Promise<RepromptStartResponse> {
    const runId = this.dependencies.createRunId?.() ?? randomUUID();
    const controller = new AbortController();
    this.controllers.set(runId, controller);
    this.forgetPreviousRun(sender, runId);

    const config = await this.dependencies.loadConfig();
    await this.dependencies.loadProfiles?.();
    const profileId = request.profileId ?? config.defaultProfile;
    const { profile } = resolveProfile(profileId);

    this.schedule(() => {
      // Stopped as the application leaves, it still has its line to write in the usage log.
      finishBeforeQuit(this.execute(runId, request, sender, controller, config));
    });
    return {
      runId,
      requestedProfile: profile === "auto" ? AUTO_PROFILE_ID : profile.id,
    };
  }

  /** Idempotent: cancelling an unknown or finished run is a no-op. */
  cancel(runId: string): void {
    this.controllers.get(runId)?.abort();
  }

  /** Result of a window's latest run, kept for `result:accept`. */
  storedResult(runId: string): RepromptResult | undefined {
    return this.results.get(runId);
  }

  /**
   * The text `result:accept` may apply for this run: its result, or what it
   * had shown before it was interrupted. `undefined` once the window has
   * moved on, or when the run produced nothing.
   */
  acceptableText(runId: string): string | undefined {
    return this.results.get(runId)?.rewritten ?? this.partials.get(runId);
  }

  /**
   * Passes a window's last run to another window: its result, or what it had
   * shown before it was interrupted.
   *
   * The panel continues in the Requigami window, and the text it shows must stay
   * copyable there: the run now belongs to the window that shows it, and the
   * panel lets go of it, as it does when it starts another run. Null when there
   * is nothing to pass — a run still in flight keeps talking to the window that
   * started it.
   */
  handOver(from: RunEventSender, to: RunEventSender): LastRun | null {
    const runId = this.latestRuns.get(from);
    const run = runId === undefined ? null : this.leftBy(runId);
    if (run === null) return null;
    this.latestRuns.delete(from);
    this.forgetPreviousRun(to, run.runId);
    return run;
  }

  /** The text a run left in its window, whole or interrupted. */
  private leftBy(runId: string): LastRun | null {
    const result = this.results.get(runId);
    if (result !== undefined) return { runId, result };
    const partial = this.partials.get(runId);
    return partial === undefined ? null : { runId, partial };
  }

  /**
   * The person closed the window, which only hides: its run in progress stops,
   * and what it holds stays acceptable, since reopening it shows that again.
   *
   * Left alone, the run would go on spending the provider's tokens for a window
   * nobody sees any more.
   */
  stop(sender: RunEventSender): void {
    const runId = this.latestRuns.get(sender);
    if (runId !== undefined) this.cancel(runId);
  }

  /** The application leaves: no window is left to receive anything. */
  stopAll(): void {
    for (const controller of this.controllers.values()) controller.abort();
  }

  /**
   * A window is gone, with everything it showed: its run stops, and what it
   * held is dropped, since nothing can accept it any more.
   */
  release(sender: RunEventSender): void {
    const runId = this.latestRuns.get(sender);
    if (runId === undefined) return;
    this.latestRuns.delete(sender);
    this.controllers.get(runId)?.abort();
    this.results.delete(runId);
    this.partials.delete(runId);
  }

  /** The window moves on: the result of its previous run can no longer be accepted. */
  private forgetPreviousRun(sender: RunEventSender, runId: string): void {
    const previous = this.latestRuns.get(sender);
    if (previous !== undefined) {
      this.results.delete(previous);
      this.partials.delete(previous);
    }
    this.latestRuns.set(sender, runId);
  }

  private async execute(
    runId: string,
    request: RepromptStartRequest,
    sender: RunEventSender,
    controller: AbortController,
    config: Config,
  ): Promise<void> {
    // Read at each run: the setup can change the language while the app runs.
    const t = this.dependencies.translator ?? createTranslator(mainLocale());
    const providerId = request.providerId ?? config.defaultProvider;
    /** The text the window has received so far, delta after delta. */
    let shownText = "";
    this.dependencies.onRunEvent?.("start");
    try {
      // The local secret policy applies before any text leaves the machine,
      // as on the CLI path (DESKTOP.md §9): a secret is refused, unless the
      // person chose to redact it, which `rp --redact-secrets` does too.
      const redact = request.redactSecrets === true;
      if (!redact && hasSecrets(request.input)) {
        const refusal: RunErrorPayload = {
          runId,
          error: this.secretError(),
          canRedactSecrets: true,
        };
        this.emit(sender, IPC_CHANNELS.runError, refusal);
        this.dependencies.onRunEvent?.("error");
        return;
      }
      const input = redact ? redactSecrets(request.input) : request.input;

      // The renderer never sees the raw provider envelope: deltas are decoded
      // here through `previewRewritten` (core/stream-preview.ts, REUSED, not
      // rewritten — DESKTOP.md lot 3) and pushed as displayable increments.
      let raw = "";
      const profileId = request.profileId ?? config.defaultProfile;
      const { result } = await this.dependencies.executeReprompt({
        input,
        origin: "app",
        profileId,
        // Same precedence as the CLI (`profiles/level.ts`): what the capsule
        // asked for wins, then the chosen profile's own level, then the
        // configured default. Reading `config.defaultLevel` straight made a
        // profile's declared level inert on this surface alone.
        level: resolveEffectiveLevel({
          requested: request.level,
          profileId,
          configured: config.defaultLevel,
        }),
        providerId,
        requestedModel: request.model,
        defaultModel: config.defaultModel,
        env: this.dependencies.env,
        config,
        stream: true,
        fidelityMode: config.fidelityMode,
        timeoutMs: config.timeoutMs,
        maxOutputTokens: config.maxOutputTokens,
        outputLanguage: config.outputLanguage === "auto" ? undefined : config.outputLanguage,
        fallbackLanguage: t("reprompt.interfaceLanguage"),
        signal: controller.signal,
        onDelta: (chunk) => {
          raw += chunk;
          const preview = previewRewritten(raw);
          const text = preview.kind === "pending" ? "" : preview.text;
          if (text.length <= shownText.length) return;
          const delta: RunDeltaPayload = text.startsWith(shownText)
            ? { runId, chunk: text.slice(shownText.length) }
            : { runId, chunk: text, replaces: true };
          this.emit(sender, IPC_CHANNELS.runDelta, delta);
          shownText = text;
        },
      });

      // Not kept once its window has started another run: that window can no
      // longer accept it, and nothing else ever will.
      if (this.latestRuns.get(sender) === runId) {
        this.results.set(runId, result);
      }
      this.emit(sender, IPC_CHANNELS.runDone, { runId, result });
      this.dependencies.onRunEvent?.("done");
    } catch (error) {
      if (controller.signal.aborted) {
        // The window keeps what it received (§8.2): it must stay acceptable,
        // or ⏎ and ⌘C would answer « failed » on a text still on screen.
        if (shownText !== "" && this.latestRuns.get(sender) === runId) {
          this.partials.set(runId, shownText);
        }
        this.emit(sender, IPC_CHANNELS.runCancelled, { runId });
        this.dependencies.onRunEvent?.("cancelled");
        return;
      }
      const { error: uiError, settingsTab } = describeDesktopRunError(error, providerId, t);
      const failure: RunErrorPayload = {
        runId,
        error: uiError,
        ...(settingsTab === undefined ? {} : { settingsTab }),
      };
      this.emit(sender, IPC_CHANNELS.runError, failure);
      this.dependencies.onRunEvent?.("error");
    } finally {
      this.controllers.delete(runId);
    }
  }

  /**
   * The desktop's own words: the CLI's advice names `--redact-secrets` and
   * `--force`, flags no window has. The way on is the window's redact action.
   */
  private secretError(): UiError {
    return {
      title: desktopT("main.secretDetectedTitle"),
      message: desktopT("main.secretDetected"),
      nextAction: desktopT("main.secretDetectedAction"),
    };
  }

  /** A closed capsule must never receive another delta (DESKTOP.md §5.6). */
  private emit(sender: RunEventSender, channel: string, payload: unknown): void {
    if (!sender.isDestroyed()) {
      sender.send(channel, payload);
    }
  }
}
