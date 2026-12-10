/**
 * How a duty amount is rounded, per destination. The evaluator computes every duty exactly (a
 * rational number of minor units of the quote currency) and rounds once, per line, here.
 *
 * Every row is a Muchas Bananas policy, not a statement of law: it is the rounding the engine has
 * always applied (money.ts `percentOf`: half away from zero, to the quote currency's minor unit,
 * per line). The legal rounding rule of each customs authority is not yet evidenced; when it is,
 * the row changes here and cites it, and nothing else in the evaluator changes.
 */
import type { TariffJurisdiction } from "../schemas.js";
import type { RoundingMode } from "./rational.js";

export interface DutyRounding {
  mode: RoundingMode;
  /** When rounding happens: once on the line's total duty. */
  stage: "line_total";
  /** Rounded to one minor unit of the quote currency (getCurrencyDecimals). */
  unit: "quote_currency_minor_unit";
  basis: { kind: "policy"; note: string };
}

const POLICY: DutyRounding = {
  mode: "half_away_from_zero",
  stage: "line_total",
  unit: "quote_currency_minor_unit",
  basis: {
    kind: "policy",
    note: "Engine rounding (money.ts percentOf). The authority's own rounding rule is not yet evidenced.",
  },
};

export const DUTY_ROUNDING: Record<TariffJurisdiction, DutyRounding> = {
  EU: POLICY,
  GB: POLICY,
  US: POLICY,
  JP: POLICY,
  CA: POLICY,
  SG: POLICY,
  CH: POLICY,
};
