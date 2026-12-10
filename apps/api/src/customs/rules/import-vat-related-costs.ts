/**
 * Import VAT related costs: the carrier's charges related to the transport up to the destination
 * are part of the import VAT base. Pure: the caller adds `trace` and `unknowns` to the response.
 */
import type { ClaimLink, TraceStep, UnknownItem } from "../schemas.js";
import { warn } from "../warnings.js";
import type { ImportVatRelatedCostsRule } from "./catalogue.js";

export function importVatRelatedCostsNotices(
  rule: ImportVatRelatedCostsRule,
  ctx: {
    /** The carrier charges the request states, in minor units; null when it states none. */
    amount: number | null;
    currency: string;
    /** Some line pays import VAT. */
    importVatCharged: boolean;
    /** Claims bound to the rule's claimPaths. */
    claims: ClaimLink[];
  },
): { trace: TraceStep[]; unknowns: UnknownItem[] } {
  const out: { trace: TraceStep[]; unknowns: UnknownItem[] } = { trace: [], unknowns: [] };
  if (!ctx.importVatCharged) return out;
  if (ctx.amount === null) {
    out.unknowns.push({
      ...warn(rule.warnings.unstated, { lead: rule.trace.lead }),
      field: "carrierBrokerage.contractual",
      ...(ctx.claims.length > 0 && { claims: ctx.claims }),
    });
    return out;
  }
  out.trace.push({
    step: rule.trace.step,
    ruleId: rule.id,
    description: `${rule.trace.lead} The quote adds the carrier's charges the request states (carrierBrokerage.contractual, ${ctx.currency} ${(ctx.amount / 100).toFixed(2)}) to the import VAT base of the lines that pay import VAT, spread by customs value. Whether a given carrier charge is such a related service is the quote's reading; the amount is the merchant's figure.`,
    ...(rule.trace.citation && { citation: rule.trace.citation }),
    ...(rule.trace.sourceUrl && { sourceUrl: rule.trace.sourceUrl }),
    ...(ctx.claims.length > 0 && { claims: ctx.claims }),
    verification: "unverified",
  });
  return out;
}
