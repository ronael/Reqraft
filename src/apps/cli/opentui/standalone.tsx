import process from "node:process";
import { readDraft, writeDraft } from "@/apps/cli/commands/draft-file.js";
import type { RepromptCliOptions } from "@/apps/cli/commands/reprompt.js";
import { runOpenTuiAppV2 } from "@/apps/cli/tui/app/OpenTuiApp.js";
import type { AgentDraftSession } from "@/apps/cli/tui/app/use-agent-draft.js";
import { loadConfig } from "@/config/loader.js";
import { resolveUiLocale, systemLocaleCandidates, uiLocaleVariable } from "@/i18n/locale.js";
import { createTranslator } from "@/i18n/translate.js";
import { loadProfileCatalog } from "@/profiles/catalog.js";
import { reportProfileCatalogProblems } from "@/apps/cli/commands/profiles.js";

let configuredLocale: string | undefined;
try {
  configuredLocale = (await loadConfig()).uiLocale;
} catch {
  // The interactive bootstrap will present the configuration error.
}
const locale = resolveUiLocale({
  config: configuredLocale,
  env: uiLocaleVariable(),
  systemLocales: systemLocaleCandidates(),
});

const t = createTranslator(locale);

// The renderer never touches the disk: local profiles are read here, once,
// so `getProfileOptions()` stays synchronous inside the OpenTUI tree.
reportProfileCatalogProblems(await loadProfileCatalog(), console, t);

/**
 * The agent's draft `rp edit` opens the interface on. The file is written only
 * when the person sends a result back: quitting leaves it as the agent wrote it.
 */
async function openAgentDraft(file: string): Promise<AgentDraftSession> {
  return {
    draft: await readDraft(file),
    use: (text) => writeDraft(file, text),
  };
}

// What `launcher.ts` hands over: the options of the command that opened the
// interface, which checked them, and the draft when that command is `rp edit`.
const [options = "{}", draftFile] = process.argv.slice(2);

await runOpenTuiAppV2(
  t,
  JSON.parse(options) as RepromptCliOptions,
  draftFile === undefined ? undefined : await openAgentDraft(draftFile),
);
