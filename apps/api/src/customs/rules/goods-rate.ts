/**
 * Goods-specific rate: the VAT rate a destination charges on imports of particular goods,
 * reduced, conditional or expressly standard (rules/goods-rates, evaluated by goods-rates.ts).
 * This module turns an evaluation into the line's rate, trace steps and warnings, each linking the
 * claims that prove the rule it used.
 */
import { type GoodsRateEvaluation, ruleClaims } from "../goods-rates.js";
import type { CountryVatRule, TraceStep, UnknownItem } from "../schemas.js";
import { warn } from "../warnings.js";

export function goodsRateOutputs(
  dest: Pick<CountryVatRule, "iso2" | "taxName" | "standardRatePct">,
  evaluation: GoodsRateEvaluation,
  ctx: { lineId: string; ratePct: number },
): { ratePct: number; trace: TraceStep[]; unknowns: UnknownItem[] } {
  const trace: TraceStep[] = [];
  const unknowns: UnknownItem[] = [];
  let ratePct = ctx.ratePct;
  const applied = evaluation.applied;
  if (applied) {
    ratePct = applied.ratePct;
    trace.push({
      step: "goods_rate_applied",
      lineId: ctx.lineId,
      ruleId: applied.id,
      description: `${dest.iso2} ${dest.taxName} on ${applied.goods}: ${applied.ratePct}% instead of the ${dest.standardRatePct}% standard rate.`,
      sourceUrl: ruleClaims(dest.iso2, applied)[0]?.url,
      claims: ruleClaims(dest.iso2, applied),
      effectiveFrom: applied.effectiveFrom,
      effectiveTo: applied.effectiveTo,
    });
  } else {
    for (const rule of evaluation.standard) {
      trace.push({
        step: "goods_rate_standard",
        lineId: ctx.lineId,
        ruleId: rule.id,
        description: `${dest.iso2} ${dest.taxName} on ${rule.goods}: the law leaves these goods at the ${rule.ratePct}% standard rate.`,
        sourceUrl: ruleClaims(dest.iso2, rule)[0]?.url,
        claims: ruleClaims(dest.iso2, rule),
        effectiveFrom: rule.effectiveFrom,
        effectiveTo: rule.effectiveTo,
      });
    }
  }
  if (evaluation.possible.length > 0) {
    unknowns.push({
      ...warn("REDUCED_VAT_RATE_CONDITIONAL", {
        line: ctx.lineId,
        taxName: dest.taxName,
        standardRatePct: ratePct,
        iso2: dest.iso2,
        possible: evaluation.possible
          .map(({ rule, unless }) => `${rule.ratePct}% on ${rule.goods} if ${unless}`)
          .join("; "),
      }),
      lineId: ctx.lineId,
      field: "items",
      claims: evaluation.possible.flatMap(({ rule }) => ruleClaims(dest.iso2, rule)),
    });
  }
  return { ratePct, trace, unknowns };
}
