import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
  ModelInfo,
} from "@/core/types.js";
import { assertNotFailed, consumeChatCompletionStream, readCacheTokens } from "./openai-stream.js";
import { isEndpointAddress } from "./endpoint-rules.js";
import { isLocalEndpoint } from "./local-endpoint.js";
import { emptyAnswerError, raiseProviderError } from "./errors.js";
import { answerText, parseModelList, parseProviderJson, providerFetch, readBody } from "./http.js";

interface OpenAICompatibleChoice {
  message?: { role: string; content: unknown };
  finish_reason?: string;
}

interface OpenAICompatibleResponse {
  choices?: OpenAICompatibleChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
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

  constructor(
    name: string,
    private readonly options: OpenAICompatibleOptions,
  ) {
    this.id = options.id ?? "openai-compatible";
    this.name = name;
    this.errorName = options.id ?? name;
    this.baseUrl = withoutTrailingSlashes(options.baseUrl);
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

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    const response = await providerFetch(this.name, `${this.baseUrl}/chat/completions`, {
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
        // Self-hosted gateways vary in their support for stream_options, so
        // usage is left to whatever the endpoint volunteers.
        ...(request.stream ? { stream: true } : {}),
        ...this.options.extraBody,
      }),
    });

    if (!response.ok) {
      raiseProviderError(this.errorName, response, await readBody(this.name, response), {
        model: request.model,
        isCustomAddress: this.options.id === undefined,
      });
    }

    if (request.stream && response.body) {
      return await consumeChatCompletionStream(
        response.body,
        this.name,
        request.model,
        request.onDelta,
      );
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
        ...readCacheTokens(data.usage),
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

/** "http://host/v1/" and "http://host/v1" name the same API root. */
function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") {
    end -= 1;
  }
  return url.slice(0, end);
}
