import { describe, expect, it } from "vitest";
import { detectAlteredCodeBlocks } from "@/core/code-blocks.js";
import { assessDevelopment, assessFidelity } from "@/core/fidelity.js";
import type { QualitySignal } from "@/core/types.js";
import { describeQualitySignal } from "@/apps/cli/ui/quality.js";
import { BENCHMARK_DATASET } from "../../benchmark/cases/dataset.js";

const BLOCK = ["```js", "if (total > 100) {", "  applyDiscount(cart);", "}", "```"].join("\n");
const REQUEST = `explique ce que fait ce code\n\n${BLOCK}`;

const codes = (input: string, output: string) =>
  assessFidelity(input, output, "balanced", "standard").signals.map(({ code }) => code);

describe("code blocks of the request", () => {
  it("reports a block whose condition changed", () => {
    const output = `Explique ce que fait ce code :\n\n${BLOCK.replace("> 100", ">= 10")}`;

    expect(detectAlteredCodeBlocks(REQUEST, output)).toEqual(["if (total > 100) {"]);
    expect(codes(REQUEST, output)).toContain("altered_code_blocks");
  });

  it("reports a block that disappeared", () => {
    expect(detectAlteredCodeBlocks(REQUEST, "Explique ce code.")).toEqual(["if (total > 100) {"]);
  });

  it("names only the block that changed", () => {
    const other = "~~~\nconst port = 3000;\n~~~";
    const output = `${BLOCK}\n\n${other.replace("3000", "8080")}`;

    expect(detectAlteredCodeBlocks(`${BLOCK}\n\n${other}`, output)).toEqual(["const port = 3000;"]);
  });

  it.each([
    ["the same block", BLOCK],
    ["another language tag", BLOCK.replace("```js", "```javascript")],
    ["another fence", BLOCK.replaceAll("```", "~~~~")],
    ["Windows line endings and trailing spaces", BLOCK.replaceAll("\n", "  \r\n")],
    ["the block indented under a list item", `1. Lis :\n${BLOCK.replaceAll(/^/gm, "   ")}`],
    ["the code without its fence", BLOCK.split("\n").slice(1, -1).join("\n")],
  ])("accepts %s", (_, rewritten) => {
    expect(detectAlteredCodeBlocks(REQUEST, `Explique ce code :\n\n${rewritten}`)).toEqual([]);
  });

  it("compares the block given inside a list with the block given back alone", () => {
    const nested = `- mon code :\n${BLOCK.replaceAll(/^/gm, "    ")}`;

    expect(detectAlteredCodeBlocks(nested, BLOCK)).toEqual([]);
  });

  it("notices a change of indentation inside the block, which matters in some languages", () => {
    const python = "```python\nif ready:\n    run()\n    stop()\n```";

    expect(detectAlteredCodeBlocks(python, python.replace("    stop()", "stop()"))).toEqual([
      "if ready:",
    ]);
  });

  it.each([
    "salut on ce voi demin (enfin si t'es libre) ?",
    "- on ce voi demin ;\n- on parle du projet(s) ;",
  ])("leaves quoted prose to the rewrite: %s", (message) => {
    const request = `corrige ce message\n\`\`\`\n${message}\n\`\`\``;

    expect(detectAlteredCodeBlocks(request, "Salut, on se voit demain ?")).toEqual([]);
  });

  it("ignores a fence that is never closed", () => {
    expect(detectAlteredCodeBlocks("```js\nconst a = 1;\net corrige le titre", "Fais-le.")).toEqual(
      [],
    );
  });

  it("shortens a long first line without cutting a character in two", () => {
    const line = `const label = "${"👍".repeat(80)}";`;

    expect(detectAlteredCodeBlocks(`\`\`\`\n${line}\n\`\`\``, "rien")).toEqual([
      `const label = "${"👍".repeat(45)}…`,
    ]);
  });

  it("still applies when the profile develops the request, and only informs in permissive mode", () => {
    const find = (mode: "balanced" | "permissive") =>
      assessDevelopment(REQUEST, "Un plan complet.", mode).signals.find(
        ({ code }) => code === "altered_code_blocks",
      )?.severity;

    expect(find("balanced")).toBe("warning");
    expect(find("permissive")).toBe("info");
  });

  it("names the block in the terminal", () => {
    const signal: QualitySignal = {
      code: "altered_code_blocks",
      severity: "warning",
      params: { blocks: ["if (total > 100) {", "const port = 3000;"] },
    };

    expect(describeQualitySignal(signal)).toBe(
      "Blocs de code modifiés ou absents de la reformulation : if (total > 100) { · const port = 3000;",
    );
  });

  it("stays silent when a request of the corpus is copied", () => {
    const noisy = BENCHMARK_DATASET.filter(
      ({ input }) => detectAlteredCodeBlocks(input, input).length > 0,
    );

    expect(noisy).toEqual([]);
  });

  it("reads a long paste in a moment", () => {
    const log = Array.from({ length: 20_000 }, (_, line) => `  at step${String(line)} {`);
    const request = `\`\`\`\n${log.join("\n")}\n\`\`\``;
    const started = process.cpuUsage();
    detectAlteredCodeBlocks(request, [...log.slice(0, -1), "changed"].join("\n"));

    expect(process.cpuUsage(started).user / 1000).toBeLessThan(1000);
  });
});
