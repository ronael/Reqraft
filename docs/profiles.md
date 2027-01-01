# Profiles

Profiles adapt the system prompt to the type of request. They are independent, testable, and easy to extend.

## Built-in profiles

| Profile      | Description                                |
|--------------|--------------------------------------------|
| `auto`       | The model picks the best-fitting profile   |
| `clean`      | Spelling, grammar, light clarification     |
| `code`       | Developer agents                           |
| `frontend`   | Frontend implementation                    |
| `web-design` | Visual design, landing pages, interfaces   |
| `debug`      | Bugs and errors                            |
| `review`     | Code audits and reviews                    |
| `writing`    | Emails, messages, documents                |
| `expert`     | A few words turned into a full prompt      |

## Developing an idea (`expert`)

A profile has a `purpose` (`src/profiles/types.ts`). `rewrite`, the default,
keeps the request: the same thing, better written. `develop` starts from an idea
and writes the prompt a specialist would have written, longer than its source
and naming things the user did not type. `expert` is the built-in that develops.

The engine reads the purpose, never the id, so a copy of `expert` or a profile
with `"extends": "expert"` behaves the same.

A profile that develops gets none of the rewriting rules: next to "a short
request stays short", the same instructions came back as one corrected sentence.
`DEVELOP_RULES` (`src/profiles/base.ts`) keep what protects the user, which is
that every detail given is repeated and nothing is decided or made up for them.
The profile's `instructions` go out whole, built-in or not.

The model writes a short `plan` before `rewritten`: the language, the kind of
request, each detail given. The parser drops it and the live preview waits for
`rewritten`. Deciding first is what makes the model follow the instructions.

Levels set the size of the prompt, not how far it may move away from its source.
The model is asked for 120, 220 or 420 words at most for software to create, and
80, 130 or 250 for anything else. It goes over when the request is detailed, and
more often at `complete`. The output budget and the quality checks follow the
purpose too: see [Reprompt policy](reprompt-policy.md).

The prompt is written in the language of the idea. When its words belong to
several languages ("portfolio"), the language of the interface decides, and
`outputLanguage` wins over both.

`expert` sorts the request into one of three cases: software to create, a change
to software that exists, anything else. Only software to create gets research
and the foundations of its type (website, app, game, API, script, AI, hosting…).

## Detection (`auto`)

`auto` no longer runs a local keyword matcher — an offline heuristic scored 50%
against the labelled cases in `benchmark/cases/dataset.ts`, and had no realistic
path to being made reliable without turning into a larger keyword system to
maintain by hand.

Instead, the model picks the profile itself, in the same call that produces the
rewrite: `core/prompt-builder.ts#buildAutoDetectPrompt` sends a condensed,
level-aware guidance line for every profile it may pick along with the request
(not each profile's full `instructions` block — see the comment on
`buildAutoDetectPrompt`), asks the model to determine which one fits best, and
to report its choice in the `profile` field of its JSON response
(`core/result-parser.ts#resolveDetectedProfileId` validates it against the
ids it was offered, defaulting to `clean` if the field is missing or
unrecognised — see "Fallback" below).

It may pick any built-in but `expert` (`AUTO_CANDIDATE_PROFILE_IDS`): turning a
sentence into a full brief is a choice the user makes, never a guess the model
makes for them.

**What this does and does not cost.** There is no second generation call and no
second network round trip: detection and rewriting happen in the same request
that a `--profile code` (or any other explicit profile) call would also make.
What is different is the size of that one request: the system prompt carries a
guidance line for every candidate profile instead of just the one that would
have been selected explicitly, which means more input tokens — proportionally
to the number of candidates, a handful of short lines. This can
translate into a small latency and cost difference versus an explicit profile;
`pnpm benchmark:auto-profile` (see below) measures it rather than guessing at
a number here.

`auto` requires a configured provider, same as any other profile — there is no
local fallback if none is configured. This is not a new privacy exposure: the
raw request already goes to the provider for the rewrite itself, with or
without `auto`.

### Fallback

If the model's response omits the `profile` field, is not valid JSON at all,
or names a profile it was not offered, `resolveDetectedProfileId` falls back
to `clean` — a fixed default, never a guess. This is not silent: the result
carries a `profile_detection_fallback` quality signal, the same mechanism as
every other quality signal (`unsupported_additions`, `output_truncated`,
`unstructured_response`…) — so `result.quality.signals` always shows it,
whether or not anything else is checking.

Its severity is `info`, not `warning`: a guessed profile does not mean the
rewrite itself is unreliable, so it does not flip `quality.status` to "needs
review" or add a warning-banner line to `--verbose` output the way
`unstructured_response` does — that would make every default `auto` run under
a provider that simply never fills in `profile` (the `mock` provider, always)
look like something went wrong. It is not treated as an error either way; the
rewrite itself still completes normally.

## Measuring `auto`

`pnpm benchmark:auto-profile [provider] [model]` runs every case in
`benchmark/cases/dataset.ts` through `rewrite({ profile: "auto", ... })` (the
production code path, not a simulation) and reports, per run: overall and
per-profile accuracy against the dataset's labelled profile, a confusion
matrix, the misclassified cases, mean input/output tokens, mean latency, and
how the auto system prompt's size compares to an explicit-profile prompt for
the same cases. Results are written to `benchmark-results/` (git-ignored) as
JSON and Markdown. Defaults to the `mock` provider, which never reports a
`profile` in its response and so is not representative of real accuracy — use
a real provider for numbers worth trusting.

## Project profiles

A repository can ship its own profiles in `.requigami/profiles/`, versioned with
the code. They are read-only from every surface and take precedence over a
personal profile with the same id. See [Project context](project-context.md).

## Your own profiles

`rp profiles add` creates one, or imports it from a file. It is kept in
Requigami's profile directory, not in the repository, and used like the built-in
ones, with `--profile <id>`. The README lists the commands under
[Local profiles](../README.md#local-profiles).

Adding a profile that ships with Requigami is described in
[development.md](development.md#adding-a-profile).
