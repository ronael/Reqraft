import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecuteRepromptInput, ExecuteRepromptResult } from "@/application/reprompt.js";
import { setMainLocale } from "@/apps/desktop/main/i18n.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { RunErrorPayload } from "@/apps/desktop/shared/ipc-contract.js";
import { ReqraftError, RequestTimeoutError } from "@/core/errors.js";
import { createDesktopTranslator, type DesktopMessageKey } from "@/i18n/desktop/index.js";
import type { UiLocale } from "@/i18n/locale.js";
import { createTranslator } from "@/i18n/translate.js";
import { ProviderError, raiseProviderError, type RefusedRequest } from "@/providers/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";
import { sentChannels, setup } from "./desktop-ipc-harness.js";

/**
 * Ce qu'une fenêtre conseille quand un run échoue.
 *
 * Le CLI renvoie vers `rp auth login` et `rp doctor`, des commandes qu'aucune
 * fenêtre ne lance. Le run échoue ici à travers le vrai contrat IPC, et ce que
 * l'on vérifie est la charge utile que la capsule et le popover reçoivent.
 */

/** Une commande du CLI, quelle que soit la typographie qui l'entoure. */
const CLI_COMMAND = /\brp\s/;

/** Le refus d'un fournisseur, tel que les adaptateurs le lèvent. */
function refusal(status: number, provider: string): ProviderError {
  return new ProviderError(
    `Provider error ${String(status)}: {"error":"refused"}`,
    EXIT_CODES.PROVIDER_NETWORK,
    undefined,
    { httpStatus: status, provider },
  );
}

/** Ce qu'un run lève quand il manque au fournisseur de quoi être appelé. */
function missingConfiguration(provider: string, missing: string): ReqraftError {
  return new ReqraftError("provider.missing_configuration", EXIT_CODES.AUTHENTICATION, {
    params: { provider, missing },
  });
}

async function runErrorFor(error: Error, providerId: string): Promise<RunErrorPayload> {
  const execute = vi.fn((_input: ExecuteRepromptInput): Promise<ExecuteRepromptResult> =>
    Promise.reject(error),
  );
  const harness = setup({ execute });
  await harness.ipcMain.invoke(
    IPC_CHANNELS.repromptStart,
    { input: "demande", providerId },
    harness.sender,
  );
  await vi.waitFor(() => {
    expect(sentChannels(harness, IPC_CHANNELS.runError)).toHaveLength(1);
  });
  return sentChannels(harness, IPC_CHANNELS.runError)[0] as RunErrorPayload;
}

/** Un modèle absent d'Ollama, dans ses mots. */
const OLLAMA_WITHOUT_MODEL =
  '{"error":{"message":"model \\"qwen3.5:4b\\" not found, try pulling it first"}}';

const CASES: {
  cas: string;
  error: Error;
  providerId: string;
  advice: DesktopMessageKey;
  params?: Record<string, string>;
}[] = [
  {
    cas: "une clé refusée (401)",
    error: refusal(401, "openai"),
    providerId: "openai",
    advice: "main.keyRejectedAction",
  },
  {
    cas: "la clé refusée d'un endpoint compatible",
    error: refusal(401, "openai-compatible"),
    providerId: "openai-compatible",
    advice: "main.endpointKeyRejectedAction",
  },
  {
    cas: "une clé absente",
    error: missingConfiguration("openai", "OPENAI_API_KEY"),
    providerId: "openai",
    advice: "main.keyMissingAction",
  },
  {
    cas: "l'adresse absente d'un endpoint compatible",
    error: missingConfiguration("openai-compatible", "baseUrl"),
    providerId: "openai-compatible",
    advice: "main.endpointMissingAction",
  },
  {
    cas: "l'adresse d'un endpoint compatible sans http://",
    error: new ReqraftError("provider.endpoint_invalid", EXIT_CODES.INVALID_CONFIGURATION, {
      params: { provider: "openai-compatible" },
    }),
    providerId: "openai-compatible",
    advice: "main.endpointInvalidAction",
  },
  {
    cas: "une autre requête refusée (400)",
    error: refusal(400, "openai"),
    providerId: "openai",
    advice: "main.requestRejectedAction",
  },
  {
    cas: "un modèle qu'Ollama n'a pas",
    error: refusalWithBody(404, "Ollama", OLLAMA_WITHOUT_MODEL, {
      model: "qwen3.5:4b",
      isCustomAddress: true,
    }),
    providerId: "openai-compatible",
    advice: "main.modelNotPulledAction",
    params: { model: "qwen3.5:4b" },
  },
  {
    cas: "un modèle qu'un autre serveur local n'a pas",
    error: refusalWithBody(404, "LM Studio", '{"error":{"code":"model_not_found"}}', {
      model: "qwen3.5:4b",
      isCustomAddress: true,
      localServer: "lmstudio",
    }),
    providerId: "openai-compatible",
    advice: "main.modelUnknownAction",
  },
  {
    cas: "un modèle local qui ne commence pas à répondre",
    error: new RequestTimeoutError(30_000, "first_token"),
    providerId: "openai-compatible",
    advice: "main.localModelSilentAction",
  },
  {
    cas: "un modèle introuvable (404)",
    error: refusalWithBody(404, "openai", "{}", { model: "gpt" }),
    providerId: "openai",
    advice: "main.modelUnknownAction",
  },
  {
    cas: "une adresse d'endpoint qui ne mène à rien (404)",
    error: refusalWithBody(404, "Ollama", "404 page not found", {
      model: "llama3",
      isCustomAddress: true,
    }),
    providerId: "openai-compatible",
    advice: "main.endpointNotFoundAction",
  },
  {
    cas: "une limite de sortie que le modèle n'accepte pas (400)",
    error: refusalWithBody(
      400,
      "openai",
      '{"error":{"message":"max_tokens is too large: 200000.","param":"max_tokens"}}',
    ),
    providerId: "openai",
    advice: "main.outputLimitRefusedAction",
  },
];

describe.each<UiLocale>(["en", "fr"])("l'échec d'un fournisseur, en %s", (locale) => {
  beforeEach(() => {
    setMainLocale(locale);
  });

  afterEach(() => {
    setMainLocale("en");
  });

  it.each(CASES)(
    "$cas renvoie vers les réglages, jamais vers le CLI",
    async ({ error, providerId, advice, params }) => {
      const payload = await runErrorFor(error, providerId);

      expect(payload.error.nextAction).toBe(createDesktopTranslator(locale)(advice, params));
      expect(JSON.stringify(payload)).not.toMatch(CLI_COMMAND);
    },
  );
});

/** Le refus tel que l'adaptateur le lève, corps compris. */
function refusalWithBody(
  status: number,
  provider: string,
  body: string,
  request?: RefusedRequest,
): ProviderError {
  try {
    raiseProviderError(provider, new Response(body, { status }), body, request);
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
}

// La clé est peut-être bonne : le compte se regarde chez le fournisseur.
it("une demande interdite (403) ne renvoie vers aucun onglet", async () => {
  const payload = await runErrorFor(refusal(403, "anthropic"), "anthropic");

  const t = createTranslator("en");
  expect(payload.error).toEqual({
    title: t("error.rejected.title"),
    message: t("error.rejected.message", { provider: "Anthropic", httpStatus: 403 }),
    nextAction: t("error.accessDenied.action", { provider: "Anthropic" }),
  });
  expect(payload).not.toHaveProperty("settingsTab");
});

// La clé est là : la fenêtre ne doit pas envoyer en ajouter une autre.
it("une clé gardée par le trousseau ne renvoie vers aucun onglet", async () => {
  const locked = new ReqraftError("credential.storage_locked", EXIT_CODES.INVALID_CONFIGURATION, {
    params: { provider: "openai" },
  });

  const payload = await runErrorFor(locked, "openai");

  const t = createTranslator("en");
  expect(payload.error).toEqual({
    title: t("error.keyLocked.title"),
    message: t("error.keyLocked.message", { provider: "OpenAI" }),
    nextAction: t("error.keyLocked.action"),
  });
  expect(payload).not.toHaveProperty("settingsTab");
});

describe("un compte sans crédit", () => {
  beforeEach(() => {
    setMainLocale("en");
  });

  // OpenAI répond 429 et Anthropic 400 : la fenêtre doit dire la même chose
  // que pour un 402, pas « limite de requêtes » ni « requête refusée ».
  it.each([
    {
      cas: "le quota épuisé d'OpenAI (429)",
      error: refusalWithBody(
        429,
        "openai",
        '{"error":{"message":"You exceeded your current quota.","type":"insufficient_quota"}}',
      ),
      providerId: "openai",
      name: "OpenAI",
    },
    {
      cas: "le solde trop bas d'Anthropic (400)",
      error: refusalWithBody(
        400,
        "anthropic",
        '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
      ),
      providerId: "anthropic",
      name: "Anthropic",
    },
  ])("$cas s'affiche comme un crédit épuisé", async ({ error, providerId, name }) => {
    const payload = await runErrorFor(error, providerId);
    const t = createTranslator("en");

    expect(payload.error).toEqual({
      title: t("error.credit.title"),
      message: t("error.credit.message", { provider: name }),
      nextAction: t("error.credit.action"),
    });
    expect(JSON.stringify(payload)).not.toMatch(/quota|balance/i);
  });
});
