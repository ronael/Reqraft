import { describe, expect, it } from "vitest";
import { supportsSecureCredentialStorage } from "@/auth/credentials.js";
import { commandName } from "@/i18n/command-name.js";
import {
  RequigamiError,
  RequestCancelledError,
  RequestTimeoutError,
  normalizeRequigamiError,
  type RequigamiErrorCode,
  type RequigamiErrorParams,
} from "@/core/errors.js";
import { EmptyProviderResponseError } from "@/core/validation.js";
import { createTranslator } from "@/i18n/translate.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@/providers/catalog.js";
import { ProviderError, raiseProviderError } from "@/providers/errors.js";
import { describeUiError, formatUiError, providerNamedBy, type UiError } from "@/shared/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const en = createTranslator("en");
const fr = createTranslator("fr");

/** What a provider may send back with an HTTP error; none of it may reach the user. */
const PROVIDER_BODY = '{"error":{"message":"Incorrect API key provided: sk-proj-leaked"}}';

/** The error an adapter raises for an HTTP failure from `provider`. */
function httpFailure(status: number, provider = "openai", body = PROVIDER_BODY): unknown {
  try {
    raiseProviderError(provider, new Response(body, { status }), body);
  } catch (error) {
    return error;
  }
}

function failure(code: RequigamiErrorCode, params?: RequigamiErrorParams): RequigamiError {
  return new RequigamiError(code, EXIT_CODES.INVALID_INPUT, { params });
}

const VARIABLE_ADVICE = {
  en: "Put a valid key in the OPENAI_API_KEY environment variable, then try again.",
  fr: "Mets une clé valide dans la variable d’environnement OPENAI_API_KEY, puis réessaie.",
};

/** `auth login` where the system can keep a key, the variable on Windows. */
const KEY_ADVICE = supportsSecureCredentialStorage()
  ? {
      rejected: {
        en: "Run “rp auth login openai” or check the corresponding environment variable.",
        fr: "Lance « rp auth login openai » ou vérifie la variable d’environnement correspondante.",
      },
      missing: {
        en: "Run “rp auth login openai” to add it, or put it in the OPENAI_API_KEY environment variable.",
        fr: "Lance « rp auth login openai » pour l’ajouter, ou mets-la dans la variable d’environnement OPENAI_API_KEY.",
      },
    }
  : { rejected: VARIABLE_ADVICE, missing: VARIABLE_ADVICE };

interface ErrorKind {
  readonly kind: string;
  readonly error: unknown;
  readonly en: UiError;
  readonly fr: UiError;
}

const ERROR_KINDS: readonly ErrorKind[] = [
  {
    kind: "a rejected API key (HTTP 401)",
    error: httpFailure(401),
    en: {
      title: "API key rejected",
      message: "The OpenAI API key was rejected.",
      nextAction: KEY_ADVICE.rejected.en,
    },
    fr: {
      title: "Clé API refusée",
      message: "La clé API OpenAI a été refusée.",
      nextAction: KEY_ADVICE.rejected.fr,
    },
  },
  {
    kind: "a forbidden request (HTTP 403)",
    error: httpFailure(403),
    en: {
      title: "Request rejected",
      message: "Request rejected by OpenAI (HTTP 403).",
      nextAction:
        "Check what the key may do, and the limits of the account at OpenAI. A country or a text that is not accepted gets the same answer.",
    },
    fr: {
      title: "Requête refusée",
      message: "Requête refusée par OpenAI (HTTP 403).",
      nextAction:
        "Vérifier les droits de la clé et les limites du compte chez OpenAI. Un pays ou un texte non accepté donne la même réponse.",
    },
  },
  {
    kind: "an exhausted credit (HTTP 402)",
    error: httpFailure(402),
    en: {
      title: "Insufficient credit",
      message: "The OpenAI account has no credit left.",
      nextAction: "Add provider credit before trying again.",
    },
    fr: {
      title: "Crédit insuffisant",
      message: "Le compte OpenAI n’a plus de crédit.",
      nextAction: "Recharger le compte provider avant de réessayer.",
    },
  },
  {
    kind: "a rate limit (HTTP 429)",
    error: httpFailure(429),
    en: {
      title: "Rate limit reached",
      message: "OpenAI is temporarily limiting requests.",
      nextAction: "Wait a few seconds, then generate again.",
    },
    fr: {
      title: "Limite de requêtes atteinte",
      message: "OpenAI limite temporairement les requêtes.",
      nextAction: "Patienter quelques secondes, puis régénérer.",
    },
  },
  {
    kind: "an unavailable provider (HTTP 503)",
    error: httpFailure(503),
    en: {
      title: "Provider unavailable",
      message: "OpenAI is temporarily unavailable.",
      nextAction: "Try again in a few moments.",
    },
    fr: {
      title: "Provider indisponible",
      message: "OpenAI est temporairement indisponible.",
      nextAction: "Réessayer dans quelques instants.",
    },
  },
  {
    kind: "a rejected request (HTTP 404)",
    error: httpFailure(404),
    en: {
      title: "Request rejected",
      message: "Request rejected by OpenAI (HTTP 404).",
      nextAction: `Check the model and configuration with “${commandName()} doctor”, then retry.`,
    },
    fr: {
      title: "Requête refusée",
      message: "Requête refusée par OpenAI (HTTP 404).",
      nextAction: `Vérifie le modèle et la configuration avec « ${commandName()} doctor », puis réessaie.`,
    },
  },
  {
    kind: "a missing API key",
    error: failure("provider.missing_configuration", {
      provider: "openai",
      missing: "OPENAI_API_KEY",
    }),
    en: {
      title: "API key missing",
      message: "No API key is configured for OpenAI.",
      nextAction: KEY_ADVICE.missing.en,
    },
    fr: {
      title: "Clé API absente",
      message: "Aucune clé API n’est configurée pour OpenAI.",
      nextAction: KEY_ADVICE.missing.fr,
    },
  },
  {
    kind: "a key that the keychain did not give",
    error: failure("credential.storage_locked", { provider: "openai" }),
    en: {
      title: "API key locked",
      message: "The system keychain holds the OpenAI API key, but did not give it.",
      nextAction: "Unlock the keychain, or allow access when the system asks, then try again.",
    },
    fr: {
      title: "Clé API verrouillée",
      message: "Le trousseau du système contient la clé API OpenAI, mais ne l’a pas donnée.",
      nextAction:
        "Déverrouiller le trousseau, ou accepter quand le système demande l’accès, puis réessayer.",
    },
  },
  {
    kind: "a compatible endpoint without an address",
    error: failure("provider.missing_configuration", {
      provider: "openai-compatible",
      missing: "baseUrl",
    }),
    en: {
      title: "Address missing",
      message: "No address is configured for the compatible endpoint.",
      nextAction: `Run “${commandName()} init” to add it, or put it in the RP_OPENAI_COMPATIBLE_BASE_URL environment variable.`,
    },
    fr: {
      title: "Adresse absente",
      message: "Aucune adresse n’est configurée pour l’endpoint compatible.",
      nextAction: `Lance « ${commandName()} init » pour l’ajouter, ou mets-la dans la variable d’environnement RP_OPENAI_COMPATIBLE_BASE_URL.`,
    },
  },
  {
    kind: "a compatible endpoint whose address has no http://",
    error: failure("provider.endpoint_invalid", { provider: "openai-compatible" }),
    en: {
      title: "Invalid address",
      message: "The address of the compatible endpoint must start with http:// or https://.",
      nextAction: `Run “${commandName()} init” to correct it, or correct the RP_OPENAI_COMPATIBLE_BASE_URL environment variable.`,
    },
    fr: {
      title: "Adresse invalide",
      message: "L’adresse de l’endpoint compatible doit commencer par http:// ou https://.",
      nextAction: `Lance « ${commandName()} init » pour la corriger, ou corrige la variable d’environnement RP_OPENAI_COMPATIBLE_BASE_URL.`,
    },
  },
  {
    kind: "an unreachable provider",
    error: new ProviderError(
      "provider.request_failed",
      EXIT_CODES.PROVIDER_NETWORK,
      new TypeError("fetch failed"),
      { provider: "Ollama" },
    ),
    en: {
      title: "Error",
      message:
        "Ollama is unreachable. Check the network connection and provider base URL, then retry.",
    },
    fr: {
      title: "Erreur",
      message:
        "Ollama est inaccessible. Vérifier la connexion réseau et la base URL du provider, puis réessayer.",
    },
  },
  {
    kind: "a provider silent for longer than Node can wait",
    error: failure("provider.silent", { provider: "Ollama" }),
    en: {
      title: "Error",
      message:
        "Ollama sent nothing for 5 minutes. Requigami cannot wait longer than that, whatever time limit is set. Choose a faster model, or shorten the text.",
    },
    fr: {
      title: "Erreur",
      message:
        "Ollama n’a rien envoyé pendant 5 minutes. Requigami ne peut pas attendre plus longtemps, quel que soit le délai réglé. Choisir un modèle plus rapide, ou raccourcir le texte.",
    },
  },
  {
    kind: "a cancelled generation",
    error: new RequestCancelledError(),
    en: { title: "Error", message: "Generation cancelled." },
    fr: { title: "Erreur", message: "Génération interrompue." },
  },
  {
    kind: "a timeout",
    error: new RequestTimeoutError(30_000),
    en: { title: "Error", message: "The provider did not respond within 30000 ms." },
    fr: { title: "Erreur", message: "Le provider n’a pas répondu dans le délai de 30000 ms." },
  },
  {
    kind: "an empty result",
    error: new EmptyProviderResponseError(),
    en: {
      title: "Error",
      message:
        "The model returned no usable text. Try again, with a higher output limit or another model if needed.",
    },
    fr: {
      title: "Erreur",
      message:
        "Le modèle n’a renvoyé aucun texte exploitable. Réessayer, avec une limite de sortie supérieure ou un autre modèle si besoin.",
    },
  },
  {
    kind: "an unreadable clipboard",
    error: failure("clipboard.read_failed"),
    en: { title: "Error", message: "Unable to read the clipboard." },
    fr: { title: "Erreur", message: "Impossible de lire le presse-papiers." },
  },
  {
    kind: "a failed clipboard write",
    error: failure("clipboard.write_failed"),
    en: { title: "Error", message: "Unable to write to the clipboard." },
    fr: { title: "Erreur", message: "Impossible d'écrire dans le presse-papiers." },
  },
  {
    kind: "an unreadable input file",
    error: failure("input.file_unreadable", { path: "notes.md" }),
    en: { title: "Error", message: "Unable to read file notes.md." },
    fr: { title: "Erreur", message: "Impossible de lire le fichier notes.md." },
  },
  {
    kind: "an input file that is not text",
    error: failure("input.not_text", { path: "photo.png" }),
    en: {
      title: "Error",
      message:
        "photo.png is not a text file, or is not saved as UTF-8. Nothing was sent. Save it as UTF-8, then try again.",
    },
    fr: {
      title: "Erreur",
      message:
        "photo.png n'est pas un fichier texte, ou n'est pas enregistré en UTF-8. Rien n'a été envoyé. Enregistre-le en UTF-8, puis recommence.",
    },
  },
  {
    kind: "a piped input that is not text",
    error: failure("input.not_text"),
    en: {
      title: "Error",
      message:
        "What Requigami received is not text in UTF-8. Nothing was sent. Save your text as UTF-8 in a file, then give it with --file.",
    },
    fr: {
      title: "Erreur",
      message:
        "Ce que Requigami a reçu n'est pas du texte en UTF-8. Rien n'a été envoyé. Enregistre ton texte en UTF-8 dans un fichier, puis donne-le avec --file.",
    },
  },
  {
    kind: "an invalid configuration file",
    error: failure("config.invalid", { path: "/home/ada/.config/requigami/config.json" }),
    en: {
      title: "Error",
      message: "The configuration file is invalid: /home/ada/.config/requigami/config.json.",
    },
    fr: {
      title: "Erreur",
      message:
        "Le fichier de configuration est invalide : /home/ada/.config/requigami/config.json.",
    },
  },
  {
    kind: "an invalid configuration value",
    error: failure("config.value_invalid", { key: "timeoutMs", expected: "positive integer" }),
    en: { title: "Error", message: "Invalid value for timeoutMs. Expected: positive integer." },
    fr: {
      title: "Erreur",
      message: "Valeur invalide pour timeoutMs. Valeur attendue : positive integer.",
    },
  },
  {
    kind: "an invalid --timeout option",
    error: failure("runtime.option_invalid", { option: "timeout", expected: "positive_integer" }),
    en: { title: "Error", message: "The timeout must be a strictly positive integer." },
    fr: { title: "Erreur", message: "Le timeout doit être un entier strictement positif." },
  },
  {
    kind: "an invalid --max-output-tokens option",
    error: failure("runtime.option_invalid", {
      option: "maxOutputTokens",
      expected: "positive_integer",
    }),
    en: { title: "Error", message: "The output limit must be a strictly positive integer." },
    fr: {
      title: "Erreur",
      message: "La limite de sortie doit être un entier strictement positif.",
    },
  },
  {
    kind: "an empty alias name",
    error: failure("alias.name_empty"),
    en: { title: "Error", message: "The alias name cannot be empty." },
    fr: { title: "Erreur", message: "Le nom de l'alias ne peut pas être vide." },
  },
  {
    kind: "an alias name with invalid characters",
    error: failure("alias.name_invalid", { name: "rp;rm" }),
    en: { title: "Error", message: "The alias name “rp;rm” contains invalid characters." },
    fr: { title: "Erreur", message: "Le nom d'alias « rp;rm » contient des caractères invalides." },
  },
  {
    kind: "a reserved alias name",
    error: failure("alias.name_reserved", { name: "ls" }),
    en: { title: "Error", message: "The alias name “ls” is reserved or unsafe." },
    fr: { title: "Erreur", message: "Le nom d'alias « ls » est réservé ou dangereux." },
  },
  {
    kind: "an alias that already exists",
    error: failure("alias.exists", { name: "rr", path: "~/.zshrc" }),
    en: { title: "Error", message: "The alias “rr” already exists in ~/.zshrc." },
    fr: { title: "Erreur", message: "L'alias « rr » existe déjà dans ~/.zshrc." },
  },
  {
    kind: "an alias whose name has another meaning",
    error: failure("alias.name_taken", {
      name: "rr",
      path: "~/.zshrc",
      line: 7,
      text: "rr() { ruby $1; }",
    }),
    en: {
      title: "Error",
      message:
        "“rr” is already defined on line 7 of ~/.zshrc: rr() { ruby $1; }\nChoose another name, or remove that definition.",
    },
    fr: {
      title: "Erreur",
      message:
        "« rr » est déjà défini ligne 7 de ~/.zshrc : rr() { ruby $1; }\nChoisis un autre nom, ou retire cette définition.",
    },
  },
  {
    kind: "an alias that does not exist",
    error: failure("alias.not_found", { name: "rr", path: "~/.zshrc" }),
    en: { title: "Error", message: "The alias “rr” does not exist in ~/.zshrc." },
    fr: { title: "Erreur", message: "L'alias « rr » n'existe pas dans ~/.zshrc." },
  },
  {
    kind: "a shell file that is not UTF-8",
    error: failure("shell.file_encoding", { path: "profile.ps1", line: 3 }),
    en: {
      title: "Error",
      message:
        "profile.ps1 is not saved as UTF-8 (see line 3), and changing it would garble it. Save it as UTF-8, then try again.",
    },
    fr: {
      title: "Erreur",
      message:
        "profile.ps1 n'est pas enregistré en UTF-8 (voir ligne 3), et le modifier l'abîmerait. L'enregistrer en UTF-8, puis recommencer.",
    },
  },
  {
    kind: "a shell file that may not be written",
    error: failure("shell.file_unwritable", { path: "~/.zshrc" }),
    en: {
      title: "Error",
      message:
        "Cannot write to ~/.zshrc. Nothing was changed: check that you may edit this file, then try again.",
    },
    fr: {
      title: "Erreur",
      message:
        "Impossible d'écrire dans ~/.zshrc. Rien n'a été modifié : vérifier les droits de ce fichier, puis recommencer.",
    },
  },
  {
    kind: "a block of Requigami missing one of its marks",
    error: failure("shell.block_damaged", {
      path: "~/.zshrc",
      line: 12,
      begin: "# >>>",
      end: "# <<<",
    }),
    en: {
      title: "Error",
      message:
        "A Requigami block in ~/.zshrc is damaged: see line 12. It must start with “# >>>”, end with “# <<<” and appear only once. Nothing was changed: correct the file, then try again.",
    },
    fr: {
      title: "Erreur",
      message:
        "Un bloc de Requigami est abîmé dans ~/.zshrc : voir ligne 12. Il doit commencer par « # >>> », finir par « # <<< » et n'apparaître qu'une fois. Rien n'a été modifié : corriger le fichier, puis recommencer.",
    },
  },
  {
    kind: "an agent whose command the person already defined",
    error: failure("agents.command_defined", {
      command: "claude",
      variable: "VISUAL",
      path: "~/.zshrc",
      line: 12,
    }),
    en: {
      title: "Error",
      message: `“claude” is already defined on line 12 of ~/.zshrc. Requigami leaves it alone: to hook into it, that definition has to set VISUAL to “${commandName()} edit”.`,
    },
    fr: {
      title: "Erreur",
      message: `« claude » est déjà défini ligne 12 de ~/.zshrc. Requigami n'y touche pas : pour s'y brancher, cette définition doit régler VISUAL sur « ${commandName()} edit ».`,
    },
  },
  {
    kind: "a profile identifier already taken",
    error: failure("profile.id_taken", { profile: "sav" }),
    en: { title: "Error", message: "The local profile “sav” already exists." },
    fr: { title: "Erreur", message: "Le profil local « sav » existe déjà." },
  },
  {
    kind: "an unknown profile",
    error: failure("profile.unknown", { profile: "poetry" }),
    en: {
      title: "Error",
      message: "Unknown profile: poetry.",
      nextAction: `“${commandName()} profiles” lists the existing ones.`,
    },
    fr: {
      title: "Erreur",
      message: "Profil inconnu : poetry.",
      nextAction: `« ${commandName()} profiles » liste ceux qui existent.`,
    },
  },
  {
    kind: "an invalid level",
    error: failure("level.invalid", { level: "max", allowed: ["minimal", "standard", "complete"] }),
    en: { title: "Error", message: "Invalid level: max. Choose minimal, standard or complete." },
    fr: {
      title: "Erreur",
      message: "Niveau invalide : max. Choisis minimal, standard ou complete.",
    },
  },
  {
    kind: "an invalid fidelity mode",
    error: failure("fidelity.invalid", {
      fidelity: "strct",
      allowed: ["permissive", "balanced", "strict"],
    }),
    en: {
      title: "Error",
      message: "Invalid fidelity mode: strct. Choose permissive, balanced or strict.",
    },
    fr: {
      title: "Erreur",
      message: "Mode de fidélité invalide : strct. Choisis permissive, balanced ou strict.",
    },
  },
  {
    kind: "an unsupported provider",
    error: failure("provider.unsupported", { provider: "gemini" }),
    en: {
      title: "Error",
      message: "Unsupported provider: gemini.",
      nextAction: `“${commandName()} providers” lists the existing ones.`,
    },
    fr: {
      title: "Erreur",
      message: "Provider non supporté : gemini.",
      nextAction: `« ${commandName()} providers » liste ceux qui existent.`,
    },
  },
  {
    kind: "the interactive mode on a machine without Bun",
    error: failure("interactive.bun_missing"),
    en: {
      title: "Error",
      message: `The interactive mode needs Bun, which was not found on this machine. Install it from https://bun.sh, then try again. ${commandName()} "your request" works without it.`,
    },
    fr: {
      title: "Erreur",
      message: `Le mode interactif a besoin de Bun, introuvable sur cette machine. Installe-le depuis https://bun.sh, puis réessaie. ${commandName()} "ta demande" fonctionne sans lui.`,
    },
  },
  {
    kind: "an interactive mode that was not built",
    error: failure("interactive.entry_missing"),
    en: {
      title: "Error",
      message: "OpenTUI entry not found. Run `pnpm build`, then try again.",
    },
    fr: {
      title: "Erreur",
      message: "Entrée OpenTUI introuvable. Lance `pnpm build` puis réessaie.",
    },
  },
  {
    kind: "no key typed at login",
    error: failure("credential.empty"),
    en: { title: "Error", message: "No key provided." },
    fr: { title: "Erreur", message: "Aucune clé fournie." },
  },
  {
    kind: "a configuration that was not saved as chosen",
    error: failure("config.not_saved"),
    en: {
      title: "Error",
      message: "The saved configuration does not match the selected choices.",
    },
    fr: {
      title: "Erreur",
      message: "La configuration relue ne correspond pas aux choix enregistrés.",
    },
  },
  {
    kind: "a setup with no provider to offer",
    error: failure("provider.none_available"),
    en: { title: "Error", message: "No provider is available." },
    fr: { title: "Erreur", message: "Aucun provider disponible." },
  },
  {
    kind: "a placeholder key in the environment",
    error: failure("credential.placeholder", { envName: "OPENAI_API_KEY" }),
    en: {
      title: "Error",
      message:
        "OPENAI_API_KEY contains an invalid placeholder. Correct or remove it before restarting Requigami.",
    },
    fr: {
      title: "Erreur",
      message:
        "OPENAI_API_KEY contient une valeur d’exemple invalide. La corriger ou la supprimer avant de relancer Requigami.",
    },
  },
  {
    kind: "a placeholder key typed at login",
    error: failure("credential.placeholder"),
    en: { title: "Error", message: "This value looks like a placeholder, not a real API key." },
    fr: {
      title: "Erreur",
      message: "Cette valeur ressemble à un exemple, pas à une véritable clé API.",
    },
  },
  {
    kind: "a key holding a line break, typed at login",
    error: failure("credential.placeholder", { reason: "control-character" }),
    en: {
      title: "Error",
      message:
        "This key contains a line break or another invisible character. Copy it again, then retry.",
    },
    fr: {
      title: "Erreur",
      message:
        "Cette clé contient un retour à la ligne ou un autre caractère invisible. La copier de nouveau, puis réessayer.",
    },
  },
  {
    kind: "a key variable holding an invisible character",
    error: failure("credential.placeholder", {
      envName: "OPENAI_API_KEY",
      reason: "control-character",
    }),
    en: {
      title: "Error",
      message:
        "The key in OPENAI_API_KEY contains a line break or another invisible character. Copy it again, then retry.",
    },
    fr: {
      title: "Erreur",
      message:
        "La clé de OPENAI_API_KEY contient un retour à la ligne ou un autre caractère invisible. La copier de nouveau, puis réessayer.",
    },
  },
  {
    kind: "an unavailable secure storage",
    error: failure("credential.storage_unavailable", {
      provider: "mistral",
      envName: "MISTRAL_API_KEY",
    }),
    en: {
      title: "Error",
      message:
        "Secure credential storage is unavailable for Mistral. Use the MISTRAL_API_KEY environment variable instead.",
    },
    fr: {
      title: "Erreur",
      message:
        "Le stockage sécurisé n'est pas disponible pour Mistral. Utiliser plutôt la variable d'environnement MISTRAL_API_KEY.",
    },
  },
  {
    kind: "a keychain that did not answer in time",
    error: failure("credential.storage_timeout", { provider: "anthropic", seconds: 10 }),
    en: {
      title: "Error",
      message:
        "The system keychain did not respond within 10 seconds for the Anthropic key. Unlock the keychain, then try again.",
    },
    fr: {
      title: "Erreur",
      message:
        "Le trousseau du système n’a pas répondu en 10 secondes pour la clé Anthropic. Déverrouiller le trousseau, puis réessayer.",
    },
  },
  {
    kind: "an unexpected failure",
    error: new TypeError("Cannot read properties of undefined (reading 'choices')"),
    en: { title: "Error", message: "An unexpected error occurred." },
    fr: { title: "Erreur", message: "Une erreur inattendue est survenue." },
  },
  {
    kind: "an unclassified internal error",
    error: normalizeRequigamiError(new Error("EPIPE: broken pipe")),
    en: { title: "Error", message: "An unexpected error occurred." },
    fr: { title: "Erreur", message: "Une erreur inattendue est survenue." },
  },
];

describe("user-facing errors", () => {
  describe.each(ERROR_KINDS)("$kind", ({ error, en: inEnglish, fr: inFrench }) => {
    it("reads in English", () => {
      expect(describeUiError(error, "openai", en)).toEqual(inEnglish);
    });

    it("reads in French", () => {
      expect(describeUiError(error, "openai", fr)).toEqual(inFrench);
    });
  });

  it.each([400, 401, 402, 403, 404, 429, 500, 503])(
    "keeps the provider's response body out of an HTTP %i error",
    (status) => {
      for (const t of [en, fr]) {
        const shown = JSON.stringify(describeUiError(httpFailure(status), "openai", t));
        expect(shown).not.toContain("sk-proj-leaked");
        expect(shown).not.toContain("Incorrect API key");
      }
    },
  );

  it("still recognises the HTTP status of an error that lost its type", () => {
    const legacy = new Error("Provider error 503: upstream connect error");

    expect(describeUiError(legacy, "mistral", en)).toEqual({
      title: "Provider unavailable",
      message: "Mistral is temporarily unavailable.",
      nextAction: "Try again in a few moments.",
    });
  });

  it("describes a rejection that is not an Error without repeating it", () => {
    expect(describeUiError("socket hang up", "openai", en)).toEqual({
      title: "Error",
      message: "An unexpected error occurred.",
    });
  });

  it("speaks French when no translator is given", () => {
    expect(describeUiError(httpFailure(429), "openai")).toEqual({
      title: "Limite de requêtes atteinte",
      message: "OpenAI limite temporairement les requêtes.",
      nextAction: "Patienter quelques secondes, puis régénérer.",
    });
    expect(formatUiError(new RequestCancelledError(), "openai")).toBe("Génération interrompue.");
  });

  // `rp auth login` does not take a compatible endpoint: its key comes from a
  // variable the user sets for that endpoint.
  it("points a key rejected by a compatible endpoint to its key variable", () => {
    const rejected = httpFailure(401, OPENAI_COMPATIBLE_PROVIDER_ID);

    expect(describeUiError(rejected, OPENAI_COMPATIBLE_PROVIDER_ID, en)).toEqual({
      title: "API key rejected",
      message: "The OpenAI Compatible API key was rejected.",
      nextAction:
        "Check the variable that holds the key for this endpoint: the one named by apiKeyEnv in config.json, or RP_OPENAI_COMPATIBLE_API_KEY.",
    });
    expect(describeUiError(rejected, OPENAI_COMPATIBLE_PROVIDER_ID, fr)).toEqual({
      title: "Clé API refusée",
      message: "La clé API OpenAI Compatible a été refusée.",
      nextAction:
        "Vérifie la variable qui contient la clé de cet endpoint : celle que nomme apiKeyEnv dans config.json, ou RP_OPENAI_COMPATIBLE_API_KEY.",
    });
  });
});

describe("single-line errors", () => {
  it("puts the message and the next action on one line", () => {
    expect(formatUiError(httpFailure(402), "openai", en)).toBe(
      "The OpenAI account has no credit left. Add provider credit before trying again.",
    );
  });

  it("shows only the message when there is no next action", () => {
    expect(formatUiError(new RequestTimeoutError(30_000), "openai", en)).toBe(
      "The provider did not respond within 30000 ms.",
    );
  });
});

describe("errors that reach the top of the CLI", () => {
  // `rp auth login openai` with a rejected key ends there, with no run around
  // it to say which provider was called.
  it("name the provider the failure came from", () => {
    const rejected = httpFailure(401);

    expect(providerNamedBy(rejected)).toBe("openai");
    expect(formatUiError(rejected, providerNamedBy(rejected) ?? "provider", fr)).toBe(
      `La clé API OpenAI a été refusée. ${KEY_ADVICE.rejected.fr}`,
    );
  });

  it("name no provider for a failure that carries none", () => {
    expect(providerNamedBy(new RequestTimeoutError(30_000))).toBeUndefined();
    expect(providerNamedBy(new Error("socket hang up"))).toBeUndefined();
  });
});
