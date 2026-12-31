import type { RepromptResult } from "@/core/types.js";
import { ansi, ANSI, type AnsiStyleOptions } from "./ansi.js";
import { describeQualitySignal, visibleQualitySignals } from "./quality.js";
import { createTranslator, type Translator } from "@/i18n/translate.js";

const DEFAULT_TRANSLATOR = createTranslator("fr");

export type ResultViewMode = "result" | "diff" | "explain";

export function formatResultView(
  result: RepromptResult,
  view: ResultViewMode,
  t: Translator = DEFAULT_TRANSLATOR,
): string {
  switch (view) {
    case "diff":
      return formatDiff(result.original, result.rewritten);
    case "explain":
      return formatExplain(result, t);
    case "result":
      return result.rewritten;
  }
}

/** Line by line, whatever ends them: a file written on Windows is not all changes. */
export function formatDiff(
  original: string,
  rewritten: string,
  options: AnsiStyleOptions = {},
): string {
  const color = options.color ?? false;
  const originalLines = original.split(/\r?\n/);
  const rewrittenLines = rewritten.split(/\r?\n/);
  const output: string[] = [];
  const maxLines = Math.max(originalLines.length, rewrittenLines.length);

  for (let i = 0; i < maxLines; i++) {
    const originalLine = originalLines[i] ?? "";
    const rewrittenLine = rewrittenLines[i] ?? "";
    if (originalLine !== rewrittenLine) {
      output.push(ansi(`- ${originalLine}`, ANSI.danger, color));
      output.push(ansi(`+ ${rewrittenLine}`, ANSI.success, color));
    } else {
      output.push(ansi(`  ${originalLine}`, ANSI.dim, color));
    }
  }

  return output.join("\n");
}

export function formatExplain(
  result: Pick<RepromptResult, "changes"> & Partial<Pick<RepromptResult, "quality">>,
  t: Translator = DEFAULT_TRANSLATOR,
): string {
  const lines = [t("common.label", { label: t("explain.changes") })];
  for (const change of result.changes) {
    lines.push(`- ${change}`);
  }
  const signals = result.quality === undefined ? [] : visibleQualitySignals(result.quality);
  if (signals.length > 0) {
    lines.push("");
    lines.push(t("common.label", { label: t("explain.warnings") }));
    for (const signal of signals) {
      lines.push(`- ${describeQualitySignal(signal, t)}`);
    }
  }
  return lines.join("\n");
}
