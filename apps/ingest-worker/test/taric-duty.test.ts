import { describe, expect, it } from "vitest";
import { evaluateDuty } from "../../api/src/customs/duty/evaluate.js";
import { type DutyExpr, DutyExprSchema } from "../../api/src/customs/duty/model.js";
import { fromDecimal } from "../../api/src/customs/duty/rational.js";
import { decimalOf, parseTaricDuty } from "../src/eu/taric-duty.js";
import samples from "./fixtures/taric/duty-samples-2026-12.json";

const net100kg = { measure: "mass", unit: "100kg", qualifier: "net" } as const;
const pct = (p: string): DutyExpr => ({ op: "adValorem", pct: p });
const eur = (amount: string, per: object): DutyExpr =>
  ({ op: "specific", amount, currency: "EUR", per, perQuantity: "1" }) as DutyExpr;

/** Real duty texts from the archived December 2026 extract (fixture), and what they mean. */
const EXPECTED: [string, DutyExpr | "unparsed"][] = [
  ["0.000 % ", pct("0")],
  ["10.200 % + 93.100 EUR DTN ", { op: "sum", terms: [pct("10.2"), eur("93.1", net100kg)] }],
  ["30.900 EUR DTN ", eur("30.9", net100kg)],
  ["268.000 EUR TNE ", eur("268", { measure: "mass", unit: "t", qualifier: "net" })],
  ["27.000 EUR HLT ", eur("27", { measure: "volume", unit: "hl", qualifier: "none" })],
  ["0.740 EUR KGM ", eur("0.74", { measure: "mass", unit: "kg", qualifier: "net" })],
  ["4.480 EUR NAR ", eur("4.48", { measure: "count", unit: "item", qualifier: "none" })],
  ["0.000 EUR MIL ", eur("0", { measure: "count", unit: "1000items", qualifier: "none" })],
  ["NIHIL ", { op: "free" }],
  ["6.700 % MAX 35.150 EUR DTN ", { op: "clamp", expr: pct("6.7"), max: eur("35.15", net100kg) }],
  [
    "18.400 % MIN 22.000 EUR DTN MAX 24.000 EUR DTN ",
    { op: "clamp", expr: pct("18.4"), min: eur("22", net100kg), max: eur("24", net100kg) },
  ],
  [
    "0.000 % MIN 1.300 EUR DTN G ",
    {
      op: "clamp",
      expr: pct("0"),
      min: eur("1.3", { measure: "mass", unit: "100kg", qualifier: "gross" }),
    },
  ],
  [
    "0.000 % + 45.100 EUR DTN MAX 18.900 % + 16.500 EUR DTN ",
    {
      op: "clamp",
      expr: { op: "sum", terms: [pct("0"), eur("45.1", net100kg)] },
      max: { op: "sum", terms: [pct("18.9"), eur("16.5", net100kg)] },
    },
  ],
  // Not representable yet: each must stay unknown, never become a number.
  ["Cond:  B cert: C-644 (29):; B cert: Y-929 (29):; B (09):", "unparsed"],
  ["7.600 % + EA ", "unparsed"],
  ["0.000 % + EA MAX 18.700 % +ADSZ ", "unparsed"],
  ["1.750 EUR ASV X ", "unparsed"],
  ["0.050 EUR DTN Z ", "unparsed"],
  ["0.000 % + 6.580 EUR DTN E ", "unparsed"],
  ["52.470 EUC DTN ", "unparsed"],
  ["2.000 EUR ", "unparsed"],
  ["NAR  ", "unparsed"],
  ["4.500 % + 22.550 EUR DTN MAX 9.400 % + 8.250 EUR DTN MAX 35.150 EUR DTN ", "unparsed"],
];

describe("TARIC duty texts (eu/taric-duty.ts)", () => {
  it.each(EXPECTED)("parses %j", (text, expected) => {
    const sample = samples.samples.find((s) => s.duty === text);
    expect(sample, `fixture row for ${JSON.stringify(text)}`).toBeDefined();
    const got = parseTaricDuty(text);
    if (expected === "unparsed") expect(got).toEqual({ op: "unparsed", raw: text });
    else expect(got).toEqual(expected);
  });

  it("every fixture text parses to a valid expression whose numbers are all in the source text", () => {
    const numbers = (e: DutyExpr): string[] => {
      switch (e.op) {
        case "adValorem":
          return [e.pct];
        case "specific":
          return [e.amount];
        case "sum":
        case "max":
        case "min":
          return e.terms.flatMap(numbers);
        case "clamp":
          return [e.expr, e.min, e.max].flatMap((x) => (x ? numbers(x) : []));
        default:
          return [];
      }
    };
    for (const s of samples.samples) {
      expect(s.extractedText.split(" | ")[9]).toBe(s.duty);
      const e = parseTaricDuty(s.duty);
      expect(DutyExprSchema.safeParse(e).success).toBe(true);
      const sourceNumbers = [...s.duty.matchAll(/\d[\d,]*\.\d+/g)].map((m) => decimalOf(m[0]));
      for (const n of numbers(e)) expect(sourceNumbers).toContain(n);
    }
  });

  it("keeps every component: a compound duty evaluates to the sum of its parts", () => {
    const e = parseTaricDuty("10.200 % + 93.100 EUR DTN ");
    const r = evaluateDuty(e, {
      customsValueMinor: 100_000n,
      currency: "EUR",
      quantity: 1,
      netWeightGrams: 200_000,
      fxRates: { EUR: 1 },
    });
    // 10.2% of EUR 1,000.00 = 10,200 cents; 93.10 EUR x 2 (200 kg) = 18,620 cents.
    expect(r.lo).toEqual(r.hi);
    expect(r.missing).toEqual([]);
    expect(r.lo).toEqual(fromDecimal(10_200 + 18_620));
  });

  it("reads numbers exactly, thousands separators included", () => {
    expect(decimalOf("2,138.400")).toBe("2138.4");
    expect(decimalOf("0.000")).toBe("0");
    expect(decimalOf("12.000")).toBe("12");
    expect(decimalOf("1.2.3")).toBeNull();
  });
});
