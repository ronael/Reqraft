import { describe, expect, it } from "vitest";
import { parseResult } from "@/core/result-parser.js";
import { previewRewritten } from "@/core/stream-preview.js";

/** Feeds a payload one character at a time, as a real stream would. */
function previewAtEveryStep(payload: string): ReturnType<typeof previewRewritten>[] {
  return Array.from({ length: payload.length }, (_, index) =>
    previewRewritten(payload.slice(0, index + 1)),
  );
}

describe("previewRewritten", () => {
  it("waits while the envelope has not reached the field", () => {
    expect(previewRewritten("")).toEqual({ kind: "pending" });
    expect(previewRewritten("{")).toEqual({ kind: "pending" });
    expect(previewRewritten('{"chang')).toEqual({ kind: "pending" });
    expect(previewRewritten('{"rewritten"')).toEqual({ kind: "pending" });
    expect(previewRewritten('{"rewritten":')).toEqual({ kind: "pending" });
  });

  it("reads the prose out as it arrives", () => {
    expect(previewRewritten('{"rewritten":"Bonjour')).toEqual({
      kind: "envelope",
      text: "Bonjour",
    });
  });

  it("decodes newline escapes instead of showing them literally", () => {
    expect(previewRewritten('{"rewritten":"Objectif :\\n\\n- Domaine')).toEqual({
      kind: "envelope",
      text: "Objectif :\n\n- Domaine",
    });
  });

  it("decodes quotes and backslashes", () => {
    expect(previewRewritten('{"rewritten":"dis \\"ok\\" et C:\\\\Users')).toEqual({
      kind: "envelope",
      text: 'dis "ok" et C:\\Users',
    });
  });

  it("decodes unicode escapes", () => {
    expect(previewRewritten('{"rewritten":"caf\\u00e9')).toEqual({
      kind: "envelope",
      text: "café",
    });
  });

  it("stops at the end of the field, ignoring the rest of the envelope", () => {
    expect(previewRewritten('{"rewritten":"Fini","changes":["a"],"warnings":[]}')).toEqual({
      kind: "envelope",
      text: "Fini",
    });
  });

  it("never emits a half-decoded escape at a chunk boundary", () => {
    for (const step of previewAtEveryStep('{"rewritten":"a\\nb\\u00e9c"}')) {
      if (step.kind === "envelope") {
        expect(step.text).not.toContain("\\");
        expect(step.text).not.toContain("u00");
      }
    }
  });

  it("only ever grows, so the panel never flickers backwards", () => {
    const lengths = previewAtEveryStep('{"rewritten":"une phrase assez longue"}').flatMap((step) =>
      step.kind === "envelope" ? [step.text.length] : [],
    );

    for (let index = 1; index < lengths.length; index++) {
      expect(lengths[index]).toBeGreaterThanOrEqual(lengths[index - 1] ?? 0);
    }
  });

  it("falls back to raw text when the provider ignored the JSON instruction", () => {
    expect(previewRewritten("Voici le prompt reformulé")).toEqual({
      kind: "prose",
      text: "Voici le prompt reformulé",
    });
  });

  it.each(["`npm install` échoue, trouve la cause.", "```js\nlet a = 1;\n```\nAjoute un test."])(
    "shows a text that begins with code while it arrives: %j",
    (text) => {
      const steps = previewAtEveryStep(text);

      expect(steps.at(-1)).toEqual({ kind: "prose", text });
      expect(steps[Math.floor(text.length / 2)]?.kind).toBe("prose");
    },
  );

  it.each(["", "json", "markdown", "md", "text", "txt"])(
    "leaves out a fence named %j around the whole answer, as the result does",
    (name) => {
      const payload = `\`\`\`${name}\nCorrige le bug, puis lance :\n\`npm test\`\n\`\`\``;
      const { rewritten } = parseResult(payload);

      const shown = previewAtEveryStep(payload).flatMap((step) =>
        step.kind === "pending" ? [] : [step.text],
      );

      expect(shown.at(-1)?.trimEnd()).toBe(rewritten);
      for (const text of shown) expect(`${rewritten}\n`.startsWith(text)).toBe(true);
    },
  );

  // Nameless, the first fence may be around the whole answer: only another one,
  // with text after it, tells that it belongs to the text.
  it.each([
    "```\nnpm test\n```\nTrouve pourquoi il échoue.",
    "```markdown\nLance ceci :\n```sh\nnpm test\n```\nPuis corrige.\n```",
  ])("gives its first line back to a text made of blocks: %j", (payload) => {
    const shown = previewAtEveryStep(payload).flatMap((step) =>
      step.kind === "pending" ? [] : [step.text],
    );
    const whole = shown.findIndex((text) => text.startsWith("```"));

    expect(shown.at(-1)).toBe(parseResult(payload).rewritten);
    // Before that the text grows without its first line, then with it: once.
    for (const text of shown.slice(0, whole)) expect(payload).toContain(`\n${text}`);
    for (const text of shown.slice(whole)) expect(payload.startsWith(text)).toBe(true);
  });

  it.each(['```json\n{"rewritten":"Salut"}\n```', '```\n{"rewritten":"Salut"}\n```'])(
    "treats a fenced envelope as an envelope, never as prose: %j",
    (payload) => {
      const steps = previewAtEveryStep(payload);

      expect(steps.at(-1)).toEqual({ kind: "envelope", text: "Salut" });
      expect(steps.map((step) => step.kind)).not.toContain("prose");
    },
  );

  it("waits rather than leaking JSON when the fields arrive out of order", () => {
    expect(previewRewritten('{"changes":["une correction"],"rewri')).toEqual({ kind: "pending" });
  });

  it("never shows the plan a developed prompt starts with", () => {
    // The plan can name the field it precedes: quoted inside a JSON string, it
    // must not be taken for the field itself.
    const steps = previewAtEveryStep(
      '{"plan":"la langue de \\"rewritten\\" : français","rewritten":"Crée un site"}',
    );
    const shown = steps.flatMap((step) => (step.kind === "pending" ? [] : [step.text]));

    expect(shown.at(-1)).toBe("Crée un site");
    for (const text of shown) expect("Crée un site".startsWith(text)).toBe(true);
  });
});
