import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clipboardMock = vi.hoisted(() => ({
  read: vi.fn<() => Promise<string>>(),
  write: vi.fn<(text: string) => Promise<void>>(),
}));

vi.mock("clipboardy", () => ({ default: clipboardMock }));

import { commandName } from "@/i18n/command-name.js";
import {
  createCliRepromptInput,
  runReprompt,
  type RepromptCliOptions,
} from "@/apps/cli/commands/reprompt.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import { getConfigPath } from "@/config/paths.js";
import type { Config } from "@/config/schema.js";
import { RequigamiError } from "@/core/errors.js";
import type { ProviderRequest, ProviderResponse } from "@/core/types.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";
import { listCredentialProviders } from "@/providers/catalog.js";
import { raiseProviderError } from "@/providers/errors.js";
import { MockProvider } from "@/providers/mock.js";
import { EXIT_CODES } from "@/utils/exit-codes.js";

/**
 * `rp <text>` driven end to end through `runReprompt`, against the project's
 * mock provider. Nothing here reaches the network, the clipboard, the keychain
 * or the person's own configuration.
 */

interface RunOutcome {
  code: number;
  stdout: string[];
  stderr: string[];
}

async function run(options: RepromptCliOptions, t?: Translator): Promise<RunOutcome> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const output = {
    log(message: string): void {
      stdout.push(message);
    },
    error(message: string): void {
      stderr.push(message);
    },
  };
  const code = await runReprompt({ provider: "mock", ...options }, output, t);
  return { code, stdout, stderr };
}

interface ModelReply {
  rewritten: string;
  changes?: string[];
  warnings?: string[];
  profile?: string;
  finishReason?: string;
}

/** The mock provider echoes its input; this makes it answer like a real model. */
function mockModelReply(reply: ModelReply): void {
  vi.spyOn(MockProvider.prototype, "generate").mockResolvedValue({
    text: JSON.stringify({
      rewritten: reply.rewritten,
      profile: reply.profile,
      changes: reply.changes ?? [],
      warnings: reply.warnings ?? [],
    }),
    usage: { inputTokens: 12, outputTokens: 34, visibleOutputTokens: 34 },
    model: "mock-model",
    finishReason: reply.finishReason ?? "stop",
  });
}

function mockProviderFailure(error: unknown): void {
  vi.spyOn(MockProvider.prototype, "generate").mockRejectedValue(error);
}

/** The error a real adapter raises on an HTTP failure, built by the same code. */
function httpFailure(status: number, body: string): unknown {
  try {
    raiseProviderError("Mock", new Response(body, { status }), body);
  } catch (error) {
    return error;
  }
}

/** A provider that never answers: only the request's own signal ends the wait. */
async function neverAnswers(request: ProviderRequest): Promise<ProviderResponse> {
  if (request.signal) await once(request.signal, "abort");
  throw new Error("The operation was aborted.");
}

function replaceStdin(stream: PassThrough): void {
  vi.spyOn(process, "stdin", "get").mockReturnValue(stream as unknown as typeof process.stdin);
}

/** What `echo "…" | rp` hands the command. */
function pipeStdin(content: string | Buffer): void {
  const stdin = new PassThrough();
  stdin.end(content);
  replaceStdin(stdin);
}

function useInteractiveStdin(): void {
  replaceStdin(Object.assign(new PassThrough(), { isTTY: true }));
}

/** A clipboard that gives back what was written to it, like the system one. */
function fakeClipboard(): () => string {
  let content = "";
  clipboardMock.write.mockImplementation((text) => {
    content = text;
    return Promise.resolve();
  });
  clipboardMock.read.mockImplementation(() => Promise.resolve(content));
  return () => content;
}

async function writeUserConfig(content: string): Promise<string> {
  const file = getConfigPath();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, "utf8");
  return file;
}

/**
 * The configuration is read from an empty temporary home on every platform.
 * API keys come from the environment, which always wins over the system
 * keychain, so the keychain is never queried. The terminal is a plain one: no
 * colour, ASCII separators.
 */
function isolateEnvironment(home: string): void {
  for (const name of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME", "APPDATA"]) {
    vi.stubEnv(name, home);
  }
  for (const provider of listCredentialProviders()) {
    vi.stubEnv(provider.apiKeyEnvName, "test-value-never-sent");
  }
  vi.stubEnv("NO_COLOR", "1");
  vi.stubEnv("TERM", "dumb");
  for (const name of ["WT_SESSION", "TERM_PROGRAM"]) {
    vi.stubEnv(name, undefined);
  }
}

const RULE = "-".repeat(40);
const WARNING = "La page visée reste à confirmer.";
const REVIEWED_PROMPT = "Corrige le titre de la page d'accueil.";
const NETWORK_MESSAGE =
  "Erreur : Mock est inaccessible. Vérifier la connexion réseau et la base URL du provider, puis réessayer.";

/** The stats block of a run. The tests that print it freeze `Date`, so a run lasts 0 ms. */
function stats(lines: { input: number; output: number; quality?: string }): string {
  return [
    "Stats",
    "Durée 0 ms",
    `Entrée ${String(lines.input)} tokens`,
    `Sortie visible ${String(lines.output)} tokens`,
    "Raisonnement non communiqué",
    `Sortie totale ${String(lines.output)} tokens`,
    "Provider mock · Modèle mock-model",
    ...(lines.quality === undefined ? [] : [lines.quality]),
  ].join("\n");
}

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(os.tmpdir(), "rp-reprompt-command-"));
  isolateEnvironment(workDir);
  useInteractiveStdin();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  clipboardMock.read.mockReset();
  clipboardMock.write.mockReset();
  await rm(workDir, { recursive: true, force: true });
});

describe("rp <text>: where the request comes from", () => {
  it("sends the text argument and prints only the rewritten prompt on stdout", async () => {
    const { code, stdout, stderr } = await run({ text: "corrige le formulaire sur mobile" });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual(["[mock] corrige le formulaire sur mobile"]);
    expect(stderr).toEqual([]);
  });

  it("reads the request from --file, without its surrounding blank lines", async () => {
    const file = path.join(workDir, "demande.md");
    await writeFile(file, "\n  ajoute un bouton retour  \n\n", "utf8");

    const { code, stdout } = await run({ file });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual(["[mock] ajoute un bouton retour"]);
  });

  it("names a --file it cannot read", async () => {
    const file = path.join(workDir, "absent.md");

    const { code, stdout, stderr } = await run({ file });

    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([`Erreur : Impossible de lire le fichier ${file}.`]);
  });

  it("reads the request from the clipboard with --clipboard", async () => {
    clipboardMock.read.mockResolvedValue("  résume ce ticket \n");

    const { code, stdout } = await run({ clipboard: true });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual(["[mock] résume ce ticket"]);
  });

  it("reports a clipboard it cannot read", async () => {
    clipboardMock.read.mockRejectedValue(new Error("no clipboard utility installed"));

    const { code, stdout, stderr } = await run({ clipboard: true });

    expect(code).toBe(EXIT_CODES.GENERAL_ERROR);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual(["Erreur : Impossible de lire le presse-papiers."]);
  });

  it("prefers --clipboard, then --file, over the text argument", async () => {
    const file = path.join(workDir, "demande.md");
    await writeFile(file, "depuis le fichier", "utf8");
    clipboardMock.read.mockResolvedValue("depuis le presse-papiers");

    const fromClipboard = await run({ text: "depuis l'argument", file, clipboard: true });
    const fromFile = await run({ text: "depuis l'argument", file });

    expect(fromClipboard.stdout).toEqual(["[mock] depuis le presse-papiers"]);
    expect(fromClipboard.stderr).toEqual([
      "Seul le presse-papiers est reformulé. Non lu : le fichier, le texte de la commande. Pour tout envoyer, mets-le dans un seul texte.",
    ]);
    expect(fromFile.stdout).toEqual(["[mock] depuis le fichier"]);
    expect(fromFile.stderr).toEqual([
      "Seul le fichier est reformulé. Non lu : le texte de la commande. Pour tout envoyer, mets-le dans un seul texte.",
    ]);
  });

  describe("with a file on standard input as well", () => {
    /** What `rp … < file` hands the command: reading the stream would never end. */
    async function redirectStdin(content: string): Promise<() => Promise<void>> {
      const file = path.join(workDir, "erreurs.log");
      await writeFile(file, content, "utf8");
      const handle = await open(file);
      replaceStdin(Object.assign(new PassThrough(), { fd: handle.fd }));
      return () => handle.close();
    }

    it("rewrites the argument, and says that the file is not read", async () => {
      const close = await redirectStdin("TypeError: x is not a function");

      const { code, stdout, stderr } = await run({ text: "explique cette erreur" });
      await close();

      expect(code).toBe(EXIT_CODES.SUCCESS);
      expect(stdout).toEqual(["[mock] explique cette erreur"]);
      expect(stderr).toEqual([
        "Seul le texte de la commande est reformulé. Non lu : ce qui peut arriver par « | » ou « < ». Pour tout envoyer, mets-le dans un seul texte.",
      ]);
    });

    it("says nothing when the file is empty", async () => {
      const close = await redirectStdin("");

      const { stderr } = await run({ text: "explique cette erreur" });
      await close();

      expect(stderr).toEqual([]);
    });
  });

  it("reads piped stdin when no other source is given", async () => {
    pipeStdin("traduis la page d'accueil\n");

    const { code, stdout } = await run({});

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual(["[mock] traduis la page d'accueil"]);
  });

  it.each([
    {
      encoding: "UTF-16, as > writes it in Windows PowerShell",
      bytes: Buffer.from("\uFEFFréécris l'écran\r\n", "utf16le"),
    },
    {
      encoding: "UTF-16 with its bytes the other way round",
      bytes: Buffer.from("\uFEFFréécris l'écran\r\n", "utf16le").swap16(),
    },
    { encoding: "UTF-8 with a mark", bytes: Buffer.from("\uFEFFréécris l'écran\r\n", "utf8") },
  ])("reads a text saved as $encoding, from a file or from stdin", async ({ bytes }) => {
    const file = path.join(workDir, "demande.txt");
    await writeFile(file, bytes);

    const fromFile = await run({ file });
    pipeStdin(bytes);
    const fromStdin = await run({});

    expect(fromFile.stdout).toEqual(["[mock] réécris l'écran"]);
    expect(fromStdin.stdout).toEqual(["[mock] réécris l'écran"]);
  });

  it.each([
    {
      content: "an image",
      bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
    },
    {
      content: "accents in Windows-1252",
      bytes: Buffer.from("r\xe9\xe9cris l'\xe9cran", "latin1"),
    },
    // Plain letters in UTF-16 are valid UTF-8, with a zero after each.
    { content: "UTF-16 with no mark", bytes: Buffer.from("corrige le titre", "utf16le") },
  ])("sends nothing and says why, given $content", async ({ bytes }) => {
    const generate = vi.spyOn(MockProvider.prototype, "generate");
    const file = path.join(workDir, "demande.txt");
    await writeFile(file, bytes);

    const fromFile = await run({ file });
    pipeStdin(bytes);
    const fromStdin = await run({});
    const asJson = await run({ file, json: true });

    expect(generate).not.toHaveBeenCalled();
    expect([fromFile.code, fromStdin.code, asJson.code]).toEqual(
      Array.from({ length: 3 }, () => EXIT_CODES.INVALID_INPUT),
    );
    expect([...fromFile.stdout, ...fromStdin.stdout]).toEqual([]);
    expect(fromFile.stderr).toEqual([
      `Erreur : ${file} n'est pas un fichier texte, ou n'est pas enregistré en UTF-8. Rien n'a été envoyé. Enregistre-le en UTF-8, puis recommence.`,
    ]);
    expect(fromStdin.stderr).toEqual([
      "Erreur : Ce que Requigami a reçu n'est pas du texte en UTF-8. Rien n'a été envoyé. Enregistre ton texte en UTF-8 dans un fichier, puis donne-le avec --file.",
    ]);
    expect(JSON.parse(asJson.stdout[0] ?? "")).toMatchObject({
      ok: false,
      error: { code: "input.not_text", params: { path: file } },
    });
  });

  it.each<{
    source: string;
    prepare: () => RepromptCliOptions | Promise<RepromptCliOptions>;
  }>([
    {
      source: "empty piped stdin",
      prepare: () => {
        pipeStdin("  \n");
        return {};
      },
    },
    {
      source: "an interactive terminal and nothing else",
      prepare: () => {
        useInteractiveStdin();
        return {};
      },
    },
    {
      source: "an argument that holds only blanks",
      prepare: () => {
        useInteractiveStdin();
        return { text: " \n " };
      },
    },
    {
      source: "an empty clipboard",
      prepare: () => {
        clipboardMock.read.mockResolvedValue(" \n");
        return { clipboard: true };
      },
    },
    {
      source: "an empty file",
      prepare: async () => {
        const file = path.join(workDir, "vide.md");
        await writeFile(file, "\n", "utf8");
        return { file };
      },
    },
  ])("reports a missing request, without waiting, given $source", async ({ prepare }) => {
    const generate = vi.spyOn(MockProvider.prototype, "generate");

    const { code, stdout, stderr } = await run(await prepare());

    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([
      `Aucune entrée fournie. Utilise ${commandName()} --help pour voir les options.`,
    ]);
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("rp <text>: secrets", () => {
  const request = "Déploie sur staging avec API_KEY=abc123xyz puis préviens l'équipe";
  const githubLikeValue = `ghp_${"x".repeat(36)}`;

  it("refuses to send a detected secret and names each kind found", async () => {
    const generate = vi.spyOn(MockProvider.prototype, "generate");

    const { code, stdout, stderr } = await run({
      text: `Le jeton ${githubLikeValue} et API_KEY=abc123xyz ne marchent plus`,
    });

    expect(code).toBe(EXIT_CODES.SECRET_DETECTED);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([
      "Un secret potentiel a été détecté dans le texte.",
      "  - GitHub token",
      "  - generic secret",
      "Utilise --redact-secrets pour masquer automatiquement ou --force pour continuer.",
    ]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("names a kind once, however many secrets of that kind the text holds", async () => {
    const { code, stderr } = await run({
      text: `Le jeton ${githubLikeValue} remplace ghp_${"y".repeat(36)}`,
    });

    expect(code).toBe(EXIT_CODES.SECRET_DETECTED);
    expect(stderr).toEqual([
      "Un secret potentiel a été détecté dans le texte.",
      "  - GitHub token",
      "Utilise --redact-secrets pour masquer automatiquement ou --force pour continuer.",
    ]);
  });

  it("sends the text unchanged with --force", async () => {
    const { code, stdout, stderr } = await run({ text: request, force: true });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual([`[mock] ${request}`]);
    expect(stderr).toEqual([]);
  });

  it("masks the secret before the text leaves with --redact-secrets", async () => {
    const { code, stdout, stderr } = await run({ text: request, redactSecrets: true });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    // The name stays, so the rewrite still knows what was there.
    expect(stdout).toEqual([
      "[mock] Déploie sur staging avec API_KEY=[REDACTED] puis préviens l'équipe",
    ]);
    expect(stderr).toEqual([]);
  });

  it("keeps the secret out when --redact-secrets comes with --force", async () => {
    const { stdout } = await run({ text: request, redactSecrets: true, force: true });

    expect(stdout).toEqual([
      "[mock] Déploie sur staging avec API_KEY=[REDACTED] puis préviens l'équipe",
    ]);
  });

  it("masks each of several secrets and keeps the text between them", async () => {
    const { stdout } = await run({
      text: `Le jeton ${githubLikeValue} et API_KEY=abc123xyz ne marchent plus`,
      redactSecrets: true,
    });

    expect(stdout).toEqual(["[mock] Le jeton [REDACTED] et API_KEY=[REDACTED] ne marchent plus"]);
  });

  // An Anthropic key holds a 40-character run of mixed case and digits that
  // the "AWS secret key" pattern matches, and a generic API_KEY= secret's
  // value is the key it assigns: the matches overlap.
  const mixed = (length: number): string => "aB3".repeat(length).slice(0, length);
  it.each([
    { kind: "Anthropic", key: `sk-ant-${mixed(40)}`, masked: "[REDACTED]" },
    { kind: "OpenAI", key: `sk-${mixed(48)}`, masked: "[REDACTED]" },
    {
      kind: "assigned Anthropic",
      key: `API_KEY=sk-ant-${mixed(40)}`,
      masked: "API_KEY=[REDACTED]",
    },
  ])(
    "keeps the words that follow an $kind key when --redact-secrets masks it",
    async ({ key, masked }) => {
      const { code, stdout } = await run({
        text: `Use ${key} in the deploy script and keep the rest`,
        redactSecrets: true,
      });

      expect(code).toBe(EXIT_CODES.SUCCESS);
      expect(stdout).toEqual([`[mock] Use ${masked} in the deploy script and keep the rest`]);
    },
  );

  it("speaks the UI locale it is given", async () => {
    const { code, stderr } = await run({ text: request }, createTranslator("en"));

    expect(code).toBe(EXIT_CODES.SECRET_DETECTED);
    expect(stderr).toEqual([
      "A potential secret was detected in the text.",
      "  - generic secret",
      "Use --redact-secrets to redact it automatically or --force to continue.",
    ]);
  });
});

describe("rp <text>: --json", () => {
  it("prints one versioned envelope on stdout and nothing on stderr, whatever else is asked", async () => {
    const { code, stdout, stderr } = await run({
      text: "liste les dépendances",
      json: true,
      diff: true,
      explain: true,
      stats: true,
    });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toHaveLength(1);
    expect(JSON.parse(stdout.join("\n")) as unknown).toMatchObject({
      schemaVersion: 1,
      ok: true,
      result: {
        original: "liste les dépendances",
        rewritten: "[mock] liste les dépendances",
        provider: "mock",
        model: "mock-model",
        changes: ["Mock reformulation applied"],
        quality: { status: "good" },
        usage: { inputTokens: 10, outputTokens: 20, visibleOutputTokens: 20 },
      },
    });
    expect(stderr).toEqual([]);
  });

  it("reports an invalid option as an error envelope with its exit code", async () => {
    const { code, stdout, stderr } = await run({
      text: "corrige le titre",
      json: true,
      timeout: "bientôt",
    });

    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(JSON.parse(stdout.join("\n")) as unknown).toEqual({
      schemaVersion: 1,
      ok: false,
      error: {
        code: "runtime.option_invalid",
        params: { option: "timeout", expected: "positive_integer" },
        exitCode: EXIT_CODES.INVALID_INPUT,
      },
    });
    expect(stderr).toEqual([]);
  });

  it("reports a provider failure as an error envelope, without the provider's answer", async () => {
    mockProviderFailure(httpFailure(401, '{"error":"unknown x-api-key"}'));

    const { code, stdout, stderr } = await run({ text: "corrige le titre", json: true });

    expect(code).toBe(EXIT_CODES.AUTHENTICATION);
    expect(JSON.parse(stdout.join("\n")) as unknown).toEqual({
      schemaVersion: 1,
      ok: false,
      error: {
        code: "provider.authentication_failed",
        params: { provider: "Mock", httpStatus: 401 },
        exitCode: EXIT_CODES.AUTHENTICATION,
      },
    });
    expect(stderr).toEqual([]);
  });

  it("reports a missing request and a refused secret as JSON error envelopes", async () => {
    const generate = vi.spyOn(MockProvider.prototype, "generate");
    pipeStdin("  \n");

    const missing = await run({ json: true });
    const refused = await run({
      text: `Le jeton ghp_${"x".repeat(36)} et API_KEY=abc123xyz ne marchent plus`,
      json: true,
    });

    expect(missing.code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(JSON.parse(missing.stdout.join("\n")) as unknown).toEqual({
      schemaVersion: 1,
      ok: false,
      error: { code: "input.missing", exitCode: EXIT_CODES.INVALID_INPUT },
    });
    expect(missing.stderr).toEqual([]);
    expect(refused.code).toBe(EXIT_CODES.SECRET_DETECTED);
    expect(JSON.parse(refused.stdout.join("\n")) as unknown).toEqual({
      schemaVersion: 1,
      ok: false,
      error: {
        code: "input.secret_detected",
        params: { types: ["GitHub token", "generic secret"] },
        exitCode: EXIT_CODES.SECRET_DETECTED,
      },
    });
    expect(refused.stderr).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("rp <text>: what is printed around the prompt", () => {
  it("--diff prints a line diff of the request and the prompt instead of the prompt", async () => {
    const { code, stdout, stderr } = await run({
      text: "Corrige le titre\nGarde le style",
      diff: true,
    });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual(["- Corrige le titre\n+ [mock] Corrige le titre\n  Garde le style"]);
    expect(stderr).toEqual([]);
  });

  it.each([
    {
      change: "splits the request over more lines",
      text: "corrige le titre",
      rewritten: "Corrige le titre.\nNe change pas le style.",
      lines: ["- corrige le titre", "+ Corrige le titre.", "+ Ne change pas le style."],
    },
    {
      change: "merges the request into fewer lines",
      text: "corrige le titre\net le sous-titre",
      rewritten: "Corrige le titre et le sous-titre.",
      lines: ["- corrige le titre", "- et le sous-titre", "+ Corrige le titre et le sous-titre."],
    },
  ])("--diff shows every line when the prompt $change", async ({ text, rewritten, lines }) => {
    mockModelReply({ rewritten });

    const { stdout } = await run({ text, diff: true });

    expect(stdout.join("\n").split("\n")).toEqual(expect.arrayContaining(lines));
  });

  it("--diff compares the lines of a Windows file, not their endings", async () => {
    mockModelReply({ rewritten: "Corrige le titre.\nGarde le style" });

    const { stdout } = await run({ text: "Corrige le titre\r\nGarde le style", diff: true });

    expect(stdout).toEqual(["- Corrige le titre\n+ Corrige le titre.\n  Garde le style"]);
  });

  it("--explain keeps the prompt on stdout and lists the changes on stderr", async () => {
    const { stdout, stderr } = await run({ text: "corrige le titre", explain: true });

    expect(stdout).toEqual(["[mock] corrige le titre"]);
    expect(stderr).toEqual(["Modifications :\n> Mock reformulation applied"]);
  });

  it("--explain lists quality warnings with the changes rather than in a separate block", async () => {
    mockModelReply({
      rewritten: REVIEWED_PROMPT,
      changes: ["Page visée précisée"],
      warnings: [WARNING],
    });

    const { stdout, stderr } = await run({ text: "corrige le titre", explain: true });

    expect(stdout).toEqual([REVIEWED_PROMPT]);
    expect(stderr).toEqual([
      `Modifications :\n> Page visée précisée\n\nAvertissements :\n! ${WARNING}`,
    ]);
  });

  it("prints quality warnings on stderr, after the prompt", async () => {
    mockModelReply({ rewritten: REVIEWED_PROMPT, warnings: [WARNING] });

    const { code, stdout, stderr } = await run({ text: "corrige le titre" });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual([REVIEWED_PROMPT]);
    expect(stderr).toEqual(["", `${RULE}\nQualité à vérifier\n! ${WARNING}`]);
  });

  it("still shows quality warnings when --diff and --explain are combined", async () => {
    mockModelReply({
      rewritten: REVIEWED_PROMPT,
      changes: ["Page visée précisée"],
      warnings: [WARNING],
    });

    const { stdout, stderr } = await run({ text: "corrige le titre", diff: true, explain: true });

    expect(stdout).toEqual([`- corrige le titre\n+ ${REVIEWED_PROMPT}`]);
    expect(stderr).toEqual([
      `Modifications :\n> Page visée précisée\n\nAvertissements :\n! ${WARNING}`,
    ]);
  });

  it("--stats prints the usage of the run on stderr", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    const { stdout, stderr } = await run({ text: "corrige le titre", stats: true });

    expect(stdout).toEqual(["[mock] corrige le titre"]);
    expect(stderr).toEqual(["", stats({ input: 10, output: 20, quality: "Qualité correcte" })]);
  });

  it("--stats leaves the quality verdict to the warning block when there is one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    mockModelReply({ rewritten: REVIEWED_PROMPT, warnings: [WARNING] });

    const { stderr } = await run({ text: "corrige le titre", stats: true });

    expect(stderr).toEqual([
      "",
      `${RULE}\nQualité à vérifier\n! ${WARNING}`,
      "",
      stats({ input: 12, output: 34 }),
    ]);
  });

  it("--stats keeps the quality verdict when --explain lists the warnings", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    mockModelReply({
      rewritten: REVIEWED_PROMPT,
      changes: ["Page visée précisée"],
      warnings: [WARNING],
    });

    const { stderr } = await run({ text: "corrige le titre", explain: true, stats: true });

    expect(stderr).toEqual([
      `Modifications :\n> Page visée précisée\n\nAvertissements :\n! ${WARNING}`,
      "",
      stats({ input: 12, output: 34, quality: "Qualité à vérifier" }),
    ]);
  });

  it.each([
    { redirected: "2> notes.txt", terminals: { stdout: true, stderr: false } },
    { redirected: "> prompt.txt", terminals: { stdout: false, stderr: true } },
  ])("keeps the colours out of the file of $redirected", async ({ terminals }) => {
    vi.stubEnv("NO_COLOR", undefined);
    vi.stubEnv("TERM", "xterm-256color");
    for (const name of ["stdout", "stderr"] as const) {
      const stream = { isTTY: terminals[name] } as typeof process.stdout;
      vi.spyOn(process, name, "get").mockReturnValue(stream);
    }
    mockModelReply({ rewritten: REVIEWED_PROMPT, warnings: [WARNING] });

    const printed = await run({ text: "corrige le titre", diff: true, stats: true });
    const explained = await run({ text: "corrige le titre", diff: true, explain: true });

    for (const name of ["stdout", "stderr"] as const) {
      for (const text of [...printed[name], ...explained[name]].filter(Boolean)) {
        expect(text.includes("\u001B[")).toBe(terminals[name]);
      }
    }
  });

  it("prints the stats without --stats when the configuration asks for them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await writeUserConfig(JSON.stringify({ showStats: true }));

    const { stderr } = await run({ text: "corrige le titre" });

    expect(stderr).toEqual(["", stats({ input: 10, output: 20, quality: "Qualité correcte" })]);
  });

  it("--copy puts the rewritten prompt on the clipboard and says so on stderr", async () => {
    const clipboardContent = fakeClipboard();

    const { code, stdout, stderr } = await run({ text: "corrige le titre", copy: true });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(clipboardContent()).toBe("[mock] corrige le titre");
    expect(stdout).toEqual(["[mock] corrige le titre"]);
    expect(stderr).toEqual(["Résultat copié dans le presse-papiers."]);
  });

  it("copies without --copy when the configuration asks for it", async () => {
    const clipboardContent = fakeClipboard();
    await writeUserConfig(JSON.stringify({ copyAfterGeneration: true }));

    const { code, stdout, stderr } = await run({ text: "corrige le titre" });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(clipboardContent()).toBe("[mock] corrige le titre");
    expect(stdout).toEqual(["[mock] corrige le titre"]);
    expect(stderr).toEqual(["Résultat copié dans le presse-papiers."]);
  });

  it("keeps the printed prompt when the clipboard cannot be written", async () => {
    clipboardMock.write.mockRejectedValue(new Error("no clipboard utility installed"));

    const { code, stdout, stderr } = await run({ text: "corrige le titre", copy: true });

    expect(code).toBe(EXIT_CODES.GENERAL_ERROR);
    expect(stdout).toEqual(["[mock] corrige le titre"]);
    expect(stderr).toEqual(["Erreur : Impossible d'écrire dans le presse-papiers."]);
  });

  it("prints one JSON document when the clipboard cannot be written", async () => {
    clipboardMock.write.mockRejectedValue(new Error("no clipboard utility installed"));

    const { code, stdout, stderr } = await run({ text: "corrige", json: true, copy: true });

    expect(code).toBe(EXIT_CODES.GENERAL_ERROR);
    expect(stdout.map((document) => JSON.parse(document) as unknown)).toEqual([
      expect.objectContaining({ ok: true }),
    ]);
    expect(stderr).toEqual(["Erreur : Impossible d'écrire dans le presse-papiers."]);
  });

  it("--verbose names the profile the model chose", async () => {
    mockModelReply({ rewritten: "Analyse la trace d'erreur.", profile: "debug" });

    const { stdout, stderr } = await run({ text: "analyse cette erreur", verbose: true });

    expect(stdout).toEqual(["Analyse la trace d'erreur."]);
    expect(stderr).toEqual(["Profil détecté : debug"]);
  });
});

describe("rp <text>: --fail-on-quality", () => {
  it("exits successfully when the quality is good", async () => {
    const { code, stdout } = await run({ text: "corrige le titre", failOnQuality: true });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stdout).toEqual(["[mock] corrige le titre"]);
  });

  it.each([
    { verdict: "to review", reply: { warnings: [WARNING] }, heading: "Qualité à vérifier" },
    { verdict: "risky", reply: { finishReason: "length" }, heading: "Qualité risquée" },
  ])(
    "exits with the quality code once a prompt $verdict is printed",
    async ({ reply, heading }) => {
      mockModelReply({ rewritten: REVIEWED_PROMPT, ...reply });

      const { code, stdout, stderr } = await run({ text: "corrige le titre", failOnQuality: true });

      expect(code).toBe(EXIT_CODES.QUALITY_REVIEW);
      expect(stdout).toEqual([REVIEWED_PROMPT]);
      expect(stderr.join("\n")).toContain(heading);
    },
  );
});

describe("rp <text>: options and configuration", () => {
  it.each<{ problem: string; options: RepromptCliOptions; message: string }>([
    {
      problem: "a timeout that is not a number",
      options: { timeout: "bientôt" },
      message: "Le timeout doit être un entier strictement positif.",
    },
    {
      problem: "a zero timeout",
      options: { timeout: "0" },
      message: "Le timeout doit être un entier strictement positif.",
    },
    {
      problem: "a fractional timeout",
      options: { timeout: "1.5" },
      message: "Le timeout doit être un entier strictement positif.",
    },
    {
      problem: "a negative output limit",
      options: { maxOutputTokens: "-200" },
      message: "La limite de sortie doit être un entier strictement positif.",
    },
    {
      problem: "an unknown level",
      options: { level: "maximal" },
      message: "Niveau invalide : maximal. Choisis minimal, standard ou complete.",
    },
    {
      problem: "an unknown fidelity",
      options: { fidelity: "strct" },
      message: "Mode de fidélité invalide : strct. Choisis permissive, balanced ou strict.",
    },
    {
      problem: "an unknown profile",
      options: { profile: "poesie" },
      message: `Profil inconnu : poesie. « ${commandName()} profiles » liste ceux qui existent.`,
    },
  ])("rejects $problem before anything is sent", async ({ options, message }) => {
    const generate = vi.spyOn(MockProvider.prototype, "generate");

    const { code, stdout, stderr } = await run({ text: "corrige le titre", ...options });

    expect(code).toBe(EXIT_CODES.INVALID_INPUT);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([`Erreur : ${message}`]);
    expect(generate).not.toHaveBeenCalled();
  });

  it("gives the provider the output limit asked with --max-output-tokens", async () => {
    const generate = vi.spyOn(MockProvider.prototype, "generate");

    const { code } = await run({
      text: "corrige le titre",
      timeout: "45000",
      maxOutputTokens: "300",
    });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(generate.mock.calls[0]?.[0].maxOutputTokens).toBe(300);
  });

  it.each([
    { locale: "en", language: "English" },
    { locale: "fr", language: "français" },
  ] as const)(
    "--profile expert falls back to the language of the interface ($locale)",
    async ({ locale, language }) => {
      const generate = vi.spyOn(MockProvider.prototype, "generate");

      await run({ text: "portfolio", profile: "expert" }, createTranslator(locale));

      expect(generate.mock.calls[0]?.[0].userPrompt).toContain(
        `pour des mots communs à plusieurs langues : ${language}`,
      );
    },
  );

  it("names a configuration file it cannot parse", async () => {
    const file = await writeUserConfig("{ not json");

    const { code, stdout, stderr } = await run({ text: "corrige le titre" });

    expect(code).toBe(EXIT_CODES.INVALID_CONFIGURATION);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([
      `Erreur : Le fichier de configuration est invalide : ${file}. Corrige le fichier, ou repars de zéro avec « ${commandName()} init --reset ».`,
    ]);
  });

  it("keeps an explicit output language and lets auto cancel a configured one", () => {
    const config: Config = { ...DEFAULT_CONFIG, outputLanguage: "de" };

    expect(createCliRepromptInput("x", config, {}, {}).outputLanguage).toBe("de");
    expect(createCliRepromptInput("x", config, { outputLanguage: "en" }, {}).outputLanguage).toBe(
      "en",
    );
    expect(
      createCliRepromptInput("x", config, { outputLanguage: "auto" }, {}).outputLanguage,
    ).toBeUndefined();
  });

  it("keeps the configured model when --provider repeats the configured provider", () => {
    const config: Config = {
      ...DEFAULT_CONFIG,
      defaultProvider: "openai",
      defaultModel: "gpt-5-mini",
    };

    expect(createCliRepromptInput("x", config, { provider: "openai" }, {}).requestedModel).toBe(
      "gpt-5-mini",
    );
  });

  it.each(["", "   "])("reads --model %j as no model at all", (model) => {
    const config: Config = { ...DEFAULT_CONFIG, defaultModel: "claude-custom" };

    expect(createCliRepromptInput("x", config, { model }, {}).requestedModel).toBe("claude-custom");
  });
});

describe("rp <text>: provider failures", () => {
  const CREDIT_MESSAGE =
    "Le compte Mock n’a plus de crédit. Recharger le compte provider avant de réessayer.";

  it.each([
    {
      status: 401,
      body: '{"error":"unknown x-api-key"}',
      exitCode: EXIT_CODES.AUTHENTICATION,
      message: `La clé API Mock a été refusée. Lance « ${commandName()} auth login mock » ou vérifie la variable d’environnement correspondante.`,
    },
    {
      status: 429,
      body: '{"error":"unknown x-api-key"}',
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      message:
        "Mock limite temporairement les requêtes. Patienter quelques secondes, puis régénérer.",
    },
    {
      status: 429,
      body: '{"error":{"message":"You exceeded your current quota.","type":"insufficient_quota"}}',
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      message: CREDIT_MESSAGE,
    },
    {
      status: 400,
      body: '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
      exitCode: EXIT_CODES.PROVIDER_NETWORK,
      message: CREDIT_MESSAGE,
    },
  ])(
    "turns HTTP $status into advice, without the provider's answer: $body",
    async ({ status, body, exitCode, message }) => {
      mockProviderFailure(httpFailure(status, body));

      const { code, stdout, stderr } = await run({ text: "corrige le titre" });

      expect(code).toBe(exitCode);
      expect(stdout).toEqual([]);
      expect(stderr).toEqual([`Erreur : ${message}`]);
    },
  );

  it("names an unreachable provider, with the technical detail only under --verbose", async () => {
    mockProviderFailure(
      new RequigamiError("provider.request_failed", EXIT_CODES.PROVIDER_NETWORK, {
        params: { provider: "Mock" },
        detail: "getaddrinfo ENOTFOUND api.example.invalid",
      }),
    );

    const quiet = await run({ text: "corrige le titre" });
    const verbose = await run({ text: "corrige le titre", verbose: true });

    expect(quiet.code).toBe(EXIT_CODES.PROVIDER_NETWORK);
    expect(quiet.stderr).toEqual([NETWORK_MESSAGE]);
    expect(verbose.stderr).toEqual([NETWORK_MESSAGE, "getaddrinfo ENOTFOUND api.example.invalid"]);
  });

  it("stops waiting for the provider after --timeout milliseconds", async () => {
    vi.spyOn(MockProvider.prototype, "generate").mockImplementation(neverAnswers);

    const { code, stdout, stderr } = await run({ text: "corrige le titre", timeout: "20" });

    expect(code).toBe(EXIT_CODES.PROVIDER_NETWORK);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual(["Erreur : Le provider n’a pas répondu dans le délai de 20 ms."]);
  });

  it("names a provider it does not support", async () => {
    const { code, stderr } = await run({ text: "corrige le titre", provider: "nope" });

    expect(code).toBe(EXIT_CODES.INVALID_CONFIGURATION);
    expect(stderr).toEqual([
      `Erreur : Provider non supporté : nope. « ${commandName()} providers » liste ceux qui existent.`,
    ]);
  });

  it("falls back to a generic message for an unexpected failure", async () => {
    mockProviderFailure(new Error("socket hang up"));

    const { code, stdout, stderr } = await run({ text: "corrige le titre" });

    expect(code).toBe(EXIT_CODES.GENERAL_ERROR);
    expect(stdout).toEqual([]);
    expect(stderr).toEqual(["Erreur : Une erreur inattendue est survenue."]);
  });

  it("names the configured provider when a key is rejected and --provider was not given", async () => {
    await writeUserConfig(JSON.stringify({ defaultProvider: "mock" }));
    mockProviderFailure(httpFailure(401, '{"error":"unknown x-api-key"}'));

    const { code, stderr } = await run({ text: "corrige le titre", provider: undefined });

    expect(code).toBe(EXIT_CODES.AUTHENTICATION);
    expect(stderr).toEqual([
      `Erreur : La clé API Mock a été refusée. Lance « ${commandName()} auth login mock » ou vérifie la variable d’environnement correspondante.`,
    ]);
  });
});

describe("rp <text>: Ctrl+C during the request", () => {
  /** A request that Ctrl+C reaches, and the count of listeners it leaves behind. */
  function pressCtrlC(): { listeners: number[] } {
    const listeners = [process.listenerCount("SIGINT")];
    vi.spyOn(MockProvider.prototype, "generate").mockImplementation(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new DOMException("This operation was aborted", "AbortError"));
          });
          listeners.push(process.listenerCount("SIGINT"));
          process.emit("SIGINT");
          listeners.push(process.listenerCount("SIGINT"));
        }),
    );
    return { listeners };
  }

  it.each([{}, { json: true }])(
    "stops it, then ends the process as the signal does: %j",
    async (options) => {
      const kill = vi.spyOn(process, "kill").mockReturnValue(true);
      const { listeners } = pressCtrlC();
      const { code, stdout, stderr } = await run({ text: "relance le client", ...options });

      expect({ code, stdout, stderr }).toEqual({ code: 130, stdout: [], stderr: [] });
      expect(kill.mock.calls).toEqual([[process.pid, "SIGINT"]]);
      // The second Ctrl+C finds no one in its way: it ends the process at once.
      const [before = 0] = listeners;
      expect(listeners).toEqual([before, before + 1, before]);
    },
  );

  it("leaves the process alone when nobody pressed it", async () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    const before = process.listenerCount("SIGINT");
    await run({ text: "relance le client" });

    expect(kill).not.toHaveBeenCalled();
    expect(process.listenerCount("SIGINT")).toBe(before);
  });
});

describe("rp <text>: the tip about the terminal agents", () => {
  const TIP = `Nouveau : Ctrl+G dans Codex et Claude Code. Active-le avec « ${commandName()} agents ».`;
  let zshrc: string;

  /** A person at a terminal, with Codex installed and their own start-up file. */
  beforeEach(async () => {
    const bin = path.join(workDir, "bin");
    await mkdir(bin);
    await writeFile(path.join(bin, process.platform === "win32" ? "codex.cmd" : "codex"), "", {
      mode: 0o755,
    });
    zshrc = path.join(workDir, ".zshrc");
    await writeFile(zshrc, "export EDITOR=vim\n", "utf8");
    vi.stubEnv("PATH", bin);
    vi.stubEnv("SHELL", "/bin/zsh");
    vi.stubEnv("ZDOTDIR", undefined);
    for (const name of ["stdout", "stderr"] as const) {
      const terminal = { isTTY: true } as typeof process.stdout;
      vi.spyOn(process, name, "get").mockReturnValue(terminal);
    }
  });

  it("is given once, after a rewrite", async () => {
    const file = await writeUserConfig(JSON.stringify(DEFAULT_CONFIG));

    expect((await run({ text: "un texte" })).stderr).toContain(TIP);
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ cliAgentsTipShown: true });
    expect((await run({ text: "un texte" })).stderr).not.toContain(TIP);
  });

  it("does not create the configuration, whose absence says the setup is still to do", async () => {
    expect((await run({ text: "un texte" })).stderr).not.toContain(TIP);
    expect(existsSync(getConfigPath())).toBe(false);
  });

  it.each([
    { when: "the agent is connected already", options: {}, line: "codex() { VISUAL='rp edit'; }" },
    { when: "the output is JSON", options: { json: true }, line: "" },
    { when: "the agent itself is waiting", options: { skipAgentsTip: true }, line: "" },
  ])("stays silent when $when", async ({ options, line }) => {
    await writeUserConfig(JSON.stringify(DEFAULT_CONFIG));
    await writeFile(zshrc, `${line}\n`, "utf8");
    const { code, stderr } = await run({ text: "un texte", ...options });
    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stderr).not.toContain(TIP);
  });

  it("never fails a rewrite over a start-up file it cannot read", async () => {
    await writeUserConfig(JSON.stringify(DEFAULT_CONFIG));
    await writeFile(zshrc, Buffer.from([0xff, 0xfe, 0x61, 0x00]));
    const { code, stderr } = await run({ text: "un texte" });
    expect(code).toBe(EXIT_CODES.SUCCESS);
    expect(stderr).not.toContain(TIP);
  });
});
