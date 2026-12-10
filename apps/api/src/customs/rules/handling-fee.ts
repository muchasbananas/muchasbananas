/**
 * Per-item handling fee: a fixed fee for each item of a consignment, for the buyer types and dates
 * of the destination tariff's `handlingFeePolicy`. It is an incidental expense in the import VAT
 * base; on lines under a sale_vat regime the data says how it is taxed instead.
 */
import type { BuyerType, ClaimLink, HandlingFeePolicy, Incoterms, TraceStep } from "../schemas.js";
import type { HandlingFeeRule, Labelled } from "./catalogue.js";
import { sharePerItem, type ValuedLine } from "./flat-item-duty.js";
import { groupItems, type Item, itemKeysText } from "./items.js";
import { formatMoney } from "./text.js";

/** The fee per line and in total: `perItemFee` (quote currency) for each item. */
export function perItemFee<L extends ValuedLine>(
  lines: readonly L[],
  keys: HandlingFeeRule["items"]["keys"],
  perItemFee: number,
): { items: Item<L>[]; feeByLine: Map<string, number>; total: number } {
  const items = groupItems(lines, keys);
  return { items, feeByLine: sharePerItem(items, perItemFee), total: perItemFee * items.length };
}

/**
 * The fee's trace steps: the fee itself; how it is taxed on the lines under the sale_vat regime
 * (`saleVatLines` of them, named `scheme`); and its place in the import VAT base of the others.
 */
export function handlingFeeSteps(
  rule: Labelled<HandlingFeeRule>,
  policy: HandlingFeePolicy,
  ctx: {
    itemCount: number;
    buyerType: BuyerType;
    incoterms: Incoterms;
    claims: ClaimLink[] | undefined;
    lineCount: number;
    saleVatLines: number;
    scheme: string | null;
  },
): TraceStep[] {
  const steps: TraceStep[] = [
    {
      step: rule.trace.step,
      ruleId: policy.id,
      description: `${rule.label} ${rule.saleKind}: ${rule.name} of ${formatMoney(policy.perItemFee)} per item x ${ctx.itemCount} item(s), grouped by ${itemKeysText(rule.items.keys)}. The sale is taken to be a ${rule.saleKind} because buyerType is ${ctx.buyerType}.`,
      ...(ctx.claims ? { claims: ctx.claims } : {}),
      citation: policy.citation,
      sourceUrl: policy.sourceUrl,
      effectiveFrom: policy.effectiveFrom,
      effectiveTo: policy.effectiveTo,
    },
  ];
  const under = rule.underSaleVat;
  if (under && ctx.saleVatLines > 0) {
    steps.push({
      step: under.step,
      description: `${under.lead}${ctx.incoterms === "DDP" ? under.ddp : under.dap}.`,
      citation: under.citation,
      sourceUrl: under.sourceUrl,
    });
  }
  if (ctx.saleVatLines < ctx.lineCount) {
    const base = rule.importVatBase;
    steps.push({
      step: base.step,
      description: `${rule.name} added to the import VAT base of ${ctx.saleVatLines > 0 ? `the non-${ctx.scheme} lines` : "each line"} as an incidental expense (${base.legalBasis}).`,
      citation: base.citation,
      sourceUrl: base.sourceUrl,
    });
  }
  return steps;
}
