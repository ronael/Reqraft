import { describe, expect, it } from "vitest";
import { supportsSecureCredentialStorage } from "@/auth/credentials.js";
import { commandName } from "@/i18n/command-name.js";
import {
  ReqraftError,
  RequestCancelledError,
  RequestTimeoutError,
  normalizeReqraftError,
  type ReqraftErrorCode,
  type ReqraftErrorParams,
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

function failure(code: ReqraftErrorCode, params?: ReqraftErrorParams): ReqraftError {
  return new ReqraftError(code, EXIT_CODES.INVALID_INPUT, { params });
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
        en: "Run “rp auth login openai” to configure it.",
        fr: "Lance « rp auth login openai » pour la configurer.",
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
      message: "The openai API key was rejected.",
      nextAction: KEY_ADVICE.rejected.en,
    },
    fr: {
      title: "Clé API refusée",
      message: "La clé API openai a été refusée.",
      nextAction: KEY_ADVICE.rejected.fr,
    },
  },
  {
    kind: "a forbidden request (HTTP 403)",
    error: httpFailure(403),
    en: {
      title: "API key rejected",
      message: "The openai API key was rejected.",
      nextAction: KEY_ADVICE.rejected.en,
    },
    fr: {
      title: "Clé API refusée",
      message: "La clé API openai a été refusée.",
      nextAction: KEY_ADVICE.rejected.fr,
    },
  },
  {
    kind: "an exhausted credit (HTTP 402)",
    error: httpFailure(402),
    en: {
      title: "Insufficient credit",
      message: "The openai account has no credit left.",
      nextAction: "Add provider credit before trying again.",
    },
    fr: {
      title: "Crédit insuffisant",
      message: "Le compte openai n’a plus de crédit.",
      nextAction: "Recharge le compte provider avant de réessayer.",
    },
  },
  {
    kind: "a rate limit (HTTP 429)",
    error: httpFailure(429),
    en: {
      title: "Rate limit reached",
      message: "openai is temporarily limiting requests.",
      nextAction: "Wait a few seconds, then generate again.",
    },
    fr: {
      title: "Limite de requêtes atteinte",
      message: "openai limite temporairement les requêtes.",
      nextAction: "Patiente quelques secondes puis régénère.",
    },
  },
  {
    kind: "an unavailable provider (HTTP 503)",
    error: httpFailure(503),
    en: {
      title: "Provider unavailable",
      message: "openai is temporarily unavailable.",
      nextAction: "Try again in a few moments.",
    },
    fr: {
      title: "Provider indisponible",
      message: "openai est temporairement indisponible.",
      nextAction: "Réessaie dans quelques instants.",
    },
  },
  {
    kind: "a rejected request (HTTP 404)",
    error: httpFailure(404),
    en: {
      title: "Request rejected",
      message: "Request rejected by openai (HTTP 404).",
      nextAction: `Check the model and configuration with “${commandName()} doctor”, then retry.`,
    },
    fr: {
      title: "Requête refusée",
      message: "Requête refusée par openai (HTTP 404).",
      nextAction: `Vérifie le modèle et la configuration avec « ${commandName()} doctor », puis réessaie.`,
    },
  },
  {
    kind: "a missing API key (legacy message)",
    error: new Error("Clé API OpenAI manquante : définis OPENAI_API_KEY."),
    en: {
      title: "API key missing",
      message: "No API key is configured for openai.",
      nextAction: KEY_ADVICE.missing.en,
    },
    fr: {
      title: "Clé API absente",
      message: "Aucune clé API n’est configurée pour openai.",
      nextAction: KEY_ADVICE.missing.fr,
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
        "Ollama est inaccessible. Vérifie la connexion réseau et la base URL du provider, puis réessaie.",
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
        "Le modèle n’a renvoyé aucun texte exploitable. Réessaie, avec une limite de sortie supérieure ou un autre modèle si besoin.",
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
    kind: "an invalid configuration file",
    error: failure("config.invalid", { path: "/home/ada/.config/reqraft/config.json" }),
    en: {
      title: "Error",
      message: "The configuration file is invalid: /home/ada/.config/reqraft/config.json.",
    },
    fr: {
      title: "Erreur",
      message: "Le fichier de configuration est invalide : /home/ada/.config/reqraft/config.json.",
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
    kind: "an alias that does not exist",
    error: failure("alias.not_found", { name: "rr", path: "~/.zshrc" }),
    en: { title: "Error", message: "The alias “rr” does not exist in ~/.zshrc." },
    fr: { title: "Erreur", message: "L'alias « rr » n'existe pas dans ~/.zshrc." },
  },
  {
    kind: "a shell file that is not UTF-8",
    error: failure("alias.file_encoding", { path: "profile.ps1" }),
    en: {
      title: "Error",
      message:
        "profile.ps1 is not saved as UTF-8, and changing it would garble it. Save it as UTF-8, then try again.",
    },
    fr: {
      title: "Erreur",
      message:
        "profile.ps1 n'est pas enregistré en UTF-8, et le modifier l'abîmerait. Enregistre-le en UTF-8, puis recommence.",
    },
  },
  {
    kind: "an unknown profile",
    error: failure("profile.unknown", { profile: "poetry" }),
    en: { title: "Error", message: "Unknown profile: poetry." },
    fr: { title: "Erreur", message: "Profil inconnu : poetry." },
  },
  {
    kind: "an invalid level",
    error: failure("level.invalid", { level: "max", allowed: ["minimal", "standard", "complete"] }),
    en: { title: "Error", message: "Invalid level: max. Choose minimal, standard or complete." },
    fr: {
      title: "Erreur",
      message: "Niveau invalide : max. Choisissez minimal, standard ou complete.",
    },
  },
  {
    kind: "an unsupported provider",
    error: failure("provider.unsupported", { provider: "gemini" }),
    en: { title: "Error", message: "Unsupported provider: gemini." },
    fr: { title: "Erreur", message: "Provider non supporté : gemini." },
  },
  {
    kind: "a placeholder key in the environment",
    error: failure("credential.placeholder", { envName: "OPENAI_API_KEY" }),
    en: {
      title: "Error",
      message:
        "OPENAI_API_KEY contains an invalid placeholder. Correct or remove it before restarting Reqraft.",
    },
    fr: {
      title: "Erreur",
      message:
        "OPENAI_API_KEY contient une valeur d’exemple invalide. Corrige-la ou supprime-la avant de relancer Reqraft.",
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
        "Cette clé contient un retour à la ligne ou un autre caractère invisible. Copie-la de nouveau, puis réessaie.",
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
        "Secure credential storage is unavailable for mistral. Use the MISTRAL_API_KEY environment variable instead.",
    },
    fr: {
      title: "Erreur",
      message:
        "Le stockage sécurisé n'est pas disponible pour mistral. Utilisez plutôt la variable d'environnement MISTRAL_API_KEY.",
    },
  },
  {
    kind: "a keychain that did not answer in time",
    error: failure("credential.storage_timeout", { provider: "anthropic", seconds: 10 }),
    en: {
      title: "Error",
      message:
        "The macOS keychain did not respond within 10 seconds for the anthropic key. Unlock the keychain, then try again.",
    },
    fr: {
      title: "Erreur",
      message:
        "Le trousseau macOS n’a pas répondu en 10 secondes pour la clé anthropic. Déverrouille le trousseau, puis réessaie.",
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
    error: normalizeReqraftError(new Error("EPIPE: broken pipe")),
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
      message: "mistral is temporarily unavailable.",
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
      message: "openai limite temporairement les requêtes.",
      nextAction: "Patiente quelques secondes puis régénère.",
    });
    expect(formatUiError(new RequestCancelledError(), "openai")).toBe("Génération interrompue.");
  });

  // `rp auth login` does not take a compatible endpoint: its key comes from a
  // variable the user sets for that endpoint.
  it.each([401, 403])(
    "points a key rejected by a compatible endpoint (HTTP %i) to its key variable",
    (status) => {
      const rejected = httpFailure(status, OPENAI_COMPATIBLE_PROVIDER_ID);

      expect(describeUiError(rejected, OPENAI_COMPATIBLE_PROVIDER_ID, en)).toEqual({
        title: "API key rejected",
        message: "The openai-compatible API key was rejected.",
        nextAction:
          "Check the variable that holds the key for this endpoint: the one named by apiKeyEnv in config.json, or RP_OPENAI_COMPATIBLE_API_KEY.",
      });
      expect(describeUiError(rejected, OPENAI_COMPATIBLE_PROVIDER_ID, fr)).toEqual({
        title: "Clé API refusée",
        message: "La clé API openai-compatible a été refusée.",
        nextAction:
          "Vérifie la variable qui contient la clé de cet endpoint : celle que nomme apiKeyEnv dans config.json, ou RP_OPENAI_COMPATIBLE_API_KEY.",
      });
    },
  );
});

describe("an account out of credit, whatever its status says", () => {
  // The bodies OpenAI and Anthropic send when the account cannot pay.
  const OPENAI_QUOTA = JSON.stringify({
    error: {
      message: "You exceeded your current quota, please check your plan and billing details.",
      type: "insufficient_quota",
      param: null,
      code: "insufficient_quota",
    },
  });
  const ANTHROPIC_LOW_BALANCE = JSON.stringify({
    type: "error",
    error: {
      type: "invalid_request_error",
      message:
        "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
    },
  });

  it.each([
    {
      kind: "OpenAI's exhausted quota (HTTP 429)",
      status: 429,
      provider: "openai",
      body: OPENAI_QUOTA,
    },
    {
      kind: "a compatible endpoint's exhausted quota (HTTP 429)",
      status: 429,
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      body: OPENAI_QUOTA,
    },
    {
      kind: "Anthropic's low credit balance (HTTP 400)",
      status: 400,
      provider: "anthropic",
      body: ANTHROPIC_LOW_BALANCE,
    },
  ])("reads $kind as missing credit, as a 402 reads", ({ status, provider, body }) => {
    const error = httpFailure(status, provider, body);

    expect(error).toMatchObject({
      errorCode: "provider.insufficient_credit",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: status,
    });
    expect(describeUiError(error, provider, en)).toEqual({
      title: "Insufficient credit",
      message: `The ${provider} account has no credit left.`,
      nextAction: "Add provider credit before trying again.",
    });
    for (const t of [en, fr]) {
      const shown = describeUiError(error, provider, t);
      expect(shown).toEqual(describeUiError(httpFailure(402, provider), provider, t));
      // The classification comes from the body; its words never do.
      expect(JSON.stringify(shown)).not.toMatch(/quota|balance|billing/i);
    }
  });

  it("leaves a plain 429 a rate limit, and a plain 400 a rejected request", () => {
    const rateLimited = httpFailure(
      429,
      "openai",
      JSON.stringify({
        error: { message: "Rate limit reached.", type: "requests", code: "rate_limit_exceeded" },
      }),
    );
    const rejected = httpFailure(
      400,
      "anthropic",
      JSON.stringify({
        type: "error",
        error: { type: "invalid_request_error", message: "max_tokens: 999999 > 64000" },
      }),
    );

    expect(describeUiError(rateLimited, "openai", en)).toEqual({
      title: "Rate limit reached",
      message: "openai is temporarily limiting requests.",
      nextAction: "Wait a few seconds, then generate again.",
    });
    expect(describeUiError(rejected, "anthropic", en)).toEqual({
      title: "Request rejected",
      message: "Request rejected by anthropic (HTTP 400).",
      nextAction: `Check the model and configuration with “${commandName()} doctor”, then retry.`,
    });
  });

  it.each([
    { kind: "a body that is not JSON", body: "<html>insufficient_quota</html>" },
    { kind: "a JSON body without an error object", body: '{"error":"insufficient_quota"}' },
    {
      kind: "a body too long to parse",
      body: JSON.stringify({ error: { code: "insufficient_quota", detail: "x".repeat(5_000) } }),
    },
  ])("falls back on the status for $kind", ({ body }) => {
    expect(httpFailure(429, "openai", body)).toMatchObject({ errorCode: "provider.rate_limited" });
  });

  it("keeps a refused key a refused key, whatever its body says", () => {
    const refused = httpFailure(
      401,
      "openai",
      JSON.stringify({ error: { code: "insufficient_quota" } }),
    );

    expect(refused).toMatchObject({ errorCode: "provider.authentication_failed" });
    expect(describeUiError(refused, "openai", en).title).toBe("API key rejected");
  });
});

describe("single-line errors", () => {
  it("puts the message and the next action on one line", () => {
    expect(formatUiError(httpFailure(402), "openai", en)).toBe(
      "The openai account has no credit left. Add provider credit before trying again.",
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
      `La clé API openai a été refusée. ${KEY_ADVICE.rejected.fr}`,
    );
  });

  it("name no provider for a failure that carries none", () => {
    expect(providerNamedBy(new RequestTimeoutError(30_000))).toBeUndefined();
    expect(providerNamedBy(new Error("socket hang up"))).toBeUndefined();
  });
});
