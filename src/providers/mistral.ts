import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
  ModelInfo,
} from "@/core/types.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import { ProviderError } from "./errors.js";

export class MistralProvider implements ProviderAdapter {
  readonly id = "mistral";
  readonly name = "Mistral";
  private readonly adapter: OpenAICompatibleProvider;

  constructor(
    private readonly apiKey: string,
    baseUrl = "https://api.mistral.ai/v1",
    private readonly missingConfiguration = ["apiKey"],
  ) {
    this.adapter = new OpenAICompatibleProvider(this.name, {
      id: this.id,
      baseUrl,
      apiKey,
      responseFormat: { type: "json_object" },
    });
  }

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    const live = { begun: false };
    const onDelta = (chunk: string): void => {
      live.begun = true;
      request.onDelta?.(chunk);
    };

    try {
      return await this.adapter.generate({ ...request, onDelta });
    } catch (error) {
      // The overload can come in the middle of a stream. What it has already
      // shown cannot be taken back: a second answer would follow the first.
      if (isTransientMistralError(error) && !live.begun) {
        return this.adapter.generate(request);
      }
      throw error;
    }
  }

  listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    return this.adapter.listModels(signal);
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

function isTransientMistralError(error: unknown): error is ProviderError {
  return error instanceof ProviderError && error.httpStatus === 503;
}
