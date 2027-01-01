import { useMemo } from "react";
import { useLocale, useT, type Translate, type UiLocale } from "../shared/i18n.js";

/** How the Costs tab writes its amounts, its counts and its dates. */
export interface CostFormat {
  /** A day, a model or a month: to the cent, or closer when it is worth less. */
  sum: (dollars: number | undefined) => string;
  /** One request, a fraction of a cent: the same decimals on every line. */
  request: (dollars: number | undefined) => string;
  number: (value: number) => string;
  /** « 1 request », « 12 requests »: the plural is the same key with `Plural`. */
  count: (key: string, count: number) => string;
  seconds: (milliseconds: number) => string;
  /** `2027-01` → January 2027 */
  month: (month: string) => string;
  /** `2027-01-14` → Thursday, January 14 */
  day: (date: string) => string;
  /** `2027-01-14` → Jan 14 */
  shortDay: (date: string) => string;
  /** `2027-01-14` → January 14, 2027 */
  date: (date: string) => string;
  /** When a request was sent, on the clock of the place it was sent from. */
  time: (timestamp: string) => string;
}

const CENT = 0.01;
/** The smallest amount written: under it, a cost is only said to be lower. */
const SMALLEST = 0.0001;

export function costFormat(locale: UiLocale, t: Translate): CostFormat {
  const plural = new Intl.PluralRules(locale);
  const number = (value: number, options?: Intl.NumberFormatOptions): string =>
    new Intl.NumberFormat(locale, options).format(value);
  const dollars = (amount: number, fewest: number, most: number): string =>
    number(amount, {
      style: "currency",
      currency: "USD",
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: fewest,
      maximumFractionDigits: most,
    });
  const cost = (amount: number | undefined, fewest: number, most: number): string => {
    if (amount === undefined) return t("settings.costs.unknown");
    if (amount === 0) return dollars(0, 0, 0);
    if (amount < SMALLEST) return `< ${dollars(SMALLEST, 4, 4)}`;
    return dollars(amount, fewest, most);
  };
  const day = (timestamp: string, options: Intl.DateTimeFormatOptions): string => {
    const written = new Intl.DateTimeFormat(locale, options).format(wallClock(timestamp));
    // « 1er janvier »: the only day French does not write as a bare number.
    return locale === "fr" ? written.replace(/(?<!\d)1 (?=\p{L})/u, "1er ") : written;
  };

  return {
    sum: (amount) => cost(amount, 2, amount !== undefined && amount < CENT ? 4 : 2),
    request: (amount) => cost(amount, 4, 4),
    number: (value) => number(value),
    count: (key, count) =>
      t(plural.select(count) === "one" ? key : `${key}Plural`, { count: number(count) }),
    seconds: (milliseconds) => `${number(milliseconds / 1000, { maximumFractionDigits: 1 })} s`,
    month: (month) => day(`${month}-01`, { month: "long", year: "numeric" }),
    day: (date) => day(date, { weekday: "long", day: "numeric", month: "long" }),
    shortDay: (date) => day(date, { day: "numeric", month: "short" }),
    date: (date) => day(date, { dateStyle: "long" }),
    time: (timestamp) => day(timestamp, { hour: "numeric", minute: "2-digit" }),
  };
}

/**
 * What the clock showed, whatever the offset: a request sent at 9:30 from
 * another country stays at 9:30, on the day it counts for.
 */
function wallClock(timestamp: string): Date {
  return new Date(timestamp.includes("T") ? timestamp.slice(0, 19) : `${timestamp}T12:00:00`);
}

export function useCostFormat(): CostFormat {
  const { locale } = useLocale();
  const t = useT();
  return useMemo(() => costFormat(locale ?? "en", t), [locale, t]);
}
