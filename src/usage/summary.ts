import { dayOf, type UsageRecord } from "./record.js";

export interface UsageTotals {
  requests: number;
  /** What the requests with a known cost add up to; undefined when none has one. */
  costUsd: number | undefined;
  /**
   * Those that may have cost something nobody can tell: a model without a known
   * price, or an answer that was interrupted. A request that failed is not one
   * of them, providers do not charge for it.
   */
  unpriced: number;
  inputTokens: number;
  outputTokens: number;
}

export interface UsageDay extends UsageTotals {
  /** `2027-01-14` */
  date: string;
  /** Oldest first. */
  records: UsageRecord[];
}

export interface UsageModel extends UsageTotals {
  provider: string;
  model: string;
}

export interface UsageSummary {
  total: UsageTotals;
  /** Only the days with a request, in order. */
  days: UsageDay[];
  /** The one that cost the most first. */
  models: UsageModel[];
}

export function summarizeUsage(month: readonly UsageRecord[]): UsageSummary {
  const days = groupBy(month, (record) => dayOf(record.at));
  const models = groupBy(month, ({ provider, model }) => JSON.stringify([provider, model]));

  return {
    total: addUp(month),
    days: [...days]
      .map(([date, records]) => ({ date, records, ...addUp(records) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    models: [...models.values()]
      .flatMap((records) => {
        const [first] = records;
        if (first === undefined) return [];
        return [{ provider: first.provider, model: first.model, ...addUp(records) }];
      })
      .sort((a, b) => (b.costUsd ?? 0) - (a.costUsd ?? 0) || b.requests - a.requests),
  };
}

function groupBy(
  records: readonly UsageRecord[],
  keyOf: (record: UsageRecord) => string,
): Map<string, UsageRecord[]> {
  const groups = new Map<string, UsageRecord[]>();
  for (const record of records) {
    const key = keyOf(record);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [record]);
    else group.push(record);
  }
  return groups;
}

function addUp(records: readonly UsageRecord[]): UsageTotals {
  const sum = (amount: (record: UsageRecord) => number | undefined): number =>
    records.reduce((total, record) => total + (amount(record) ?? 0), 0);

  const unpriced = records.filter(isUnpriced).length;
  const isKnown = unpriced === 0 || records.some((record) => record.costUsd !== undefined);

  return {
    requests: records.length,
    costUsd: isKnown ? sum((record) => record.costUsd) : undefined,
    unpriced,
    inputTokens: sum((record) => record.inputTokens),
    outputTokens: sum((record) => record.outputTokens),
  };
}

function isUnpriced({ costUsd, outcome }: UsageRecord): boolean {
  return costUsd === undefined && outcome !== "failed";
}
