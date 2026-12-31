import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
  ModelInfo,
} from "@/core/types.js";
import { assertNotFailed, consumeChatCompletionStream } from "./openai-stream.js";
import { emptyAnswerError, raiseProviderError } from "./errors.js";
import { parseModelList, parseProviderJson, providerFetch, readBody } from "./http.js";

interface OpenAICompatibleChoice {
  message?: { role: string; content: string | null };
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
  /** The provider this adapter serves, which its errors name. A custom endpoint has none. */
  id?: string;
}

export class OpenAICompatibleProvider implements ProviderAdapter {
  readonly id: string;
  readonly name: string;
  /** The base URL as configured, without trailing slashes: paths are joined to it. */
  private readonly baseUrl: string;

  constructor(
    name: string,
    private readonly options: OpenAICompatibleOptions,
  ) {
    this.id = options.id ?? "openai-compatible";
    this.name = name;
    this.baseUrl = withoutTrailingSlashes(options.baseUrl);
  }

  /**
   * The headers every request to the endpoint carries: the custom ones, then
   * the configured key, which wins over a stale Authorization header.
   */
  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { ...this.options.customHeaders };
    if (this.options.apiKey) {
      headers.Authorization = `Bearer ${this.options.apiKey}`;
    }
    return headers;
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
      raiseProviderError(this.id, response, await readBody(this.name, response));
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
      text: choice.message?.content ?? "",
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
      raiseProviderError(this.id, response, text);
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
