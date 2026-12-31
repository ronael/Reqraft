import { describe, expect, it } from "vitest";
import { commandName } from "@/i18n/command-name.js";
import { createTranslator } from "@/i18n/translate.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@/providers/catalog.js";
import { raiseProviderError } from "@/providers/errors.js";
import { describeUiError } from "@/shared/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/**
 * What a provider's refusal means, read in its body.
 *
 * The status alone hides it: the same one covers a text too long, an account
 * that cannot pay and a limit that was reached.
 */

const en = createTranslator("en");
const fr = createTranslator("fr");

/** The error an adapter raises for an HTTP failure from `provider`. */
function httpFailure(status: number, provider = "openai", body = "{}"): unknown {
  try {
    raiseProviderError(provider, new Response(body, { status }), body);
  } catch (error) {
    return error;
  }
}

// The room kept for the answer counts too: a high output limit gets the same
// refusal with a text of one word.
describe("a text too long for the model, whoever refuses it", () => {
  const DEEPSEEK =
    "This model's maximum context length is 131072 tokens. However, you requested 160512 tokens (160000 in the messages, 512 in the completion). Please reduce the length of the messages or completion.";

  // The bodies the providers document or are known to send.
  it.each([
    {
      server: "OpenAI",
      status: 400,
      body: {
        error: {
          message: "Your input exceeds the context window of this model.",
          type: "invalid_request_error",
          param: "messages",
          code: "context_length_exceeded",
        },
      },
    },
    {
      server: "OpenAI, past what the account may send in a minute",
      status: 429,
      body: {
        error: {
          message:
            "Request too large for gpt-4o in organization org-x on tokens per min (TPM): Limit 30000, Requested 44364.",
          type: "tokens",
          param: null,
          code: "rate_limit_exceeded",
        },
      },
    },
    {
      server: "Anthropic",
      status: 400,
      body: {
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "prompt is too long: 215400 tokens > 200000 maximum",
        },
      },
    },
    {
      server: "Anthropic, past its size limit",
      status: 413,
      body: {
        type: "error",
        error: {
          type: "request_too_large",
          message: "Request exceeds the maximum allowed number of bytes.",
        },
      },
    },
    {
      server: "DeepSeek",
      status: 400,
      body: {
        error: { message: DEEPSEEK, type: "invalid_request_error", param: null, code: null },
      },
    },
    {
      server: "Mistral, without an error object",
      status: 400,
      body: {
        object: "error",
        message: "Prompt 40000 > 32768 maximum context length",
        type: "invalid_request_prompt_too_long",
        param: null,
        code: "3059",
        raw_status_code: 400,
      },
    },
    {
      server: "llama.cpp",
      status: 400,
      body: {
        error: {
          code: 400,
          message: "the request exceeds the available context size, try increasing it",
          type: "exceed_context_size_error",
        },
      },
    },
    {
      server: "vLLM, for its output limit",
      status: 400,
      body: {
        error: {
          message:
            "'max_tokens' or 'max_completion_tokens' is too large: 8192. This model's maximum context length is 8192 tokens and your request has 35 input tokens (8192 > 8192 - 35).",
          type: "BadRequestError",
          param: "max_tokens",
          code: 400,
        },
      },
    },
    { server: "a proxy that answers with a page", status: 413, body: "<html>413</html>" },
  ])("is said to be too long by $server", ({ status, body }) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const error = httpFailure(status, "openai", text);

    expect(error).toMatchObject({
      errorCode: "provider.text_too_long",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: status,
    });
    expect(describeUiError(error, "openai", en)).toEqual({
      title: "Too long for this model",
      message: "The text, with the room kept for the answer, is more than this model accepts.",
      nextAction:
        "Shorten the text, choose a model that accepts more, or lower the output limit if you set one.",
    });
    expect(describeUiError(error, "openai", fr)).toEqual({
      title: "Trop long pour ce modèle",
      message: "Le texte, avec la place prévue pour la réponse, dépasse ce que ce modèle accepte.",
      nextAction:
        "Raccourcir le texte, choisir un modèle qui en accepte davantage, ou baisser la limite de sortie si elle a été fixée.",
    });
  });
});

describe("an output limit the model does not accept", () => {
  it.each([
    {
      server: "OpenAI",
      provider: "openai",
      error: {
        message:
          "max_tokens is too large: 200000. This model supports at most 16384 completion tokens, whereas you provided 200000.",
        type: "invalid_request_error",
        param: "max_tokens",
        code: null,
      },
    },
    {
      server: "OpenAI, by the name it gives now",
      provider: "openai",
      error: {
        message:
          "Invalid 'max_completion_tokens': integer above maximum value. Expected a value <= 128000, but got 200000 instead.",
        type: "invalid_request_error",
        param: "max_completion_tokens",
        code: "integer_above_max_value",
      },
    },
    {
      server: "Anthropic",
      provider: "anthropic",
      error: {
        type: "invalid_request_error",
        message:
          "max_tokens: 100000 > 64000, which is the maximum allowed number of output tokens for claude-sonnet-4-5",
      },
    },
    {
      server: "DeepSeek",
      provider: "deepseek",
      error: {
        message: "Invalid max_tokens value, the valid range of max_tokens is [1, 8192]",
        type: "invalid_request_error",
        param: null,
        code: "invalid_request_error",
      },
    },
    {
      server: "Groq",
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      error: {
        message:
          "`max_completion_tokens` must be less than or equal to `32768`, the maximum value for `max_completion_tokens` is less than the `context_window` for this model",
        type: "invalid_request_error",
      },
    },
  ])("is named when $server refuses it", ({ provider, error: details }) => {
    const error = httpFailure(400, provider, JSON.stringify({ error: details }));

    expect(error).toMatchObject({
      errorCode: "provider.output_limit_refused",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: 400,
    });
    expect(describeUiError(error, provider, en)).toEqual({
      title: "Output limit rejected",
      message: "This model does not accept the output limit asked for.",
      nextAction: `Give a lower one with --max-output-tokens, or for every request with “${commandName()} config set maxOutputTokens <number>”.`,
    });
    expect(describeUiError(error, provider, fr)).toEqual({
      title: "Limite de sortie refusée",
      message: "Ce modèle n’accepte pas la limite de sortie demandée.",
      nextAction: `Donnes-en une plus basse avec --max-output-tokens, ou pour toutes les demandes avec « ${commandName()} config set maxOutputTokens <nombre> ».`,
    });
  });

  it("is not what a server means when it does not know the parameter", () => {
    const error = httpFailure(
      400,
      OPENAI_COMPATIBLE_PROVIDER_ID,
      JSON.stringify({
        error: {
          message:
            "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
          type: "invalid_request_error",
          param: "max_tokens",
          code: "unsupported_parameter",
        },
      }),
    );

    expect(error).toMatchObject({ errorCode: "provider.request_failed" });
  });
});

describe("a request refused with a key that may be right (HTTP 403)", () => {
  it.each([
    {
      reason: "a country OpenAI does not serve",
      provider: "openai",
      name: "OpenAI",
      error: {
        code: "unsupported_country_region_territory",
        message: "Country, region, or territory not supported",
        type: "request_forbidden",
      },
    },
    {
      reason: "a text that a gateway flags",
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      name: "OpenAI Compatible",
      error: { code: 403, message: "Your chosen model requires moderation, input was flagged" },
    },
    {
      reason: "what the key may not do at Anthropic",
      provider: "anthropic",
      name: "Anthropic",
      error: {
        type: "permission_error",
        message: "Your API key does not have permission to use the specified resource.",
      },
    },
  ])("is not said to be a refused key: $reason", ({ provider, name, error: details }) => {
    const error = httpFailure(403, provider, JSON.stringify({ error: details }));

    expect(error).toMatchObject({
      errorCode: "provider.access_denied",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: 403,
    });
    expect(describeUiError(error, provider, en)).toEqual({
      title: "Request rejected",
      message: `Request rejected by ${name} (HTTP 403).`,
      nextAction: `Check what the key may do, and the limits of the account at ${name}. A country or a text that is not accepted gets the same answer.`,
    });
    expect(describeUiError(error, provider, fr)).toEqual({
      title: "Requête refusée",
      message: `Requête refusée par ${name} (HTTP 403).`,
      nextAction: `Vérifier les droits de la clé et les limites du compte chez ${name}. Un pays ou un texte non accepté donne la même réponse.`,
    });
  });
});

// OpenAI lets a key be restricted to some requests, and answers the others with
// a 401 most of the time, though it knows the key.
describe("a request the key was not allowed to make", () => {
  const MESSAGE =
    "You have insufficient permissions for this operation. Missing scopes: model.request.";
  const DETAILS = { message: MESSAGE, type: "invalid_request_error", param: null };

  // Some of these answers come without the code, or with the message alone.
  it.each(
    [401, 403].flatMap((status) => [
      { status, refusal: { ...DETAILS, code: "missing_scope" } },
      { status, refusal: { ...DETAILS, code: null } },
      { status, refusal: MESSAGE },
    ]),
  )("is about what the key may do, not about the key: $status, $refusal", (answer) => {
    const { status, refusal } = answer;
    const error = httpFailure(status, "openai", JSON.stringify({ error: refusal }));

    expect(error).toMatchObject({ errorCode: "provider.access_denied", httpStatus: status });
    expect(describeUiError(error, "openai", en)).toMatchObject({
      message: `Request rejected by OpenAI (HTTP ${String(status)}).`,
      nextAction: expect.stringContaining("Check what the key may do") as string,
    });
    expect(describeUiError(error, "openai", fr)).toMatchObject({
      message: `Requête refusée par OpenAI (HTTP ${String(status)}).`,
      nextAction: expect.stringContaining("Vérifier les droits de la clé") as string,
    });
  });

  it("reads no other message sent alone", () => {
    const body = JSON.stringify({ error: "max_tokens is not supported" });

    expect(httpFailure(400, "openai", body)).toMatchObject({
      errorCode: "provider.request_failed",
    });
  });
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
      name: "OpenAI",
      body: OPENAI_QUOTA,
    },
    {
      kind: "OpenAI's empty balance (HTTP 429)",
      status: 429,
      provider: "openai",
      name: "OpenAI",
      body: JSON.stringify({
        error: {
          message: "The credit balance for this request is exhausted.",
          type: "requests",
          code: "credit_balance_exhausted",
        },
      }),
    },
    {
      kind: "a gateway's empty balance, behind a 403",
      status: 403,
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      name: "OpenAI Compatible",
      body: OPENAI_QUOTA,
    },
    {
      kind: "a compatible endpoint's exhausted quota (HTTP 429)",
      status: 429,
      provider: OPENAI_COMPATIBLE_PROVIDER_ID,
      name: "OpenAI Compatible",
      body: OPENAI_QUOTA,
    },
    {
      kind: "Anthropic's low credit balance (HTTP 400)",
      status: 400,
      provider: "anthropic",
      name: "Anthropic",
      body: ANTHROPIC_LOW_BALANCE,
    },
  ])("reads $kind as missing credit, as a 402 reads", ({ status, provider, name, body }) => {
    const error = httpFailure(status, provider, body);

    expect(error).toMatchObject({
      errorCode: "provider.insufficient_credit",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: status,
    });
    expect(describeUiError(error, provider, en)).toEqual({
      title: "Insufficient credit",
      message: `The ${name} account has no credit left.`,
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
        error: { type: "invalid_request_error", message: "messages: Field required" },
      }),
    );

    expect(describeUiError(rateLimited, "openai", en)).toEqual({
      title: "Rate limit reached",
      message: "OpenAI is temporarily limiting requests.",
      nextAction: "Wait a few seconds, then generate again.",
    });
    expect(describeUiError(rejected, "anthropic", en)).toEqual({
      title: "Request rejected",
      message: "Request rejected by Anthropic (HTTP 400).",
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

describe("an account that reached its spending limit", () => {
  // The codes of https://developers.openai.com/api/docs/guides/error-codes,
  // whose type may still speak of an exhausted quota.
  const OPENAI_LIMITS = [
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "api_key_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
  ].flatMap((code) =>
    ["insufficient_quota", "requests"].map((type) => ({
      kind: `OpenAI's ${code}, of type ${type} (HTTP 429)`,
      status: 429,
      provider: "openai",
      name: "OpenAI",
      error: { message: "You have reached your limit.", type, param: null, code },
    })),
  );

  // As https://platform.claude.com/docs/en/api/rate-limits#spend-limits gives them.
  const ANTHROPIC_LIMITS = [
    {
      kind: "the monthly cap of its tier (HTTP 429)",
      status: 429,
      error: {
        type: "rate_limit_error",
        message:
          "You have reached your API usage limits: your organization has crossed its monthly API usage threshold, set based on your organization's API tier. You will regain access on 2026-09-01 at 00:00 UTC.",
        details: { error_code: "enforced_spend_limit_reached" },
      },
    },
    {
      kind: "the limit set for the organization (HTTP 400)",
      status: 400,
      error: {
        type: "invalid_request_error",
        message:
          "You have reached your specified API usage limits. You will regain access on 2026-09-01 at 00:00 UTC.",
      },
    },
    {
      kind: "the limit set for the workspace (HTTP 400)",
      status: 400,
      error: {
        type: "invalid_request_error",
        message:
          "You have reached your specified workspace API usage limits. You will regain access on 2026-09-01 at 00:00 UTC.",
      },
    },
  ].map((limit) => ({ ...limit, provider: "anthropic", name: "Anthropic" }));

  it.each([...OPENAI_LIMITS, ...ANTHROPIC_LIMITS])("says so for $kind", (limit) => {
    const { status, provider, name } = limit;
    const error = httpFailure(status, provider, JSON.stringify({ error: limit.error }));

    expect(error).toMatchObject({
      errorCode: "provider.spend_limit_reached",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: status,
    });
    expect(describeUiError(error, provider, en)).toEqual({
      title: "Spending limit reached",
      message: `The ${name} account has reached its spending limit.`,
      nextAction: "Raise the limit in your account, or wait until it starts again.",
    });
    expect(describeUiError(error, provider, fr)).toEqual({
      title: "Plafond de dépenses atteint",
      message: `Le compte ${name} a atteint son plafond de dépenses.`,
      nextAction: "Relever ce plafond dans le compte, ou attendre qu’il reparte à zéro.",
    });
  });

  it("leaves Anthropic's other 429 a rate limit", () => {
    const error = httpFailure(
      429,
      "anthropic",
      JSON.stringify({
        type: "error",
        error: {
          type: "rate_limit_error",
          message: "This request would exceed your ramp limit.",
          details: { error_code: "ramp_limit_exceeded" },
        },
      }),
    );

    expect(error).toMatchObject({ errorCode: "provider.rate_limited" });
  });
});
