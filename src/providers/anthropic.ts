import { REPROMPT_POLICY } from "@/core/reprompt-policy.js";
import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
  ModelInfo,
} from "@/core/types.js";
import { resolveAnthropicCapabilities } from "@/models/capabilities.js";
import { parseDataLine, streamLines } from "./sse.js";
import {
  emptyAnswerError,
  raiseAnswerError,
  raiseProviderError,
  requestFailedError,
} from "./errors.js";
import {
  answerText,
  parseModelList,
  parseProviderJson,
  providerFetch,
  readBody,
  tokenCount,
} from "./http.js";

const PROVIDER_NAME = "Anthropic";

interface AnthropicResponse {
  content?: unknown;
  error?: unknown;
  usage?: { input_tokens?: unknown; output_tokens?: unknown } | null;
  model?: string;
  stop_reason?: string;
}

export class AnthropicProvider implements ProviderAdapter {
  readonly id = "anthropic";
  readonly name = PROVIDER_NAME;

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.anthropic.com/v1",
    private readonly missingConfiguration = ["apiKey"],
  ) {}

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    const response = await providerFetch(this.name, `${this.baseUrl}/messages`, {
      method: "POST",
      signal: request.signal,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(messagesBody(request)),
    });

    if (!response.ok) {
      const body = await readBody(this.name, response);
      raiseProviderError(this.id, response, body, { model: request.model });
    }

    if (request.stream && response.body) {
      return await consumeStream(response.body, request);
    }
    if (request.stream) {
      return parseStreamingResponse(await readBody(this.name, response), request.model);
    }

    const text = await readBody(this.name, response);

    const data = parseProviderJson(this.name, text) as AnthropicResponse;
    if (data.error) {
      raiseAnswerError(this.name, data.error);
    }
    const outputTokens = tokenCount(data.usage?.output_tokens);
    const usage = {
      inputTokens: tokenCount(data.usage?.input_tokens),
      outputTokens,
      visibleOutputTokens: outputTokens,
    };
    const answer = answerText(data.content);
    if (!answer) {
      throw emptyAnswerError(this.name, "Anthropic returned no text", usage);
    }

    return {
      text: answer,
      usage,
      model: data.model,
      finishReason: data.stop_reason,
    };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    // The most a page holds: twenty by default, which leaves the older models out.
    const response = await providerFetch(this.name, `${this.baseUrl}/models?limit=1000`, {
      signal,
      headers: { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
    });
    const text = await readBody(this.name, response);
    if (!response.ok) {
      raiseProviderError(this.id, response, text);
    }
    return parseModelList(this.name, text).map((m) => ({
      id: m.id,
      name: m.display_name ?? m.id,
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

/**
 * The Messages request for the model asked for.
 *
 * The newer models refuse a temperature, and those that think by default
 * would spend a rewrite's few hundred tokens doing it: they are told not to,
 * or, when they cannot stop, to think as little as they can, with the
 * reasoning reserve added to `max_tokens` for it. The engine's runs and
 * `rp init`'s connection check both come through here.
 */
function messagesBody(request: ProviderRequest): Record<string, unknown> {
  const capabilities = resolveAnthropicCapabilities(request.model);
  const reserve = capabilities.thinksAnyway ? REPROMPT_POLICY.generation.reasoningReserveTokens : 0;

  return {
    model: request.model,
    max_tokens: request.maxOutputTokens + reserve,
    ...(capabilities.supportsTemperature ? { temperature: request.temperature } : {}),
    ...(capabilities.thinking ? { thinking: capabilities.thinking } : {}),
    ...(capabilities.effort ? { output_config: { effort: capabilities.effort } } : {}),
    system: request.systemPrompt,
    messages: [{ role: "user", content: request.userPrompt }],
    stream: request.stream,
  };
}

/**
 * Reads the event stream as it arrives, publishing each fragment.
 *
 * The accumulator is shared with the buffered parser so both paths agree on
 * how an Anthropic stream maps to a ProviderResponse.
 */
async function consumeStream(
  body: ReadableStream<Uint8Array>,
  request: ProviderRequest,
): Promise<ProviderResponse> {
  const accumulator = createStreamAccumulator();

  for await (const line of streamLines(body, PROVIDER_NAME)) {
    const fragment = accumulator.consume(line);
    if (fragment !== undefined && fragment !== "") {
      request.onDelta?.(fragment);
    }
  }

  return accumulator.finish(request.model);
}

interface StreamAccumulator {
  /** Returns the visible text carried by this line, if any. */
  consume(line: string): string | undefined;
  finish(requestedModel: string): ProviderResponse;
}

export function createStreamAccumulator(): StreamAccumulator {
  let text = "";
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let model: string | undefined;
  let finishReason: string | undefined;
  let closed = false;

  return {
    consume(line) {
      const payload = parseDataLine(line);
      if (payload === undefined || payload === "") {
        return undefined;
      }

      const event = parseProviderJson(PROVIDER_NAME, payload) as AnthropicStreamEvent;
      if (event.type === "error") {
        raiseAnswerError(PROVIDER_NAME, event.error);
      }
      if (event.type === "message_stop") {
        closed = true;
      }
      if (event.type === "message_start") {
        inputTokens = tokenCount(event.message?.usage?.input_tokens);
        model = event.message?.model;
      }
      if (event.type === "message_delta") {
        outputTokens = tokenCount(event.usage?.output_tokens);
        finishReason = event.delta?.stop_reason;
      }
      if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
        const fragment = event.delta.text ?? "";
        text += fragment;
        return fragment;
      }
      return undefined;
    },
    finish(requestedModel) {
      const interrupted = !closed && !finishReason;
      if (!text && interrupted) {
        // A page that is not the provider's names no model: nothing was lost.
        throw requestFailedError(PROVIDER_NAME, undefined, model !== undefined);
      }
      const usage = { inputTokens, outputTokens, visibleOutputTokens: outputTokens };
      if (!text) {
        throw emptyAnswerError(
          PROVIDER_NAME,
          "Anthropic streaming response contained no text",
          usage,
        );
      }
      return {
        text,
        usage,
        model: model ?? requestedModel,
        finishReason,
        ...(interrupted ? { interrupted } : {}),
      };
    },
  };
}

function parseStreamingResponse(stream: string, requestedModel: string): ProviderResponse {
  const accumulator = createStreamAccumulator();
  for (const line of stream.split(/\r?\n/)) {
    accumulator.consume(line);
  }
  return accumulator.finish(requestedModel);
}

interface AnthropicStreamEvent {
  type: string;
  message?: { model?: string; usage?: { input_tokens?: unknown } | null };
  delta?: { type?: string; text?: string; stop_reason?: string };
  usage?: { output_tokens?: unknown } | null;
  error?: unknown;
}
