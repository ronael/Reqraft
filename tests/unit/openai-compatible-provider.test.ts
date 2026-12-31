import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderRequest } from "@/core/types.js";
import { commandName } from "@/i18n/command-name.js";
import {
  OpenAICompatibleProvider,
  type OpenAICompatibleOptions,
} from "@/providers/openai-compatible.js";
import { formatUiError } from "@/shared/errors.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

const LOCAL_BASE_URL = "http://localhost:11434/v1";
const ANSWER = {
  choices: [{ message: { role: "assistant", content: "Fix the login bug." } }],
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A local OpenAI-compatible server, such as Ollama, with no key by default. */
function localServer(options: Partial<OpenAICompatibleOptions> = {}): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider("Ollama", { baseUrl: LOCAL_BASE_URL, ...options });
}

function rewriteRequest(overrides: Partial<ProviderRequest> = {}): ProviderRequest {
  return {
    model: "llama3.2",
    systemPrompt: "Rewrite the user's request as a clear prompt.",
    userPrompt: "fix login bug pls",
    temperature: 0.2,
    maxOutputTokens: 800,
    stream: false,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A server-sent event body delivered in the network chunks given. */
function eventStream(chunks: readonly string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

interface SentRequest {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | null | undefined;
}

/** What the adapter put on the wire, with header names normalised as HTTP does. */
function sentRequest(): SentRequest {
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  if (typeof url !== "string") throw new Error("no request was sent");
  return {
    url,
    method: init?.method,
    headers: Object.fromEntries(new Headers(init?.headers)),
    body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    signal: init?.signal,
  };
}

describe("OpenAI-compatible completions", () => {
  it("posts the conversation to the base URL and returns the answer", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        model: "llama3.2:latest",
        choices: [
          { message: { role: "assistant", content: "Fix the login bug." }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 42, completion_tokens: 6 },
      }),
    );

    const result = await localServer().generate(rewriteRequest());

    expect(result).toEqual({
      text: "Fix the login bug.",
      usage: { inputTokens: 42, outputTokens: 6 },
      model: "llama3.2:latest",
      finishReason: "stop",
    });
    const sent = sentRequest();
    expect(sent.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(sent.method).toBe("POST");
    expect(sent.body).toEqual({
      model: "llama3.2",
      messages: [
        { role: "system", content: "Rewrite the user's request as a clear prompt." },
        { role: "user", content: "fix login bug pls" },
      ],
      temperature: 0.2,
      max_tokens: 800,
      // A local server is asked not to reason before a rewrite.
      reasoning_effort: "none",
    });
  });

  it("calls a local server without any Authorization header", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await localServer().generate(rewriteRequest());

    expect(sentRequest().headers).toEqual({ "content-type": "application/json" });
  });

  it("authenticates with the API key as a bearer token", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await localServer({ apiKey: "gateway-test-key" }).generate(rewriteRequest());

    expect(sentRequest().headers).toEqual({
      "content-type": "application/json",
      authorization: "Bearer gateway-test-key",
    });
  });

  it("sends the gateway's custom headers with the completion", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await localServer({
      customHeaders: { "api-key": "azure-test-key", "X-Title": "Reqraft" },
    }).generate(rewriteRequest());

    expect(sentRequest().headers).toEqual({
      "content-type": "application/json",
      "api-key": "azure-test-key",
      "x-title": "Reqraft",
    });
  });

  it.each(["Authorization", "authorization"])(
    "lets the configured API key win over a custom %s header",
    async (name) => {
      fetchMock.mockResolvedValue(jsonResponse(ANSWER));

      await localServer({
        apiKey: "current-test-key",
        customHeaders: { [name]: "Bearer stale-test-key" },
      }).generate(rewriteRequest());

      expect(sentRequest().headers.authorization).toBe("Bearer current-test-key");
    },
  );

  it("asks for JSON output and adds the provider's extra body fields", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await localServer({
      responseFormat: { type: "json_object" },
      extraBody: { thinking: { type: "disabled" } },
    }).generate(rewriteRequest());

    expect(sentRequest().body).toMatchObject({
      response_format: { type: "json_object" },
      thinking: { type: "disabled" },
    });
  });

  it("leaves usage, model and finish reason unreported when the server omits them", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await expect(localServer().generate(rewriteRequest())).resolves.toEqual({
      text: "Fix the login bug.",
      usage: {},
    });
  });

  it("reads the text of an answer made of parts, without what the model thought", async () => {
    const content = [
      { type: "thinking", thinking: [{ type: "text", text: "They want a login fix." }] },
      { type: "text", text: "Fix the " },
      { type: "reference", reference_ids: [1] },
      { type: "text", text: "login bug." },
    ];
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content } }] }));

    await expect(localServer().generate(rewriteRequest())).resolves.toMatchObject({
      text: "Fix the login bug.",
    });
  });

  it("rejects an answer without any choice as an empty result", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [] }));

    await expect(localServer().generate(rewriteRequest())).rejects.toMatchObject({
      message: "OpenAI-compatible endpoint returned no choices",
      errorCode: "result.empty",
      exitCode: EXIT_CODES.PARSING_ERROR,
    });
  });

  it("passes the caller's abort signal to the request", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));
    const controller = new AbortController();

    await localServer().generate(rewriteRequest({ signal: controller.signal }));

    expect(sentRequest().signal).toBe(controller.signal);
  });

  it("keeps a cancelled request a cancellation", async () => {
    const abort = new DOMException("This operation was aborted", "AbortError");
    fetchMock.mockRejectedValue(abort);

    await expect(localServer().generate(rewriteRequest())).rejects.toBe(abort);
  });

  it("names the server it could not reach", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await expect(localServer().generate(rewriteRequest())).rejects.toMatchObject({
      name: "ProviderError",
      errorCode: "provider.request_failed",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      params: { provider: "Ollama" },
    });
  });

  it("reaches /chat/completions when the base URL ends with a slash", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await localServer({ baseUrl: `${LOCAL_BASE_URL}/` }).generate(rewriteRequest());

    expect(sentRequest().url).toBe("http://localhost:11434/v1/chat/completions");
  });
});

describe("OpenAI-compatible HTTP errors", () => {
  it.each([
    {
      status: 401,
      errorCode: "provider.authentication_failed",
      exitCode: EXIT_CODES.AUTHENTICATION,
    },
    {
      status: 403,
      errorCode: "provider.access_denied",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
    },
    {
      status: 402,
      errorCode: "provider.insufficient_credit",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
    },
    { status: 429, errorCode: "provider.rate_limited", exitCode: EXIT_CODES.PROVIDER_NETWORK },
    { status: 503, errorCode: "provider.unavailable", exitCode: EXIT_CODES.PROVIDER_NETWORK },
    {
      status: 404,
      errorCode: "provider.endpoint_not_found",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
    },
    { status: 422, errorCode: "provider.request_failed", exitCode: EXIT_CODES.PROVIDER_NETWORK },
  ])("turns HTTP $status into $errorCode", async ({ status, errorCode, exitCode }) => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: "denied" } }, status));

    await expect(localServer().generate(rewriteRequest())).rejects.toMatchObject({
      name: "ProviderError",
      errorCode,
      exitCode,
      httpStatus: status,
      params: { provider: "Ollama", httpStatus: status },
    });
  });

  // `openai-compatible` appeared here, and "Ollama" when it could not be reached.
  it("calls the server that refuses by the name the person gave it", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "unauthorized" }, 401));

    const failure: unknown = await localServer()
      .generate(rewriteRequest())
      .catch((error: unknown) => error);

    expect(formatUiError(failure, "openai-compatible")).toBe(
      "La clé API Ollama a été refusée. Vérifie la variable qui contient la clé de cet endpoint : celle que nomme apiKeyEnv dans config.json, ou RP_OPENAI_COMPATIBLE_API_KEY.",
    );
  });

  it("reads an exhausted quota as missing credit, not as a rate limit", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: "quota", type: "insufficient_quota" } }, 429),
    );

    await expect(localServer().generate(rewriteRequest())).rejects.toMatchObject({
      errorCode: "provider.insufficient_credit",
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      httpStatus: 429,
    });
  });

  it("reports the HTTP error before reading a requested stream", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: "slow down" } }, 429));
    const onDelta = vi.fn();

    await expect(
      localServer().generate(rewriteRequest({ stream: true, onDelta })),
    ).rejects.toMatchObject({ errorCode: "provider.rate_limited", httpStatus: 429 });
    expect(onDelta).not.toHaveBeenCalled();
  });
});

describe("OpenAI-compatible streaming", () => {
  it("forwards each fragment as it arrives and assembles the answer", async () => {
    fetchMock.mockResolvedValue(
      eventStream([
        'data: {"model":"llama3.2:latest","choices":[{"delta":{"role":"assistant","content":""}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Fix the "}}]}\n\ndata: {"choices":[{"del',
        'ta":{"content":"login bug."},"finish_reason":"stop"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":42,"completion_tokens":6}}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const fragments: string[] = [];

    const result = await localServer().generate(
      rewriteRequest({
        stream: true,
        onDelta: (fragment) => {
          fragments.push(fragment);
        },
      }),
    );

    expect(fragments).toEqual(["Fix the ", "login bug."]);
    expect(result).toEqual({
      text: "Fix the login bug.",
      usage: { inputTokens: 42, outputTokens: 6, visibleOutputTokens: 6 },
      model: "llama3.2:latest",
      finishReason: "stop",
    });
    // A local server is asked to count tokens; it only does when asked.
    expect(sentRequest().body).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
    });
  });

  it("leaves usage to what a hosted gateway volunteers", async () => {
    fetchMock.mockResolvedValue(
      eventStream(['data: {"choices":[{"delta":{"content":"Fix it."}}]}\n\n', "data: [DONE]\n\n"]),
    );

    await localServer({ baseUrl: "https://gateway.example.test/v1" }).generate(
      rewriteRequest({ stream: true }),
    );

    expect(sentRequest().body).toMatchObject({ stream: true });
    expect(sentRequest().body).not.toHaveProperty("stream_options");
  });

  it("falls back to the requested model when the stream does not name one", async () => {
    fetchMock.mockResolvedValue(
      eventStream(['data: {"choices":[{"delta":{"content":"Fix it."}}]}\n\n', "data: [DONE]\n\n"]),
    );

    const result = await localServer().generate(rewriteRequest({ stream: true }));

    expect(result).toMatchObject({ text: "Fix it.", model: "llama3.2" });
  });

  it("rejects a stream that carries no text", async () => {
    fetchMock.mockResolvedValue(
      eventStream([
        'data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":"length"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const onDelta = vi.fn();

    await expect(localServer().generate(rewriteRequest({ stream: true, onDelta }))).rejects.toThrow(
      "Ollama streaming response contained no text",
    );
    expect(onDelta).not.toHaveBeenCalled();
  });

  it("reports a stream without text as an empty result, not as a network failure", async () => {
    fetchMock.mockResolvedValue(
      eventStream([
        'data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":"length"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    const failure = await localServer()
      .generate(rewriteRequest({ stream: true }))
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({
      errorCode: "result.empty",
      exitCode: EXIT_CODES.PARSING_ERROR,
      params: { provider: "Ollama" },
    });
    expect(formatUiError(failure, "Ollama")).toBe(
      "Le modèle n’a renvoyé aucun texte exploitable. Réessayer, avec une limite de sortie supérieure ou un autre modèle si besoin.",
    );
  });
});

describe("OpenAI-compatible model listing", () => {
  it("lists the models a local server offers, without credentials", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ object: "list", data: [{ id: "llama3.2" }, { id: "qwen3:8b" }] }),
    );
    const controller = new AbortController();

    await expect(localServer().listModels(controller.signal)).resolves.toEqual([
      { id: "llama3.2", name: "llama3.2", provider: "openai-compatible" },
      { id: "qwen3:8b", name: "qwen3:8b", provider: "openai-compatible" },
    ]);
    const sent = sentRequest();
    expect(sent.url).toBe("http://localhost:11434/v1/models");
    expect(sent.headers).toEqual({});
    expect(sent.signal).toBe(controller.signal);
  });

  it("reaches /models when the base URL ends with a slash", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ object: "list", data: [] }));

    await localServer({ baseUrl: `${LOCAL_BASE_URL}//` }).listModels();

    expect(sentRequest().url).toBe("http://localhost:11434/v1/models");
  });

  it("authenticates the listing with the API key", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ object: "list", data: [] }));

    await localServer({ apiKey: "gateway-test-key" }).listModels();

    expect(sentRequest().headers).toEqual({ authorization: "Bearer gateway-test-key" });
  });

  it("turns a rejected listing into an authentication error", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "unauthorized" }, 401));

    await expect(localServer().listModels()).rejects.toMatchObject({
      errorCode: "provider.authentication_failed",
      httpStatus: 401,
      params: { provider: "Ollama" },
    });
  });

  it("sends the custom headers when listing models, as completions do", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ object: "list", data: [] }));

    await localServer({
      apiKey: "current-test-key",
      customHeaders: { "api-key": "azure-test-key", Authorization: "Bearer stale-test-key" },
    }).listModels();

    expect(sentRequest().headers).toEqual({
      "api-key": "azure-test-key",
      authorization: "Bearer current-test-key",
    });
  });
});

describe("OpenAI-compatible configuration check", () => {
  it("reports a missing base URL", async () => {
    await expect(
      new OpenAICompatibleProvider("Custom", { baseUrl: "" }).validateConfiguration(),
    ).resolves.toEqual({
      ok: false,
      code: "missing_configuration",
      missingConfiguration: ["baseUrl"],
    });
  });

  it.each(["localhost:11434/v1", "example.test/v1", "ftp://example.test"])(
    "refuses an address no request can be sent to: %s",
    async (baseUrl) => {
      await expect(
        new OpenAICompatibleProvider("Custom", { baseUrl }).validateConfiguration(),
      ).resolves.toEqual({ ok: false, code: "invalid_configuration" });
    },
  );

  it("accepts a local server without an API key, offline", async () => {
    await expect(localServer().validateConfiguration()).resolves.toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("OpenAI-compatible endpoints on the user's own hardware", () => {
  const SCHEMA = { type: "object", properties: { rewritten: { type: "string" } } };

  it.each([
    ["http://localhost:11434/v1", true],
    ["http://127.0.0.1:1234/v1", true],
    ["http://host.docker.internal:11434/v1", true],
    ["http://[::1]:8080/v1", true],
    ["http://studio.localhost:1234/v1", true],
    ["https://openrouter.ai/api/v1", false],
    ["https://gateway.example.test/v1", false],
  ])("treats %s as local: %s", (baseUrl, local) => {
    expect(new OpenAICompatibleProvider("Endpoint", { baseUrl }).local).toBe(local);
  });

  it("constrains a local model to the envelope's schema and asks it not to reason", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await localServer().generate(rewriteRequest({ responseSchema: SCHEMA }));

    expect(sentRequest().body).toMatchObject({
      response_format: {
        type: "json_schema",
        json_schema: { name: "reqraft_rewrite", strict: true, schema: SCHEMA },
      },
      reasoning_effort: "none",
    });
  });

  it("sends neither to a hosted gateway, whose support depends on the model behind it", async () => {
    fetchMock.mockResolvedValue(jsonResponse(ANSWER));

    await localServer({ baseUrl: "https://gateway.example.test/v1" }).generate(
      rewriteRequest({ responseSchema: SCHEMA }),
    );

    expect(sentRequest().body).not.toHaveProperty("response_format");
    expect(sentRequest().body).not.toHaveProperty("reasoning_effort");
  });

  it("asks again without them when the server refuses them, and stops sending them", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: "'response_format.type' must be 'json_schema' or 'text'" }, 400),
      )
      .mockResolvedValueOnce(jsonResponse(ANSWER))
      .mockResolvedValueOnce(jsonResponse(ANSWER));
    const server = localServer();

    await expect(
      server.generate(rewriteRequest({ responseSchema: SCHEMA })),
    ).resolves.toMatchObject({ text: "Fix the login bug." });
    await server.generate(rewriteRequest({ responseSchema: SCHEMA }));

    const bodies = fetchMock.mock.calls.map(([, init]) =>
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
    );
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toHaveProperty("reasoning_effort", "none");
    expect(bodies[1]).not.toHaveProperty("reasoning_effort");
    expect(bodies[1]).not.toHaveProperty("response_format");
    expect(bodies[2]).not.toHaveProperty("reasoning_effort");
  });

  it("still reports a refusal that had nothing to do with the extras", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ error: "context length exceeded" }, 400)),
    );

    await expect(localServer().generate(rewriteRequest())).rejects.toMatchObject({
      errorCode: "provider.request_failed",
      httpStatus: 400,
    });
    // The first answer, then the same request without the extras.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns empty text when a thinking model answered with no content", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        choices: [{ message: { role: "assistant", content: null, reasoning: "Let me think" } }],
      }),
    );

    await expect(localServer().generate(rewriteRequest())).resolves.toMatchObject({ text: "" });
  });
});

describe("OpenAI-compatible missing models", () => {
  it.each(['model "qwen3.5:4b" not found, try pulling it first', "model 'qwen3.5:4b' not found"])(
    "names the model and the pull command when Ollama says: %s",
    async (message) => {
      fetchMock.mockResolvedValue(jsonResponse({ error: { message, type: "api_error" } }, 404));

      const failure = await localServer()
        .generate(rewriteRequest({ model: "qwen3.5:4b" }))
        .catch((error: unknown) => error);

      expect(failure).toMatchObject({
        errorCode: "provider.model_unknown",
        httpStatus: 404,
        params: { provider: "Ollama", model: "qwen3.5:4b", server: "ollama" },
      });
      expect(formatUiError(failure, "openai-compatible")).toBe(
        `Le modèle « qwen3.5:4b » n’est pas installé sur Ollama. Télécharge-le avec « ollama pull qwen3.5:4b », ou choisis un modèle installé avec « ${commandName()} init ».`,
      );
    },
  );

  it("offers a pick among the installed models on a server other than Ollama", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: { message: "Model qwen-x does not exist", code: "model_not_found" } },
        404,
      ),
    );

    const failure = await new OpenAICompatibleProvider("LM Studio", {
      baseUrl: "http://localhost:1234/v1",
    })
      .generate(rewriteRequest({ model: "qwen-x" }))
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({
      errorCode: "provider.model_unknown",
      params: { provider: "LM Studio", model: "qwen-x", server: "lmstudio" },
    });
    expect(formatUiError(failure, "openai-compatible")).toBe(
      `Le modèle « qwen-x » n’est pas installé sur LM Studio. Choisis-en un autre avec --model, ou pour toutes les demandes avec « ${commandName()} config set defaultModel <modèle> ».`,
    );
  });

  it("names no server for a model that a hosted gateway does not have", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: "No such model", code: "model_not_found" } }, 404),
    );

    const failure = await new OpenAICompatibleProvider("Gateway", {
      baseUrl: "https://gateway.example.test/v1",
    })
      .generate(rewriteRequest({ model: "vendor/model-x" }))
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ errorCode: "provider.model_unknown" });
    expect(failure).not.toHaveProperty("params.server");
  });

  it("blames the address, not the model, for a page that is not there", async () => {
    fetchMock.mockResolvedValue(new Response("404 page not found", { status: 404 }));

    await expect(localServer().generate(rewriteRequest())).rejects.toMatchObject({
      errorCode: "provider.endpoint_not_found",
      httpStatus: 404,
    });
  });
});

describe("OpenAI-compatible streams from thinking models", () => {
  it("never shows the reasoning a model writes before its answer", async () => {
    fetchMock.mockResolvedValue(
      eventStream([
        'data: {"choices":[{"delta":{"content":"<thi"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"nk>The user wants { a fix }"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":".</think>\\n\\n{\\"rewritten\\""}}]}\n\n',
        'data: {"choices":[{"delta":{"content":":\\"Fix it.\\"}"},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const fragments: string[] = [];

    const result = await localServer().generate(
      rewriteRequest({ stream: true, onDelta: (fragment) => fragments.push(fragment) }),
    );

    expect(fragments.join("")).toBe('{"rewritten":"Fix it."}');
    expect(result.text).toBe('{"rewritten":"Fix it."}');
  });

  it("reports reasoning sent in a field of its own as activity, not as text", async () => {
    fetchMock.mockResolvedValue(
      eventStream([
        'data: {"choices":[{"delta":{"reasoning":"Thinking"}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":" more"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Fix it."}}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const onActivity = vi.fn();
    const onDelta = vi.fn();

    const result = await localServer().generate(
      rewriteRequest({ stream: true, onActivity, onDelta }),
    );

    expect(result.text).toBe("Fix it.");
    expect(onDelta).toHaveBeenCalledOnce();
    // Each line, the blank separators and the closing sentinel included.
    expect(onActivity.mock.calls.length).toBeGreaterThanOrEqual(4);
  });

  it("reports an answer that was only reasoning as an empty result", async () => {
    fetchMock.mockResolvedValue(
      eventStream([
        'data: {"choices":[{"delta":{"content":"<think>Still thinking"},"finish_reason":"length"}]}\n\n',
        "data: [DONE]\n\n",
      ]),
    );

    await expect(localServer().generate(rewriteRequest({ stream: true }))).rejects.toMatchObject({
      errorCode: "result.empty",
    });
  });
});

describe("OpenAI-compatible timeouts", () => {
  it("says a deadline passed instead of calling the server unreachable", async () => {
    fetchMock.mockRejectedValue(
      new DOMException("The operation was aborted due to timeout", "TimeoutError"),
    );

    const failure: unknown = await localServer()
      .generate(rewriteRequest())
      .catch((e: unknown) => e);

    expect(failure).toMatchObject({ errorCode: "request.timeout", exitCode: 4 });
    // Checking a key ends here: its deadline is not one the person can set.
    expect(formatUiError(failure, "openai")).toBe(
      "Le provider n’a pas répondu dans le délai imparti.",
    );
  });
});
