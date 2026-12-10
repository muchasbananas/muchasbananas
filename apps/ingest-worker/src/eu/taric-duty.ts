/**
 * TARIC duty expressions, as the TARIC extracts write them ("2.900 % ", "10.200 % + 93.100 EUR
 * DTN ", "18.400 % MIN 22.000 EUR DTN MAX 24.000 EUR DTN "), parsed into duty expressions
 * (apps/api/src/customs/duty/model.ts).
 *
 * Only what can be represented exactly is parsed. Everything else becomes `unparsed` (quoted as
 * unknown, never as 0): conditional duties ("Cond: ..."), agricultural components (EA, EAR, ADSZ,
 * ADSZR, ADFM, ADFMR), units the model has no input for (ASV, MTK, HMT, DAP, ...), qualifiers
 * other than gross and none, and any currency other than EUR.
 *
 * Grammar (one component is "N %" or "N EUR UNIT [QUALIFIER]"):
 *   expr := sum [" MIN " sum] [" MAX " sum]
 *   sum  := component (" + " component)*
 * "MIN" sets a floor and "MAX" a ceiling on the main sum (TARIC duty expression ids 15 and 17).
 */
import type { DutyExpr, Unit } from "../../../api/src/customs/duty/model.js";

/** TARIC measurement units the model can evaluate, with the quantity per one unit. */
const UNITS: Record<string, { per: Omit<Unit, "qualifier">; perQuantity: string }> = {
  KGM: { per: { measure: "mass", unit: "kg" }, perQuantity: "1" },
  DTN: { per: { measure: "mass", unit: "100kg" }, perQuantity: "1" },
  TNE: { per: { measure: "mass", unit: "t" }, perQuantity: "1" },
  HLT: { per: { measure: "volume", unit: "hl" }, perQuantity: "1" },
  LTR: { per: { measure: "volume", unit: "l" }, perQuantity: "1" },
  NAR: { per: { measure: "count", unit: "item" }, perQuantity: "1" },
  NPR: { per: { measure: "count", unit: "pair" }, perQuantity: "1" },
  MIL: { per: { measure: "count", unit: "1000items" }, perQuantity: "1" },
};

/**
 * TARIC measurement unit qualifiers the model can evaluate. Mass without a qualifier is net mass
 * (TARIC quantities are net unless qualified, e.g. "G" gross).
 */
const QUALIFIERS: Record<string, Unit["qualifier"]> = { G: "gross" };

const NUMBER = /^\d{1,3}(,\d{3})*(\.\d+)?$|^\d+(\.\d+)?$/;

/** "2,138.400" -> "2138.4"; "2.900" -> "2.9"; "0.000" -> "0". */
export function decimalOf(text: string): string | null {
  if (!NUMBER.test(text)) return null;
  const plain = text.replace(/,/g, "");
  if (!plain.includes(".")) return plain.replace(/^0+(?=\d)/, "");
  const trimmed = plain.replace(/0+$/, "").replace(/\.$/, "");
  return trimmed.replace(/^0+(?=\d)/, "");
}

function component(text: string): DutyExpr | null {
  const tokens = text.trim().split(/\s+/);
  const [amount, second, unitCode, qualifier, ...rest] = tokens;
  if (amount === undefined || rest.length > 0) return null;
  const value = decimalOf(amount);
  if (value === null) return null;
  if (second === "%" && unitCode === undefined) return { op: "adValorem", pct: value };
  if (second !== "EUR" || unitCode === undefined) return null;
  const unit = UNITS[unitCode];
  if (!unit) return null;
  let q: Unit["qualifier"] = unit.per.measure === "mass" ? "net" : "none";
  if (qualifier !== undefined) {
    const mapped = QUALIFIERS[qualifier];
    if (mapped === undefined || unit.per.measure !== "mass") return null;
    q = mapped;
  }
  return {
    op: "specific",
    amount: value,
    currency: "EUR",
    per: { ...unit.per, qualifier: q },
    perQuantity: unit.perQuantity,
  };
}

function sum(text: string): DutyExpr | null {
  const parts = text.split(" + ").map(component);
  if (parts.some((p) => p === null)) return null;
  const terms = parts as DutyExpr[];
  return terms.length === 1 ? (terms[0] ?? null) : { op: "sum", terms };
}

/**
 * Parses a TARIC duty text. "NIHIL" is a nil duty. A flat amount with no unit ("3.000 EUR ", the
 * low-value duty and the handling fee) is per item of the customs declaration, a count the line
 * inputs do not give, so it stays unparsed: the engine applies those two at parcel level.
 */
export function parseTaricDuty(raw: string): DutyExpr {
  const text = raw.trim().replace(/\s+/g, " ");
  const unparsed: DutyExpr = { op: "unparsed", raw };
  if (text === "NIHIL") return { op: "free" };
  const m = /^(.+?)(?: MIN (.+?))?(?: MAX (.+))?$/.exec(text);
  if (!m?.[1]) return unparsed;
  const main = sum(m[1]);
  const min = m[2] === undefined ? undefined : sum(m[2]);
  const max = m[3] === undefined ? undefined : sum(m[3]);
  if (main === null || min === null || max === null) return unparsed;
  if (min === undefined && max === undefined) return main;
  return {
    op: "clamp",
    expr: main,
    ...(min !== undefined && { min }),
    ...(max !== undefined && { max }),
  };
}
