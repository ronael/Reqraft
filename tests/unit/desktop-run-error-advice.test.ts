import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecuteRepromptInput, ExecuteRepromptResult } from "@/application/reprompt.js";
import { setMainLocale } from "@/apps/desktop/main/i18n.js";
import { IPC_CHANNELS } from "@/apps/desktop/shared/ipc-channels.js";
import type { RunErrorPayload } from "@/apps/desktop/shared/ipc-contract.js";
import { DESKTOP_MESSAGES, type DesktopMessageKey } from "@/i18n/desktop/index.js";
import type { UiLocale } from "@/i18n/locale.js";
import { createTranslator } from "@/i18n/translate.js";
import { ProviderError, raiseProviderError } from "@/providers/errors.js";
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

const CASES: { cas: string; error: Error; providerId: string; advice: DesktopMessageKey }[] = [
  {
    cas: "une clé refusée (401)",
    error: refusal(401, "openai"),
    providerId: "openai",
    advice: "main.keyRejectedAction",
  },
  {
    cas: "une clé interdite (403)",
    error: refusal(403, "anthropic"),
    providerId: "anthropic",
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
    error: new Error("Clé API OpenAI manquante : définis OPENAI_API_KEY."),
    providerId: "openai",
    advice: "main.keyMissingAction",
  },
  {
    cas: "une autre requête refusée (404)",
    error: refusal(404, "openai"),
    providerId: "openai",
    advice: "main.requestRejectedAction",
  },
];

describe.each<UiLocale>(["en", "fr"])("le refus d'un fournisseur, en %s", (locale) => {
  beforeEach(() => {
    setMainLocale(locale);
  });

  afterEach(() => {
    setMainLocale("en");
  });

  it.each(CASES)(
    "$cas renvoie vers les réglages, jamais vers le CLI",
    async ({ error, providerId, advice }) => {
      const payload = await runErrorFor(error, providerId);

      expect(payload.error.nextAction).toBe(DESKTOP_MESSAGES[locale][advice]);
      expect(JSON.stringify(payload)).not.toMatch(CLI_COMMAND);
    },
  );
});

/** Le refus tel que l'adaptateur le lève, corps compris. */
function refusalWithBody(status: number, provider: string, body: string): ProviderError {
  try {
    raiseProviderError(provider, new Response(body, { status }), body);
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
}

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
    },
    {
      cas: "le solde trop bas d'Anthropic (400)",
      error: refusalWithBody(
        400,
        "anthropic",
        '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
      ),
      providerId: "anthropic",
    },
  ])("$cas s'affiche comme un crédit épuisé", async ({ error, providerId }) => {
    const payload = await runErrorFor(error, providerId);
    const t = createTranslator("en");

    expect(payload.error).toEqual({
      title: t("error.credit.title"),
      message: t("error.credit.message", { provider: providerId }),
      nextAction: t("error.credit.action"),
    });
    expect(JSON.stringify(payload)).not.toMatch(/quota|balance/i);
  });
});
