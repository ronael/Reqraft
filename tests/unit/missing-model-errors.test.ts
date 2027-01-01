import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderRequest } from "@/core/types.js";
import { commandName } from "@/i18n/command-name.js";
import { createTranslator } from "@/i18n/translate.js";
import { AnthropicProvider } from "@/providers/anthropic.js";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@/providers/catalog.js";
import { DeepSeekProvider } from "@/providers/deepseek.js";
import { raiseProviderError, type RefusedRequest } from "@/providers/errors.js";
import { MistralProvider } from "@/providers/mistral.js";
import { OpenAICompatibleProvider } from "@/providers/openai-compatible.js";
import { OpenAIProvider } from "@/providers/openai.js";
import { describeUiError } from "@/shared/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/**
 * A request sent to a model, or to an address, that is not there.
 *
 * Both read as a rejected request (HTTP 404), which told nobody what to change:
 * the application seemed broken.
 */

const en = createTranslator("en");
const fr = createTranslator("fr");

function refusal(
  status: number,
  provider: string,
  body: unknown,
  request: RefusedRequest = { model: "gpt" },
): unknown {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  try {
    raiseProviderError(provider, new Response(text, { status }), text, request);
  } catch (error) {
    return error;
  }
}

describe("a model the provider does not have", () => {
  // The bodies the providers document or are known to send for `gpt`.
  const NOT_FOUND = [
    {
      server: "OpenAI",
      status: 404,
      body: {
        error: {
          message: "The model `gpt` does not exist or you do not have access to it.",
          type: "invalid_request_error",
          param: null,
          code: "model_not_found",
        },
      },
    },
    {
      server: "OpenAI, for a project that may not use it",
      status: 403,
      body: {
        error: {
          message: "Project `proj_x` does not have access to model `gpt`",
          type: "invalid_request_error",
          param: null,
          code: "model_not_found",
        },
      },
    },
    {
      server: "OpenAI, for a model that does not chat",
      status: 404,
      body: {
        error: {
          message:
            "This is not a chat model and thus not supported in the v1/chat/completions endpoint.",
          type: "invalid_request_error",
          param: "model",
          code: null,
        },
      },
    },
    {
      server: "Anthropic",
      status: 404,
      body: { type: "error", error: { type: "not_found_error", message: "model: gpt" } },
    },
    {
      server: "Mistral, without an error object",
      status: 400,
      body: {
        object: "error",
        message: "Invalid model: gpt",
        type: "invalid_model",
        param: null,
        code: "1500",
      },
    },
    {
      server: "DeepSeek",
      status: 400,
      body: {
        error: {
          message: "Model Not Exist",
          type: "invalid_request_error",
          param: null,
          code: "invalid_request_error",
        },
      },
    },
    {
      server: "Ollama",
      status: 404,
      body: {
        error: {
          message: "model 'gpt' not found",
          type: "not_found_error",
          param: null,
          code: null,
        },
      },
    },
    {
      server: "vLLM, without an error object",
      status: 404,
      body: {
        object: "error",
        message: "The model `gpt` does not exist.",
        type: "NotFoundError",
        param: null,
        code: 404,
      },
    },
    {
      server: "a gateway",
      status: 400,
      body: { error: { message: "gpt is not a valid model ID", code: 400 } },
    },
  ];

  it.each(NOT_FOUND)("is named, with what to do, when $server refuses it", ({ status, body }) => {
    const error = refusal(status, "openai", body);

    expect(error).toMatchObject({
      errorCode: "provider.model_unknown",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: status,
      params: { provider: "openai", model: "gpt" },
    });
    expect(describeUiError(error, "openai", en)).toEqual({
      title: "Model not found",
      message: "OpenAI has no model “gpt”, or this account cannot write text with it.",
      nextAction: `Choose another one with --model, or for every request with “${commandName()} config set defaultModel <model>”. “${commandName()} models” lists some.`,
    });
    expect(describeUiError(error, "openai", fr)).toEqual({
      title: "Modèle introuvable",
      message:
        "Le modèle « gpt » n’existe pas chez OpenAI, ou ce compte ne peut pas s’en servir pour écrire.",
      nextAction: `Choisis-en un autre avec --model, ou pour toutes les demandes avec « ${commandName()} config set defaultModel <modèle> ». « ${commandName()} models » en propose.`,
    });
  });

  // Whatever the body says: Requigami wrote the address, only the model can be wrong.
  it("is what any page not found means at a provider Requigami knows", () => {
    expect(refusal(404, "mistral", "404 page not found")).toMatchObject({
      errorCode: "provider.model_unknown",
    });
  });

  // `rp models` lists the models of the providers, not those of an endpoint.
  it.each([
    { server: "Ollama", body: { error: { message: "model 'gpt' not found", type: "api_error" } } },
    { server: "Gemini", body: [{ error: { code: 404, message: "models/gpt is not found" } }] },
    { server: "Together", body: { error: { message: "Unable to access model gpt." } } },
    // Neither of these says « model », and the address is right.
    {
      server: "Azure",
      body: {
        error: {
          code: "DeploymentNotFound",
          message: "The API deployment for this resource does not exist.",
        },
      },
    },
    {
      server: "OpenRouter",
      body: { error: { message: "No endpoints found matching your data policy.", code: 404 } },
    },
  ])("is told apart from a wrong address by what $server answers", ({ server, body }) => {
    const request = { model: "gpt", isCustomAddress: true };
    const error = refusal(404, server, body, request);

    expect(describeUiError(error, OPENAI_COMPATIBLE_PROVIDER_ID, en)).toEqual({
      title: "Model not found",
      message: `${server} has no model “gpt”, or this account cannot write text with it.`,
      nextAction: `Choose another one with --model, or for every request with “${commandName()} config set defaultModel <model>”.`,
    });
  });

  it.each([
    { what: "a refused key", status: 401, body: { error: { code: "invalid_api_key" } } },
    {
      what: "a refused key, whatever its body says,",
      status: 401,
      body: { error: { code: "model_not_found", message: "The model `gpt-5.1` does not exist" } },
    },
    {
      what: "a key without the right to ask",
      status: 403,
      body: { error: { type: "permission_error", message: "This key cannot call the model API." } },
    },
    {
      what: "a parameter the model refuses",
      status: 400,
      body: {
        error: {
          message: "Unsupported value: 'temperature' does not support 0.2 with this model.",
          type: "invalid_request_error",
          param: "temperature",
          code: "unsupported_value",
        },
      },
    },
  ])("is not what $what means", ({ status, body }) => {
    const error = refusal(status, "openai", body, { model: "gpt-5.1" });

    expect(error).not.toMatchObject({ errorCode: "provider.model_unknown" });
    expect(describeUiError(error, "openai", en).title).not.toBe("Model not found");
  });

  it("says nothing of a list that a server does not give", () => {
    const listing = refusal(404, "Ollama", "404 page not found", { isCustomAddress: true });

    expect(listing).toMatchObject({ errorCode: "provider.request_failed" });
  });
});

describe("a compatible endpoint that finds nothing at its address", () => {
  // `http://localhost:11434` without its `/v1`, for instance. Some servers
  // answer the same for a model they do not have, hence the last advice.
  it.each([
    [404, "404 page not found"],
    [404, '{"detail":"Not Found"}'],
    [404, '{"error":{"code":"404","message":"Resource not found"}}'],
    [404, "<!DOCTYPE html><title>Not Found</title><a href='/models'>Models</a>"],
    [405, "<html>Method Not Allowed</html>"],
  ])("is told to check it, then the model (HTTP %i, %s)", (status, body) => {
    const request = { model: "llama3", isCustomAddress: true };
    const error = refusal(status, "Ollama", body, request);

    expect(error).toMatchObject({
      errorCode: "provider.endpoint_not_found",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: status,
    });
    expect(describeUiError(error, OPENAI_COMPATIBLE_PROVIDER_ID, en)).toEqual({
      title: "Address not found",
      message: `Ollama finds nothing at the address set for it (HTTP ${String(status)}).`,
      nextAction: `Check the address with “${commandName()} init”, or in the RP_OPENAI_COMPATIBLE_BASE_URL environment variable: it often ends with /v1. If it is right, try another model with --model.`,
    });
    expect(describeUiError(error, OPENAI_COMPATIBLE_PROVIDER_ID, fr)).toEqual({
      title: "Adresse introuvable",
      message: `Ollama ne trouve rien à l’adresse configurée (HTTP ${String(status)}).`,
      nextAction: `Vérifie l’adresse avec « ${commandName()} init », ou dans la variable d’environnement RP_OPENAI_COMPATIBLE_BASE_URL : elle finit souvent par /v1. Si elle est juste, essaie un autre modèle avec --model.`,
    });
  });
});

// The rules above only help if each adapter says what it asked for, and where.
describe("what an adapter reports when its request meets a page not found", () => {
  const REQUEST: ProviderRequest = {
    model: "gpt",
    systemPrompt: "sys",
    userPrompt: "user",
    temperature: 0.2,
    maxOutputTokens: 100,
    stream: false,
  };
  const localServer = new OpenAICompatibleProvider("Ollama", {
    baseUrl: "http://localhost:11434",
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function answersNotFound(body: string): void {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body, { status: 404 })));
  }

  it.each([
    ["OpenAI", new OpenAIProvider("test-key")],
    ["Anthropic", new AnthropicProvider("test-key")],
    ["Mistral", new MistralProvider("test-key")],
    ["DeepSeek", new DeepSeekProvider("test-key")],
  ])("is the model, at %s", async (_name, adapter) => {
    answersNotFound("404 page not found");

    for (const stream of [false, true]) {
      await expect(adapter.generate({ ...REQUEST, stream })).rejects.toMatchObject({
        errorCode: "provider.model_unknown",
        params: { model: "gpt" },
      });
    }
  });

  it.each([
    ["404 page not found", "provider.endpoint_not_found"],
    ['{"error":{"message":"model \'gpt\' not found"}}', "provider.model_unknown"],
  ])("depends on the answer, at an address the person typed (%s)", async (body, errorCode) => {
    answersNotFound(body);

    await expect(localServer.generate(REQUEST)).rejects.toMatchObject({ errorCode });
  });
});
