import type { ProfilePurpose } from "@/profiles/types.js";
import type { RepromptLevel } from "./types.js";

/**
 * Product policy for reprompt generation and quality analysis.
 *
 * These values are intentionally centralized because they affect cost, response
 * completeness and user-visible quality. Change them only with benchmark data
 * and update docs/reprompt-policy.md with the rationale.
 */
export const REPROMPT_POLICY = {
  runtime: {
    // How long a provider may stay silent: before its first token, then
    // between two pieces of a streamed answer (core/response-deadline.ts). An
    // answer that keeps arriving is never cut, however slow the model.
    defaultTimeoutMs: 30_000,
    // Credential and setup checks should fail faster than full generations.
    connectionCheckTimeoutMs: 10_000,
    // Looking for Ollama and LM Studio on their default ports: a running
    // server answers in milliseconds and a stopped one refuses at once.
    localServerProbeTimeoutMs: 1_500,
    // A connectivity check only needs room for a tiny valid JSON response.
    connectionCheckMaxOutputTokens: 32,
    connectionCheckTemperature: 0,
    // Provider bodies can contain verbose internals; retain only diagnostic context.
    maxProviderErrorBodyCharacters: 200,
  },
  generation: {
    defaultTemperature: 0.2,
    // Tokenizer-independent estimate used before the provider call. Four ASCII
    // characters make about one token, but a Chinese, Japanese or Korean one takes
    // a token or more by itself: outside ASCII, the size in UTF-8 is what counts.
    // Better too high than too low: the budget is a ceiling, not what gets billed.
    estimatedAsciiCharactersPerToken: 4,
    estimatedNonAsciiBytesPerToken: 2,
    // Protects users from unbounded cost when a model does not publish a limit.
    // It caps the automatic estimate only, never a limit somebody chose.
    fallbackModelMaxOutputTokens: 8_192,
    // Reasoning models consume part of their output budget before visible text.
    reasoningReserveTokens: 1_024,
    levels: {
      // Enough room to reproduce the source and return the JSON envelope.
      minimal: { structuralReserveTokens: 256 },
      // Allows moderate clarification and short structure around the source.
      standard: { structuralReserveTokens: 512 },
      // Allows a detailed brief while retaining the complete source intent.
      complete: { structuralReserveTokens: 1_024 },
    },
    // A developed prompt does not follow the length of its source: three words
    // get the same brief as a paragraph, so the reserve has to hold all of it.
    developLevels: {
      minimal: { structuralReserveTokens: 512 },
      standard: { structuralReserveTokens: 1_024 },
      complete: { structuralReserveTokens: 2_048 },
    },
  },
  fidelity: {
    /**
     * Ce qui fait qu'un mot de la sortie est un chemin ou une commande.
     *
     * Deux listes fermées plutôt qu'une heuristique ouverte : une reformulation
     * qui invente `src/auth/session.ts` ou `pnpm run migrate` produit du
     * vérifiable, et un avertissement qui se déclenche à tort sur une phrase
     * ordinaire finit par être ignoré.
     */
    invention: {
      fileExtensions: [
        "ts",
        "tsx",
        "js",
        "jsx",
        "mjs",
        "cjs",
        "json",
        "yml",
        "yaml",
        "toml",
        "md",
        "css",
        "scss",
        "html",
        "py",
        "rb",
        "go",
        "rs",
        "java",
        "kt",
        "php",
        "sql",
        "sh",
        "bash",
        "zsh",
        "env",
        "lock",
        "cfg",
        "ini",
      ],
      commandBinaries: [
        "npm",
        "pnpm",
        "yarn",
        "bun",
        "npx",
        "git",
        "docker",
        "kubectl",
        "helm",
        "make",
        "cargo",
        "go",
        "python",
        "python3",
        "pip",
        "pip3",
        "curl",
        "wget",
        "ssh",
        "scp",
        "rsync",
        "rm",
        "mv",
        "cp",
        "chmod",
        "chown",
        "systemctl",
        "brew",
        "apt",
        "apt-get",
        "yum",
        "terraform",
        "ansible",
        "psql",
        "mysql",
        "redis-cli",
        "mongo",
        "aws",
        "gcloud",
        "az",
      ],
      // Typed more than talked about, and they delete, move or download.
      shellOnlyBinaries: ["chmod", "chown", "mv", "npx", "redis-cli", "rm"],
      // What makes any other binary a command rather than a tool named in a
      // sentence. Words that also read as nouns (« a git branch », « une image
      // docker ») are left out.
      commandVerbs: [
        "add",
        "apply",
        "audit",
        "build",
        "checkout",
        "cherry-pick",
        "ci",
        "clone",
        "commit",
        "create",
        "delete",
        "deploy",
        "destroy",
        "diff",
        "disable",
        "dlx",
        "enable",
        "exec",
        "fetch",
        "init",
        "install",
        "lint",
        "merge",
        "migrate",
        "prune",
        "publish",
        "pull",
        "push",
        "rebase",
        "rebuild",
        "reload",
        "remove",
        "reset",
        "restart",
        "restore",
        "revert",
        "rm",
        "rollback",
        "rollout",
        "run",
        "start",
        "stash",
        "status",
        "stop",
        "switch",
        "test",
        "uninstall",
        "update",
        "upgrade",
      ],
      // Names that end like a file and are not one.
      fileLikeNames: [
        ".net",
        "alpine.js",
        "angular.js",
        "asp.net",
        "backbone.js",
        "chart.js",
        "d.ts",
        "d3.js",
        "discord.js",
        "ember.js",
        "express.js",
        "import.meta.env",
        "moment.js",
        "nest.js",
        "next.js",
        "node.js",
        "nuxt.js",
        "p5.js",
        "process.env",
        "react.js",
        "socket.io",
        "tensorflow.js",
        "three.js",
        "vue.js",
      ],
      // Files people call by their first name: « mets à jour le readme ». The
      // others stay out, since « la session » does not say `session.ts`.
      filesCalledByStem: [
        "changelog.md",
        "contributing.md",
        "docker-compose.yaml",
        "docker-compose.yml",
        "license.md",
        "package-lock.json",
        "pyproject.toml",
        "readme.md",
        "tsconfig.json",
      ],
      // Where a path without an extension starts. Anything else with that many
      // slashes is a list in a sentence: « Windows/macOS/Linux ».
      rootFolders: [
        "app",
        "apps",
        "components",
        "lib",
        "node_modules",
        "packages",
        "sources",
        "src",
      ],
    },
    /**
     * Combien de structure une reformulation peut ajouter d'elle-même.
     *
     * `minimal` ne doit rien restructurer : une seule puce ajoutée est déjà un
     * changement de nature. `complete` est fait pour détailler, donc le seuil y
     * est haut — au-delà, la demande est devenue un cahier des charges.
     */
    structure: {
      levels: {
        minimal: { addedListItems: 0, addedHeadings: 0 },
        standard: { addedListItems: 4, addedHeadings: 1 },
        complete: { addedListItems: 10, addedHeadings: 3 },
      },
    },
    expansion: {
      // Higher levels intentionally allow more structure and clarification.
      levels: {
        minimal: { inputWordMultiplier: 2, structuralAllowanceWords: 15 },
        standard: { inputWordMultiplier: 4, structuralAllowanceWords: 30 },
        complete: { inputWordMultiplier: 8, structuralAllowanceWords: 80 },
      },
    },
  },
} as const;

interface OutputTokenBudgetInput {
  input: string;
  level: RepromptLevel;
  /** What the profile does with the text. Absent means `rewrite`. */
  purpose?: ProfilePurpose;
  modelMaxOutputTokens?: number;
  requestedMaxOutputTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high";
  /** Whether the model can reason, which it then does unless the effort is `none`. */
  modelReasons?: boolean;
}

/**
 * How many tokens a text may take, in any script and for any tokenizer.
 *
 * In UTF-8, each ASCII character is a single byte below 0x80, and no other
 * character has any.
 */
function estimateTokens(text: string): number {
  const { estimatedAsciiCharactersPerToken, estimatedNonAsciiBytesPerToken } =
    REPROMPT_POLICY.generation;
  const bytes = new TextEncoder().encode(text);
  const asciiCharacters = bytes.filter((byte) => byte < 0x80).length;
  return Math.ceil(
    asciiCharacters / estimatedAsciiCharactersPerToken +
      (bytes.length - asciiCharacters) / estimatedNonAsciiBytesPerToken,
  );
}

export function resolveOutputTokenBudget(input: OutputTokenBudgetInput): number {
  const { requestedMaxOutputTokens: requested, modelMaxOutputTokens: modelLimit } = input;
  if (requested !== undefined) {
    return Math.min(requested, modelLimit ?? requested);
  }

  const generation = REPROMPT_POLICY.generation;
  const levels = input.purpose === "develop" ? generation.developLevels : generation.levels;
  const levelReserve = levels[input.level].structuralReserveTokens;
  const reasons = input.reasoningEffort ? input.reasoningEffort !== "none" : input.modelReasons;
  const reasoningReserve = reasons ? generation.reasoningReserveTokens : 0;

  return Math.min(
    estimateTokens(input.input) + levelReserve + reasoningReserve,
    modelLimit ?? generation.fallbackModelMaxOutputTokens,
  );
}
