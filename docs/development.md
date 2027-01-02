# Development

## Setup

```bash
pnpm install
```

## Commands

```bash
pnpm dev              # run from source
pnpm build            # bundle with tsup
pnpm test             # run Vitest
pnpm lint             # run ESLint
pnpm format           # run Prettier
pnpm typecheck        # run tsc --noEmit
pnpm quality          # local gate: typecheck, format check, lint, build, coverage
pnpm dev:desktop      # build and start the desktop app
pnpm test:desktop:e2e # drive the real Electron bundle; its windows take the focus
pnpm test:windows     # use the packaged app on Windows; takes the keyboard and mouse
pnpm benchmark        # run benchmark
pnpm release          # push main, wait for green CI, create and push the version tag
pnpm site:sync        # point the website downloads at a published release
```

## Releasing

1. Update the version in `package.json`, then run `pnpm version:sync` to align
   the application reference (`src/version.ts`).
2. Add the matching section to `CHANGELOG.md` and commit these changes on
   `main`.
3. Run `pnpm release`.
4. Once the desktop workflow has attached the installers to the GitHub Release,
   run `pnpm site:sync`, then commit and push the change to `main`. The command
   first checks that the release contains every installer the website offers,
   and writes nothing otherwise. Until then the website keeps offering the
   previous release rather than missing files. `pnpm site:sync <version>`
   points it at another published release.
5. Deploy `index.html` and `docs/assets/` to requigami.com, which Cloudflare
   serves. GitHub Pages publishes the same page at its former address, which
   sends visitors there.

The release command requires a clean `main`, reads the version from
`package.json` and pushes `main`. It then waits for the CI workflow to pass on
that exact commit. If no run appears within two minutes, or the run fails, is
cancelled or is still going after 45 minutes, the command stops before any tag
exists and can be run again once CI is green. Otherwise it creates and pushes
the annotated version tag on that commit, then creates the corresponding GitHub
Release with generated notes. The tag starts the publish workflow, which runs
the quality gate again and publishes the package to npm. The command requires
an authenticated GitHub CLI (`gh auth status`).

## Architecture

```text
src/
  cli.tsx             # entry point and command definitions
  opentui/            # interactive OpenTUI renderer
  application/        # use cases shared by CLI and TUI
  commands/           # command implementations
  core/               # engine, types, parser, prompt builder and policies
  profiles/           # profile definitions and registry
  providers/          # provider catalog, runtime resolver and API adapters
  models/             # model presets, capabilities and resolver
  config/             # config schema, loader, paths
  aliases/            # shell alias management
  clipboard/          # clipboard utilities
  ui/                 # renderer-agnostic state, actions, formatting and shortcuts
  utils/              # exit codes, input, redaction
```

The quick CLI path and the TUI must call the same application use case
(`executeReprompt`). UI-specific modules may prepare view state or component
props, but they must not duplicate provider selection, model capability rules or
reprompt policy.

`src/app.tsx` is a legacy renderer kept for now as historical fallback code.
The default interactive entry path launches `src/opentui/`.

## Adding a profile

1. Create `src/profiles/<id>.ts` exporting a `PromptProfile`.
2. Add it to `src/profiles/builtins.ts`, and its id to
   `src/profiles/profile-ids.ts`: among the candidates if `auto` may pick it.
3. Give it a condensed line in `levelAwareProfileGuidance`
   (`src/core/prompt-builder.ts`), unless its purpose is `develop`.
4. Describe it in both languages (`profile.<id>.description`) and list the key
   in `src/i18n/catalog-labels.ts`.
5. Add preservation/regression tests in `tests/unit/profiles.test.ts`.

## Adding a provider

1. Add the provider definition to `src/providers/catalog.ts`.
2. Create `src/providers/<id>.ts` implementing `ProviderAdapter`.
3. Register the adapter factory in `src/providers/registry.ts`.
4. Add model presets only in `src/models/presets.ts`, and their prices in
   `src/models/pricing.ts`.
5. Add catalog/runtime tests and integration tests in `tests/integration/providers.test.ts`.

Provider ids, labels, secure-auth eligibility and API-key environment variable
names must come from the catalog. Command modules must not redeclare provider
label or env maps.

## Tests

- Unit tests: `tests/unit/`
- Integration tests: `tests/integration/`
- E2E tests: `tests/e2e/`
- On Windows: `tests/windows/`

All tests must pass before a commit.

`tests/windows/system.test.ts` runs with the others, on Windows only.
`tests/windows/native.test.ts` runs through `pnpm test:windows` alone: for a few
minutes it types, clicks and copies on the computer it runs on. It leaves its
screenshots and timings in `release/desktop/windows-report/`. The rest of the
Windows pass is in the
[Windows checklist](desktop-windows-manual-checklist.md).

For quality-gated work, run:

```bash
pnpm quality
```

It chains type checking, the Prettier check, ESLint, the build and the
coverage run. Rules and documented exceptions live in
[docs/code-quality.md](code-quality.md).

The internationalisation feasibility assessment lives in
[docs/i18n-feasibility.md](i18n-feasibility.md).
