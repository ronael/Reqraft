import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
  ModelInfo,
} from "@/core/types.js";
import { assertNotFailed, consumeChatCompletionStream } from "./openai-stream.js";
import { isEndpointAddress } from "./endpoint-rules.js";
import { emptyAnswerError, raiseProviderError } from "./errors.js";
import { answerText, parseModelList, parseProviderJson, providerFetch, readBody } from "./http.js";
import { isLocalEndpoint, localServerKind, trimTrailingSlashes } from "./local-endpoint.js";

interface OpenAICompatibleChoice {
  message?: { role: string; content: unknown };
  finish_reason?: string;
}

interface OpenAICompatibleResponse {
  choices?: OpenAICompatibleChoice[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  model?: string;
}

export interface OpenAICompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  customHeaders?: Record<string, string>;
  responseFormat?: { type: "json_object" };
  extraBody?: Record<string, unknown>;
  /**
   * The provider this adapter serves, which its errors name. A custom endpoint
   * has none: they give the name the person chose.
   */
  id?: string;
}

export class OpenAICompatibleProvider implements ProviderAdapter {
  readonly id: string;
  readonly name: string;
  readonly local: boolean;
  private readonly errorName: string;
  /** The base URL as configured, without trailing slashes: paths are joined to it. */
  private readonly baseUrl: string;
  /** Set once the server refused `localExtras`: later calls go without them. */
  private localExtrasRefused = false;

  constructor(
    name: string,
    private readonly options: OpenAICompatibleOptions,
  ) {
    this.id = options.id ?? "openai-compatible";
    this.name = name;
    this.errorName = options.id ?? name;
    this.baseUrl = trimTrailingSlashes(options.baseUrl);
    this.local = isLocalEndpoint(this.baseUrl);
  }

  /**
   * The headers every request to the endpoint carries: the custom ones, then
   * the configured key, which wins over a stale Authorization header.
   */
  private authHeaders(): Record<string, string> {
    const { apiKey, customHeaders = {} } = this.options;
    if (!apiKey) return { ...customHeaders };
    // In any case: `authorization` beside `Authorization` would send both keys.
    const others = Object.entries(customHeaders).filter(
      ([name]) => name.toLowerCase() !== "authorization",
    );
    return { ...Object.fromEntries(others), Authorization: `Bearer ${apiKey}` };
  }

  /**
   * What a server on the user's own hardware is asked on top of the standard
   * request.
   *
   * - `response_format` with the envelope's JSON Schema, so a small model's
   *   answer is constrained to valid JSON. `json_schema` rather than
   *   `json_object`: LM Studio accepts only the former, while Ollama,
   *   llama.cpp and vLLM accept both.
   * - `reasoning_effort: "none"`: a thinking model otherwise reasons before
   *   every rewrite — tens of seconds on a laptop, and output tokens taken
   *   from the answer, for a sentence to correct.
   * - `stream_options.include_usage` on a stream: Ollama and LM Studio only
   *   count tokens when asked, and the stats are blank without it.
   *
   * Neither belongs to every server's dialect. A server that refuses them with
   * a 400 is asked again without them, and not asked again by this adapter.
   * A hosted gateway gets neither: what it supports depends on the model it
   * routes to.
   */
  private localExtras(request: ProviderRequest): Record<string, unknown> {
    if (!this.local || this.localExtrasRefused || this.options.responseFormat) {
      return {};
    }
    return {
      ...(request.responseSchema
        ? {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "reqraft_rewrite",
                strict: true,
                schema: request.responseSchema,
              },
            },
          }
        : {}),
      reasoning_effort: "none",
      ...(request.stream ? { stream_options: { include_usage: true } } : {}),
    };
  }

  private post(request: ProviderRequest, extras: Record<string, unknown>): Promise<Response> {
    return providerFetch(this.name, `${this.baseUrl}/chat/completions`, {
      method: "POST",
      signal: request.signal,
      headers: { "Content-Type": "application/json", ...this.authHeaders() },
      body: JSON.stringify({
        model: request.model,
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userPrompt },
        ],
        temperature: request.temperature,
        max_tokens: request.maxOutputTokens,
        ...(this.options.responseFormat ? { response_format: this.options.responseFormat } : {}),
        ...extras,
        // Self-hosted gateways vary in their support for stream_options, so
        // usage is left to whatever the endpoint volunteers.
        ...(request.stream ? { stream: true } : {}),
        ...this.options.extraBody,
      }),
    });
  }

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    const extras = this.localExtras(request);
    let response = await this.post(request, extras);
    if (response.status === 400 && Object.keys(extras).length > 0) {
      await response.body?.cancel();
      this.localExtrasRefused = true;
      response = await this.post(request, {});
    }

    if (!response.ok) {
      raiseProviderError(this.errorName, response, await readBody(this.name, response), {
        model: request.model,
        isCustomAddress: this.options.id === undefined,
        localServer: localServerKind(this.baseUrl),
      });
    }

    if (request.stream && response.body) {
      return await consumeChatCompletionStream(response.body, this.name, request.model, request);
    }

    const text = await readBody(this.name, response);
    const data = parseProviderJson(this.name, text) as OpenAICompatibleResponse;
    assertNotFailed(this.name, data);
    const choice = data.choices?.[0];
    if (!choice) {
      throw emptyAnswerError(this.name, "OpenAI-compatible endpoint returned no choices");
    }

    return {
      text: answerText(choice.message?.content),
      usage: {
        inputTokens: data.usage?.prompt_tokens,
        outputTokens: data.usage?.completion_tokens,
      },
      model: data.model,
      finishReason: choice.finish_reason,
    };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const response = await providerFetch(this.name, `${this.baseUrl}/models`, {
      signal,
      headers: this.authHeaders(),
    });
    const text = await readBody(this.name, response);
    if (!response.ok) {
      raiseProviderError(this.errorName, response, text);
    }
    return parseModelList(this.name, text).map((m) => ({
      id: m.id,
      name: m.id,
      provider: this.id,
    }));
  }

  validateConfiguration(): Promise<ProviderHealth> {
    if (!this.baseUrl) {
      return Promise.resolve({
        ok: false,
        code: "missing_configuration",
        missingConfiguration: ["baseUrl"],
      });
    }
    if (!isEndpointAddress(this.baseUrl)) {
      return Promise.resolve({ ok: false, code: "invalid_configuration" });
    }
    return Promise.resolve({ ok: true });
  }
}
