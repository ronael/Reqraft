import { describe, expect, it } from "vitest";
import { detectSecrets, hasSecrets } from "@/core/secret-detector.js";
import { redactSecrets } from "@/utils/redaction.js";

describe("secret detector", () => {
  it("detects GitHub token", () => {
    const matches = detectSecrets("token: ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0]?.type).toBe("GitHub token");
  });

  it("detects generic secret variable", () => {
    const matches = detectSecrets("API_KEY=sk-1234567890abcdef");
    expect(matches.length).toBeGreaterThan(0);
    const types = matches.map((m) => m.type);
    expect(types).toContain("generic secret");
  });

  it("detects private key", () => {
    const matches = detectSecrets("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----");
    expect(matches.length).toBeGreaterThan(0);
  });

  it("returns false for clean text", () => {
    expect(hasSecrets("bonjour comment vas tu")).toBe(false);
  });
});

function typesIn(input: string): string[] {
  return detectSecrets(input).map((match) => match.type);
}

describe("secret detector, AWS secret keys", () => {
  // The example key of the AWS documentation: 40 random base64 characters.
  const AWS_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
  // The same key without its only digit, as one real key in ~900 is.
  const AWS_SECRET_WITHOUT_DIGIT = "wJalrXUtnFEMI/KxMDENG/bPxRfiCYEXAMPLEKEY";

  // What a prompt written for a coding agent is made of.
  it.each([
    { kind: "a git SHA", input: "Revert 5b6eaa188532d6dd6c822626f67d37fa364eb8cd and rerun CI" },
    {
      kind: "a deep file path",
      input: "Fix /Users/dev/Projects/Requigami/src/apps/desktop/renderer/capsule/App.tsx",
    },
    { kind: "a 40-character path", input: "Split Sources/App/Features/Settings/ViewModels in two" },
    {
      kind: "a GitHub file URL",
      input: "See https://github.com/ronael/Requigami/blob/main/src/core/secret-detector.ts#L14",
    },
    {
      kind: "a GitHub commit URL",
      input: "https://github.com/ronael/Requigami/commit/5b6eaa188532d6dd6c822626f67d37fa364eb8cd",
    },
    { kind: "a long identifier", input: "Rename handleProviderConfigurationChangeRequest" },
    {
      kind: "a lockfile integrity hash",
      input:
        "integrity: sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==",
    },
  ])("does not take $kind for a secret", ({ input }) => {
    expect(detectSecrets(input)).toEqual([]);
  });

  it("finds a realistic key on its own", () => {
    expect(typesIn(`The key ${AWS_SECRET} stopped working`)).toEqual(["AWS secret key"]);
    expect(detectSecrets(`"${AWS_SECRET}"`)[0]?.value).toBe(AWS_SECRET);
  });

  it("finds both halves of a credentials file", () => {
    const credentials = [
      "[default]",
      "aws_access_key_id = AKIAIOSFODNN7EXAMPLE",
      `aws_secret_access_key = ${AWS_SECRET}`,
    ].join("\n");
    expect(typesIn(credentials)).toEqual(["AWS access key", "AWS secret key"]);
  });

  it.each([
    `AWS_SECRET_ACCESS_KEY=${AWS_SECRET_WITHOUT_DIGIT}`,
    `aws_secret_access_key = ${AWS_SECRET_WITHOUT_DIGIT}`,
    `{ "SecretAccessKey": "${AWS_SECRET_WITHOUT_DIGIT}" }`,
    `secretAccessKey: '${AWS_SECRET_WITHOUT_DIGIT}'`,
  ])("finds a key with no digit under its label: %s", (input) => {
    expect(detectSecrets(input).map(({ type, value }) => ({ type, value }))).toEqual([
      { type: "AWS secret key", value: AWS_SECRET_WITHOUT_DIGIT },
    ]);
  });

  it("names a labelled key once, not once per pattern", () => {
    expect(typesIn(`AWS_SECRET_ACCESS_KEY=${AWS_SECRET}`)).toEqual(["AWS secret key"]);
  });
});

describe("secret detector, overlapping patterns", () => {
  // Patterns run from the most precise to the most generic. Mixed case and
  // digits, as real keys have: the AWS pattern only sees such runs.
  const MIXED_40 = `${"aB3".repeat(13)}x`;
  const MIXED_48 = "aB3".repeat(16);

  it.each([
    { kind: "an Anthropic key", input: `sk-ant-${MIXED_40}`, type: "Anthropic API key" },
    { kind: "an OpenAI key", input: `sk-${MIXED_48}`, type: "OpenAI API key" },
  ])("names $kind once, without the AWS-shaped run inside it", ({ input, type }) => {
    expect(typesIn(input)).toEqual([type]);
  });

  it("names an assigned key by its own kind only", () => {
    // The assignment's value is the Anthropic key, seen less precisely.
    expect(typesIn(`API_KEY=sk-ant-${MIXED_40}`)).toEqual(["Anthropic API key"]);
  });

  it("keeps the generic secret whose value holds a precise key and more", () => {
    expect(typesIn(`API_KEY="sk-ant-${MIXED_40} backup"`)).toEqual([
      "Anthropic API key",
      "generic secret",
    ]);
  });

  it("keeps a match that only partly overlaps a more precise one", () => {
    // The Anthropic key stops at the slash; the AWS-shaped run goes on.
    expect(typesIn(`sk-ant-${"aB3".repeat(10)}aB/Cd4Ef5G`)).toEqual([
      "Anthropic API key",
      "AWS secret key",
    ]);
  });
});

/**
 * Keys built at run time, so that no complete key sits in the source: secret
 * scanners would take these fixtures for leaks.
 */
function alphanumeric(length: number): string {
  return "aB3dE5fG7h".repeat(Math.ceil(length / 10)).slice(0, length);
}

function armour(edge: "BEGIN" | "END", label: string, suffix = ""): string {
  return ["-----", edge, " ", label, "PRIVATE KEY", suffix, "-----"].join("");
}

function located(input: string): { type: string; value: string }[] {
  return detectSecrets(input).map(({ type, value }) => ({ type, value }));
}

describe("secret detector, key formats", () => {
  it.each([
    {
      kind: "an OpenAI project key",
      key: `sk-proj-${alphanumeric(40)}_${alphanumeric(20)}-${alphanumeric(30)}`,
      type: "OpenAI API key",
    },
    {
      kind: "an OpenAI service account key",
      key: `sk-svcacct-${alphanumeric(60)}`,
      type: "OpenAI API key",
    },
    { kind: "an OpenAI admin key", key: `sk-admin-${alphanumeric(60)}`, type: "OpenAI API key" },
    { kind: "a legacy OpenAI key", key: `sk-${alphanumeric(48)}`, type: "OpenAI API key" },
    {
      kind: "an Anthropic key",
      key: `sk-ant-api03-${alphanumeric(80)}`,
      type: "Anthropic API key",
    },
    {
      kind: "an Anthropic admin key",
      key: `sk-ant-admin01-${alphanumeric(80)}`,
      type: "Anthropic API key",
    },
    { kind: "a classic GitHub token", key: `ghp_${alphanumeric(36)}`, type: "GitHub token" },
    {
      kind: "a fine-grained GitHub token",
      key: `github_pat_${alphanumeric(22)}_${alphanumeric(59)}`,
      type: "GitHub token",
    },
    { kind: "an AWS access key", key: "AKIAIOSFODNN7EXAMPLE", type: "AWS access key" },
    { kind: "a temporary AWS access key", key: "ASIAIOSFODNN7EXAMPLE", type: "AWS access key" },
    {
      kind: "a Slack bot token",
      key: ["xoxb", "2718281828", "3141592653", alphanumeric(24)].join("-"),
      type: "Slack token",
    },
    {
      kind: "a Slack user token",
      key: ["xoxp", "2718281828", alphanumeric(32)].join("-"),
      type: "Slack token",
    },
    { kind: "a Stripe live key", key: `sk_live_${alphanumeric(24)}`, type: "Stripe API key" },
    { kind: "a Stripe restricted key", key: `rk_live_${alphanumeric(24)}`, type: "Stripe API key" },
    { kind: "a Google API key", key: `AIza${alphanumeric(35)}`, type: "Google API key" },
    { kind: "a DeepSeek key", key: `sk-${"0a1b2c3d".repeat(4)}`, type: "DeepSeek API key" },
    {
      kind: "a JWT",
      key: ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiJhZGEifQ", alphanumeric(43)].join("."),
      type: "JWT",
    },
  ])("finds $kind, whole and under its own name", ({ key, type }) => {
    expect(located(`Use ${key} for the deploy`)).toEqual([{ type, value: key }]);
  });

  it.each([
    [`Authorization: Bearer ${alphanumeric(24)}`, alphanumeric(24), "access token"],
    [
      `curl -H "authorization: bearer v2.${alphanumeric(20)}=="`,
      `v2.${alphanumeric(20)}==`,
      "access token",
    ],
    [
      "DATABASE_URL=postgres://admin:hunter2@db.example.com/app",
      "hunter2",
      "password in an address",
    ],
    ["clone https://ada:s3cr3t%21@git.example.com/app.git", "s3cr3t%21", "password in an address"],
  ])("finds the secret alone in %s", (input, value, type) => {
    expect(located(input)).toEqual([{ type, value }]);
  });

  it.each([
    "Authorization: Bearer <token>",
    "Authorization: Bearer $ACCESS_TOKEN",
    "send the token as a Bearer authentication header",
    "postgres://postgres:postgres@localhost:5432/app",
    "mysql://user:password@localhost/app",
    "postgres://app:${DB_PASSWORD}@db/app",
    "http://localhost:3000/@vite/client",
    "git@github.com:ada/app.git",
  ])("finds no secret in %s, which only shows where one goes", (input) => {
    expect(detectSecrets(input)).toEqual([]);
  });

  it("leaves a test-mode Stripe key and an unsigned JWT alone", () => {
    expect(detectSecrets(`sk_test_${alphanumeric(24)}`)).toEqual([]);
    expect(detectSecrets("eyJhbGciOiJub25lIn0.eyJzdWIiOiJhZGEifQ.")).toEqual([]);
  });
});

describe("secret detector, assignments", () => {
  it.each([
    { input: "DB_PASSWORD=hunter2", value: "hunter2" },
    { input: "JWT_SECRET=hunter2", value: "hunter2" },
    { input: "GITHUB_TOKEN=hunter2", value: "hunter2" },
    { input: "OPENAI_API_KEY=hunter2", value: "hunter2" },
    { input: "export OPENAI_API_KEY=hunter2", value: "hunter2" },
    { input: "MYSQL_ROOT_PASSWD = hunter2", value: "hunter2" },
    { input: "stripe.apiKey=hunter2", value: "hunter2" },
    { input: "AWS_ACCESS_KEY=hunter2", value: "hunter2" },
    { input: "PRIVATE_KEY=hunter2", value: "hunter2" },
    { input: "accessToken: 'hunter2'", value: "hunter2" },
    { input: 'client-secret: "hunter2"', value: "hunter2" },
    { input: 'PASSWORD="correct horse battery"', value: "correct horse battery" },
    { input: "https://example.com/callback?token=abc123", value: "abc123" },
  ])("finds the value of $input, without its name or quotes", ({ input, value }) => {
    expect(located(input)).toEqual([{ type: "generic secret", value }]);
  });

  it("takes any other value after =, a number included, but not an empty one", () => {
    expect(located("PASSWORD=1234")).toEqual([{ type: "generic secret", value: "1234" }]);
    expect(located("TOKEN=a")).toEqual([{ type: "generic secret", value: "a" }]);
    expect(detectSecrets('TOKEN=\nPASSWORD=""')).toEqual([]);
  });

  // After `name:`, an unquoted value may be the rest of a sentence.
  it.each([
    { input: "password: hunter2!x", value: "hunter2!x" },
    { input: "password: hunter2!x.", value: "hunter2!x." },
    { input: "api_key: abcd1234efgh", value: "abcd1234efgh" },
    { input: "token: abcdefghijklmnopq", value: "abcdefghijklmnopq" },
    { input: 'password: "hunter"', value: "hunter" },
  ])("takes $input as a secret", ({ input, value }) => {
    expect(located(input)).toEqual([{ type: "generic secret", value }]);
  });

  it.each([
    "Password: please reset it",
    "secret: abcdefgh",
    "Refresh token: rotated daily.",
    "Password: incorrect.",
    "Token: expired, try again",
  ])("takes %s for prose", (input) => {
    expect(detectSecrets(input)).toEqual([]);
  });

  it.each(["if (token == null) return", "tokens.map(token => token.id)", "Token::new(name)"])(
    "does not take a comparison or a path for an assignment: %s",
    (input) => {
      expect(detectSecrets(input)).toEqual([]);
    },
  );
});

describe("secret detector, secret names", () => {
  // The secret word has to end the name, as a word of its own.
  it.each([
    "DB_PASSWORD",
    "JWT_SECRET",
    "GITHUB_TOKEN",
    "OPENAI_API_KEY",
    "SECRET_KEY",
    "AWS_SECRET_ACCESS_KEY",
    "client_secret",
    "refresh_token",
    "apiKey",
    "accessToken",
    "password",
    "secretKey",
    "JWTSecret",
    "DB_PWD",
    "MYSQL_PWD",
  ])("takes %s for the name of a secret", (name) => {
    expect(located(`${name}=hunter2`)).toEqual([{ type: "generic secret", value: "hunter2" }]);
  });

  it.each([
    "max_tokens",
    "TOKENIZERS_PARALLELISM",
    "TOKEN_TTL",
    "token_count",
    "password_hint",
    "secretary",
  ])("does not take %s for the name of a secret", (name) => {
    expect(detectSecrets(`${name}=hunter2`)).toEqual([]);
  });

  // `PWD` and `OLDPWD` are the directories the shell sets.
  it.each(["max_tokens=1024", "TOKENIZERS_PARALLELISM=false", "PWD=/home/me", "OLDPWD=/home/me"])(
    "finds no secret in the setting %s",
    (input) => {
      expect(detectSecrets(input)).toEqual([]);
    },
  );
});

describe("secret detector, values that stand for a secret", () => {
  // sonarjs takes several of these for hard-coded passwords: telling them
  // apart from real ones is what this test is about.
  /* eslint-disable sonarjs/no-hardcoded-passwords */
  it.each([
    "API_KEY=$OPENAI_API_KEY",
    "SECRET=${SECRET}",
    "TOKEN=%GITHUB_TOKEN%",
    "apiKey: process.env.API_KEY",
    'API_KEY = os.environ["API_KEY"]',
    "DB_PASSWORD=env('DB_PASSWORD')",
    "token = ENV['TOKEN']",
    "password = None",
    "PASSWORD=NULL",
    "secret: nil",
    "TOKEN=undefined",
    "SECRET=false",
    'PASSWORD="<your-password>"',
    "TOKEN={token}",
    'password: "{{ db_password }}"',
    "API_KEY=****",
    "API_KEY=xxxxxxxx",
    'DB_PASSWORD="[REDACTED]"',
    // The punctuation that closes the sentence or the statement is not part
    // of what the value stands for.
    "password = None.",
    "token = null;",
    "api_key: <your-api-key>.",
  ])("finds no secret in %s", (input) => {
    expect(detectSecrets(input)).toEqual([]);
  });
  /* eslint-enable sonarjs/no-hardcoded-passwords */

  it("still takes a number followed by a full stop for a secret, and redacts both", () => {
    expect(located("PASSWORD=1234.")).toEqual([{ type: "generic secret", value: "1234." }]);
    expect(redactSecrets("PASSWORD=1234.")).toBe("PASSWORD=[REDACTED]");
  });

  it("still finds a precise key written as a placeholder's content", () => {
    const key = `sk-ant-${alphanumeric(40)}`;

    expect(located(`API_KEY="<${key}>"`)).toEqual([{ type: "Anthropic API key", value: key }]);
  });
});

describe("secret detector, private keys", () => {
  // The last line is AWS-shaped too: it belongs to the key all the same.
  const BODY = [
    alphanumeric(64),
    alphanumeric(64),
    "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  ].join("\n");

  it.each(["", "RSA ", "EC ", "DSA ", "OPENSSH ", "ENCRYPTED "])(
    "takes a whole %sPRIVATE KEY block, body included",
    (label) => {
      const block = [armour("BEGIN", label), BODY, armour("END", label)].join("\n");

      expect(located(`before\n${block}\nafter`)).toEqual([{ type: "private key", value: block }]);
      expect(redactSecrets(`before\n${block}\nafter`)).toBe("before\n[REDACTED]\nafter");
    },
  );

  it("takes a whole PGP PRIVATE KEY BLOCK", () => {
    const block = [armour("BEGIN", "PGP ", " BLOCK"), BODY, armour("END", "PGP ", " BLOCK")].join(
      "\n",
    );

    expect(located(`before\n${block}\nafter`)).toEqual([{ type: "private key", value: block }]);
    expect(redactSecrets(`before\n${block}\nafter`)).toBe("before\n[REDACTED]\nafter");
  });

  it("redacts to the end of the text when the END line is missing", () => {
    const truncated = [armour("BEGIN", "OPENSSH "), BODY, "and the rest of the prompt"].join("\n");

    expect(redactSecrets(`Here is my key:\n${truncated}`)).toBe("Here is my key:\n[REDACTED]");
  });

  it("does not end a block on the END line of another kind of key", () => {
    const mismatched = [armour("BEGIN", "RSA "), BODY, armour("END", "EC "), "after"].join("\n");

    expect(redactSecrets(mismatched)).toBe("[REDACTED]");
  });
});

describe("secret detector, ordinary text", () => {
  const MARKDOWN_ABOUT_TOKENS = [
    "## Tokens",
    "",
    "Every request carries an **access token** in the `Authorization` header.",
    "Tokens expire after one hour; the refresh token lasts thirty days.",
    "",
    "- Refresh token: rotated daily.",
    "- Never log a token, a password or an API key.",
  ].join("\n");

  it.each([
    "token-based auth",
    "reset your password",
    "Password: see below",
    "the API key rotation policy",
    "secret santa",
    "We use JWT tokens",
    MARKDOWN_ABOUT_TOKENS,
  ])("finds no secret in %s", (input) => {
    expect(detectSecrets(input)).toEqual([]);
  });
});

describe("secret detector, performance", () => {
  // About a megabyte each, shaped to make a backtracking pattern stall, and
  // a text holding sixty thousand secrets for the overlap check.
  it.each([
    { kind: "a run of one letter", input: "a".repeat(1_000_000) },
    { kind: "a run of equals signs", input: "=".repeat(1_000_000) },
    { kind: "a run of base64", input: "QUJDRGVmZ2gxMjM0+/".repeat(55_556) },
    { kind: "a name made of secret words", input: "token".repeat(200_000) },
    { kind: "a run of JWT headers", input: "eyJ".repeat(333_334) },
    { kind: "a run of short words", input: "a.".repeat(500_000) },
    { kind: "a run of addresses", input: "a://".repeat(250_000) },
    { kind: "a run of bearers", input: "Bearer ".repeat(142_858) },
    { kind: "an armour that never closes", input: armour("BEGIN", "").repeat(37_000) },
    {
      kind: "a value of punctuation before a letter",
      input: `password: ${"!".repeat(1_000_000)}x`,
    },
    { kind: "a text full of secrets", input: "PASSWORD=s3cr3t ".repeat(62_500) },
  ])("redacts $kind in well under half a second", ({ input }) => {
    const start = performance.now();
    redactSecrets(input);
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(500);
  });
});

describe("redaction", () => {
  it("replaces detected secrets with placeholder", () => {
    const redacted = redactSecrets("API_KEY=secret123 et PASSWORD=motdepasse");
    expect(redacted).toContain("[REDACTED]");
    expect(redacted).not.toContain("secret123");
    expect(redacted).not.toContain("motdepasse");
  });

  it.each([
    // sonarjs takes the expected text for a hard-coded password; it is the
    // placeholder that replaced one.
    // eslint-disable-next-line sonarjs/no-hardcoded-passwords
    { input: 'PASSWORD="correct horse battery" then', redacted: 'PASSWORD="[REDACTED]" then' },
    { input: "password: 'hunter2!x' then", redacted: "password: '[REDACTED]' then" },
    {
      input: "DB_PASSWORD=hunter2 and JWT_SECRET=s3cr3t",
      redacted: "DB_PASSWORD=[REDACTED] and JWT_SECRET=[REDACTED]",
    },
    { input: "Set `GITHUB_TOKEN=abc123` first", redacted: "Set `GITHUB_TOKEN=[REDACTED]` first" },
    {
      input: "https://example.com/callback?token=abc123",
      redacted: "https://example.com/callback?token=[REDACTED]",
    },
  ])("masks only the value of $input", ({ input, redacted }) => {
    expect(redactSecrets(input)).toBe(redacted);
  });

  it("merges a key and the value that holds it into one placeholder", () => {
    const key = `sk-ant-${alphanumeric(40)}`;

    expect(redactSecrets(`API_KEY="${key} backup" then`)).toBe('API_KEY="[REDACTED]" then');
  });
});
