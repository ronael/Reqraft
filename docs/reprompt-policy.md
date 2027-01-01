# Reprompt policy

Reqraft separates technical failures from quality findings.

## Result contract

A provider response is returned whenever it contains usable text. Quality
analysis never hides a response after tokens have been consumed.

Blocking failures are limited to cases where no usable result exists:

- authentication or provider failure;
- network failure or timeout;
- empty response;
- unrecoverable provider payload.

Responses cut short remain available and are marked `risky`: by an output or
context limit, a content filter, a refusal, or a stream that stops without an
end signal (unless its JSON envelope is complete). When the cut leaves
unreadable JSON, the result is the text received up to there, and the response
counts as empty if there was none. Raw, non-JSON responses also remain available
and are marked for review.

Only `rewritten` decides whether the JSON is usable. A malformed `changes`,
`warnings` or `profile` is dropped, never the answer. An empty `rewritten` is an
empty response: the JSON around it is never shown in its place.

`permissive`, `balanced` and `strict` control the severity of fidelity findings,
not whether the result is returned. Automation can opt into a non-zero exit code
with `--fail-on-quality`; the rewritten prompt is still written to stdout.

## Central policy

All product values that affect completeness, cost or fidelity live in
`src/core/reprompt-policy.ts`.

### Output budget

The default budget is adaptive:

```text
estimated source tokens + structural reserve + optional reasoning reserve
```

Source tokens are estimated without a tokenizer because Reqraft supports
providers with different ones: a quarter of a token for an ASCII character, and
half a token for each UTF-8 byte of any other. An accented letter counts for one
token, a Chinese, Japanese or Korean character for one and a half. The estimate
is deliberately conservative and does not claim billing precision: the budget is
a ceiling, and only the tokens actually generated are billed.

Structural reserves:

| Level    |      Reserve | Rationale                                          |
| -------- | -----------: | -------------------------------------------------- |
| minimal  |   256 tokens | JSON envelope and a faithful source-length rewrite |
| standard |   512 tokens | moderate clarification and short structure         |
| complete | 1,024 tokens | detailed brief without dropping source intent      |

A profile that develops an idea ([`expert`](profiles.md#developing-an-idea-expert))
has its own reserves. Its result does not follow the length of the source: three
words get the same brief as a paragraph, so the reserve has to hold all of it.

| Level    |      Reserve | Words written | Largest share of the budget used |
| -------- | -----------: | ------------: | -------------------------------: |
| minimal  |   512 tokens |     82 to 179 |                             59 % |
| standard | 1,024 tokens |     83 to 323 |                             46 % |
| complete | 2,048 tokens |    210 to 738 |                             50 % |

Measured in December 2026 on gpt-5.1: 71 requests at `standard`, 20 at each of
the other levels. A run took 5.5 seconds at `standard` and 8.6 at `complete`
(medians); the slowest, at `complete`, took 25 of the 30 seconds allowed.

Reasoning models receive an additional 1,024-token reserve because some APIs
count hidden reasoning against the output budget. OpenAI reasoning models (the
GPT-5 family and the o series) get it in the engine's budget, with or without a
preset, unless the effort asked for is `none`. Claude models that cannot turn
thinking off, and Claude ids Reqraft does not know, get it from the Anthropic
adapter, on top of the budget, so `rp init`'s connection check has it too.

When the registry knows a model output limit, it is the hard ceiling. Otherwise
the adaptive budget stops at an 8,192-token safety ceiling, to prevent unbounded
cost. Users may replace the adaptive budget with an explicit limit, either higher
or lower, which only the known limit of the model can reduce:

```bash
rp config set maxOutputTokens 2000
rp config set maxOutputTokens auto   # back to the adaptive budget
rp "..." --max-output-tokens 2000
```

### Runtime

The generation timeout defaults to 30 seconds. It is how long the provider may
stay silent — before its first token, then between two pieces of a streamed
answer — not how long the whole answer may take: a slow model on a laptop CPU
streams a few tokens a second, and a single budget cut it off mid-answer. The
engine applies both deadlines through `AbortSignal`
(`core/response-deadline.ts`); a non-streamed answer arrives all at once, so it
only ever meets the first. Credential and setup checks use a shorter 10-second
timeout, except the connection test of a local server, which loads the model
and gets the generation timeout. Both defaults are centralized in the policy
module.

```bash
rp config set timeoutMs 45000
rp "..." --timeout 45000
```

Past five minutes, a longer timeout only helps while the provider keeps sending
something: Node closes a connection that stays silent for that long, and says
so. The terminal interface runs on Bun and waits for as long as `timeoutMs`
says.

`rp init`'s connection check is a real generation of a few tokens, which tests
the key, the model and the credit at once. An empty answer passes: a model that
thinks first can spend all of them before writing, yet the provider was reached,
the key accepted and the model found.

### Fidelity

The checks below apply to profiles that rewrite. For a profile that develops an
idea, length, structure and added topics are what it was chosen for, and
reporting them would put a warning on every good result. Only what can be
verified is checked there: [paths and commands](#paths-and-commands) that come
from nowhere, and [technical terms](#technical-terms-preserved) that got lost.

Expansion is a diagnostic, not a rejection rule. Each level uses one continuous
formula instead of the former 30-, 80- and 90-word branches:

| Level | Source multiplier | Structural allowance |
|---|---:|---:|
| minimal | 2 | 15 words |
| standard | 4 | 30 words |
| complete | 8 | 80 words |

The formula is intentionally explainable and non-blocking. It must be changed
only with benchmark evidence, because some valid tasks such as plans naturally
expand short requests.

#### Editing instruction added

Messages and incomplete fragments must be rewritten directly, preserving unclear
terms and abbreviations instead of guessing their meaning. This applies to
automatic profile selection as well as explicit `clean` requests, including
compact prompts. A message does not become a request to another AI just because
it has no explicit action.

The role and output contract both describe rewriting text, preserving its nature:
request, message or fragment. Only an actual request may become an actionable
brief. An incomplete fragment may remain unchanged; `clean` includes examples of
direct correction and fragment preservation. This distinction matters even when
the output format is valid JSON: a valid envelope can still contain the wrong task.

The local `rewrite_instruction` finding detects a narrow failure: a French or
English editing instruction followed by the unchanged source text, optionally
quoted or fenced. It also detects an explicit delegation header such as
“Reformule ma demande” or “Rewrite my request” followed by quoted or fenced text,
even if that text was corrected and trailing editing instructions were added.
Requests already mentioning editing are excluded. This check does not claim to
detect all semantic drift or all wrappers around changed text.
It requires review in balanced/strict modes and remains informational in
permissive mode. The model output is retained; no silent replacement or extra
generation is performed.

#### Structure added

Word count misses one frequent case: a sentence that comes back as a six-bullet
specification without growing much. That is a change of nature, not of size, so
it is counted separately — bullets and headings the output added that the input
did not have.

| Level | Added list items | Added headings |
|---|---:|---:|
| minimal | 0 | 0 |
| standard | 4 | 1 |
| complete | 10 | 3 |

Only what the output *adds* counts: a request already written as a list may come
back as a list without anything having been invented.

#### Paths and commands

A file path or a shell command present in the output and absent from the request
is reported by name. These are the costliest inventions — they look like a
verified fact, and somebody will run them — and the only ones that can be
checked without ambiguity: the path is in the request, or it is not.

Detection is deliberately conservative. URLs, dates, fractions and words joined
by slashes ("HTML/CSS/JS", "dev/staging/prod") are not paths, and neither are
names such as `Node.js`, except in a folder (`src/lib/chart.js`). A path has a
file name (`Cart.tsx`), starts like one (`./gradlew`, `~/.zshrc`,
`.github/workflows`), or is at least three levels deep and written as one: under
a usual project root or an npm scope (`src/auth/session`, `@acme/ui/testing`),
after a leading slash, or in code.

A request covers what it names, whole or in pieces. One that gives
`src/components/Cart.tsx` also covers `Cart.tsx`, "the file session.ts in
src/auth" covers `src/auth/session.ts`, and "run the tests with pnpm" covers
`pnpm test`. The cost: a folder and a file that the request names separately are
not reported when the rewrite joins them.

A command is a known binary *with its first argument*, so a request mentioning
`git status` does not license an invented `git push`. The word after the binary
has to be an argument: an address, a path, a common verb (`install`, `push`,
`run`…), an option close by, or anything at all in code, between backticks or
after a `$` prompt. "The existing npm scripts" and "test it with curl or Postman"
name a tool, they do not run it. Neither does a capitalised name: in "the Docker
build is slow", the verb is a noun. `rm`, `mv`, `chmod`, `chown`, `npx` and
`redis-cli` are rarely named for anything else, so any word after them counts.
`go` and `make` are ordinary words too: in plain text, `go` needs one of its
subcommands and `make` a verb such as "run" before it.

Compared on the same 40 ordinary sentences and 57 commands:

| | Any word after a binary | Current rule |
|---|---:|---:|
| Ordinary sentences reported | 37 | 0 |
| Commands found between backticks | 57 | 57 |
| Commands found in plain text | 57 | 45 |

The 12 commands missed in plain text have no common verb right after the binary,
such as `terraform plan`, `cargo check` or `docker system prune`. A test also
keeps the detectors silent across the whole benchmark corpus: a warning that
fires on an honest request teaches people to ignore the ones that matter.

#### Technical terms preserved

The inverse check protects literals supplied by the user and then lost by the
rewrite. It covers only syntax that can be verified without interpreting the
request: paths, commands, URLs, long flags, environment-style variables,
camel/snake-case identifiers, versions, inline code and HTTP method/route
pairs. A missing literal is reported by name.

Matching is case-insensitive and accepts formatting around the literal. It also
ignores what separates two words, which changes with the language and the
keyboard: "3.5" and "3,5", "10.000" and "10 000", "18.30" and "18h30",
`src\auth` and `src/auth`. `WiFi` and "Wi-Fi", `NodeJS` and "Node.js" are the
same name, and `user.getName` may become "the `getName` method", but not
`account.getName`.

A version that changes is still a loss: 3.12 does not keep 3.11, nor 3.1 keep
3.10. The reverse passes, since nothing tells 3.1 and 3.10 from 12.5 € and
12,50 €.

Common prose and business vocabulary are deliberately excluded; deciding whether
a synonym preserves those would require a semantic judge and would make a local
warning overconfident. The same extractor contributes to the benchmark's term
preservation score, whose version is incremented when that rule changes.

#### Code blocks preserved

The policy asks the model to leave fenced code alone, and a changed operator
reads like the original. Each fenced block of the request must therefore come
back line for line, or it is reported by its first line. What does not change
the code is accepted: line endings, trailing spaces, another fence or language
tag, the margin a list adds.

A fence that frames prose is ignored, since that text is there to be rewritten:
without a language tag, a block counts as code only if it holds a mark prose
does not use, such as a brace, a bracket or an equals sign. A fence that is
never closed is ignored too.

## Quality states

- `good`: no warning requiring user attention;
- `review`: usable result with fidelity, model or formatting warnings;
- `risky`: usable but potentially incomplete result, such as output truncation.

The JSON output exposes the structured `quality.signals` collection. Human CLI
output sends quality diagnostics to stderr, preserving a clean prompt on stdout.

The desktop capsule describes `good` without informative signals as “no alerts”,
not as proof of semantic fidelity. An exactly unchanged output is labelled “text
preserved”; warnings and informative signals take precedence. When the user edits
the generated output, the verdict changes to “edited · review”: the original
checks do not assess that new text. Returning to the generated text restores its
verdict.

Editing the source instead marks the result as needing a rerun: the displayed
generation still belongs to the previous source text.

“Correct” reruns the current source text with the existing `clean` profile
and `minimal` level. It is an explicit new provider request, available from a
result or its comparison; it never copies or applies text automatically. The
choice lasts for reruns in that capsule session and resets on the next capture.
It composes the existing profile/level/reformulate capabilities; CLI and TUI can
make the same choices without a new engine mode. No prompt history is stored.
