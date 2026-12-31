import {
  applyRunOptions,
  createCliRepromptInput,
  type RepromptCliOptions,
} from "@/apps/cli/commands/reprompt.js";
import type { AppState } from "@/apps/cli/ui/app-state.js";
import type { Config } from "@/config/schema.js";
import { getProfile } from "@/profiles/registry.js";

export interface Session {
  config: Config;
  start: Pick<AppState, "profile" | "level" | "levelPinned" | "provider" | "model">;
}

/**
 * What the interface opens on: the options of the command, then the configuration.
 *
 * `rp --level complete` opens it at that level. The functions that read the
 * options of `rp --level complete "<text>"` read them here too, so a command
 * line means the same with a text and without one.
 */
export function openSession(config: Config, options: RepromptCliOptions): Session {
  const run = createCliRepromptInput("", config, options, {});
  return {
    config: applyRunOptions(config, options),
    start: {
      // An alias, `web-designer` for example, is not a row of the picker.
      profile: getProfile(run.profileId)?.id ?? run.profileId,
      level: run.level,
      levelPinned: options.level !== undefined,
      provider: run.providerId,
      model: run.requestedModel ?? run.defaultModel,
    },
  };
}
