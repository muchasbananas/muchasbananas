/**
 * Flat per-item duty that replaces ad valorem duty: a fixed customs duty per item on consignments
 * up to an intrinsic value, for the buyer types and dates of the destination tariff's
 * `lowValuePolicy`. Lines may keep a preferential rate instead (data: preferenceKeepsRateOutside).
 */
import { convertMoney, shareOut } from "../money.js";
import type { BuyerType, ClaimLink, LowValuePolicy, TraceStep } from "../schemas.js";
import type { FlatItemDutyRule, Labelled } from "./catalogue.js";
import { groupItems, type Item, type ItemLine, itemKeysText } from "./items.js";
import { formatMoney } from "./text.js";

export interface ValuedLine extends ItemLine {
  customsValueNet: number;
}

/**
 * Whether the policy covers the consignment: the buyer type is listed and the intrinsic value,
 * converted to the policy's currency, is not above its maximum.
 */
export function policyCovers(
  policy: Pick<LowValuePolicy, "appliesToBuyerTypes" | "maxIntrinsicValue">,
  consignment: { buyerType: BuyerType; intrinsic: number; currency: string },
  fxRates: Record<string, number>,
): boolean {
  return (
    policy.appliesToBuyerTypes.includes(consignment.buyerType) &&
    convertMoney(
      consignment.intrinsic,
      consignment.currency,
      policy.maxIntrinsicValue.currency,
      fxRates,
    ) <= policy.maxIntrinsicValue.amount
  );
}

/** Splits an amount per item over the item's lines by customs value. */
export function sharePerItem<L extends ValuedLine>(
  items: readonly Item<L>[],
  perItem: number,
): Map<string, number> {
  const byLine = new Map<string, number>();
  for (const item of items) {
    const shares = shareOut(
      perItem,
      item.lines.map((l) => l.customsValueNet),
    );
    item.lines.forEach((l, i) => {
      byLine.set(l.id, shares[i] ?? 0);
    });
  }
  return byLine;
}

/**
 * The duty per line: `perItemDuty` (quote currency) for each item of the lines that do not keep a
 * preferential rate, shared over the item's lines by customs value.
 */
export function flatItemDuty<L extends ValuedLine>(input: {
  lines: readonly L[];
  keys: FlatItemDutyRule["items"]["keys"];
  perItemDuty: number;
  keepsRate: (line: L) => boolean;
}): { dutiable: L[]; items: Item<L>[]; dutyByLine: Map<string, number> } {
  const dutiable = input.lines.filter((l) => !input.keepsRate(l));
  const items = groupItems(dutiable, input.keys);
  return { dutiable, items, dutyByLine: sharePerItem(items, input.perItemDuty) };
}

/** The trace step for one item. `scheme` names the sale_vat regime when it covers every line. */
export function flatItemDutyStep(
  rule: Labelled<FlatItemDutyRule>,
  policy: LowValuePolicy,
  item: Item<ItemLine>,
  ctx: { buyerType: BuyerType; scheme: string | null; claims: ClaimLink[] | undefined },
): TraceStep {
  return {
    step: rule.trace.step,
    ruleId: policy.id,
    description: `${rule.label} ${rule.saleKind} <= ${formatMoney(policy.maxIntrinsicValue)}${ctx.scheme ? ` (${ctx.scheme})` : ""}: ${formatMoney(policy.perItemDuty)} customs duty for one item (lines ${item.lines.map((l) => l.id).join(", ")}). Items are grouped by ${itemKeysText(rule.items.keys)} (${rule.items.assumption}). The customs declaration may classify at a finer level, which can increase the item count. The sale is taken to be a ${rule.saleKind} because buyerType is ${ctx.buyerType}.`,
    ...(ctx.claims ? { claims: ctx.claims } : {}),
    citation: policy.citation,
    sourceUrl: policy.sourceUrl,
    effectiveFrom: policy.effectiveFrom,
    effectiveTo: policy.effectiveTo,
  };
}
