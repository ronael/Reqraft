import { describe, expect, it } from "vitest";
import {
  parseResult,
  resolveDetectedProfileId,
  stripMarkdownFences,
} from "@/core/result-parser.js";

describe("stripMarkdownFences", () => {
  it("removes json fences", () => {
    const text = '```json\n{"rewritten":"hello"}\n```';
    expect(stripMarkdownFences(text)).toBe('{"rewritten":"hello"}');
  });

  it("keeps plain text", () => {
    expect(stripMarkdownFences("hello")).toBe("hello");
  });

  it("removes fences without a language tag", () => {
    expect(stripMarkdownFences('```\n{"rewritten":"hello"}\n```')).toBe('{"rewritten":"hello"}');
  });

  it("removes single-line fences", () => {
    expect(stripMarkdownFences('```{"a":1}```')).toBe('{"a":1}');
    expect(stripMarkdownFences("```Corrige le bug.```")).toBe("Corrige le bug.");
  });

  it.each([
    "```js\nlet a = 1;\n```",
    "```c++ title=a\nint a = 1;\n```",
    "```\nerreur 42\n```\nCorrige cette erreur.",
    "```\nlet a = 1;\n```\nAjoute un test, puis :\n```\nnpm test\n```",
    "```js\nlet a = 1;\n```\nAjoute un test, puis :\n```sh\nnpm test\n```",
  ])("keeps the fences of a text made of code: %j", (text) => {
    expect(stripMarkdownFences(text)).toBe(text);
    expect(parseResult(text)).toMatchObject({ rewritten: text, format: "raw" });
  });

  it.each(["markdown", "md", "text", "txt"])(
    "removes a fence named %s from around the whole answer",
    (name) => {
      const inFence = `\`\`\`${name}\nCorrige le bug.\n\`\`\``;

      expect(stripMarkdownFences(inFence)).toBe("Corrige le bug.");
      expect(parseResult(inFence)).toMatchObject({ rewritten: "Corrige le bug.", format: "raw" });
    },
  );

  it("removes a fence that its answer copied from the request, longer than those of the code", () => {
    const text = "Corrige :\n```js\nlet a = 1;\n```";

    expect(stripMarkdownFences(`\`\`\`\`\n${text}\n\`\`\`\``)).toBe(text);
  });

  it("loses nothing of a text that begins like the name of a fence", () => {
    expect(stripMarkdownFences("```texte à corriger```")).toBe("texte à corriger");
    expect(stripMarkdownFences("```json à corriger```")).toBe("json à corriger");
  });

  it("keeps a fence named after prose when another one stands inside", () => {
    const text = "```text\nerreur 42\n```\nCorrige, puis lance :\n```sh\nnpm test\n```";

    expect(stripMarkdownFences(text)).toBe(text);
  });

  it("keeps an empty fence untouched", () => {
    expect(stripMarkdownFences("``````")).toBe("``````");
    expect(stripMarkdownFences("```   ```")).toBe("```   ```");
  });

  it("stays linear on an unterminated fence", () => {
    // The former regex combined `\s*\n?` with a lazy `[\s\S]*?` and an end
    // anchor, which backtracked quadratically. This input took seconds then.
    const payload = "```json" + "\n".repeat(6400) + "x```".repeat(64000) + "x";

    const start = performance.now();
    const result = stripMarkdownFences(payload);
    const elapsed = performance.now() - start;

    expect(result).toBe(payload);
    expect(elapsed).toBeLessThan(500);
  });
});

describe("parseResult", () => {
  it("parses valid JSON", () => {
    const result = parseResult('{"rewritten":"Bonjour","changes":[],"warnings":[]}');
    expect(result.rewritten).toBe("Bonjour");
    expect(result.format).toBe("structured");
  });

  it("parses fenced JSON", () => {
    const result = parseResult('```json\n{"rewritten":"Salut","changes":["a"],"warnings":[]}\n```');
    expect(result.rewritten).toBe("Salut");
    expect(result.changes).toContain("a");
  });

  it("parses fenced JSON whose text holds a block of code", () => {
    const rewritten = "Corrige :\n```js\nlet a = 1;\n```";

    const result = parseResult(`\`\`\`json\n${JSON.stringify({ rewritten })}\n\`\`\``);

    expect(result).toMatchObject({ rewritten, format: "structured" });
  });

  it("falls back on invalid JSON", () => {
    const result = parseResult("just some text");
    expect(result.rewritten).toBe("just some text");
    expect(result.format).toBe("raw");
    expect(result.modelWarnings).toEqual([]);
  });

  it("reads the profile field the auto prompt asks for", () => {
    const result = parseResult('{"rewritten":"Salut","profile":"frontend","warnings":[]}');
    expect(result.profile).toBe("frontend");
  });

  it("leaves profile undefined when the response omits it", () => {
    const result = parseResult('{"rewritten":"Salut","warnings":[]}');
    expect(result.profile).toBeUndefined();
  });

  it("drops the plan a developed prompt starts with", () => {
    const result = parseResult('{"plan":"français ; cas A","rewritten":"Crée un site"}');

    expect(result).toEqual({
      rewritten: "Crée un site",
      profile: undefined,
      changes: [],
      modelWarnings: [],
      format: "structured",
    });
  });
});

describe("parseResult on malformed side fields", () => {
  it.each([
    ["null", []],
    ["42", []],
    ['{"note":"a"}', []],
    ['"  "', []],
    ['"une note"', ["une note"]],
    ['["une note", 3, null, "", " ", ["b"], "une autre"]', ["une note", "une autre"]],
  ])("keeps the answer and the usable strings when a list is %s", (list, expected) => {
    const result = parseResult(`{"rewritten":"Bonjour","changes":${list},"warnings":${list}}`);

    expect(result).toMatchObject({
      rewritten: "Bonjour",
      changes: expected,
      modelWarnings: expected,
      format: "structured",
    });
  });

  it.each(["3", "null", '["frontend"]'])("counts a profile written %s as absent", (profile) => {
    const result = parseResult(`{"rewritten":"Bonjour","profile":${profile}}`);

    expect(result.format).toBe("structured");
    expect(result.profile).toBeUndefined();
  });

  it.each(['{"rewritten":""}', '{"rewritten":null,"warnings":["a"]}'])(
    "finds nothing to show in %s",
    (text) => {
      expect(parseResult(text)).toMatchObject({ rewritten: "", format: "structured" });
    },
  );

  // Not the envelope that was asked for: it may be the rewritten text itself.
  it.each(['{"changes":["a"]}', '{"rewritten":["a"]}'])("keeps %s as it came", (text) => {
    expect(parseResult(text)).toMatchObject({ rewritten: text, format: "raw" });
  });
});

describe("resolveDetectedProfileId", () => {
  it("accepts any profile offered to the model, and reports no fallback", () => {
    for (const id of ["clean", "code", "frontend", "web-design", "debug", "review", "writing"]) {
      expect(resolveDetectedProfileId(id)).toEqual({ profileId: id, fellBack: false });
    }
  });

  it("falls back to the fixed default when the field is missing", () => {
    expect(resolveDetectedProfileId(undefined)).toEqual({ profileId: "clean", fellBack: true });
  });

  it("falls back to the fixed default on a hallucinated id, rather than trusting it", () => {
    expect(resolveDetectedProfileId("marketing")).toEqual({ profileId: "clean", fellBack: true });
  });

  it("falls back on a built-in the model was not offered", () => {
    expect(resolveDetectedProfileId("expert")).toEqual({ profileId: "clean", fellBack: true });
  });
});

describe("parseResult on degenerate output", () => {
  it("keeps the answer when the model keeps talking after its JSON", () => {
    // Reproduces a real gpt-5-mini run: a valid envelope, then the model
    // looping on filler. Parsing all-or-nothing threw the answer away and
    // surfaced the whole transcript as the result.
    const chatter = " continuous.".repeat(400);
    const result = parseResult(
      `{"rewritten":"Avant de commencer, dis-moi si tu es capable.","profile":"clean","changes":[],"warnings":[]}` +
        ` PMID: N/A?> I see an extra trailing text—Oops.${chatter} STOP.`,
    );

    expect(result.format).toBe("structured");
    expect(result.rewritten).toBe("Avant de commencer, dis-moi si tu es capable.");
    expect(result.rewritten).not.toContain("continuous");
    expect(result.profile).toBe("clean");
  });

  it("does not end the object on a brace inside the rewritten text", () => {
    const result = parseResult('{"rewritten":"Utilise {{ handlebars }} ici","warnings":[]}');
    expect(result.rewritten).toBe("Utilise {{ handlebars }} ici");
    expect(result.format).toBe("structured");
  });

  it("does not end the object on an escaped quote", () => {
    const result = parseResult('{"rewritten":"Il a dit \\"oui\\" hier","warnings":[]}  trailing');
    expect(result.rewritten).toBe('Il a dit "oui" hier');
    expect(result.format).toBe("structured");
  });

  it("still falls back to raw when there is no object at all", () => {
    const result = parseResult("juste du texte, aucun JSON");
    expect(result.format).toBe("raw");
    expect(result.rewritten).toBe("juste du texte, aucun JSON");
  });
});
