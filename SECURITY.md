# Security Policy

Requigami is designed to be local-first and privacy-respecting. This document
describes the security model and how to report issues.

## Supported Versions

Only the latest published version is actively supported. Older versions may be
deprecated on npm when a fix changes security, privacy or provider behavior.

## Data Handling

- Prompts are not stored by Requigami. It keeps a local log of its requests (date,
  model, tokens, estimated cost), never their text nor the result, which can be
  turned off and erased: see [docs/privacy.md](docs/privacy.md).
- Telemetry is disabled by default.
- API keys are read from environment variables or the system credential manager.
- API keys are never written to `config.json` or normal logs.
- Clipboard access happens only when requested with `--clipboard`, `--copy` or
  the equivalent interactive action.
- Provider calls are made directly from the local machine with native `fetch`.
  Requigami does not proxy prompts through a Requigami-operated server.

## Secret Detection

Before sending text to a provider, Requigami runs a local pattern-based detector
for common secrets:

- GitHub tokens, classic and fine-grained;
- OpenAI keys (legacy, project, service account, admin) and Anthropic API keys;
- AWS access keys, temporary ones included, and secret keys;
- Slack tokens, Stripe live keys, Google API keys and JSON Web Tokens;
- private keys, as whole armored blocks;
- values assigned to a name that ends with `SECRET`, `TOKEN`, `PASSWORD`,
  `PASSWD`, `PWD`, `API_KEY`, `ACCESS_KEY`, `SECRET_KEY`, `PRIVATE_KEY` or
  `CLIENT_SECRET` as a word of its own (`PWD` alone is the shell's working
  directory), unless the value is only a reference, a null or a placeholder.

If a potential secret is detected, non-interactive runs stop and ask the user to
use `--redact-secrets` or `--force`. Redaction replaces only the secret: an
assignment keeps its name, and a private key loses its whole block. Secret
detection is best-effort and cannot guarantee complete coverage.

## Reporting Security Issues

Please do not open a public issue for vulnerabilities that could expose user
data, credentials or supply-chain risk.

Use GitHub private vulnerability reporting if it is enabled for the repository.
If it is not available, contact the maintainer privately and include:

- affected version;
- operating system and Node.js version;
- reproduction steps;
- expected impact;
- whether any credential, prompt or package artifact may have been exposed.

Public issues are fine for non-sensitive hardening suggestions.
