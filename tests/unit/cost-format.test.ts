import { describe, expect, it } from "vitest";
import { costFormat } from "@/apps/desktop/renderer/settings/cost-format.js";

/** Intl writes no-break spaces, which nobody wants to read in an expectation. */
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, " ");

const fr = costFormat("fr", (key) => key);
const en = costFormat("en", (key) => key);

describe("the amounts of the Costs tab", () => {
  it.each([
    [undefined, "settings.costs.unknown", "settings.costs.unknown"],
    [0, "0 $", "$0"],
    [0.00002, "< 0,0001 $", "< $0.0001"],
    [0.0032, "0,0032 $", "$0.0032"],
    [0.01, "0,01 $", "$0.01"],
    [0.999, "1,00 $", "$1.00"],
    [1234.5, "1 234,50 $", "$1,234.50"],
  ])("writes a sum of %s dollars", (amount, french, english) => {
    expect(plain(fr.sum(amount))).toBe(french);
    expect(en.sum(amount)).toBe(english);
  });

  it("gives every request the same decimals, so that a column of them lines up", () => {
    expect([0, 0.00002, 0.0032, 0.0305, 1.1].map((cost) => en.request(cost))).toEqual([
      "$0",
      "< $0.0001",
      "$0.0032",
      "$0.0305",
      "$1.1000",
    ]);
  });
});

describe("the dates of the Costs tab", () => {
  it("follows each language, and the French first of the month", () => {
    expect([fr.month("2027-01"), en.month("2027-01")]).toEqual(["janvier 2027", "January 2027"]);
    expect(fr.day("2027-01-01")).toBe("vendredi 1er janvier");
    expect(fr.day("2027-01-11")).toBe("lundi 11 janvier");
    expect(fr.date("2027-01-01")).toBe("1er janvier 2027");
    expect(en.day("2027-01-01")).toBe("Friday, January 1");
    expect(en.date("2027-01-21")).toBe("January 21, 2027");
  });

  it("keeps the hour and the day of the place a request was sent from", () => {
    expect(fr.time("2027-01-14T23:59:08-10:00")).toBe("23:59");
    expect(fr.time("2027-01-14T08:00:00-10:00")).toBe("08:00");
    expect(plain(en.time("2027-01-14T00:05:00+13:00"))).toBe("12:05 AM");
  });
});
