# Provider Contract

Requigami validates OpenAI first. The reference runs below were made with
`gpt-4.1-mini`, which OpenAI stops on 2027-01-14. The models offered since then,
GPT-6.2 Sol and GPT-6 Luna, have not been measured on this dataset yet.
Other providers must reproduce the same product behavior through the common engine; they must not change common fidelity rules to improve their own score.

## Responsibility Split

The common engine owns:

- prompt profiles;
- reprompt levels;
- fidelity rules;
- proportional length constraints;
- empty output validation;
- internal result parsing;
- stdout/stderr behavior;
- stats formatting;
- clipboard behavior.

Provider adapters own only:

- translating `ProviderRequest` to the provider API payload;
- provider/model capability handling;
- non-streaming and streaming text extraction;
- usage metadata extraction;
- provider-specific errors.

Provider adapters must not decide:

- how to reformulate;
- which sections to add;
- how long the prompt should be;
- which fidelity policy to apply.

## Reference Interface

```ts
interface ProviderAdapter {
  /** Runs on hardware the person controls: nobody bills its requests. */
  local?: boolean;
  generate(request: ProviderRequest): Promise<ProviderResponse>;
}

interface ProviderResponse {
  text: string;
  usage?: {
    inputTokens?: number;
    cachedInputTokens?: number;
    cacheWriteTokens?: number;
    visibleOutputTokens?: number;
    reasoningTokens?: number;
    outputTokens?: number;
  };
  model?: string;
  finishReason?: string;
  /** The stream stopped without any end signal. */
  interrupted?: boolean;
}
```

## What A Request Used

Settings › Costs and `rp --stats` compute a cost from `usage`, in one place:
`src/models/pricing.ts`. An adapter only passes on what its provider counted:

- `inputTokens` is everything that was sent, `cachedInputTokens` and
  `cacheWriteTokens` included. OpenAI, DeepSeek and Mistral count that way, and
  `readUsage` reads what they answer;
- a count the provider does not give, or gives as `null`, stays absent, never
  zero: an unknown cost must not read as free. `tokenCount` sees to it;
- an answer without a text is billed too, so `emptyAnswerError` takes the usage
  along;
- so may be an answer lost once the provider had the request: the error then has
  `isAnswerLost`, which `networkError` sets. Any other failure without a usage
  counts as free;
- `local` is set when the server runs on the person's computer or network
  (`isLocalEndpoint`).

A model offered in `src/models/presets.ts` needs its price in `pricing.ts`.

## Damaged Answers

An answer can go wrong after its HTTP 200. Streamed or not, every adapter:

- reads the body through `readBody` or `streamLines`, so a connection lost on
  the way raises the same `ProviderError` as one that never opened;
- parses it through `parseProviderJson`, so a page that is not the provider's
  (a captive portal, a proxy) and an unreadable event raise that error too;
- raises an error sent inside the answer through `raiseAnswerError`, which
  classifies it like the HTTP error of the same type;
- sets `interrupted` on a stream that stops without a closing event or a finish
  reason. The engine then takes the answer as cut, unless its JSON envelope is
  complete: some servers never send an end signal.

A server asked for a stream may answer with one line of JSON instead: the whole
answer, when it does not stream, or an error. `consumeChatCompletionStream`
reads both.

A refusal goes through `raiseProviderError`, with the model asked for and
whether the person typed the address. That is what tells a model the provider
does not have (`provider.model_unknown`) from an address that leads nowhere
(`provider.endpoint_not_found`), and lets the message name the model.

Only a 401 means that the key is refused (`provider.authentication_failed`). A
403 (`provider.access_denied`) can come from what the key may do, but also from
a country, a text or a budget that the provider does not accept.

OpenAI answers with either status to a key restricted to other requests. Both are
then `provider.access_denied`, with the reason `missing-permission`. The check of
a key accepts that refusal: the provider knows the key.

Cancellation and the generation timeout stay with the engine, which reads its
own signals. One limit is not the engine's: `fetch` gives up on a connection
that stays silent for five minutes, whatever the request's signal allows. Bun
lets a request lift that limit, which `providerFetch` does. Node does not: the
adapters raise `provider.silent` there, not an unreachable provider.

## OpenAI Reference Behavior

Reference provider:

```text
provider: openai
model: gpt-4.1-mini
```

Current payload decisions:

- Chat Completions endpoint.
- `max_completion_tokens`, not `max_tokens`.
- The common engine computes an adaptive output budget from source size,
  reprompt level and optional reasoning reserve. A user override replaces it,
  and a limit the model registry knows caps either.
- `response_format: { type: "json_object" }` because the common engine currently expects structured `rewritten` and `warnings` fields from all providers. OpenAI answers HTTP 400 in this mode when no message mentions JSON, so every request asks for it, `rp init`'s connection check included.
- `temperature` sent only to the GPT-3.5 and GPT-4 models. The later ones refuse
  it when they reason, and an id Requigami does not know is taken for one of them:
  its output limit gets the reasoning reserve too.
- `reasoning_effort` sent only for the presets that set one: `low` to GPT-6.2 Sol,
  which refuses `none`, and `none` to GPT-6 Luna.
- The request timeout is propagated with `AbortSignal`; adapters do not own
  timeout policy.

Frozen reference acceptance run:

- 40 fidelity cases;
- 0 provider or empty-output failures;
- mean score: 0.975;
- 35 cases scored 1.00;
- median latency: about 1.1 s; P95: about 3.2 s;
- no reasoning tokens;
- `minimal`, `standard` and `complete` behave consistently.

The benchmark dataset in `benchmark/fidelity-cases.ts` is the OpenAI reference suite. It deliberately retains regression cases for Apple-style landing pages, login corrections, responsive forms, `refactor` / `refactore`, and `PR` / `pull request` wording.

Post-refactor validation on 29 July 2026, with the same model and dataset:

- 40 cases and 0 failures;
- mean score: 0.98125;
- median latency: 1.036 s; P95: 2.186 s;
- 37 `good`, 3 `review` and 0 `risky` results;
- every usable provider response was returned.

Open question:

- If Requigami later introduces true text-only provider output, `response_format` can become conditional. For now, CLI text mode still writes only `rewritten` to stdout, while structured provider output remains internal.

## Validation Checklist For Each Provider

- Normal text output is visible and non-empty.
- Empty provider output returns a non-zero exit code.
- Stats go to stderr.
- Rewritten prompt goes to stdout.
- `--json` remains parseable JSON.
- `--explain` prints rewritten prompt to stdout and changes/warnings to stderr.
- Usage metadata maps to the common token fields when available.
- Fidelity warnings/errors come from the common engine.
- Provider adapter does not add product behavior.
- Streaming and non-streaming extraction produce equivalent final text.

## Anthropic Adapter Contract

Candidate reference model:

```text
provider: anthropic
model: claude-haiku-4-5
```

The Anthropic adapter uses the Messages endpoint with these provider-only decisions:

- `POST /v1/messages`;
- `x-api-key` and `anthropic-version: 2023-06-01` headers;
- `max_tokens`, `system` and one user message, plus what the model accepts, from
  `resolveAnthropicCapabilities` in `src/models/capabilities.ts`:
  - `temperature` only for the models that take one (Claude 3, the 4.x models up
    to 4.6); Opus 4.7 and later, the Claude 5 family, Fable, Mythos and unknown
    ids refuse a non-default value;
  - `thinking` to turn off the thinking a model runs by default:
    `{type: "disabled"}` for Sonnet 5, Opus 5 and Haiku 5.5,
    `{type: "between_tools"}` for Sonnet 5.5;
  - for the models that cannot stop thinking (Opus 5.5 and 5.6, Sonnet 5.6, Fable,
    Mythos),
    `output_config: {effort: "low"}` and the reasoning reserve added to
    `max_tokens`; an unknown id gets the reserve only;
- `rp init`'s connection check goes through the same adapter, so it follows the
  same rules;
- `stream` is propagated from the common request;
- SSE `text_delta` events are collected into the same final `text` field as non-streaming responses;
- Message input and output usage map to common token fields; output tokens are visible tokens because Anthropic does not expose a separate reasoning-token field here;
- error events emitted inside a successful SSE HTTP response become `ProviderError` instances, with the status of the same HTTP error.

Anthropic validation must use `benchmark/fidelity-cases.ts` unchanged:

```sh
pnpm test tests/integration/providers.test.ts
zsh -ic 'pnpm benchmark:fidelity anthropic claude-haiku-4-5'
```

Acceptance requires no empty response or invalid API parameter, a mean fidelity score of at least 0.90, no disproportionate minimal output, reasonable median latency, and no changes to common fidelity rules solely for Anthropic.

### Anthropic Validation Result

The real reference run completed with the unchanged 40-case dataset:

- 40 cases, 0 failures and no empty response;
- mean fidelity score: 0.90625 (threshold: 0.90);
- median latency: 1.959 s; P95: 2.926 s;
- 0 reasoning tokens and 0 disproportionate minimal outputs;
- no invalid API parameter observed.

Anthropic Haiku is therefore functionally validated against the common behavior. It is slower than the OpenAI `gpt-4.1-mini` reference run, which remains the default reference implementation; the provider comparison does not justify changing the common engine or the OpenAI model.
