/**
 * Reverse charge: a business customer that gives a VAT number accounts for the VAT itself, so the
 * seller charges none. Only the number's format is checked, against the destination's
 * checkoutBuyerIds pattern (the one /requirements enforces); whether it is registered is not.
 */
import type { BuyerType, UnknownItem } from "../schemas.js";
import { warn } from "../warnings.js";
import type { SaleVatRule } from "./catalogue.js";

export type ReverseChargeParams = NonNullable<SaleVatRule["reverseCharge"]>;

export interface ReverseCharge {
  /** The buyer type is one the reverse charge is open to. */
  buyerTypeCovered: boolean;
  /** The buyer's number, trimmed; undefined when absent or blank. */
  buyerId: string | undefined;
  /** The number matches the pattern. */
  wellFormed: boolean;
  /** The customer accounts for the VAT. */
  applies: boolean;
}

export function reverseCharge(
  params: ReverseChargeParams,
  buyerType: BuyerType,
  buyerIds: Record<string, string> | undefined,
  pattern: string | undefined,
): ReverseCharge {
  const buyerTypeCovered = params.buyerTypes.includes(buyerType);
  const buyerId = buyerIds?.[params.buyerIdField]?.trim() || undefined;
  const wellFormed =
    buyerId !== undefined && pattern !== undefined && new RegExp(pattern).test(buyerId);
  return { buyerTypeCovered, buyerId, wellFormed, applies: buyerTypeCovered && wellFormed };
}

/** Why a buyer that could use the reverse charge does not: no number, or a malformed one. */
export function reverseChargeNotices(
  params: ReverseChargeParams,
  rc: ReverseCharge,
  ctx: { iso2: string; pattern: string | undefined },
): { unknowns: UnknownItem[] } {
  const unknowns: UnknownItem[] = [];
  if (rc.buyerTypeCovered && !rc.wellFormed) {
    unknowns.push({
      ...(rc.buyerId === undefined
        ? warn(params.warnings.idMissing, { iso2: ctx.iso2 })
        : warn(params.warnings.idInvalid, {
            iso2: ctx.iso2,
            provided: rc.buyerId,
            pattern: ctx.pattern ?? "(no pattern loaded)",
          })),
      field: `buyerIdsProvided.${params.buyerIdField}`,
    });
  }
  return { unknowns };
}
