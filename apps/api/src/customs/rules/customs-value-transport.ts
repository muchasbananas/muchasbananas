/**
 * Customs value transport: the duty base includes transport only up to the place of entry into
 * the customs territory; the import VAT base includes it to the destination. Pure: the caller
 * adds `trace` and `unknowns` to the response.
 */
import type { TraceStep, UnknownItem } from "../schemas.js";
import { warn } from "../warnings.js";
import type { CustomsValueTransportRule } from "./catalogue.js";

/** The part of the shipping charge in the duty base, capped at the whole charge; null if unstated. */
export function shippingInDutyBase(shipping: number, toEntry: number | null): number | null {
  return toEntry === null ? null : Math.min(Math.max(0, toEntry), shipping);
}

/**
 * The trace step and warnings of the rule. `toEntry`: the part of the shipping charge in the duty
 * base (shippingInDutyBase). `dutiable`: some line pays an ad valorem duty on the shipping.
 */
export function customsValueTransportNotices(
  rule: CustomsValueTransportRule,
  ctx: {
    shipping: number;
    toEntry: number | null;
    currency: string;
    dutiable: boolean;
    claims: TraceStep["claims"];
  },
): { trace: TraceStep[]; unknowns: UnknownItem[] } {
  const out: { trace: TraceStep[]; unknowns: UnknownItem[] } = { trace: [], unknowns: [] };
  if (ctx.shipping <= 0 || !ctx.dutiable) return out;
  if (ctx.toEntry === null) {
    out.unknowns.push({ ...warn(rule.warnings.unstated, {}), field: "shippingToEntry" });
    return out;
  }
  const fmt = (minor: number) => `${ctx.currency} ${(minor / 100).toFixed(2)}`;
  out.trace.push({
    step: rule.trace.step,
    ruleId: rule.id,
    description: `Duty base: ${fmt(ctx.toEntry)} of the ${fmt(ctx.shipping)} shipping charge, the part up to the place where the goods enter the customs territory, as the request states it (shippingToEntry, a commercial figure the quote does not check). Transport after entry is not part of the customs value. The import VAT base includes the whole shipping charge, transport to the destination.`,
    ...(rule.trace.citation && { citation: rule.trace.citation }),
    ...(ctx.claims?.[0]
      ? { sourceUrl: ctx.claims[0].url, claims: ctx.claims }
      : rule.trace.sourceUrl && { sourceUrl: rule.trace.sourceUrl }),
    // The split is the merchant's figure; only the rule it applies is evidenced.
    verification: "unverified",
  });
  return out;
}
