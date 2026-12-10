import { describe, expect, it } from "vitest";
import {
  convertMoney,
  divRoundHalfAwayFromZero,
  getCurrencyDecimals,
  money,
  percentOf,
  shareOut,
  stripIncludedVat,
} from "../src/customs/money.js";

describe("money & exact minor-unit math", () => {
  it("resolves currency decimals (0 for JPY/KRW, 2 for others)", () => {
    expect(getCurrencyDecimals("EUR")).toBe(2);
    expect(getCurrencyDecimals("USD")).toBe(2);
    expect(getCurrencyDecimals("CHF")).toBe(2);
    expect(getCurrencyDecimals("JPY")).toBe(0);
    expect(getCurrencyDecimals("krw")).toBe(0);
  });

  it("constructs MoneyOutput and rejects non-integer amounts", () => {
    expect(money(1999, "eur")).toEqual({ amount: 1999, currency: "EUR", decimals: 2 });
    expect(money(15000, "JPY")).toEqual({ amount: 15000, currency: "JPY", decimals: 0 });
    expect(() => money(19.99, "EUR")).toThrow(RangeError);
  });

  it("rounds half-away-from-zero for positive and negative BigInts", () => {
    expect(divRoundHalfAwayFromZero(5n, 2n)).toBe(3n);
    expect(divRoundHalfAwayFromZero(-5n, 2n)).toBe(-3n);
    expect(divRoundHalfAwayFromZero(4n, 2n)).toBe(2n);
    expect(divRoundHalfAwayFromZero(1n, 3n)).toBe(0n);
    expect(divRoundHalfAwayFromZero(2n, 3n)).toBe(1n);
    expect(() => divRoundHalfAwayFromZero(1n, 0n)).toThrow(RangeError);
  });

  it("computes exact percentages using BigInt arithmetic", () => {
    expect(percentOf(21200, 19)).toBe(4028);
    expect(percentOf(10000, 2.9)).toBe(290);
    expect(percentOf(10000, 8.1)).toBe(810);
    expect(percentOf(10000, 16.5)).toBe(1650);
    expect(percentOf(10000, 0)).toBe(0);
    expect(percentOf(0, 19)).toBe(0);
  });

  it("strips included origin VAT while preserving net + vatStripped === gross", () => {
    // 108.10 CHF gross at 8.1% VAT -> 100.00 CHF net + 8.10 CHF VAT
    const ch = stripIncludedVat(10810, 8.1);
    expect(ch).toEqual({ net: 10000, vatStripped: 810 });
    expect(ch.net + ch.vatStripped).toBe(10810);

    // 119.00 EUR gross at 19% VAT -> 100.00 EUR net + 19.00 EUR VAT
    const de = stripIncludedVat(11900, 19);
    expect(de).toEqual({ net: 10000, vatStripped: 1900 });

    // Odd minor-unit amount invariant check
    for (const gross of [1, 99, 1234, 19999, 25001]) {
      const res = stripIncludedVat(gross, 8.1);
      expect(res.net + res.vatStripped).toBe(gross);
    }

    // 0% VAT returns original amount unchanged
    expect(stripIncludedVat(5000, 0)).toEqual({ net: 5000, vatStripped: 0 });
  });

  it("converts minor units across currencies including 2-decimal <-> 0-decimal", () => {
    const fx = { EUR: 1, USD: 1.08, JPY: 165, CHF: 0.94 };
    expect(convertMoney(10000, "EUR", "EUR", fx)).toBe(10000);
    expect(convertMoney(10000, "EUR", "USD", fx)).toBe(10800);
    // 100.00 EUR -> 16,500 JPY (0 decimals)
    expect(convertMoney(10000, "EUR", "JPY", fx)).toBe(16500);
    // 16,500 JPY -> 100.00 EUR (10000 cents)
    expect(convertMoney(16500, "JPY", "EUR", fx)).toBe(10000);
    expect(convertMoney(0, "EUR", "USD", fx)).toBe(0);
    expect(() => convertMoney(100, "EUR", "ZZZ", fx)).toThrow(/Missing FX rate/);
    expect(() => convertMoney(100, "ZZZ", "EUR", fx)).toThrow(/Missing FX rate/);
  });

  it("allocates totals proportionally with shareOut() without remainder drift", () => {
    expect(shareOut(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(shareOut(100, [2, 1, 1])).toEqual([50, 25, 25]);
    expect(shareOut(10, [1, 2, 3])).toEqual([2, 3, 5]);
    expect(shareOut(0, [10, 20, 30])).toEqual([0, 0, 0]);
    expect(shareOut(100, [])).toEqual([]);
    // Zero weights fall back to equal distribution
    expect(shareOut(10, [0, 0, 0])).toEqual([4, 3, 3]);
    // Negative total preserves sign and sum
    expect(shareOut(-100, [1, 1, 1])).toEqual([-34, -33, -33]);

    // Sum invariant across awkward prime totals and weights
    for (const total of [1, 7, 13, 99, 1001, 2000]) {
      const weights = [17, 29, 53, 11];
      const parts = shareOut(total, weights);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    }

    expect(() => shareOut(100, [-1, 2])).toThrow(RangeError);
  });
});
