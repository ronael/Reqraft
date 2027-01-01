import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
  ModelInfo,
} from "@/core/types.js";
import { assertNotFailed, consumeChatCompletionStream, readCacheTokens } from "./openai-stream.js";
import { emptyAnswerError, raiseProviderError } from "./errors.js";
import { answerText, parseModelList, parseProviderJson, providerFetch, readBody } from "./http.js";
import { resolveModelCapabilities } from "@/models/capabilities.js";

interface OpenAIMessage {
  role: "system" | "user" | "assistant";
  content: unknown;
}

interface OpenAIChoice {
  message?: OpenAIMessage;
  finish_reason?: string;
}

interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  completion_tokens_details?: {
    reasoning_tokens?: number;
  };
}

interface OpenAIResponse {
  choices?: OpenAIChoice[];
  usage?: OpenAIUsage;
  model?: string;
}

export class OpenAIProvider implements ProviderAdapter {
  readonly id = "openai";
  readonly name = "OpenAI";

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.openai.com/v1",
    private readonly missingConfiguration = ["apiKey"],
  ) {}

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    const capabilities = resolveModelCapabilities(this.id, request.model);
    const body: Record<string, unknown> = {
      model: request.model,
      messages: [
        { role: "system", content: request.systemPrompt },
        { role: "user", content: request.userPrompt },
      ],
      max_completion_tokens: request.maxOutputTokens,
      response_format: { type: "json_object" },
    };

    if (request.stream) {
      body.stream = true;
      // Without this the stream carries no usage at all, and the stats panel
      // would go blank whenever streaming is on.
      body.stream_options = { include_usage: true };
    }

    if (capabilities.supportsTemperature) {
      body.temperature = request.temperature;
    }

    if (
      request.reasoningEffort &&
      capabilities.reasoningEfforts.includes(request.reasoningEffort)
    ) {
      body.reasoning_effort = request.reasoningEffort;
    }

    const response = await providerFetch(this.name, `${this.baseUrl}/chat/completions`, {
      method: "POST",
      signal: request.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await readBody(this.name, response);
      raiseProviderError(this.id, response, text, { model: request.model });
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
    const data = parseProviderJson(this.name, text) as OpenAIResponse;
    assertNotFailed(this.name, data);
    const choice = data.choices?.[0];
    if (!choice) {
      throw emptyAnswerError(this.name, "OpenAI returned no choices");
    }

    return {
      text: answerText(choice.message?.content),
      usage: {
        inputTokens: data.usage?.prompt_tokens,
        ...readCacheTokens(data.usage),
        outputTokens: data.usage?.completion_tokens,
        reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens,
        visibleOutputTokens: calculateVisibleOutputTokens(
          data.usage?.completion_tokens,
          data.usage?.completion_tokens_details?.reasoning_tokens,
        ),
      },
      model: data.model,
      finishReason: choice.finish_reason,
    };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const response = await providerFetch(this.name, `${this.baseUrl}/models`, {
      signal,
      headers: { Authorization: `Bearer ${this.apiKey}` },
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
    if (!this.apiKey) {
      return Promise.resolve({
        ok: false,
        code: "missing_configuration",
        missingConfiguration: this.missingConfiguration,
      });
    }
    return Promise.resolve({ ok: true });
  }
}

function calculateVisibleOutputTokens(
  outputTokens: number | undefined,
  reasoningTokens: number | undefined,
): number | undefined {
  if (outputTokens === undefined || reasoningTokens === undefined) {
    return undefined;
  }
  return Math.max(outputTokens - reasoningTokens, 0);
}
