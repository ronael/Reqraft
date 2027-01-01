import { useState, type CSSProperties } from "react";
import type { DesktopUsage } from "@/apps/desktop/shared/ipc-contract.js";
import { useT } from "../shared/i18n.js";
import { useCostFormat } from "./cost-format.js";

type Day = DesktopUsage["summary"]["days"][number];

/** The days named under the bars: one a week. */
const DAYS_BETWEEN_TICKS = 7;

interface CostsChartProps {
  month: string;
  /** The days with a request, in order; never empty. */
  days: readonly Day[];
}

/**
 * What each day of the month cost, one bar a day.
 *
 * Without an amount anywhere, as with a model of the person's own machine, the
 * bars count the requests instead. The label names the highest bar, and the one
 * under the pointer: no scale to read on the side. The list of requests gives
 * the same figures day by day, for whoever does not see or point at the bars.
 */
export function CostsChart({ month, days }: Readonly<CostsChartProps>): React.JSX.Element {
  const t = useT();
  const format = useCostFormat();
  const [pointed, setPointed] = useState<string | null>(null);

  const isPriced = days.some((day) => (day.costUsd ?? 0) > 0);
  const sizeOf = (day: Day): number => (isPriced ? (day.costUsd ?? 0) : day.requests);
  const highest = days.reduce((top, day) => (sizeOf(day) > sizeOf(top) ? day : top));
  const named = days.find((day) => day.date === pointed) ?? highest;
  const requests = format.count("settings.costs.requests", named.requests);

  const length = daysIn(month);
  const calendar = dates(month, length);
  const label = t(isPriced ? "settings.costs.costByDay" : "settings.costs.requestsByDay", {
    value: isPriced ? format.sum(highest.costUsd) : format.number(highest.requests),
    day: format.day(highest.date),
  });

  return (
    <div className="costs-chart" role="img" aria-label={label}>
      <div
        className="costs-plot"
        onPointerLeave={() => {
          setPointed(null);
        }}
      >
        {calendar.map((date) => {
          const day = days.find((candidate) => candidate.date === date);
          return (
            <span
              key={date}
              className={date === named.date ? "costs-slot costs-slot-named" : "costs-slot"}
              onPointerEnter={() => {
                setPointed(day === undefined ? null : date);
              }}
            >
              {day !== undefined && (
                <span
                  className="costs-bar"
                  style={{ height: percentage(sizeOf(day) / sizeOf(highest)) }}
                />
              )}
            </span>
          );
        })}
        <span
          className="costs-callout"
          style={
            { "--costs-at": percentage((dayNumber(named.date) - 0.5) / length) } as CSSProperties
          }
        >
          <strong>{isPriced ? format.sum(named.costUsd) : requests}</strong>{" "}
          {format.shortDay(named.date)}
          {isPriced && ` · ${requests}`}
        </span>
      </div>
      <div className="costs-ticks">
        {calendar.map((date, index) => (
          <span key={date}>{index % DAYS_BETWEEN_TICKS === 0 && index + 1}</span>
        ))}
      </div>
    </div>
  );
}

function daysIn(month: string): number {
  const [year, index] = month.split("-").map(Number);
  // The day before the first of the next month.
  return new Date(year ?? 0, index ?? 0, 0).getDate();
}

function dates(month: string, length: number): string[] {
  return Array.from({ length }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
}

function dayNumber(date: string): number {
  return Number(date.slice(8));
}

function percentage(share: number): string {
  return `${String(share * 100)}%`;
}
