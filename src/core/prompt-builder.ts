import type { RepromptRequest } from "./types.js";
import type { PromptProfile } from "@/profiles/types.js";
import {
  BASE_SYSTEM_PROMPT,
  DEVELOP_ROLE,
  DEVELOP_SYSTEM_PROMPT,
  DIRECT_REWRITE_RULE,
  FRAGMENT_PRESERVATION_RULE,
  REWRITE_ROLE,
} from "@/profiles/base.js";
import { CLEAN_PROFILE_GUIDANCE } from "@/profiles/clean.js";
import { AUTO_CANDIDATE_PROFILE_IDS } from "@/profiles/profile-ids.js";
import { BUILTIN_PROFILES } from "@/profiles/registry.js";
import { describeDevelopLevel, describeLevel } from "./levels.js";

const USER_TEXT_LABEL = "Texte à reformuler :";
const USER_IDEA_LABEL = "Idée à développer :";
const COMMON_RULES_HEADING = "Règles communes :";
const OUTPUT_HEADING = "Contraintes de sortie :";
const BARE_JSON_RULE = "Ne mets pas de Markdown autour du JSON.";

/**
 * Written before the prompt and never shown: the parser drops it, and the live
 * preview waits for `rewritten`.
 *
 * Deciding first is what makes the model follow the profile. Without it, half
 * of the requests to change an existing project came back as projects to
 * create, short English ideas were developed in French, and details of a long
 * request got lost.
 */
const DEVELOP_PLAN_FIELD =
  "plan (string, en style télégraphique : la langue de rewritten, le cas retenu d'après les consignes du profil et ses parties, puis chaque précision donnée dans l'idée)";

/** The profiles the model chooses from when none was asked for. */
const AUTO_CANDIDATES = BUILTIN_PROFILES.filter((profile) =>
  (AUTO_CANDIDATE_PROFILE_IDS as readonly string[]).includes(profile.id),
);

export interface BuiltPrompt {
  systemPrompt: string;
  userPrompt: string;
}

export interface PromptBuildInput {
  input: string;
  profile: PromptProfile;
  level: RepromptRequest["level"];
  outputLanguage?: string;
  /** Settles ideas such as « portfolio », whose words belong to several languages. */
  fallbackLanguage?: string;
  includeChanges: boolean;
}

export interface AutoDetectPromptInput {
  input: string;
  level: RepromptRequest["level"];
  outputLanguage?: string;
  includeChanges: boolean;
}

/**
 * The `auto` profile, in one call.
 *
 * No profile is resolved ahead of this call — the model chooses one itself,
 * from the same request that produces the rewrite, and reports its choice in
 * the `profile` field of its JSON response (read back by
 * `core/result-parser.ts#resolveDetectedProfileId`). No second generation
 * call, no second network round-trip.
 *
 * That said, this is not free: the system prompt carries one condensed,
 * level-aware guidance line per built-in profile (`levelAwareProfileGuidance`
 * below — the same short line `buildPrompt` uses for a single known profile,
 * not the long `PromptProfile.instructions` block, which nothing in this file
 * reads), so whichever profile gets picked, its guidance is already in
 * context. That is more input tokens than the explicit-profile prompt sends,
 * proportional to the number of built-in profiles — see
 * `benchmark/auto-profile-runner.ts` for a measured comparison, not a guess.
 */
export function buildAutoDetectPrompt(request: AutoDetectPromptInput): BuiltPrompt {
  const levelDescription = describeLevel(request.level);
  const menu = AUTO_CANDIDATES.map(
    (profile) => `- ${profile.id} (${profile.name}) : ${profile.description}`,
  ).join("\n");
  const guidance =
    request.level === "minimal"
      ? "Le niveau minimal est prioritaire sur le profil retenu, quel qu'il soit : conserve uniquement l'action et les termes explicitement présents ; ne crée ni rubriques, ni checklist, ni critères supplémentaires."
      : AUTO_CANDIDATES.map(
          (profile) => `${profile.id} : ${levelAwareProfileGuidance(profile, request.level)}`,
        ).join("\n");

  const systemPrompt = [
    REWRITE_ROLE,
    "",
    COMMON_RULES_HEADING,
    BASE_SYSTEM_PROMPT,
    "",
    "Aucun profil n'a été précisé. Détermine d'abord, à partir du seul contenu de la demande, quel profil ci-dessous lui correspond le mieux, puis applique ses consignes. N'annonce jamais ce choix dans le texte reformulé : indique-le uniquement dans le champ profile de la réponse. Si la demande ne correspond clairement à aucun profil, choisis clean.",
    "",
    "Profils disponibles :",
    menu,
    "",
    "Consignes par profil, adaptées au niveau demandé :",
    guidance,
    "",
    levelDescription,
    "",
    OUTPUT_HEADING,
    "- Le champ rewritten doit contenir uniquement le texte final complet, prêt à copier.",
    `- Le champ profile doit contenir exactement l'un de ces identifiants : ${AUTO_CANDIDATE_PROFILE_IDS.join(", ")}.`,
    "- Garde warnings vide sauf ambiguïté critique.",
    "- N'ajoute pas d'analyse, de justification, de résumé ou de variantes hors du champ rewritten.",
    "- Reste concis : chaque token généré doit aider l'utilisateur.",
    "",
    request.includeChanges
      ? "Réponds au format JSON strict avec les champs : rewritten (string), profile (string), changes (string[]), warnings (string[])."
      : "Réponds au format JSON strict avec les champs : rewritten (string), profile (string), warnings (string[]).",
    BARE_JSON_RULE,
  ].join("\n");

  return { systemPrompt, userPrompt: buildUserPrompt(USER_TEXT_LABEL, request) };
}

/**
 * The person's text between two fences longer than any in it.
 *
 * With fences of the same length, a block of code in the text would close this
 * one, and what comes after it would read as instructions to the model.
 */
function fenced(text: string): string {
  const longest = [...text.matchAll(/`{3,}/g)].reduce(
    (length, [run]) => Math.max(length, run.length),
    2,
  );
  const fence = "`".repeat(longest + 1);
  return [fence, text, fence].join("\n");
}

function buildUserPrompt(
  label: string,
  request: Pick<PromptBuildInput, "input" | "outputLanguage">,
): string {
  return [
    label,
    "",
    fenced(request.input),
    request.outputLanguage ? `\nLangue attendue : ${request.outputLanguage}` : "",
  ].join("\n");
}

export function buildPrompt(request: PromptBuildInput): BuiltPrompt {
  if (request.profile.purpose === "develop") {
    return buildDevelopPrompt(request);
  }
  if (request.level === "standard" && !request.includeChanges) {
    return buildCompactStandardPrompt(request);
  }

  const levelDescription = describeLevel(request.level);

  const systemPrompt = [
    REWRITE_ROLE,
    "",
    COMMON_RULES_HEADING,
    BASE_SYSTEM_PROMPT,
    "",
    `Profil actif : ${request.profile.name}`,
    request.profile.description,
    "",
    "Consignes adaptées au niveau :",
    levelAwareProfileGuidance(request.profile, request.level),
    "",
    levelDescription,
    "",
    OUTPUT_HEADING,
    "- Le champ rewritten doit contenir uniquement le texte final complet, prêt à copier.",
    "- Garde warnings vide sauf ambiguïté critique.",
    "- N'ajoute pas d'analyse, de justification, de résumé ou de variantes hors du champ rewritten.",
    "- Reste concis : chaque token généré doit aider l'utilisateur.",
    "",
    request.includeChanges
      ? "Réponds au format JSON strict avec les champs : rewritten (string), changes (string[]), warnings (string[])."
      : "Réponds au format JSON strict avec les champs : rewritten (string), warnings (string[]).",
    BARE_JSON_RULE,
  ].join("\n");

  return { systemPrompt, userPrompt: buildUserPrompt(USER_TEXT_LABEL, request) };
}

/**
 * The prompt of a profile that develops an idea instead of rewriting a text.
 *
 * None of the rewriting rules are sent, and neither is `describeLevel`: "a
 * short request stays short" is exactly what such a profile is chosen to get
 * past. Its `instructions` go out whole, built-in or not. They are what it
 * does, and only one profile is ever in play here: `auto` never picks one.
 *
 * No `warnings` are asked for either. They report what a rewrite cannot settle;
 * here a missing detail is a question inside the prompt, and the smaller models
 * wrote each of them twice.
 */
function buildDevelopPrompt(request: PromptBuildInput): BuiltPrompt {
  const systemPrompt = [
    DEVELOP_ROLE,
    "",
    COMMON_RULES_HEADING,
    DEVELOP_SYSTEM_PROMPT,
    "",
    `Profil actif : ${request.profile.name}`,
    request.profile.description,
    "",
    "Consignes du profil :",
    request.profile.instructions,
    "",
    OUTPUT_HEADING,
    "- Le champ rewritten contient uniquement le prompt développé, prêt à copier.",
    request.outputLanguage
      ? "- Écris tout rewritten dans la langue attendue, indiquée après l'idée, quelle que soit la langue de l'idée et de ces consignes."
      : "- Écris tout rewritten dans la langue des mots de l'idée, jusqu'à la dernière phrase. « Traduis cette notice en anglais » est écrit en français : son prompt reste en français. « Fix bug » and « refactor this » are English: an idea in English, even two words long, gets a prompt written entirely in English, although these instructions are in French.",
    "- Une information qui manque devient une question dans le prompt.",
    `- ${describeDevelopLevel(request.level)}`,
    "",
    `Réponds au format JSON strict avec les champs, dans cet ordre : ${DEVELOP_PLAN_FIELD}, rewritten (string)${
      request.includeChanges ? ", changes (string[], un seul élément de moins de dix mots)" : ""
    }.`,
    BARE_JSON_RULE,
  ].join("\n");

  return {
    systemPrompt,
    userPrompt: buildUserPrompt(USER_IDEA_LABEL, {
      input: request.input,
      outputLanguage: request.outputLanguage ?? languageOfTheIdea(request.fallbackLanguage),
    }),
  };
}

function languageOfTheIdea(fallbackLanguage: string | undefined): string {
  const same = "celle de l'idée (the language of the idea)";
  return fallbackLanguage === undefined
    ? same
    : `${same}, et pour des mots communs à plusieurs langues : ${fallbackLanguage}`;
}

function buildCompactStandardPrompt(request: PromptBuildInput): BuiltPrompt {
  const systemPrompt = [
    REWRITE_ROLE,
    "Règles : conserve l'intention, la langue, les termes techniques et les contraintes ; n'invente pas de contexte, de marque, de sections, de fonctionnalités, de fichiers ni de décisions.",
    "Niveau standard : corrige et clarifie ; pour une demande de création, implémentation ou conception, ne te limite pas à corriger la grammaire : produis un brief actionnable sans élargir le périmètre.",
    "N'ajoute pas de sections, CTA, témoignages, palettes, contraintes responsive ou critères de validation absents de l'entrée. Demande plutôt de vérifier l'existant.",
    "Une demande courte doit rester concise, sauf si l’action demandée nécessite naturellement un résultat développé.",
    DIRECT_REWRITE_RULE,
    FRAGMENT_PRESERVATION_RULE,
    levelAwareProfileGuidance(request.profile, request.level),
    "Sortie : JSON strict uniquement avec rewritten (string) et warnings (string[]). Le champ rewritten doit contenir uniquement le texte final complet, prêt à copier. Garde warnings vide sauf ambiguïté critique.",
  ].join("\n");

  const userPrompt = [
    USER_TEXT_LABEL,
    fenced(request.input),
    request.outputLanguage ? `Langue attendue : ${request.outputLanguage}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return { systemPrompt, userPrompt };
}

/**
 * Shared by `buildPrompt` (one known profile) and `buildAutoDetectPrompt`
 * (once per built-in profile, so whichever one the model picks has its
 * guidance on hand) — a single source for what "apply profile X at level Y"
 * means.
 *
 * Built-in profiles get a short, hand-written line rather than their full
 * `instructions` block: `buildAutoDetectPrompt` sends one per built-in, so the
 * long form would multiply the system prompt's size for little gained
 * precision.
 *
 * A profile with no such line is one the user wrote, and it sends its
 * `instructions` verbatim — there is nothing else that carries what it means,
 * and only one of them is ever in play.
 *
 * `minimal` outranks both, as `core/levels.ts` states and the prompt repeats.
 */
/**
 * Built-in ids distinguish condensed guidance from user-authored instructions.
 */
const BUILTIN_PROFILE_ID_SET: ReadonlySet<string> = new Set(
  BUILTIN_PROFILES.map((profile) => profile.id),
);

export function levelAwareProfileGuidance(
  profile: PromptProfile,
  level: RepromptRequest["level"],
): string {
  if (level === "minimal") {
    const restraint = `Le niveau minimal est prioritaire sur le profil ${profile.id}. Conserve uniquement l'action et les termes explicitement présents ; ne crée ni rubriques, ni checklist, ni critères supplémentaires.`;

    // A built-in keeps the plain override: `minimal` exists to stop `code` or
    // `web-design` from enriching a request the user only wanted corrected.
    //
    // A profile the user wrote is different. "Toujours en majuscules" is a
    // constraint on the form, not an enrichment of the content, and discarding
    // it made the profile look broken at this level. Both are sent, with the
    // relationship spelled out so they cannot read as contradictory: the
    // profile says how to write, the level says how far to go.
    return BUILTIN_PROFILE_ID_SET.has(profile.id)
      ? restraint
      : `${restraint}\nConsignes du profil, à respecter dans la forme sans développer le contenu : ${profile.instructions}`;
  }

  switch (profile.id) {
    case "clean":
      return CLEAN_PROFILE_GUIDANCE;
    case "web-design":
      return "Profil web-design : précise l'objectif et la référence visuelle présentes dans l'entrée. Pour une landing page/interface, demande de respecter les conventions, composants et styles existants ; n'invente pas de sections, contenus, palette ou responsive non demandés. Si l'entrée mentionne des conventions sans précision, formule-les comme conventions existantes du projet.";
    case "frontend":
      return "Profil frontend : préserve le framework, les composants, contraintes et validations présents dans l'entrée. Pour une correction de page ou de composant sans symptôme précis, demande de corriger le problème en respectant l'implémentation existante. Ne invente pas de structure du code, champs ou validations ; n'ajoute pas d'états UI, responsive, accessibilité ou animations non demandés.";
    case "code":
      return "Profil code : préserver les termes techniques, fichiers, commandes et identifiants fournis ; préciser uniquement l'objectif, les zones, le comportement, les contraintes, les tests et la validation explicitement mentionnés ; ne jamais inventer.";
    case "debug":
      return "Profil debug : reformule le symptôme et la correction demandée. N'exige pas automatiquement logs, appareils, navigateurs, versions, reproduction ou cause racine ; ne les mentionne que s'ils sont fournis ou indispensables à l'ambiguïté signalée.";
    case "review":
      return "Profil review : conserve exactement le ou les axes d'audit demandés. N'ajoute pas sécurité, performance, tests, refactorisation ou autres axes si l'entrée se concentre sur les régressions.";
    case "writing":
      return "Profil rédaction : préserve le ton, l'objectif, le public, les contraintes de longueur et les informations à ne pas modifier.";
    default:
      // A profile the user wrote says what its author typed. The generic
      // sentence told the model to "apply the profile's instructions" while
      // never sending them, so a local profile came down to its name and its
      // description — two profiles with opposite instructions produced the
      // same prompt.
      return BUILTIN_PROFILE_ID_SET.has(profile.id)
        ? `Profil ${profile.id} : applique les consignes du profil sans élargir artificiellement le périmètre.`
        : `Profil ${profile.id} : ${profile.instructions}`;
  }
}

export function buildMinimalPrompt(input: string): BuiltPrompt {
  const systemPrompt = [
    REWRITE_ROLE,
    "Règles : conserve l'intention, corrige les fautes, ne invente rien.",
    DIRECT_REWRITE_RULE,
    FRAGMENT_PRESERVATION_RULE,
    "Réponds au format JSON strict avec : rewritten (string), changes (string[]), warnings (string[]).",
  ].join("\n");

  return {
    systemPrompt,
    userPrompt: `Reformule :\n\n${input}`,
  };
}
