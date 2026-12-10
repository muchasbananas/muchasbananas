/**
 * Evaluates a duty expression exactly. The result is an interval of minor units of the quote
 * currency: a missing quantity input widens it (a specific duty with no mass is "0 or more"), and
 * names the input in `missing`. An unparsed expression is unknown, never 0.
 */
import { getCurrencyDecimals } from "../money.js";
import type { DutyExpr, Unit } from "./model.js";
import {
  add,
  cmp,
  div,
  fromDecimal,
  max as maxR,
  min as minR,
  mul,
  type Rational,
  rational,
  roundInteger,
  ZERO,
} from "./rational.js";
import type { DutyRounding } from "./rounding.js";

/** Optional line inputs a duty can need. Names match the quote request's item fields. */
export const QUANTITY_FIELDS = [
  "netWeightGrams",
  "grossWeightGrams",
  "volumeLitres",
  "alcoholByVolumePct",
  "supplementaryUnits",
] as const;
export type QuantityField = (typeof QUANTITY_FIELDS)[number];

export interface DutyInputs {
  /** The duty's valuation base, in minor units of `currency`. */
  customsValueMinor: bigint;
  currency: string;
  /** Number of units on the line. */
  quantity: number;
  /** Per unit, as the request gives them. */
  netWeightGrams?: number;
  grossWeightGrams?: number;
  volumeLitres?: number;
  alcoholByVolumePct?: number;
  /** Per line, in the code's supplementary unit (e.g. pairs). */
  supplementaryUnits?: number;
  /** FX table: units of each currency per one unit of the table's base. */
  fxRates: Record<string, number>;
}

/** Minor units of the quote currency; `hi` null = unbounded. */
export interface DutyInterval {
  lo: Rational;
  hi: Rational | null;
  missing: QuantityField[];
  unparsed: string[];
  missingFx: string[];
}

const point = (v: Rational): DutyInterval => ({
  lo: v,
  hi: v,
  missing: [],
  unparsed: [],
  missingFx: [],
});
const unbounded = (extra: Partial<DutyInterval>): DutyInterval => ({
  lo: ZERO,
  hi: null,
  missing: [],
  unparsed: [],
  missingFx: [],
  ...extra,
});
const merge = (parts: DutyInterval[], lo: Rational, hi: Rational | null): DutyInterval => ({
  lo,
  hi,
  missing: [...new Set(parts.flatMap((p) => p.missing))],
  unparsed: parts.flatMap((p) => p.unparsed),
  missingFx: [...new Set(parts.flatMap((p) => p.missingFx))],
});

const KG_PER: Record<string, string> = { g: "0.001", kg: "1", "100kg": "100", t: "1000" };
const L_PER: Record<string, string> = { l: "1", hl: "100" };
const ITEMS_PER: Record<string, string> = { item: "1", dozen: "12", "1000items": "1000" };

/** The line's quantity in `unit`, or the input that is missing. */
export function quantityIn(
  unit: Unit,
  inputs: Pick<DutyInputs, QuantityField | "quantity">,
): Rational | { missing: QuantityField[] } {
  const units = fromDecimal(inputs.quantity);
  const opt = (v: number | undefined) => (v === undefined ? null : fromDecimal(v));
  switch (unit.measure) {
    case "mass": {
      const field = unit.qualifier === "gross" ? "grossWeightGrams" : "netWeightGrams";
      const grams = opt(inputs[field]);
      if (!grams) return { missing: [field] };
      const kg = div(mul(grams, units), rational(1000n));
      return div(kg, fromDecimal(KG_PER[unit.unit] ?? "1"));
    }
    case "volume":
    case "alcohol_volume": {
      const litres = opt(inputs.volumeLitres);
      const abv = unit.measure === "alcohol_volume" ? opt(inputs.alcoholByVolumePct) : null;
      const missing: QuantityField[] = [
        ...(litres ? [] : (["volumeLitres"] as const)),
        ...(unit.measure === "alcohol_volume" && !abv ? (["alcoholByVolumePct"] as const) : []),
      ];
      if (!litres || missing.length > 0) return { missing };
      let total = mul(litres, units);
      if (abv) total = div(mul(total, abv), rational(100n));
      return div(total, fromDecimal(L_PER[unit.unit] ?? "1"));
    }
    case "count": {
      if (unit.unit === "pair") {
        const sup = opt(inputs.supplementaryUnits);
        return sup ?? { missing: ["supplementaryUnits"] };
      }
      return div(units, fromDecimal(ITEMS_PER[unit.unit] ?? "1"));
    }
  }
}

/** Minor units of `to` for `amount` major units of `from`, exactly; null when FX is missing. */
function convert(amount: Rational, from: string, inputs: DutyInputs): Rational | null {
  const to = inputs.currency.toUpperCase();
  const src = from.toUpperCase();
  const minor = (c: string) => rational(10n ** BigInt(getCurrencyDecimals(c)));
  if (src === to) return mul(amount, minor(to));
  const fromRate = inputs.fxRates[src];
  const toRate = inputs.fxRates[to];
  if (!fromRate || !toRate) return null;
  return mul(mul(amount, div(fromDecimal(toRate), fromDecimal(fromRate))), minor(to));
}

export function evaluateDuty(expr: DutyExpr, inputs: DutyInputs): DutyInterval {
  switch (expr.op) {
    case "free":
      return point(ZERO);
    case "adValorem":
      return point(
        div(mul(rational(inputs.customsValueMinor), fromDecimal(expr.pct)), rational(100n)),
      );
    case "specific": {
      const qty = quantityIn(expr.per, inputs);
      if ("missing" in qty) return unbounded({ missing: qty.missing });
      const major = div(mul(fromDecimal(expr.amount), qty), fromDecimal(expr.perQuantity));
      const value = convert(major, expr.currency, inputs);
      return value ? point(value) : unbounded({ missingFx: [expr.currency] });
    }
    case "sum": {
      const parts = expr.terms.map((t) => evaluateDuty(t, inputs));
      const lo = parts.reduce((a, p) => add(a, p.lo), ZERO);
      const hi = parts.every((p) => p.hi !== null)
        ? parts.reduce((a, p) => add(a, p.hi as Rational), ZERO)
        : null;
      return merge(parts, lo, hi);
    }
    case "max": {
      const parts = expr.terms.map((t) => evaluateDuty(t, inputs));
      const lo = parts.map((p) => p.lo).reduce(maxR);
      const his = parts.map((p) => p.hi);
      const hi = his.every((h) => h !== null) ? (his as Rational[]).reduce(maxR) : null;
      return merge(parts, lo, hi);
    }
    case "min": {
      const parts = expr.terms.map((t) => evaluateDuty(t, inputs));
      const lo = parts.map((p) => p.lo).reduce(minR);
      const known = parts.flatMap((p) => (p.hi === null ? [] : [p.hi]));
      const hi = known.length > 0 ? known.reduce(minR) : null;
      // A term that is unbounded cannot lower the minimum below the bounded ones' upper bound,
      // but its own value could be lower: the lower bound is the least of all lower bounds.
      return merge(parts, lo, hi);
    }
    case "clamp": {
      let out = evaluateDuty(expr.expr, inputs);
      if (expr.min) {
        const floor = evaluateDuty(expr.min, inputs);
        out = merge(
          [out, floor],
          maxR(out.lo, floor.lo),
          out.hi === null || floor.hi === null ? null : maxR(out.hi, floor.hi),
        );
      }
      if (expr.max) {
        const ceiling = evaluateDuty(expr.max, inputs);
        const hi =
          out.hi === null ? ceiling.hi : ceiling.hi === null ? out.hi : minR(out.hi, ceiling.hi);
        out = merge([out, ceiling], minR(out.lo, ceiling.lo), hi);
      }
      return out;
    }
    case "unparsed":
      return unbounded({ unparsed: [expr.raw] });
  }
}

/** The interval rounded to integer minor units; exact when both ends round to one value. */
export function roundDuty(
  interval: Pick<DutyInterval, "lo" | "hi">,
  rounding: DutyRounding,
): { min: number; max: number | null } {
  const lo = Number(roundInteger(interval.lo, rounding.mode));
  const hi = interval.hi === null ? null : Number(roundInteger(interval.hi, rounding.mode));
  return { min: lo, max: hi };
}

/** The ad valorem percentage when the expression is one (or free); null otherwise. */
export function adValoremPct(expr: DutyExpr): Rational | null {
  if (expr.op === "free") return ZERO;
  if (expr.op === "adValorem") return fromDecimal(expr.pct);
  return null;
}

/** Whether the interval is a single exact value. */
export const isExact = (i: Pick<DutyInterval, "lo" | "hi">) =>
  i.hi !== null && cmp(i.lo, i.hi) === 0;

/** The quantity inputs an expression can need, in first-use order. */
export function quantityFields(expr: DutyExpr): QuantityField[] {
  const out = new Set<QuantityField>();
  const walk = (e: DutyExpr) => {
    switch (e.op) {
      case "specific": {
        const q = quantityIn(e.per, { quantity: 1 });
        if ("missing" in q) for (const f of q.missing) out.add(f);
        return;
      }
      case "sum":
      case "max":
      case "min":
        e.terms.forEach(walk);
        return;
      case "clamp":
        walk(e.expr);
        if (e.min) walk(e.min);
        if (e.max) walk(e.max);
        return;
      default:
        return;
    }
  };
  walk(expr);
  return [...out];
}
